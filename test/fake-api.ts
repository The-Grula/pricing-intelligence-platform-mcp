import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

export const environmentId = '11111111-1111-4111-8111-111111111111';
export const organizationId = '22222222-2222-4222-8222-222222222222';
export const releaseId = '33333333-3333-4333-8333-333333333333';
export const priceListId = '44444444-4444-4444-8444-444444444444';
export const token = 'pip_test-token';

const main = fileURLToPath(new URL(`../${process.env.GRULA_TEST_MAIN ?? 'src/main.ts'}`, import.meta.url));

export interface RecordedRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingHttpHeaders;
  body: unknown;
}

export interface FakeResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

type Handler = (request: RecordedRequest) => FakeResponse;

export interface ToolResult {
  isError: boolean;
  text: string;
  read: <T>() => T;
  error: { code: string; message: string; [detail: string]: unknown };
}

export function page(items: unknown[], hasNextPage = false): FakeResponse {
  return { body: { items, total: items.length, pageIndex: 1, itemsPerPage: 100, hasNextPage, hasPreviousPage: false } };
}

export class FakeApi {
  readonly requests: RecordedRequest[] = [];
  readonly folder = mkdtempSync(join(tmpdir(), 'grula-mcp-'));
  readonly #handlers = new Map<string, Handler>();
  readonly #clients: Client[] = [];
  #server: Server | undefined;
  url = '';

  async start(): Promise<this> {
    this.#server = createServer(async (incoming, outgoing) => {
      const url = new URL(incoming.url ?? '/', 'http://localhost');
      const text = (await buffer(incoming)).toString('utf8');
      const request = {
        method: incoming.method ?? '',
        path: url.pathname,
        query: url.searchParams,
        headers: incoming.headers,
        body: text ? (JSON.parse(text) as unknown) : undefined,
      };
      this.requests.push(request);
      const response = this.#handlers.get(`${request.method} ${request.path}`)?.(request) ?? { status: 404 };
      outgoing.writeHead(response.status ?? 200, { 'Content-Type': 'application/json; charset=utf-8', ...response.headers });
      outgoing.end(response.body === undefined ? '' : JSON.stringify(response.body));
    });
    await new Promise<void>((resolve) => this.#server?.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
    this.withEnvironments({ id: environmentId, name: 'Production' });
    return this;
  }

  async stop(): Promise<void> {
    await Promise.all(this.#clients.map((client) => client.close()));
    this.#server?.close();
    this.#server?.closeAllConnections();
    rmSync(this.folder, { recursive: true, force: true });
  }

  on(methodAndPath: string, ...responses: (FakeResponse | Handler)[]): this {
    let calls = 0;
    this.#handlers.set(methodAndPath, (request) => {
      const response = responses[Math.min(calls++, responses.length - 1)] ?? {};
      return typeof response === 'function' ? response(request) : response;
    });
    return this;
  }

  withEnvironments(...environments: { id: string; name: string }[]): this {
    return this.on('GET /api/v1/organizations', page([{ id: organizationId, name: 'ACME' }])).on(
      `GET /api/v1/organizations/${organizationId}/environments`,
      page(environments),
    );
  }

  sent(methodAndPath: string): RecordedRequest[] {
    return this.requests.filter(({ method, path }) => `${method} ${path}` === methodAndPath);
  }

  async connect(env: Record<string, string> = {}): Promise<Client> {
    const client = new Client({ name: 'test', version: '1.0.0' });
    this.#clients.push(client);
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [main],
        cwd: this.folder,
        env: {
          SystemRoot: process.env.SystemRoot ?? '',
          GRULA_TOKEN: token,
          GRULA_API_URL: this.url,
          GRULA_CONFIG_DIR: this.folder,
          GRULA_ENVIRONMENT_ID: environmentId,
          ...env,
        },
      }),
    );
    return client;
  }

  async call(name: string, input: Record<string, unknown> = {}, env: Record<string, string> = {}): Promise<ToolResult> {
    return callTool(await this.connect(env), name, input);
  }
}

export async function callTool(client: Client, name: string, input: Record<string, unknown> = {}): Promise<ToolResult> {
  const result = await client.callTool({ name, arguments: input });
  const [content] = result.content;
  const text = content?.type === 'text' ? content.text : '';

  return {
    isError: result.isError === true,
    text,
    read: <T>() => JSON.parse(text) as T,
    get error() {
      return (JSON.parse(text) as { error: ToolResult['error'] }).error;
    },
  };
}
