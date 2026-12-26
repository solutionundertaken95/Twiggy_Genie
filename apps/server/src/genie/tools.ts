import type { CallToolResult, MCPClient } from '@ai-sdk/mcp';
import {
  dynamicTool,
  jsonSchema,
  type JSONValue,
  type ToolSet,
  type UIMessageStreamWriter,
} from 'ai';
import type { GenieDataParts } from '@twiggy/shared';
import type { GenieState, ShownDish } from './state.js';

/**
 * Host-side tool layer between the model and our MCP server. Deterministic code, not prompts:
 *
 * 1. `place_order` is NOT given to the model. Only the consent controller can call it.
 * 2. Pinned arguments: `allow_over_budget` is always the value of the user's click
 *    (state.overBudgetApproved), whatever the model sends; `max_total_rupees` can only be
 *    tightened by the model, never loosened past the conversation cap.
 * 3. Results update Genie's state (numbered dishes, pending preview) and stream UI cards.
 */

/** Every MCP result, normalised into one shape for the model, the UI and the state. */
export type ToolOutcome =
  | { ok: true; summary: string; data: Record<string, unknown>; durationMs: number }
  | {
      ok: false;
      error: { code: string; message: string; next_step?: string };
      durationMs: number;
    };

export function toOutcome(result: CallToolResult, durationMs: number): ToolOutcome {
  const content = (Array.isArray(result.content) ? result.content : []) as Array<{
    type: string;
    text?: string;
  }>;
  const text = content
    .map((part) => (part.type === 'text' ? (part.text ?? '') : ''))
    .join('\n')
    .trim();
  if (result.isError) {
    try {
      const body = JSON.parse(text) as {
        error?: { code?: string; message?: string; next_step?: string };
      };
      if (body.error?.code && body.error.message) {
        return {
          ok: false,
          error: {
            code: body.error.code,
            message: body.error.message,
            ...(body.error.next_step ? { next_step: body.error.next_step } : {}),
          },
          durationMs,
        };
      }
    } catch {
      // Not our JSON envelope (e.g. the SDK's own input validation message): fall through.
    }
    return { ok: false, error: { code: 'TOOL_ERROR', message: text || 'Tool failed' }, durationMs };
  }
  return {
    ok: true,
    summary: text,
    data: (result.structuredContent ?? {}) as Record<string, unknown>,
    durationMs,
  };
}

const HIDDEN_FROM_MODEL = new Set(['place_order']);
const CART_CHANGING = new Set([
  'add_to_cart',
  'update_cart_item',
  'remove_from_cart',
  'replace_cart_item',
  'clear_cart',
  'reorder',
]);

/** Tools that take `allow_over_budget` (see the MCP tool schemas). */
const TAKES_OVER_BUDGET_FLAG = new Set([
  'add_to_cart',
  'update_cart_item',
  'replace_cart_item',
  'preview_order',
  'reorder',
]);
/** Tools that take `max_total_rupees`. */
const TAKES_SPENDING_CAP = new Set([
  'add_to_cart',
  'update_cart_item',
  'replace_cart_item',
  'preview_order',
  'view_cart',
]);

/** Applies the host's rules to the model's arguments. Exported for unit tests. */
export function pinArguments(
  toolName: string,
  input: Record<string, unknown>,
  state: GenieState,
): Record<string, unknown> {
  const args = { ...input };
  if (TAKES_OVER_BUDGET_FLAG.has(toolName)) {
    // Only the user's click can allow going over budget; the model's value is ignored.
    args.allow_over_budget = state.overBudgetApproved;
  }
  if (TAKES_SPENDING_CAP.has(toolName)) {
    // The model may tighten the cap for one call, never loosen the conversation's cap.
    const fromModel = typeof args.max_total_rupees === 'number' ? args.max_total_rupees : null;
    const caps = [fromModel, state.maxTotalRupees].filter((cap): cap is number => cap !== null);
    if (caps.length > 0) args.max_total_rupees = Math.min(...caps);
    else delete args.max_total_rupees;
  }
  return args;
}

type Writer = UIMessageStreamWriter;

interface DishLike {
  dish_id: string;
  name: string;
  price_rupees: number;
}

/** Numbers the dishes just shown (1, 2, 3 …) so "the second one" maps to an exact dish id. */
function rememberDishes(
  state: GenieState,
  dishes: Array<DishLike & { restaurant_id: string; restaurant_name: string }>,
): Array<ShownDish> {
  state.shownDishes = dishes.slice(0, 30).map((d, index) => ({
    ref: index + 1,
    dishId: d.dish_id,
    name: d.name,
    priceRupees: d.price_rupees,
    restaurantId: d.restaurant_id,
    restaurantName: d.restaurant_name,
  }));
  return state.shownDishes;
}

interface PreviewData {
  confirmation_id: string;
  expires_at: string;
  restaurant: { name: string };
  items: Array<{ name: string; quantity: number; line_total_rupees: number }>;
  total_rupees: number;
  eta_minutes: number;
  delivery_address: { label: string };
}

/** Stores a fresh preview as pending and returns the card shown with its Confirm button. */
export function rememberPreview(
  state: GenieState,
  data: PreviewData,
): GenieDataParts['order-preview'] {
  const card: GenieDataParts['order-preview'] = {
    restaurantName: data.restaurant.name,
    items: data.items.map((i) => ({
      name: i.name,
      quantity: i.quantity,
      lineTotalRupees: i.line_total_rupees,
    })),
    totalRupees: data.total_rupees,
    etaMinutes: data.eta_minutes,
    deliveryAddressLabel: data.delivery_address.label,
    expiresAt: data.expires_at,
    highValueConfirmationRequired: false,
  };
  state.pendingPreview = {
    confirmationId: data.confirmation_id,
    expiresAt: data.expires_at,
    totalRupees: data.total_rupees,
    highValuePrompted: false,
    card,
  };
  return card;
}

