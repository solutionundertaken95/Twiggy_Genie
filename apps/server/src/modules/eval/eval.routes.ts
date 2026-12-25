import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { evalTokenRequestSchema } from '@twiggy/shared';
import type { AppConfig } from '../../config/env.js';
import type { PrismaClient } from '../../db/prisma.js';
import { AppError } from '../../lib/errors.js';
import { createEvaluationUser } from './eval.service.js';

/**
 * POST /api/eval/token — part of the official evaluation contract.
 * Request:  { "diet": "veg", "allergens": ["peanuts"], "city": "Bangalore", "budget": 500 }
 * Response: { "token": "tg_…" }   (bare object, deliberately NOT wrapped in { data })
 */
export function evalRouter(prisma: PrismaClient, config: AppConfig): Router {
  const router = Router();

  const limiter = rateLimit({
    windowMs: 60_000,
    limit: config.EVAL_TOKEN_RATE_LIMIT_PER_MINUTE,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(
        new AppError(
          429,
          'RATE_LIMITED',
          'Too many evaluation tokens requested. Try again in a minute.',
        ),
      ),
  });

  router.post('/token', limiter, async (req, res) => {
    const input = evalTokenRequestSchema.parse(req.body ?? {});
    const { token, userId } = await createEvaluationUser(
      prisma,
      input,
      config.EVAL_TOKEN_TTL_HOURS,
    );
    req.log.info({ userId, city: input.city, diet: input.diet }, 'Evaluation user created');
    res.status(200).set('Cache-Control', 'no-store').json({ token });
  });

  return router;
}
