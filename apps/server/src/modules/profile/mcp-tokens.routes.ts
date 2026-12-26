import { Router } from 'express';
import { z } from 'zod';
import type { McpTokenDto } from '@twiggy/shared';
import { issueAccessToken } from '../../auth/access-tokens.js';
import { currentUserId } from '../../auth/identity.js';
import type { PrismaClient } from '../../db/prisma.js';
import { AppError, notFound } from '../../lib/errors.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ACTIVE_TOKENS = 10;

const createTokenSchema = z
  .object({
    label: z.string().trim().min(1).max(60),
    ttlDays: z.number().int().min(1).max(90).default(30),
  })
  .strict();

type TokenRow = {
  id: string;
  label: string | null;
  createdAt: Date;
  expiresAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
};

function toDto(row: TokenRow): McpTokenDto {
  return {
    id: row.id,
    label: row.label ?? 'Untitled',
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revoked: row.revokedAt !== null,
  };
}

/**
 * /api/me/mcp-tokens — personal tokens for connecting an MCP client (Claude Desktop,
 * MCP Inspector, …) to the user's own account. The raw token is returned once at creation;
 * only its hash is stored. Only PERSONAL tokens are listed or revocable here.
 */
export function mcpTokensRouter(prisma: PrismaClient): Router {
  const router = Router();
  const select = {
    id: true,
    label: true,
    createdAt: true,
    expiresAt: true,
    lastUsedAt: true,
    revokedAt: true,
  } as const;

  router.get('/', async (req, res) => {
    const rows = await prisma.mcpAccessToken.findMany({
      where: { userId: currentUserId(req), kind: 'PERSONAL' },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select,
    });
    res.json({ data: rows.map(toDto) });
  });

  router.post('/', async (req, res) => {
    const { label, ttlDays } = createTokenSchema.parse(req.body ?? {});
    const userId = currentUserId(req);
    const active = await prisma.mcpAccessToken.count({
      where: { userId, kind: 'PERSONAL', revokedAt: null, expiresAt: { gt: new Date() } },
    });
    if (active >= MAX_ACTIVE_TOKENS) {
      throw new AppError(
        409,
        'CONFLICT',
        `You can have at most ${MAX_ACTIVE_TOKENS} active tokens. Revoke one first.`,
      );
    }
    const { id, token } = await issueAccessToken(prisma, {
      userId,
      kind: 'PERSONAL',
      ttlMs: ttlDays * DAY_MS,
      label,
    });
    const row = await prisma.mcpAccessToken.findUniqueOrThrow({ where: { id }, select });
    res.status(201).json({ data: { ...toDto(row), token } });
  });

  router.delete('/:id', async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    // updateMany with the owner in the filter: another user's id simply matches nothing.
    const result = id.success
      ? await prisma.mcpAccessToken.updateMany({
          where: { id: id.data, userId: currentUserId(req), kind: 'PERSONAL', revokedAt: null },
          data: { revokedAt: new Date() },
        })
      : { count: 0 };
    if (result.count === 0) throw notFound('Token not found');
    res.status(204).end();
  });

  return router;
}
