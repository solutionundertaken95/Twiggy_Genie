import type { IncomingMessage } from 'node:http';
import { Router, type RequestHandler } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Logger } from 'pino';
import { verifyAccessToken, type VerifiedToken } from '../auth/access-tokens.js';
import type { PrismaClient } from '../db/prisma.js';
import { unauthenticated } from '../lib/errors.js';
import type { CheckoutConfig } from '../modules/orders/checkout.service.js';
import { createMcpServer } from './server.js';

export interface McpRouteDependencies {
  prisma: PrismaClient;
  config: CheckoutConfig;
  logger: Logger;
}

/**
 * /mcp only accepts our bearer tokens (never the web session cookie): MCP clients are
 * programs, and a cookie would let any page the user visits drive their cart.
 */
const GENIE_LABEL = /^conversation:([0-9a-f-]{36})$/;

/**
 * Genie's short-lived tokens are issued for one conversation and carry its id in their label
 * (written by our own code, never by a client), so its tool calls can be logged against it.
 */
function genieConversationId(token: VerifiedToken): string | null {
  if (token.kind !== 'GENIE' || !token.label) return null;
  return GENIE_LABEL.exec(token.label)?.[1] ?? null;
}

function requireBearer(prisma: PrismaClient): RequestHandler {
  return async (req, res, next) => {
    const match = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
    const verified = match ? await verifyAccessToken(prisma, match[1]!) : null;
    if (!verified) {
      res.set('WWW-Authenticate', 'Bearer realm="twiggy-mcp"');
      throw unauthenticated(
        match
          ? 'The access token is invalid, expired or revoked'
          : 'Send Authorization: Bearer <token> (get one from POST /api/eval/token)',
      );
    }
    req.auth = { userId: verified.userId, method: 'bearer', tokenKind: verified.kind };
    res.locals.genieConversationId = genieConversationId(verified);
    next();
  };
}

/**
 * Streamable HTTP endpoint in STATELESS mode: every POST gets its own McpServer + transport,
 * bound to the caller's user, and both are discarded when the response ends.
 * - No in-memory sessions, so it works behind any load balancer and survives restarts.
 * - The user can never change mid-session, because there is no session.
 * - JSON responses (no SSE stream): each tool call is a single request → single answer.
 * GET (server-initiated stream) and DELETE (end session) have no meaning without sessions.
 */
export function mcpRouter({ prisma, config, logger }: McpRouteDependencies): Router {
  const router = Router();
  router.use(requireBearer(prisma));

  router.post('/', async (req, res) => {
    const auth = req.auth!;
    const server = createMcpServer({
      prisma,
      config,
      logger,
      userId: auth.userId,
      source: auth.tokenKind === 'GENIE' ? 'GENIE' : 'EXTERNAL_MCP',
      conversationId: (res.locals.genieConversationId as string | null | undefined) ?? null,
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      // Passed as a plain IncomingMessage: our `req.auth` is not the SDK's OAuth AuthInfo, and
      // tools don't need it anyway (the user is already bound into the server above).
      await transport.handleRequest(req as IncomingMessage, res, req.body);
    } catch (error) {
      req.log.error({ err: error }, 'MCP request failed');
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null,
        });
      }
    }
  });

  const methodNotAllowed: RequestHandler = (_req, res) => {
    res
      .status(405)
      .set('Allow', 'POST')
      .json({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Method not allowed: this MCP server is stateless, use POST',
        },
        id: null,
      });
  };
  router.get('/', methodNotAllowed);
  router.delete('/', methodNotAllowed);

  return router;
}
