import { Router } from 'express';
import { z } from 'zod';
import {
  cancelOrderSchema,
  checkoutPreviewSchema,
  orderListQuerySchema,
  placeOrderSchema,
} from '@twiggy/shared';
import { currentUserId } from '../../auth/identity.js';
import type { PrismaClient } from '../../db/prisma.js';
import { placeOrder, previewOrder, type CheckoutConfig } from './checkout.service.js';
import * as orders from './orders.service.js';

const reorderSchema = z.object({ allowOverBudget: z.boolean().default(false) }).strict();

/** /api/checkout — preview a cart and get a single-use confirmation id. */
export function checkoutRouter(prisma: PrismaClient, config: CheckoutConfig): Router {
  const router = Router();
  router.post('/preview', async (req, res) => {
    const input = checkoutPreviewSchema.parse(req.body ?? {});
    res.json({ data: await previewOrder(prisma, currentUserId(req), input, config) });
  });
  return router;
}

/** /api/orders — place (with a confirmation id), list, view, cancel and reorder. */
export function ordersRouter(prisma: PrismaClient, config: CheckoutConfig): Router {
  const router = Router();

  router.post('/', async (req, res) => {
    const input = placeOrderSchema.parse(req.body ?? {});
    res.status(201).json({ data: await placeOrder(prisma, currentUserId(req), input, config) });
  });

  router.get('/', async (req, res) => {
    const { page, pageSize } = orderListQuerySchema.parse(req.query);
    res.json({ data: await orders.listOrders(prisma, currentUserId(req), page, pageSize) });
  });

  router.get('/:ref', async (req, res) => {
    res.json({ data: await orders.getOrder(prisma, currentUserId(req), req.params.ref) });
  });

  router.post('/:ref/cancel', async (req, res) => {
    const { reason } = cancelOrderSchema.parse(req.body ?? {});
    res.json({
      data: await orders.cancelOrder(prisma, currentUserId(req), req.params.ref, reason),
    });
  });

  router.post('/:ref/reorder', async (req, res) => {
    const { allowOverBudget } = reorderSchema.parse(req.body ?? {});
    res.json({
      data: await orders.reorder(
        prisma,
        currentUserId(req),
        req.params.ref,
        config,
        allowOverBudget,
      ),
    });
  });

  return router;
}
