import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { placeOrder, previewOrder } from '../../modules/orders/checkout.service.js';
import * as orders from '../../modules/orders/orders.service.js';
import { allowOverBudgetInput, capToPaise, maxTotalInput, orderRefInput } from '../inputs.js';
import {
  cartOutput,
  describeCart,
  orderOutput,
  orderSummaryOutput,
  previewOutput,
  toCartOutput,
  toOrderOutput,
  toOrderSummaryOutput,
  toPreviewOutput,
  type OrderOutput,
} from '../output.js';
import { runTool, type ToolContext } from '../tool-kit.js';

const describeOrder = (o: OrderOutput) =>
  `Order ${o.code} from ${o.restaurant.name}: ${o.status.replaceAll('_', ' ').toLowerCase()}, ₹${o.total_rupees}, ` +
  `estimated delivery ${o.estimated_delivery_at}.${o.can_cancel ? ' It can still be cancelled.' : ''}`;

export function registerOrderTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'preview_order',
    {
      title: 'Preview the order',
      description:
        'Re-check the whole cart (safety, availability, budget) and return the final summary with a single-use confirmation_id (valid 5 minutes, tied to exactly this cart). Show the summary to the user and get their explicit approval before calling place_order.',
      inputSchema: z.object({
        max_total_rupees: maxTotalInput,
        allow_over_budget: allowOverBudgetInput,
      }),
      outputSchema: previewOutput,
      // Creates a confirmation record, so not read-only; changes nothing the user can see.
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (args) =>
      runTool(ctx, 'preview_order', args, async () => {
        const preview = await previewOrder(
          ctx.prisma,
          ctx.userId,
          {
            allowOverBudget: args.allow_over_budget ?? false,
            maxTotalPaise: capToPaise(args.max_total_rupees),
          },
          ctx.config,
        );
        const items = preview.items.map((i) => `${i.quantity} × ${i.name}`).join(', ');
        return {
          data: toPreviewOutput(preview),
          summary:
            `Preview: ${items} from ${preview.restaurant.name}. Total ₹${preview.totalRupees}, about ${preview.etaMinutes} min, ` +
            `to ${preview.deliveryAddress.label}. Needs the user's approval before place_order.` +
            (preview.requiresHighValueConfirmation
              ? ' Above ₹2,000: a second confirmation is required.'
              : ''),
        };
      }),
  );

  server.registerTool(
    'place_order',
    {
      title: 'Place the order',
      description:
        'Place the order shown by preview_order. Call it ONLY after the user explicitly approved that preview. The server checks that the cart, profile and total still match the preview and re-runs every safety rule. Orders above ₹2,000 need two steps: the first call fails with HIGH_VALUE_CONFIRMATION_REQUIRED; after the user confirms the amount again, call it with the same confirmation_id and confirm_high_value: true.',
      inputSchema: z.object({
        confirmation_id: z.string().min(1).max(200).describe('From preview_order'),
        confirm_high_value: z
          .boolean()
          .optional()
          .describe(
            'Only after the server asked (HIGH_VALUE_CONFIRMATION_REQUIRED) and the user confirmed the amount',
          ),
      }),
      outputSchema: z.object({ order: orderOutput }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (args) =>
      runTool(ctx, 'place_order', args, async () => {
        const order = toOrderOutput(
          await placeOrder(
            ctx.prisma,
            ctx.userId,
            {
              confirmationId: args.confirmation_id.trim(),
              confirmHighValue: args.confirm_high_value ?? false,
            },
            ctx.config,
          ),
        );
        return { data: { order }, summary: `Placed. ${describeOrder(order)}` };
      }),
  );

  server.registerTool(
    'track_order',
    {
      title: 'Track an order',
      description:
        "Status, timeline and ETA of an order. Without order_id it shows the user's most recent active order (or else their latest order).",
      inputSchema: z.object({ order_id: orderRefInput.optional() }),
      outputSchema: z.object({ order: orderOutput }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) =>
      runTool(ctx, 'track_order', args, async () => {
        const ref =
          args.order_id?.trim() || (await orders.defaultOrderId(ctx.prisma, ctx.userId, 'active'));
        const order = toOrderOutput(await orders.getOrder(ctx.prisma, ctx.userId, ref));
        return { data: { order }, summary: describeOrder(order) };
      }),
  );

  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel an order',
      description:
        'Cancel an order. Only possible while it is PLACED or ACCEPTED; once the kitchen is PREPARING it fails with ORDER_NOT_CANCELLABLE. Confirm with the user first.',
      inputSchema: z.object({
        order_id: orderRefInput,
        reason: z.string().max(200).optional(),
      }),
      outputSchema: z.object({ order: orderOutput }),
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    (args) =>
      runTool(ctx, 'cancel_order', args, async () => {
        const order = toOrderOutput(
          await orders.cancelOrder(
            ctx.prisma,
            ctx.userId,
            args.order_id.trim(),
            args.reason?.trim() || undefined,
          ),
        );
        return { data: { order }, summary: `Cancelled order ${order.code}.` };
      }),
  );

  server.registerTool(
    'get_order_history',
    {
      title: 'Order history',
      description: "The user's past orders, newest first.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(20).optional().describe('Default 10'),
      }),
      outputSchema: z.object({
        orders: z.array(orderSummaryOutput),
        total_orders: z.number().int(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) =>
      runTool(ctx, 'get_order_history', args, async () => {
        const page = await orders.listOrders(ctx.prisma, ctx.userId, 1, args.limit ?? 10);
        const data = {
          orders: page.items.map(toOrderSummaryOutput),
          total_orders: page.totalItems,
        };
        return {
          data,
          summary:
            data.total_orders === 0
              ? 'No orders yet.'
              : `${data.total_orders} order(s); latest: ${data.orders
                  .slice(0, 3)
                  .map((o) => `${o.code} (${o.restaurant_name}, ${o.status}, ₹${o.total_rupees})`)
                  .join(', ')}.`,
        };
      }),
  );

  server.registerTool(
    'reorder',
    {
      title: 'Reorder a past order',
      description:
        "Replace the cart with the dishes of a past order (default: the latest delivered one) at today's prices. Every dish is re-checked against the user's CURRENT diet, allergens and availability; dishes that fail are left out and listed in `skipped`. Nothing is ordered: call preview_order next.",
      inputSchema: z.object({
        order_id: orderRefInput.optional(),
        allow_over_budget: allowOverBudgetInput,
      }),
      outputSchema: z.object({
        cart: cartOutput,
        skipped: z.array(
          z.object({
            dish_id: z.string(),
            name: z.string(),
            code: z.string(),
            message: z.string(),
          }),
        ),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    (args) =>
      runTool(ctx, 'reorder', args, async () => {
        const ref =
          args.order_id?.trim() ||
          (await orders.defaultOrderId(ctx.prisma, ctx.userId, 'delivered'));
        const result = await orders.reorder(
          ctx.prisma,
          ctx.userId,
          ref,
          ctx.config,
          args.allow_over_budget ?? false,
        );
        const cart = toCartOutput(result.cart);
        const skipped = result.skipped.map((s) => ({
          dish_id: s.dishId,
          name: s.name,
          code: s.code,
          message: s.message,
        }));
        return {
          data: { cart, skipped },
          summary:
            describeCart(cart) +
            (skipped.length
              ? ` Left out: ${skipped.map((s) => `${s.name} (${s.message})`).join('; ')}.`
              : ''),
        };
      }),
  );
}
