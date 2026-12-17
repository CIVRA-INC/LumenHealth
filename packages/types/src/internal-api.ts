/** Contract between apps/api and apps/stellar-service. */
export const INTERNAL_API_BASE_PATH = "/internal/v1";
export const CONTRACT_HEADER = "x-stellar-service-contract";
export const CONTRACT_VERSION = "1";

export type ErrorCode =
  | "UNAUTHORIZED"
  | "INVALID_BODY"
  | "INVALID_PARAMS"
  | "NOT_FOUND"
  | "NOT_CONFIGURED"
  | "IDEMPOTENCY_CONFLICT"
  | "HORIZON_ERROR"
  | "HORIZON_UNAVAILABLE"
  | "RATE_LIMITED"
  | "INSUFFICIENT_SIGNATURES"
  | "SIGNING_ERROR"
  | "INTERNAL_ERROR";

export type ErrorEnvelope = {
  error: ErrorCode;
  message: string;
  retryable: boolean;
  requestId: string;
  details?: unknown;
};
