import type { OrderStatus } from './domain.js';

/**
 * Events pushed over GET /api/events (Server-Sent Events). They are hints to refetch:
 * the browser always reloads the real data from the REST API, which stays the source of truth.
 */
export type RealtimeEvent =
  { type: 'order.status'; orderId?: string; status?: OrderStatus } | { type: 'cart.updated' };

/** A personal MCP access token as listed in the profile (never the token itself). */
export interface McpTokenDto {
  id: string;
  label: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revoked: boolean;
}

/** Returned once, when the token is created. */
export interface CreatedMcpTokenDto extends McpTokenDto {
  token: string;
}

/** GET /api/me/insights — preference memory learned from past orders. */
export interface PreferenceInsightsDto {
  orderCount: number;
  deliveredCount: number;
  averageOrderRupees: number | null;
  topDishes: Array<{ dishId: string; name: string; timesOrdered: number }>;
  topRestaurants: Array<{ restaurantId: string; name: string; timesOrdered: number }>;
}

/** One MCP tool call Genie made, for the "what did Genie do?" trace. */
export interface ToolTraceEntryDto {
  id: string;
  toolName: string;
  status: 'success' | 'error';
  errorCode: string | null;
  durationMs: number;
  resultSummary: string | null;
  input: unknown;
  createdAt: string;
}
