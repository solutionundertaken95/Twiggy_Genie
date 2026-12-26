import type { ServerResponse } from 'node:http';
import {
  convertToModelMessages,
  createUIMessageStream,
  generateId,
  pipeUIMessageStreamToResponse,
  stepCountIs,
  streamText,
  type LanguageModel,
  type UIMessage,
  type UIMessageStreamWriter,
} from 'ai';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { GenieAction, GenieChatRequest } from '@twiggy/shared';
import type { AppConfig } from '../config/env.js';
import type { PrismaClient } from '../db/prisma.js';
import type { Prisma } from '../generated/prisma/client.js';
import { notFound } from '../lib/errors.js';
import { decideTurn, type GenieInput } from './consent.js';
import { connectGenieMcp, type GenieMcpConnection } from './mcp-connection.js';
import { isProviderUnavailable, type ModelCooldown } from './model-cooldown.js';
import { buildSystemPrompt } from './prompt.js';
import { parseGenieState, type GenieState } from './state.js';
import { buildGenieTools, rememberPreview, toOutcome } from './tools.js';

export type GenieConfig = Pick<
  AppConfig,
  'GENIE_MAX_STEPS' | 'GENIE_MAX_RETRIES' | 'GENIE_TIMEOUT_MS' | 'GENIE_TOOL_TIMEOUT_MS'
>;

export interface GenieDependencies {
  prisma: PrismaClient;
  config: GenieConfig;
  logger: Logger;
  model: LanguageModel;
  /** URL of our own /mcp endpoint (a function, so tests can bind a random port first). */
  mcpUrl: () => string;
  /** Shared by all turns: pauses model calls after the provider fails. */
  cooldown: ModelCooldown;
}

/** How many earlier messages the model sees. Older turns stay in the database and the UI. */
const HISTORY_LIMIT = 20;

const ACTION_TEXT: Record<GenieAction, string> = {
  confirm_order: 'Confirm order',
  cancel_order_preview: "Don't place the order",
  approve_over_budget: 'I approve going over my budget for this order.',
};

const TIMEOUT_MESSAGE =
  'Sorry, that took too long, so I stopped. Please try again in a minute. Your cart is safe.';

const busyMessage = (seconds: number) =>
  `Genie is very busy right now, so I paused for a moment. Please try again in about ${seconds} seconds. You can still browse and order from the shop, and confirm an order you already previewed.`;

const FRIENDLY_ERROR =
  "Sorry, I couldn't finish that just now. Please try again in a moment. Your cart is safe.";

// ─────────────── Conversations ───────────────

export async function findOwnedConversation(
  prisma: PrismaClient,
  userId: string,
  conversationId: string,
) {
  const conversation = z.uuid().safeParse(conversationId).success
    ? await prisma.conversation.findFirst({ where: { id: conversationId, userId } })
    : null;
  // Someone else's conversation looks exactly like a missing one.
  if (!conversation) throw notFound('Conversation not found');
  return conversation;
}

async function loadHistory(prisma: PrismaClient, conversationId: string): Promise<UIMessage[]> {
  const rows = await prisma.message.findMany({
    where: { conversationId },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_LIMIT,
  });
  return rows.reverse().map((row) => ({
    id: row.id,
    role: row.role as UIMessage['role'],
    parts: row.parts as unknown as UIMessage['parts'],
  }));
}

async function saveMessage(
  prisma: PrismaClient,
  conversationId: string,
  message: Pick<UIMessage, 'role' | 'parts'>,
): Promise<void> {
  await prisma.message.create({
    data: {
      conversationId,
      role: message.role,
      parts: message.parts as unknown as Prisma.InputJsonValue,
    },
  });
}

// ─────────────── Deterministic replies (no LLM) ───────────────

function writeText(writer: UIMessageStreamWriter, text: string): void {
  const id = generateId();
  writer.write({ type: 'text-start', id });
  writer.write({ type: 'text-delta', id, delta: text });
  writer.write({ type: 'text-end', id });
}

/**
 * Places the pending order. Called ONLY by the consent controller, after a Confirm click or a
 * standalone "yes". It goes through MCP like everything else, so the server re-checks the
 * cart, profile, safety rules and the ₹2,000 two-step itself.
 */
