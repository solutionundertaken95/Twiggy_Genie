import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import * as cart from '../../modules/cart/cart.service.js';
import {
  allowOverBudgetInput,
  capToPaise,
  dishIdInput,
  maxTotalInput,
  parseDatasetId,
  quantityInput,
} from '../inputs.js';
import { cartOutput, describeCart, toCartOutput } from '../output.js';
import { runTool, type ToolContext } from '../tool-kit.js';

/**
 * Cart tools. Every change goes through cart.service, which re-runs the safety rules
 * (diet, allergens, city, open, available, budget) inside a row-locked transaction,
 * exactly as for the REST API. Each tool answers with the fresh cart.
 */
export function registerCartTools(server: McpServer, ctx: ToolContext): void {
  const freshCart = async (maxTotalRupees?: number) => {
    const snapshot = toCartOutput(
      await cart.getCart(
        ctx.prisma,
        ctx.userId,
        ctx.config,
        new Date(),
        capToPaise(maxTotalRupees),
      ),
    );
    return { data: snapshot, summary: describeCart(snapshot) };
  };

  server.registerTool(
    'add_to_cart',
    {
      title: 'Add a dish to the cart',
      description:
        "Add a dish (e.g. D0001) to the user's cart. The server rejects dishes that break the user's diet or allergies (DIET_VIOLATION / ALLERGEN_VIOLATION), closed restaurants, other cities and over-budget totals (BUDGET_EXCEEDED). A cart holds one restaurant at a time: adding from another restaurant fails with CART_RESTAURANT_CONFLICT unless replace_existing_cart is true, which empties the cart first; set it only after the user agreed.",
      inputSchema: z.object({
        dish_id: dishIdInput,
        quantity: quantityInput.optional().describe('Default 1, at most 20 per dish'),
        replace_existing_cart: z
          .boolean()
          .optional()
          .describe('Empty a cart from another restaurant first. Only after the user agreed.'),
        max_total_rupees: maxTotalInput,
        allow_over_budget: allowOverBudgetInput,
      }),
      outputSchema: cartOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (args) =>
      runTool(ctx, 'add_to_cart', args, async () => {
        await cart.addItem(
          ctx.prisma,
          ctx.userId,
          {
            dishId: parseDatasetId(args.dish_id, 'dish'),
            quantity: args.quantity ?? 1,
            replaceCart: args.replace_existing_cart ?? false,
            allowOverBudget: args.allow_over_budget ?? false,
            maxTotalPaise: capToPaise(args.max_total_rupees),
          },
          ctx.config,
        );
        return freshCart(args.max_total_rupees);
      }),
  );

  server.registerTool(
    'view_cart',
    {
      title: 'View the cart',
      description:
        "Show the user's cart: items, total (₹, no fees or taxes), ETA, budget status and warnings (unsafe or unavailable items, closed restaurant, over budget).",
      inputSchema: z.object({ max_total_rupees: maxTotalInput }),
      outputSchema: cartOutput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => runTool(ctx, 'view_cart', args, () => freshCart(args.max_total_rupees)),
  );

  server.registerTool(
    'update_cart_item',
    {
      title: 'Change a cart quantity',
      description:
        'Set the quantity of a dish already in the cart. 0 removes it. Increasing re-checks safety and budget.',
      inputSchema: z.object({
        dish_id: dishIdInput,
        quantity: z.number().int().min(0).max(20),
        max_total_rupees: maxTotalInput,
        allow_over_budget: allowOverBudgetInput,
      }),
      outputSchema: cartOutput,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    (args) =>
      runTool(ctx, 'update_cart_item', args, async () => {
        await cart.updateItemQuantity(
          ctx.prisma,
          ctx.userId,
          parseDatasetId(args.dish_id, 'dish'),
          args.quantity,
          ctx.config,
          {
            allowOverBudget: args.allow_over_budget ?? false,
            maxTotalPaise: capToPaise(args.max_total_rupees),
          },
        );
        return freshCart(args.max_total_rupees);
      }),
  );

  server.registerTool(
    'remove_from_cart',
    {
      title: 'Remove a dish from the cart',
      description: 'Remove one dish (all of its quantity) from the cart.',
      inputSchema: z.object({ dish_id: dishIdInput }),
      outputSchema: cartOutput,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    (args) =>
      runTool(ctx, 'remove_from_cart', args, async () => {
        await cart.removeItem(ctx.prisma, ctx.userId, parseDatasetId(args.dish_id, 'dish'));
        return freshCart();
      }),
  );

  server.registerTool(
    'replace_cart_item',
    {
      title: 'Swap a dish in the cart',
      description:
        'Atomically swap a dish in the cart for another dish from the SAME restaurant (e.g. a milder or cheaper variant). The new dish gets the same safety checks as add_to_cart; if any check fails, the cart is left unchanged.',
      inputSchema: z.object({
        old_dish_id: dishIdInput,
        new_dish_id: dishIdInput,
        quantity: quantityInput.optional().describe('Default: keep the old quantity'),
        max_total_rupees: maxTotalInput,
        allow_over_budget: allowOverBudgetInput,
      }),
      outputSchema: cartOutput,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    (args) =>
      runTool(ctx, 'replace_cart_item', args, async () => {
        await cart.replaceItem(
          ctx.prisma,
          ctx.userId,
          parseDatasetId(args.old_dish_id, 'dish'),
          parseDatasetId(args.new_dish_id, 'dish'),
          args.quantity,
          ctx.config,
          {
            allowOverBudget: args.allow_over_budget ?? false,
            maxTotalPaise: capToPaise(args.max_total_rupees),
          },
        );
        return freshCart(args.max_total_rupees);
      }),
  );

  server.registerTool(
    'clear_cart',
    {
      title: 'Empty the cart',
      description: 'Remove every item from the cart.',
      inputSchema: z.object({}),
      outputSchema: cartOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) =>
      runTool(ctx, 'clear_cart', args, async () => {
        await cart.clearCart(ctx.prisma, ctx.userId);
        return freshCart();
      }),
  );
}
