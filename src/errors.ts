export interface ErrorDetails {
  hint?: string;
  retryable?: boolean;
  [detail: string]: unknown;
}

export class GrulaError extends Error {
  readonly code: string;
  readonly details: ErrorDetails;

  constructor(code: string, message: string, details: ErrorDetails = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }

  toJson(): string {
    return JSON.stringify({ error: { code: this.code, message: this.message, ...this.details } });
  }
}

export function invalidInput(message: string, details: ErrorDetails = {}): GrulaError {
  return new GrulaError('invalid_input', message, details);
}
