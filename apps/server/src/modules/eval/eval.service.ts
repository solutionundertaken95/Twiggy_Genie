import { randomUUID } from 'node:crypto';
import { rupeesToPaise, type EvalTokenRequest } from '@twiggy/shared';
import { issueAccessToken } from '../../auth/access-tokens.js';
import type { PrismaClient } from '../../db/prisma.js';

/**
 * Creates a brand-new, isolated evaluation user with the given profile and returns a
 * bearer token for it. Everything happens in one transaction: either the user, profile,
 * allergens and token all exist, or none do.
 *
 * Evaluation users have no password (no Account row), so they can never log into the
 * web app; the token is their only credential and it expires.
 */
export async function createEvaluationUser(
  prisma: PrismaClient,
  input: EvalTokenRequest,
  tokenTtlHours: number,
): Promise<{ token: string; userId: string }> {
  const userId = randomUUID();

  return prisma.$transaction(async (tx) => {
    await tx.user.create({
      data: {
        id: userId,
        name: 'Evaluation user',
        // `.invalid` is a reserved TLD (RFC 2606): this address can never receive mail.
        email: `eval-${userId}@eval.twiggy.invalid`,
        profile: {
          create: {
            city: input.city,
            diet: input.diet,
            budgetPaise: input.budget == null ? null : rupeesToPaise(input.budget),
            isEvalAccount: true,
            onboardedAt: new Date(),
          },
        },
        allergens: { create: input.allergens.map((allergenCode) => ({ allergenCode })) },
      },
    });
    const { token } = await issueAccessToken(tx, {
      userId,
      kind: 'EVAL',
      ttlMs: tokenTtlHours * 60 * 60 * 1000,
      label: 'Evaluation token',
    });
    return { token, userId };
  });
}
