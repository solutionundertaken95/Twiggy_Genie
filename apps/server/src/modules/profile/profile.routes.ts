import { Router } from 'express';
import { z } from 'zod';
import { createAddressSchema, updateAddressSchema, updateProfileSchema } from '@twiggy/shared';
import { currentUserId } from '../../auth/identity.js';
import type { PrismaClient } from '../../db/prisma.js';
import { notFound } from '../../lib/errors.js';
import { getPreferenceInsights } from './insights.service.js';
import * as profileService from './profile.service.js';

const addressIdSchema = z.uuid();

/** Routes under /api/me. Mounted behind `authenticate` + `requireAuth`. */
export function profileRouter(prisma: PrismaClient): Router {
  const router = Router();

  const addressId = (raw: string | undefined) => {
    const parsed = addressIdSchema.safeParse(raw);
    if (!parsed.success) throw notFound('Address not found');
    return parsed.data;
  };

  router.get('/profile', async (req, res) => {
    res.json({ data: await profileService.getProfile(prisma, currentUserId(req)) });
  });

  router.patch('/profile', async (req, res) => {
    const input = updateProfileSchema.parse(req.body ?? {});
    res.json({ data: await profileService.updateProfile(prisma, currentUserId(req), input) });
  });

  // Preference memory: what the user orders most, learned from their order history.
  router.get('/insights', async (req, res) => {
    res.json({ data: await getPreferenceInsights(prisma, currentUserId(req)) });
  });

  router.get('/addresses', async (req, res) => {
    res.json({ data: await profileService.listAddresses(prisma, currentUserId(req)) });
  });

  router.post('/addresses', async (req, res) => {
    const input = createAddressSchema.parse(req.body ?? {});
    res
      .status(201)
      .json({ data: await profileService.createAddress(prisma, currentUserId(req), input) });
  });

  router.patch('/addresses/:id', async (req, res) => {
    const input = updateAddressSchema.parse(req.body ?? {});
    const data = await profileService.updateAddress(
      prisma,
      currentUserId(req),
      addressId(req.params.id),
      input,
    );
    res.json({ data });
  });

  router.delete('/addresses/:id', async (req, res) => {
    await profileService.deleteAddress(prisma, currentUserId(req), addressId(req.params.id));
    res.status(204).end();
  });

  return router;
}
