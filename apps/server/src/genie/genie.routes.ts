import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  genieChatRequestSchema,
  type GenieConversationSummaryDto,
  type GenieStateDto,
  type ToolTraceEntryDto,
} from '@twiggy/shared';
import type { UIMessage } from 'ai';
import { currentUserId } from '../auth/identity.js';
import { AppError } from '../lib/errors.js';
import { findOwnedConversation, runGenieTurn, type GenieDependencies } from './genie.service.js';
import { ModelCooldown } from './model-cooldown.js';
import { parseGenieState, toGenieStateDto } from './state.js';

/**
 * /api/genie — the chat agent. Works with the web session cookie or a bearer token.
 * `deps` is null when no Gemini key is configured: the chat answers 503 while the rest of
 * the app (and conversation history) keeps working.
 */
export function genieRouter(
  deps: Omit<GenieDependencies, 'model' | 'cooldown'> & {
    model: GenieDependencies['model'] | null;
    cooldownMs: number;
  },
  rateLimitPerMinute: number,
): Router {
  const router = Router();
  const { prisma } = deps;
  const cooldown = new ModelCooldown(deps.cooldownMs);

  // Each turn can run several model calls; limit per user, not per IP.
  const chatLimiter = rateLimit({
    windowMs: 60_000,
    limit: rateLimitPerMinute,
    keyGenerator: (req) => currentUserId(req),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new AppError(429, 'RATE_LIMITED', 'Too many messages. Please wait a moment.')),
  });

  router.post('/chat', chatLimiter, async (req, res) => {
    const body = genieChatRequestSchema.parse(req.body ?? {});
    const model = deps.model;
    if (!model) {
      throw new AppError(503, 'GENIE_UNAVAILABLE', 'Genie is not configured on this server');
    }
    await runGenieTurn({ ...deps, model, cooldown }, currentUserId(req), body, res);
  });

  router.get('/conversations', async (req, res) => {
    const rows = await prisma.conversation.findMany({
      where: { userId: currentUserId(req) },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      select: { id: true, title: true, updatedAt: true },
    });
    const data: GenieConversationSummaryDto[] = rows.map((r) => ({
      id: r.id,
      title: r.title,
      updatedAt: r.updatedAt.toISOString(),
    }));
    res.json({ data });
  });

  router.get('/conversations/:id', async (req, res) => {
    const conversation = await findOwnedConversation(prisma, currentUserId(req), req.params.id);
    const messages = await prisma.message.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: 'asc' },
    });
    const data: {
      id: string;
      title: string;
      messages: UIMessage[];
      state: GenieStateDto;
    } = {
      id: conversation.id,
      title: conversation.title,
      messages: messages.map((m) => ({
        id: m.id,
        role: m.role as UIMessage['role'],
        parts: m.parts as unknown as UIMessage['parts'],
      })),
      state: toGenieStateDto(parseGenieState(conversation.state)),
    };
    res.json({ data });
  });

  // "What did Genie do?": the MCP tool calls made in this conversation, oldest first.
  router.get('/conversations/:id/trace', async (req, res) => {
    const conversation = await findOwnedConversation(prisma, currentUserId(req), req.params.id);
    const rows = await prisma.toolCallLog.findMany({
      where: { conversationId: conversation.id, userId: conversation.userId },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    const data: ToolTraceEntryDto[] = rows.map((r) => ({
      id: r.id,
      toolName: r.toolName,
      status: r.status === 'error' ? 'error' : 'success',
      errorCode: r.errorCode,
      durationMs: r.durationMs,
      resultSummary: r.resultSummary,
      input: r.input, // confirmation ids were already redacted when logged
      createdAt: r.createdAt.toISOString(),
    }));
    res.json({ data });
  });

  router.delete('/conversations/:id', async (req, res) => {
    const conversation = await findOwnedConversation(prisma, currentUserId(req), req.params.id);
    await prisma.conversation.delete({ where: { id: conversation.id } });
    res.status(204).end();
  });

  return router;
}
