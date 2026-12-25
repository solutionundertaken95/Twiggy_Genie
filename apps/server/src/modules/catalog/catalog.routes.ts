import { Router, type Request } from 'express';
import {
  dishSearchQuerySchema,
  menuQuerySchema,
  restaurantSearchQuerySchema,
} from '@twiggy/shared';
import type { PrismaClient } from '../../db/prisma.js';
import { notFound } from '../../lib/errors.js';
import { loadViewer, type Viewer } from '../profile/viewer.js';
import * as catalog from './catalog.service.js';

const RESTAURANT_ID = /^R\d{3}$/;
const DISH_ID = /^D\d{4}$/;

/**
 * Public catalogue routes. Anyone can browse; when the caller is signed in (cookie or
 * bearer), results are personalised: their city by default, ETAs to their address and
 * per-dish safety marks for their diet and allergens.
 */
export function catalogRouter(prisma: PrismaClient, config: catalog.CatalogConfig): Router {
  const router = Router();
  const viewerOf = (req: Request): Promise<Viewer | null> =>
    req.auth ? loadViewer(prisma, req.auth.userId) : Promise.resolve(null);

  const restaurantId = (raw: string | undefined) => {
    if (!raw || !RESTAURANT_ID.test(raw)) throw notFound('Restaurant not found');
    return raw;
  };

  router.get('/meta', async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300').json({ data: await catalog.getMeta(prisma) });
  });

  router.get('/restaurants', async (req, res) => {
    const query = restaurantSearchQuerySchema.parse(req.query);
    res.json({ data: await catalog.searchRestaurants(prisma, await viewerOf(req), query, config) });
  });

  router.get('/restaurants/:id', async (req, res) => {
    const data = await catalog.getRestaurant(
      prisma,
      await viewerOf(req),
      restaurantId(req.params.id),
      config,
    );
    res.json({ data });
  });

  router.get('/restaurants/:id/menu', async (req, res) => {
    const query = menuQuerySchema.parse(req.query);
    const data = await catalog.getMenu(
      prisma,
      await viewerOf(req),
      restaurantId(req.params.id),
      query,
      config,
    );
    res.json({ data });
  });

  router.get('/dishes', async (req, res) => {
    const query = dishSearchQuerySchema.parse(req.query);
    res.json({ data: await catalog.searchDishes(prisma, await viewerOf(req), query, config) });
  });

  router.get('/dishes/:id', async (req, res) => {
    const id = req.params.id;
    if (!id || !DISH_ID.test(id)) throw notFound('Dish not found');
    res.json({ data: await catalog.getDish(prisma, await viewerOf(req), id, config) });
  });

  return router;
}
