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
  // Commerce rules (Phase 3+). Clients, MCP tools and Genie branch on these codes.
  'PROFILE_REQUIRED',
  'OUT_OF_DELIVERY_AREA',
  'RESTAURANT_CLOSED',
  'DISH_UNAVAILABLE',
  'DIET_VIOLATION',
  'ALLERGEN_VIOLATION',
  'CART_RESTAURANT_CONFLICT',
  'CART_ITEM_NOT_FOUND',
  'INVALID_QUANTITY',
  // Budget, checkout and orders (Phase 4).
  'BUDGET_EXCEEDED',
  'CART_EMPTY',
  'CART_CHANGED',
  'PROFILE_CHANGED',
  'CONFIRMATION_INVALID',
  'CONFIRMATION_EXPIRED',
  'CONFIRMATION_ALREADY_USED',
  'HIGH_VALUE_CONFIRMATION_REQUIRED',
  'ORDER_NOT_CANCELLABLE',
  'NOTHING_TO_REORDER',
  // Genie (Phase 6).
  'GENIE_UNAVAILABLE',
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