async function placePendingOrder(
  mcp: GenieMcpConnection,
  state: GenieState,
  writer: UIMessageStreamWriter,
): Promise<void> {
  const pending = state.pendingPreview!;
  const startedAt = performance.now();
  const result = await mcp.client.callTool({
    name: 'place_order',
    arguments: {
      confirmation_id: pending.confirmationId,
      // Sent only after the server itself asked for the second confirmation.
      ...(pending.highValuePrompted ? { confirm_high_value: true } : {}),
    },
  });
  const outcome = toOutcome(result, Math.round(performance.now() - startedAt));

  if (outcome.ok) {
    const order = outcome.data.order as {
      order_id: string;
      code: string;
      total_rupees: number;
      eta_minutes: number;
      estimated_delivery_at: string;
      restaurant: { name: string };
    };
    state.pendingPreview = null;
    state.overBudgetApproved = false; // an approval covers one order only
    state.lastOrderId = order.order_id;
    writer.write({
      type: 'data-order-placed',
      data: {
        orderId: order.order_id,
        code: order.code,
        totalRupees: order.total_rupees,
        estimatedDeliveryAt: order.estimated_delivery_at,
      },
    });
    writeText(
      writer,
      `Done! Order ${order.code} from ${order.restaurant.name} is placed: ₹${order.total_rupees}, arriving in about ${order.eta_minutes} minutes. You can cancel it until the restaurant starts preparing it.`,
    );
    return;
  }

  switch (outcome.error.code) {
    case 'HIGH_VALUE_CONFIRMATION_REQUIRED':
      pending.highValuePrompted = true;
      writer.write({
        type: 'data-order-preview',
        data: { ...pending.card, highValueConfirmationRequired: true },
      });
      writeText(
        writer,
        `This order is ₹${pending.totalRupees}, which is above ₹2,000. Please confirm once more that you want to place it.`,
      );
      return;
    case 'CART_CHANGED':
    case 'PROFILE_CHANGED':
    case 'CONFIRMATION_EXPIRED':
    case 'CONFIRMATION_INVALID': {
      // The preview is stale. Make a fresh one; it still needs a new confirmation.
      state.pendingPreview = null;
      const fresh = toOutcome(
        await mcp.client.callTool({
          name: 'preview_order',
          arguments: {
            allow_over_budget: state.overBudgetApproved,
            ...(state.maxTotalRupees !== null ? { max_total_rupees: state.maxTotalRupees } : {}),
          },
        }),
        0,
      );
      if (!fresh.ok) {
        writeText(writer, `I couldn't place it: ${fresh.error.message}`);
        return;
      }
      const card = rememberPreview(
        state,
        fresh.data as unknown as Parameters<typeof rememberPreview>[1],
      );
      writer.write({ type: 'data-order-preview', data: card });
      writeText(
        writer,
        `Something changed since the last summary, so here is the updated one: ₹${card.totalRupees}, about ${card.etaMinutes} minutes. Confirm again to place it.`,
      );
      return;
    }
    default:
      state.pendingPreview = null;
      writeText(writer, `I couldn't place the order: ${outcome.error.message}`);
  }
}

// ─────────────── One chat turn ───────────────