/**
 * The preview's confirmation id stays in the server-side state only. It is removed from
 * the tool output, which is streamed to the browser, stored in the transcript and shown to
 * the model, none of which may hold it.
 */
function withoutConfirmationId(toolName: string, outcome: ToolOutcome): ToolOutcome {
  if (toolName !== 'preview_order' || !outcome.ok) return outcome;
  const { confirmation_id: _secret, ...data } = outcome.data;
  return {
    ...outcome,
    data: {
      ...data,
      awaiting_user_confirmation: true,
      note: 'Show this summary and ask the user to confirm with the Confirm button or by replying "yes". You cannot place orders yourself.',
    },
  };
}

function modelView(outcome: ToolOutcome): JSONValue {
  return (
    outcome.ok
      ? { ok: true, summary: outcome.summary, data: outcome.data }
      : { ok: false, error: outcome.error }
  ) as JSONValue;
}

function updateStateAfter(
  toolName: string,
  outcome: ToolOutcome,
  state: GenieState,
  writer: Writer,
): void {
  if (!outcome.ok) {
    if (outcome.error.code === 'BUDGET_EXCEEDED' && !state.overBudgetApproved) {
      writer.write({
        type: 'data-approval-request',
        data: { kind: 'over_budget', message: outcome.error.message },
      });
    }
    return;
  }
  const data = outcome.data;
  if (CART_CHANGING.has(toolName)) state.pendingPreview = null; // any older preview is now stale

  if (toolName === 'search_restaurants') {
    const restaurants = (data.restaurants ?? []) as Array<{
      restaurant_id: string;
      name: string;
      top_matches: DishLike[];
    }>;
    rememberDishes(
      state,
      restaurants.flatMap((r) =>
        r.top_matches.map((d) => ({
          ...d,
          restaurant_id: r.restaurant_id,
          restaurant_name: r.name,
        })),
      ),
    );
  } else if (toolName === 'get_menu') {
    const restaurant = data.restaurant as { restaurant_id: string; name: string };
    rememberDishes(
      state,
      ((data.dishes ?? []) as DishLike[]).map((d) => ({
        ...d,
        restaurant_id: restaurant.restaurant_id,
        restaurant_name: restaurant.name,
      })),
    );
  } else if (toolName === 'preview_order') {
    writer.write({
      type: 'data-order-preview',
      data: rememberPreview(state, data as unknown as PreviewData),
    });
  }
}

/** Tightens the conversation's spending cap. Raising it needs the user (handled outside the model). */
function updateConstraintsTool(state: GenieState) {
  return dynamicTool({
    description:
      'Set a spending cap for this conversation when the user states one (e.g. "keep it under ₹400"). It can only make the limit stricter. It cannot raise or remove a limit, and it does not change the profile budget.',
    inputSchema: jsonSchema({
      type: 'object',
      properties: {
        max_total_rupees: { type: 'number', exclusiveMinimum: 0, maximum: 100000 },
      },
      required: ['max_total_rupees'],
      additionalProperties: false,
    }),
    execute: (input) => {
      const requested = (input as { max_total_rupees: number }).max_total_rupees;
      const current = state.maxTotalRupees;
      if (current !== null && requested > current) {
        return {
          ok: false,
          error: {
            code: 'CANNOT_RAISE_LIMIT',
            message: `The conversation limit is ₹${current}. It can't be raised here; the user can approve going over budget with the approval button.`,
          },
          durationMs: 0,
        } satisfies ToolOutcome;
      }
      state.maxTotalRupees = requested;
      return {
        ok: true,
        summary: `Spending limit for this conversation set to ₹${requested}.`,
        data: { max_total_rupees: requested },
        durationMs: 0,
      } satisfies ToolOutcome;
    },
  });
}

/**
 * Builds the model's tool set from the MCP server's tool list (minus place_order), with every
 * call going through `pinArguments` → MCP over HTTP → `updateStateAfter`.
 */
export async function buildGenieTools(options: {
  client: MCPClient;
  state: GenieState;
  writer: Writer;
}): Promise<ToolSet> {
  const { client, state, writer } = options;
  const mcpTools = await client.tools();
  const tools: ToolSet = {};

  for (const [name, mcpTool] of Object.entries(mcpTools)) {
    if (HIDDEN_FROM_MODEL.has(name)) continue;
    tools[name] = dynamicTool({
      description: mcpTool.description,
      inputSchema: mcpTool.inputSchema,
      execute: async (input, executionOptions) => {
        const startedAt = performance.now();
        const args = pinArguments(name, (input ?? {}) as Record<string, unknown>, state);
        const result = (await mcpTool.execute(args, executionOptions)) as CallToolResult;
        const outcome = toOutcome(result, Math.round(performance.now() - startedAt));
        updateStateAfter(name, outcome, state, writer);
        return withoutConfirmationId(name, outcome);
      },
      toModelOutput: ({ output }) => ({ type: 'json', value: modelView(output as ToolOutcome) }),
    });
  }
  tools.update_constraints = updateConstraintsTool(state);
  return tools;
}
