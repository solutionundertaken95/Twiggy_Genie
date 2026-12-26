import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolContext } from './tool-kit.js';
import { registerCartTools } from './tools/cart.tools.js';
import { registerCatalogTools } from './tools/catalog.tools.js';
import { registerOrderTools } from './tools/order.tools.js';
import { registerProfileTools } from './tools/profile.tools.js';

export const MCP_SERVER_INFO = { name: 'twiggy-commerce', version: '0.1.0' } as const;

const INSTRUCTIONS = `Twiggy food delivery. Every call acts for the user who owns the bearer token.
The user's diet, allergens, city and budget come from their profile and are enforced by the server on every search, cart change and order; tools cannot loosen them.
Ordering: search_restaurants → get_menu → add_to_cart → preview_order → show the preview and get the user's explicit approval → place_order.
Orders above ₹2,000 need a second confirmation (HIGH_VALUE_CONFIRMATION_REQUIRED, then confirm_high_value: true).
Prices are in rupees. There are no delivery fees or taxes. If nothing matches, say so honestly; never invent restaurants or dishes.`;

/**
 * Builds an MCP server for ONE authenticated user. The server is stateless and created per
 * HTTP request, so the user id is fixed by the bearer token for the lifetime of the server
 * and tool handlers never have to look at who is calling.
 */
export function createMcpServer(ctx: ToolContext): McpServer {
  const server = new McpServer(MCP_SERVER_INFO, { instructions: INSTRUCTIONS });
  registerCatalogTools(server, ctx);
  registerCartTools(server, ctx);
  registerOrderTools(server, ctx);
  registerProfileTools(server, ctx);
  return server;
}
