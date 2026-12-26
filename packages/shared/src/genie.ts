import { z } from 'zod';

/**
 * Genie chat contract shared by the server and the web app.
 *
 * A request carries EITHER a typed message OR a button action. Button actions exist so that
 * consent ("place this order", "go over my budget") always comes from a real user click,
 * never from text the model produced.
 */
export const GENIE_ACTIONS = [
  'confirm_order',
  'cancel_order_preview',
  'approve_over_budget',
] as const;
export type GenieAction = (typeof GENIE_ACTIONS)[number];

export const genieChatRequestSchema = z
  .object({
    conversationId: z.uuid().optional(),
    message: z.string().trim().min(1).max(2000).optional(),
    action: z.enum(GENIE_ACTIONS).optional(),
  })
  .strict()
  .refine((body) => (body.message === undefined) !== (body.action === undefined), {
    message: 'Send either a message or an action',
  });
export type GenieChatRequest = z.infer<typeof genieChatRequestSchema>;

/** Custom data parts streamed alongside text and tool activity (`data-<name>` in the UI stream). */
export interface GenieDataParts {
  /** Sent first, so a new chat learns its conversation id. */
  conversation: { id: string };
  /** An order summary waiting for the user's Confirm click (or a clear "yes"). */
  'order-preview': {
    restaurantName: string;
    items: Array<{ name: string; quantity: number; lineTotalRupees: number }>;
    totalRupees: number;
    etaMinutes: number;
    deliveryAddressLabel: string;
    expiresAt: string;
    /** true once the server asked for the second confirmation (orders above ₹2,000). */
    highValueConfirmationRequired: boolean;
  };
  'order-placed': {
    orderId: string;
    code: string;
    totalRupees: number;
    estimatedDeliveryAt: string;
  };
  /** The cart total would exceed the budget; the UI shows an approval button. */
  'approval-request': { kind: 'over_budget'; message: string };
}

/** What the web app may know about a conversation's state (never the confirmation id). */
export interface GenieStateDto {
  maxTotalRupees: number | null;
  overBudgetApproved: boolean;
  pendingPreview: GenieDataParts['order-preview'] | null;
  lastOrderId: string | null;
}

export interface GenieConversationSummaryDto {
  id: string;
  title: string;
  updatedAt: string;
}
