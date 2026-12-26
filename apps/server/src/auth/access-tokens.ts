import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '../db/prisma.js';
import type { TokenKind } from '../generated/prisma/client.js';

/**
 * Opaque bearer tokens for MCP clients and the evaluator.
 *
 * - 32 random bytes → ~256 bits of entropy; the "tg_" prefix makes leaked tokens easy to spot.
 * - Only the SHA-256 hash is stored. A database leak therefore does not leak usable tokens,
 *   and lookup by hash avoids timing side channels on the secret itself.
 * - Every token has an expiry and can be revoked.
 */
const TOKEN_PREFIX = 'tg_';

export function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function generateRawToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

export interface IssueTokenInput {
  userId: string;
  kind: TokenKind;
  ttlMs: number;
  label?: string;
}

/** Stores the hash and returns the raw token — the only time it exists in plaintext. */
export async function issueAccessToken(
  prisma: Pick<PrismaClient, 'mcpAccessToken'>,
  { userId, kind, ttlMs, label }: IssueTokenInput,
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const token = generateRawToken();
  const expiresAt = new Date(Date.now() + ttlMs);
  const { id } = await prisma.mcpAccessToken.create({
    data: { userId, kind, label: label ?? null, tokenHash: hashToken(token), expiresAt },
    select: { id: true },
  });
  return { id, token, expiresAt };
}

export interface VerifiedToken {
  tokenId: string;
  userId: string;
  kind: TokenKind;
  label: string | null;
}

// Avoid a database write on every request: only refresh lastUsedAt once a minute.
const LAST_USED_RESOLUTION_MS = 60_000;

/** Returns the token's owner, or null if the token is unknown, expired or revoked. */
export async function verifyAccessToken(
  prisma: PrismaClient,
  rawToken: string,
): Promise<VerifiedToken | null> {
  if (!rawToken.startsWith(TOKEN_PREFIX) || rawToken.length > 200) return null;

  const record = await prisma.mcpAccessToken.findUnique({
    where: { tokenHash: hashToken(rawToken) },
  });
  const now = new Date();
  if (!record || record.revokedAt || record.expiresAt <= now) return null;

  if (!record.lastUsedAt || now.getTime() - record.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
    await prisma.mcpAccessToken.update({ where: { id: record.id }, data: { lastUsedAt: now } });
  }
  return { tokenId: record.id, userId: record.userId, kind: record.kind, label: record.label };
}
