import { createMCPClient, type MCPClient } from '@ai-sdk/mcp';
import type { Logger } from 'pino';
import { hashToken, issueAccessToken } from '../auth/access-tokens.js';
import type { PrismaClient } from '../db/prisma.js';

/** Long enough for one chat turn (the model's whole tool loop), short enough to be harmless. */
const GENIE_TOKEN_TTL_MS = 15 * 60_000;

export interface GenieMcpConnection {
  client: MCPClient;
  close(): Promise<void>;
}

/**
 * Connects Genie to OUR OWN /mcp endpoint over real HTTP, exactly like an external client:
 * a fresh GENIE bearer token for this user and conversation, revoked when the turn ends.
 * Genie therefore gets the same auth, validation and safety checks as everyone else,
 * and has no shortcut into the services or the database.
 */
export async function connectGenieMcp(options: {
  prisma: PrismaClient;
  logger: Logger;
  url: string;
  userId: string;
  conversationId: string;
}): Promise<GenieMcpConnection> {
  const { prisma, logger, url, userId, conversationId } = options;
  const { token } = await issueAccessToken(prisma, {
    userId,
    kind: 'GENIE',
    ttlMs: GENIE_TOKEN_TTL_MS,
    label: `conversation:${conversationId}`,
  });

  const connect = () =>
    createMCPClient({
      transport: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } },
      clientName: 'twiggy-genie',
      // Our server speaks the standard initialize handshake; skip the newer discovery probe.
      protocolVersionDiscovery: false,
      onUncaughtError: (error) => logger.warn({ err: error }, 'Genie MCP client error'),
    });

  let client: MCPClient;
  try {
    client = await connect();
  } catch (error) {
    // One retry for a transient connection failure, then let the caller tell the user.
    logger.warn({ err: error }, 'Genie MCP connection failed, retrying once');
    client = await connect();
  }

  return {
    client,
    async close() {
      await client.close().catch(() => undefined);
      await prisma.mcpAccessToken
        .update({ where: { tokenHash: hashToken(token) }, data: { revokedAt: new Date() } })
        .catch((error: unknown) => logger.warn({ err: error }, 'Could not revoke Genie token'));
    },
  };
}
