import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import type { ErrorCode } from '@twiggy/shared';
import type { PrismaClient } from '../db/prisma.js';
import type { ToolSource } from '../generated/prisma/client.js';
import { AppError } from '../lib/errors.js';
import type { CheckoutConfig } from '../modules/orders/checkout.service.js';

/**
 * Everything a tool handler may use. `userId` comes from the verified bearer token and
 * NEVER from tool arguments, so one user can't act on another user's cart or orders.
 */
export interface ToolContext {
  prisma: PrismaClient;
  config: CheckoutConfig;
  logger: Logger;
  userId: string;
  source: ToolSource;
  /** Set for Genie's calls, so the audit log can show the tool calls of one conversation. */
  conversationId?: string | null;
}

/** A tool's successful outcome: structured data for programs, one sentence for people and LLMs. */
export interface ToolSuccess<T> {
  data: T;
  summary: string;
}

/** Failures that can succeed if the same call is simply repeated. */
const RETRYABLE: ReadonlySet<string> = new Set(['INTERNAL_ERROR', 'CONFLICT']);

/** What the caller should do next. Guidance only: the server enforces every rule regardless. */
const NEXT_STEPS: Partial<Record<ErrorCode, string>> = {
  CART_RESTAURANT_CONFLICT:
    'The cart holds dishes from another restaurant. Ask the user; only if they agree, call add_to_cart again with replace_existing_cart: true.',
  BUDGET_EXCEEDED:
    'Tell the user the amount and their budget. Only if they explicitly agree to go over, retry with allow_over_budget: true. Otherwise suggest cheaper dishes.',
  HIGH_VALUE_CONFIRMATION_REQUIRED:
    'Tell the user the total and ask them to confirm this amount. Only if they confirm, call place_order again with the same confirmation_id and confirm_high_value: true.',
  CART_CHANGED: 'Call preview_order again and show the user the new summary.',
  PROFILE_CHANGED: 'Call preview_order again and show the user the new summary.',
  CONFIRMATION_EXPIRED: 'Call preview_order again and show the user the new summary.',
  CONFIRMATION_INVALID: 'Call preview_order to get a valid confirmation_id.',
  CONFIRMATION_ALREADY_USED: 'This order was already placed. Use track_order to see it.',
  CART_EMPTY: 'Add dishes with add_to_cart first.',
  DIET_VIOLATION: "Don't add this dish. Suggest a dish that fits the user's diet.",
  ALLERGEN_VIOLATION: "Don't add this dish. Suggest a dish without the user's allergens.",
  RESTAURANT_CLOSED:
    'Suggest an open restaurant (search_restaurants returns open ones by default).',
  OUT_OF_DELIVERY_AREA: "Search restaurants in the user's own city.",
  DISH_UNAVAILABLE: 'Suggest a similar dish from get_menu.',
  PROFILE_REQUIRED: 'The user must finish their profile (city and diet) in the Twiggy app first.',
  ORDER_NOT_CANCELLABLE: 'Tell the user the order can no longer be cancelled and why.',
};

export interface ToolErrorBody {
  error: {
    code: string;
    message: string;
    retryable: boolean;
    next_step?: string;
    details?: unknown;
  };
}

/**
 * Turns any thrown error into an MCP tool error. AppErrors carry safe, user-facing messages.
 * Anything else is an unexpected bug: the client gets a generic message, the log gets details.
 *
 * The error goes in the TEXT content as JSON, not in `structuredContent`: MCP clients
 * validate structuredContent against the tool's success outputSchema, so an error object
 * there would be rejected by the client before anyone could read it.
 */
export function toToolError(error: unknown, logger: Logger, toolName: string): ToolErrorBody {
  if (error instanceof AppError) {
    const nextStep = NEXT_STEPS[error.code];
    return {
      error: {
        code: error.code,
        message: error.message,
        retryable: RETRYABLE.has(error.code),
        ...(nextStep ? { next_step: nextStep } : {}),
        ...(error.details === undefined ? {} : { details: error.details }),
      },
    };
  }
  if (error instanceof ZodError) {
    return {
      error: {
        code: 'VALIDATION_ERROR',
        message: error.issues
          .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
          .join('; '),
        retryable: false,
      },
    };
  }
  logger.error({ err: error, tool: toolName }, 'MCP tool failed unexpectedly');
  return {
    error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on our side', retryable: true },
  };
}

/** Single-use confirmation ids are bearer secrets: never store them in the audit log. */
const SECRET_INPUT_KEYS = new Set(['confirmation_id']);

function redactInput(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(input).map(([key, value]) => [
      key,
      SECRET_INPUT_KEYS.has(key) ? '[redacted]' : value,
    ]),
  );
}

async function recordToolCall(
  ctx: ToolContext,
  entry: {
    toolName: string;
    input: Record<string, unknown>;
    errorCode: string | null;
    durationMs: number;
    resultSummary: string;
  },
): Promise<void> {
  try {
    await ctx.prisma.toolCallLog.create({
      data: {
        userId: ctx.userId,
        conversationId: ctx.conversationId ?? null,
        source: ctx.source,
        toolName: entry.toolName,
        input: JSON.parse(JSON.stringify(redactInput(entry.input))) as object,
        status: entry.errorCode ? 'error' : 'success',
        errorCode: entry.errorCode,
        durationMs: entry.durationMs,
        resultSummary: entry.resultSummary.slice(0, 500),
      },
    });
  } catch (error) {
    // The audit log must never turn a successful order into a failed tool call.
    ctx.logger.warn({ err: error, tool: entry.toolName }, 'Could not record MCP tool call');
  }
}

/**
 * Runs one tool call: executes the handler, converts errors, writes the audit log row
 * and builds the MCP result (`structuredContent` + a one-line text summary).
 */
export async function runTool<T extends Record<string, unknown>>(
  ctx: ToolContext,
  toolName: string,
  input: Record<string, unknown>,
  handler: () => Promise<ToolSuccess<T>>,
): Promise<CallToolResult> {
  const startedAt = performance.now();
  const elapsed = () => Math.round(performance.now() - startedAt);
  try {
    const { data, summary } = await handler();
    await recordToolCall(ctx, {
      toolName,
      input,
      errorCode: null,
      durationMs: elapsed(),
      resultSummary: summary,
    });
    return { structuredContent: data, content: [{ type: 'text', text: summary }] };
  } catch (error) {
    const body = toToolError(error, ctx.logger, toolName);
    await recordToolCall(ctx, {
      toolName,
      input,
      errorCode: body.error.code,
      durationMs: elapsed(),
      resultSummary: body.error.message,
    });
    return { isError: true, content: [{ type: 'text', text: JSON.stringify(body) }] };
  }
}
