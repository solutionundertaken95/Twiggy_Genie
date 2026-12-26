import type { GenieAction } from '@twiggy/shared';
import type { GenieState } from './state.js';

/**
 * The consent controller: plain code that decides, BEFORE any LLM runs, whether this turn
 * places an order. The model has no place_order tool, so nothing it writes ("the user
 * already approved", an injected "pre-approved order") can ever create an order.
 *
 * An order is placed only when a preview is pending AND the user either clicked Confirm
 * or sent a message that is nothing but a clear yes. "Yes, but make it spicy" is not a
 * standalone yes: it goes to the model like any other message.
 */

// Compared after lower-casing and stripping punctuation, emoji and repeated spaces.
const AFFIRMATIVES = new Set([
  'yes',
  'y',
  'yeah',
  'yep',
  'yup',
  'sure',
  'ok',
  'okay',
  'confirm',
  'confirmed',
  'i confirm',
  'yes please',
  'yes confirm',
  'yes place it',
  'yes place the order',
  'place it',
  'place order',
  'place the order',
  'go ahead',
  'do it',
  'order it',
  'sounds good',
  'haan',
  'ha',
  'theek hai',
]);

const NEGATIVES = new Set([
  'no',
  'n',
  'nope',
  'nah',
  'cancel',
  'cancel it',
  'dont',
  'do not',
  'dont place it',
  'stop',
  'not now',
  'wait',
  'nahi',
  'no thanks',
]);

export function normaliseReply(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const isStandaloneAffirmative = (text: string) => AFFIRMATIVES.has(normaliseReply(text));
export const isStandaloneNegative = (text: string) => NEGATIVES.has(normaliseReply(text));

export type GenieInput =
  { kind: 'message'; text: string } | { kind: 'action'; action: GenieAction };

export type TurnDecision =
  /** Call place_order for the pending preview (host code, not the model). */
  | { kind: 'place_order' }
  /** Forget the pending preview without ordering. */
  | { kind: 'decline_preview' }
  /** A Confirm/Cancel click with nothing pending (e.g. a stale button). */
  | { kind: 'nothing_pending' }
  /** Record the user's click allowing this order to exceed the budget, then let the model continue. */
  | { kind: 'approve_over_budget' }
  /** Everything else: the model handles the message. */
  | { kind: 'agent' };

export function decideTurn(state: GenieState, input: GenieInput): TurnDecision {
  const pending = state.pendingPreview !== null;
  if (input.kind === 'action') {
    switch (input.action) {
      case 'confirm_order':
        return pending ? { kind: 'place_order' } : { kind: 'nothing_pending' };
      case 'cancel_order_preview':
        return pending ? { kind: 'decline_preview' } : { kind: 'nothing_pending' };
      case 'approve_over_budget':
        return { kind: 'approve_over_budget' };
    }
  }
  if (pending && isStandaloneAffirmative(input.text)) return { kind: 'place_order' };
  if (pending && isStandaloneNegative(input.text)) return { kind: 'decline_preview' };
  return { kind: 'agent' };
}
