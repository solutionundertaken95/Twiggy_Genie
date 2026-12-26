import { Router } from 'express';
import {
  addCartItemSchema,
  dishIdSchema,
  replaceCartItemSchema,
  updateCartItemSchema,
} from '@twiggy/shared';
import { currentUserId } from '../../auth/identity.js';
import type { PrismaClient } from '../../db/prisma.js';
import { AppError } from '../../lib/errors.js';
import type { CatalogConfig } from '../catalog/catalog.service.js';
import * as cart from './cart.service.js';

/** /api/cart — every mutation responds with the full, freshly computed cart. */
export function cartRouter(prisma: PrismaClient, config: CatalogConfig): Router {
  const router = Router();
  const dishIdParam = (raw: string | undefined) => {
    const parsed = dishIdSchema.safeParse(raw);
    if (!parsed.success)
      throw new AppError(404, 'CART_ITEM_NOT_FOUND', 'That dish is not in your cart');
    return parsed.data;
  };

  router.get('/', async (req, res) => {
    res.json({ data: await cart.getCart(prisma, currentUserId(req), config) });
  });

  router.delete('/', async (req, res) => {
    const userId = currentUserId(req);
    await cart.clearCart(prisma, userId);
    res.json({ data: await cart.getCart(prisma, userId, config) });
  });

  router.post('/items', async (req, res) => {
    const userId = currentUserId(req);
    await cart.addItem(prisma, userId, addCartItemSchema.parse(req.body ?? {}), config);
    res.status(201).json({ data: await cart.getCart(prisma, userId, config) });
  });

  router.patch('/items/:dishId', async (req, res) => {
    const userId = currentUserId(req);
    const { quantity, allowOverBudget } = updateCartItemSchema.parse(req.body ?? {});
    await cart.updateItemQuantity(
      prisma,
      userId,
      dishIdParam(req.params.dishId),
      quantity,
      config,
      { allowOverBudget },
    );
    res.json({ data: await cart.getCart(prisma, userId, config) });
  });

  router.delete('/items/:dishId', async (req, res) => {
    const userId = currentUserId(req);
    await cart.removeItem(prisma, userId, dishIdParam(req.params.dishId));
    res.json({ data: await cart.getCart(prisma, userId, config) });
  });

  router.post('/items/:dishId/replace', async (req, res) => {
    const userId = currentUserId(req);
    const { newDishId, quantity, allowOverBudget } = replaceCartItemSchema.parse(req.body ?? {});
    await cart.replaceItem(
      prisma,
      userId,
      dishIdParam(req.params.dishId),
      newDishId,
      quantity,
      config,
      { allowOverBudget },
    );
    res.json({ data: await cart.getCart(prisma, userId, config) });
  });

  return router;
}