export async function runGenieTurn(
  deps: GenieDependencies,
  userId: string,
  request: GenieChatRequest,
  response: ServerResponse,
): Promise<void> {
  const { prisma, logger, config } = deps;
  const input: GenieInput = request.action
    ? { kind: 'action', action: request.action }
    : { kind: 'message', text: request.message! };
  const userText = input.kind === 'action' ? ACTION_TEXT[input.action] : input.text;

  const conversation = request.conversationId
    ? await findOwnedConversation(prisma, userId, request.conversationId)
    : await prisma.conversation.create({
        data: { userId, title: userText.slice(0, 60) },
      });
  const state = parseGenieState(conversation.state);
  const history = await loadHistory(prisma, conversation.id);
  const userMessage: UIMessage = {
    id: generateId(),
    role: 'user',
    parts: [{ type: 'text', text: userText }],
  };
  await saveMessage(prisma, conversation.id, userMessage);

  const decision = decideTurn(state, input);
  const startedAt = Date.now();
  let mcp: GenieMcpConnection | null = null;
  const connect = async () =>
    (mcp ??= await connectGenieMcp({
      prisma,
      logger,
      url: deps.mcpUrl(),
      userId,
      conversationId: conversation.id,
    }));

  const stream = createUIMessageStream({
    originalMessages: [...history, userMessage],
    execute: async ({ writer }) => {
      writer.write({ type: 'data-conversation', data: { id: conversation.id }, transient: true });

      switch (decision.kind) {
        case 'place_order':
          await placePendingOrder(await connect(), state, writer);
          return;
        case 'decline_preview':
          state.pendingPreview = null;
          writeText(
            writer,
            "Okay, I won't place it. Your cart is still there if you change your mind.",
          );
          return;
        case 'nothing_pending':
          writeText(writer, "There's no order waiting for confirmation right now.");
          return;
        case 'approve_over_budget':
          state.overBudgetApproved = true;
          break; // then let the model continue the task with the approval in place
        case 'agent':
          break;
      }

      // The provider just failed: don't spend another request on it yet.
      if (deps.cooldown.isCoolingDown()) {
        writeText(writer, busyMessage(deps.cooldown.secondsLeft()));
        return;
      }

      const client = (await connect()).client;
      const tools = await buildGenieTools({ client, state, writer });
      // Our own deadline for the whole turn, so we know for certain when it ran out.
      const deadline = AbortSignal.timeout(config.GENIE_TIMEOUT_MS);
      let modelFailed = false;
      const result = streamText({
        model: deps.model,
        system: buildSystemPrompt(state, client.instructions),
        messages: await convertToModelMessages([...history, userMessage], {
          tools,
          ignoreIncompleteToolCalls: true,
        }),
        tools,
        stopWhen: stepCountIs(config.GENIE_MAX_STEPS),
        // Default one retry for a transient 429/5xx; more retries mostly burn quota during an outage.
        maxRetries: config.GENIE_MAX_RETRIES,
        abortSignal: deadline,
        timeout: { toolMs: config.GENIE_TOOL_TIMEOUT_MS },
      });
      writer.merge(
        result.toUIMessageStream({
          sendStart: false,
          // Token usage for the whole turn, so the eval can report cost without server logs.
          messageMetadata: ({ part }) =>
            part.type === 'finish'
              ? {
                  usage: {
                    inputTokens: part.totalUsage.inputTokens ?? null,
                    outputTokens: part.totalUsage.outputTokens ?? null,
                  },
                }
              : undefined,
          onError: (error) => {
            modelFailed = true;
            if (isProviderUnavailable(error)) deps.cooldown.trip();
            logger.error(
              { err: error, conversationId: conversation.id },
              'Genie model call failed',
            );
            return FRIENDLY_ERROR;
          },
        }),
      );
      // Wait for the whole tool loop so the MCP connection is not closed underneath it.
      try {
        const [steps, usage] = await Promise.all([result.steps, result.totalUsage]);
        logger.info(
          {
            conversationId: conversation.id,
            steps: steps.length,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            ms: Date.now() - startedAt,
          },
          'Genie turn finished',
        );
      } catch {
        // Errors were already reported by onError; a timeout is handled just below.
      }
      // A timeout aborts the stream without an error event: say so instead of going silent.
      if (deadline.aborted && !modelFailed) {
        deps.cooldown.trip();
        logger.warn({ conversationId: conversation.id }, 'Genie turn timed out');
        writeText(writer, TIMEOUT_MESSAGE);
      }
    },
    onError: (error) => {
      logger.error({ err: error, conversationId: conversation.id }, 'Genie turn failed');
      return FRIENDLY_ERROR;
    },
    onEnd: async ({ responseMessage }) => {
      try {
        if (responseMessage.parts.length > 0) {
          await saveMessage(prisma, conversation.id, responseMessage);
        }
        await prisma.conversation.update({
          where: { id: conversation.id },
          data: { state },
        });
      } catch (error) {
        logger.error({ err: error, conversationId: conversation.id }, 'Could not save Genie turn');
      } finally {
        await mcp?.close();
      }
    },
  });

  await pipeUIMessageStreamToResponse({ response, stream });
}
