import { type ErrorDetails, GrulaError, invalidInput } from './errors.ts';
import type { Runtime } from './runtime.ts';

const maxAttempts = 4;
const maxRetryDelaySeconds = 30;
const timeoutMilliseconds = 120_000;

export interface ApiRequest {
  method: string;
  path: string;
  query?: [string, string][];
  body?: unknown;
  organizationId?: string;
  idempotencyKey?: string;
  isRead: boolean;
}

interface Problem {
  title?: string;
  detail?: string;
  status?: number;
  type?: string;
  code?: string;
  errors?: Record<string, string[]>;
  [extension: string]: unknown;
}

const statusErrors: Record<number, { code: string; message: string; hint?: string }> = {
  400: { code: 'invalid_input', message: 'The API rejected the request.' },
  401: {
    code: 'token_rejected',
    message: 'The API did not accept the Personal Access Token.',
    hint: 'It may be revoked, expired or mistyped. Ask the person to create a new one in Grula under Settings.',
  },
  403: {
    code: 'not_permitted',
    message: "Your Role doesn't allow this.",
    hint: 'get_access shows what your Role allows. Tell the person which Role is needed, and look for no way around it.',
  },
  404: { code: 'not_found', message: 'Not found.' },
  409: {
    code: 'conflict',
    message: 'It conflicts with the current state.',
    hint: 'Get the item again and check what changed before you retry.',
  },
  429: { code: 'rate_limited', message: 'Too many requests.' },
};

const gatewayStatuses = [502, 503, 504];

function parseProblem(text: string): Problem {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'string') return { detail: parsed };
    return typeof parsed === 'object' && parsed !== null ? (parsed as Problem) : {};
  } catch {
    return {};
  }
}

function isStillProcessing(status: number, problem: Problem): boolean {
  return status === 409 && (problem.detail ?? '').includes('already being processed');
}

function readRetryAfter(response: Response): number | undefined {
  const seconds = Number(response.headers.get('retry-after') ?? Number.NaN);
  return Number.isFinite(seconds) ? seconds : undefined;
}

function toError(response: Response, text: string, request: ApiRequest): GrulaError {
  const { title, detail, status: _status, type: _type, code, errors, ...extensions } = parseProblem(text);
  const isGatewayError = gatewayStatuses.includes(response.status);
  const known = statusErrors[response.status] ?? {
    code: isGatewayError ? 'unavailable' : 'api_error',
    message: `The API answered ${response.status}.`,
  };
  const retryAfterSeconds = readRetryAfter(response);

  return new GrulaError(code ?? known.code, detail ?? title ?? known.message, {
    status: response.status,
    retryable: response.status === 429 || (isGatewayError && request.isRead),
    ...(known.hint && { hint: known.hint }),
    ...(errors && { fields: errors }),
    ...(retryAfterSeconds !== undefined && { retryAfterSeconds }),
    ...(isGatewayError && !request.isRead && unknownOutcome),
    ...(response.headers.get('x-correlation-id') && { correlationId: response.headers.get('x-correlation-id') }),
    ...(Object.keys(extensions).length > 0 && { details: extensions }),
  });
}

const unknownOutcome: ErrorDetails = {
  outcomeUnknown: true,
  hint: 'The change may have been made. Get the Price Release and check before you repeat it.',
};

export class ApiClient {
  readonly #runtime: Runtime;
  readonly #apiUrl: string;
  readonly #token: string;
  readonly #version: string;

  constructor(runtime: Runtime, apiUrl: string, token: string, version: string) {
    this.#runtime = runtime;
    this.#apiUrl = apiUrl;
    this.#token = token;
    this.#version = version;
  }

  async send(request: ApiRequest): Promise<string> {
    const canRepeat = request.isRead || request.idempotencyKey !== undefined;

    for (let attempt = 1; ; attempt++) {
      const isLastAttempt = attempt === maxAttempts;
      const backoffSeconds = 2 ** (attempt - 2);
      let response: Response;
      let text: string;

      try {
        response = await this.#fetch(request);
        text = await response.text();
      } catch (error) {
        if (canRepeat && !isLastAttempt) {
          await this.#runtime.sleep(backoffSeconds * 1000);
          continue;
        }

        throw this.#toNetworkError(error, request);
      }

      if (response.ok) {
        return text;
      }

      const isTemporary =
        response.status === 429 ||
        (canRepeat && (gatewayStatuses.includes(response.status) || isStillProcessing(response.status, parseProblem(text))));
      const delaySeconds = readRetryAfter(response) ?? backoffSeconds;

      if (!isTemporary || isLastAttempt || delaySeconds > maxRetryDelaySeconds) {
        throw toError(response, text, request);
      }

      await this.#runtime.sleep(delaySeconds * 1000);
    }
  }

  async getJson<T>(path: string, query: [string, string][] = [], organizationId?: string): Promise<T> {
    return this.sendJson<T>({ method: 'GET', path, query, isRead: true, ...(organizationId && { organizationId }) });
  }

  async sendJson<T>(request: ApiRequest): Promise<T> {
    return JSON.parse(await this.send(request)) as T;
  }

  #fetch(request: ApiRequest): Promise<Response> {
    const url = new URL(request.path, this.#apiUrl);

    for (const [name, value] of request.query ?? []) {
      url.searchParams.append(name, value);
    }

    return fetch(url, {
      method: request.method,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMilliseconds),
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${this.#token}`,
        'User-Agent': `grula-mcp/${this.#version}`,
        ...(request.body !== undefined && { 'Content-Type': 'application/json' }),
        ...(request.organizationId && { 'X-Organization-Id': request.organizationId }),
        ...(request.idempotencyKey && { 'X-Idempotency-Key': request.idempotencyKey }),
      },
      ...(request.body !== undefined && { body: JSON.stringify(request.body) }),
    });
  }

  #toNetworkError(error: unknown, request: ApiRequest): GrulaError {
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
    const { code, name, message }: NodeJS.ErrnoException = cause instanceof Error ? cause : new Error('unknown reason');
    const reason = code ?? (name === 'Error' ? message : name);

    if (reason === 'ERR_INVALID_CHAR') {
      return invalidInput('The Personal Access Token contains characters that are not allowed.');
    }

    return new GrulaError('unreachable', `The API at ${this.#apiUrl} can't be reached (${reason}).`, {
      retryable: request.isRead,
      ...(!request.isRead && unknownOutcome),
    });
  }
}
