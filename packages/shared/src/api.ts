/**
 * Shared HTTP envelope. Every successful JSON response is `{ data }` and every
 * failure is `{ error: { code, message, details? } }`, so clients handle errors in one place.
 * (The evaluation endpoint `/api/eval/token` is the one documented exception: its
 * contract requires a bare `{ token }` body.)
 */

export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'INVALID_JSON',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'PAYLOAD_TOO_LARGE',
  'INTERNAL_ERROR',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
  };
}

export interface ApiSuccess<T> {
  data: T;
}

export interface HealthStatus {
  /** "degraded" when a dependency (the database) is unreachable. */
  status: 'ok' | 'degraded';
  checks: { database: 'up' | 'down' };
  service: string;
  version: string;
  environment: string;
  uptimeSeconds: number;
  timestamp: string;
}
