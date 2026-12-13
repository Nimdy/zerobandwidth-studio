export type AgentErrorCode =
  | "UNAUTHORIZED"
  | "INVALID_REQUEST"
  | "BUSY"
  | "STUDIO_MODE_REQUIRED"
  | "NOT_FOUND"
  | "PACKAGE_UNAVAILABLE"
  | "ADMISSION_HELD"
  | "SOURCE_CONFLICT"
  | "ACTIVE_RUN"
  | "UNAVAILABLE";

export class AgentError extends Error {
  readonly code: AgentErrorCode;
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;
  readonly status: number;

  constructor(
    code: AgentErrorCode,
    message: string,
    options: { retryable?: boolean; retryAfterMs?: number | null; status?: number } = {},
  ) {
    super(message);
    this.name = "AgentError";
    this.code = code;
    this.retryable = options.retryable === true;
    this.retryAfterMs = options.retryAfterMs ?? (this.retryable ? 5_000 : null);
    this.status = options.status ?? statusForCode(code);
  }
}

export function statusForCode(code: AgentErrorCode): number {
  switch (code) {
    case "UNAUTHORIZED":
      return 401;
    case "INVALID_REQUEST":
      return 400;
    case "BUSY":
    case "STUDIO_MODE_REQUIRED":
    case "SOURCE_CONFLICT":
    case "ACTIVE_RUN":
      return 409;
    case "NOT_FOUND":
      return 404;
    case "PACKAGE_UNAVAILABLE":
    case "ADMISSION_HELD":
    case "UNAVAILABLE":
      return 503;
  }
}

export function agentErrorBody(error: AgentError): {
  error: string;
  code: AgentErrorCode;
  retryable: boolean;
  retryAfterMs: number | null;
} {
  return {
    error: error.message,
    code: error.code,
    retryable: error.retryable,
    retryAfterMs: error.retryAfterMs,
  };
}
