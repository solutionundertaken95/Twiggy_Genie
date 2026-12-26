import { z } from 'zod';
import type { GenieDataParts, GenieStateDto } from '@twiggy/shared';

/**
 * Genie's structured memory for one conversation, stored in Conversation.state (JSON).
 * The transcript lives in Message rows; this holds only what deterministic code needs.
 */
const shownDish = z.object({
  ref: z.number().int().positive(),
  dishId: z.string(),
  name: z.string(),
  priceRupees: z.number(),
  restaurantId: z.string(),
  restaurantName: z.string(),
});
export type ShownDish = z.infer<typeof shownDish>;

const pendingPreview = z.object({
  /** Single-use id from preview_order. Never sent to the browser or the model's context. */
  confirmationId: z.string(),
  expiresAt: z.string(),
  totalRupees: z.number(),
  /** The server asked for the ₹2,000+ second confirmation; the next confirm sends the flag. */
  highValuePrompted: z.boolean(),
  card: z.custom<GenieDataParts['order-preview']>(),
});
export type PendingPreview = z.infer<typeof pendingPreview>;

export const genieStateSchema = z.object({
  /** Spending cap set in this conversation ("under ₹500"). Can only be tightened by the model. */
  maxTotalRupees: z.number().positive().nullable().default(null),
  /** Set ONLY by the user's "approve over budget" click; cleared after the next order. */
  overBudgetApproved: z.boolean().default(false),
  /** The last list of dishes shown, numbered, so "add the second one" is unambiguous. */
  shownDishes: z.array(shownDish).max(30).default([]),
  pendingPreview: pendingPreview.nullable().default(null),
  lastOrderId: z.string().nullable().default(null),
});
export type GenieState = z.infer<typeof genieStateSchema>;

/** Reads stored state; anything unreadable falls back to a fresh state rather than failing the chat. */
export function parseGenieState(raw: unknown): GenieState {
  const parsed = genieStateSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : genieStateSchema.parse({});
}

/** The browser's view of the state: no confirmation id. */
export function toGenieStateDto(state: GenieState): GenieStateDto {
  return {
    maxTotalRupees: state.maxTotalRupees,
    overBudgetApproved: state.overBudgetApproved,
    pendingPreview: state.pendingPreview
      ? {
          ...state.pendingPreview.card,
          highValueConfirmationRequired: state.pendingPreview.highValuePrompted,
        }
      : null,
    lastOrderId: state.lastOrderId,
  };
}
