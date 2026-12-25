import type { City } from '@twiggy/shared';
import type { PrismaClient } from '../src/db/prisma.js';
import type { Prisma } from '../src/generated/prisma/client.js';

/** Finds a real dataset dish matching the criteria, so tests never depend on hard-coded guesses. */
export async function findDish(
  prisma: PrismaClient,
  { city, open = true, ...where }: Prisma.DishWhereInput & { city?: City; open?: boolean },
): Promise<{ id: string; restaurantId: string; pricePaise: number; name: string }> {
  const dish = await prisma.dish.findFirst({
    where: { ...where, restaurant: { isOpen: open, ...(city ? { city } : {}) } },
    orderBy: { id: 'asc' },
    select: { id: true, restaurantId: true, pricePaise: true, name: true },
  });
  if (!dish) throw new Error(`No dish matches ${JSON.stringify(where)}`);
  return dish;
}

export const noAllergens = { allergens: { none: {} } } satisfies Prisma.DishWhereInput;
export const hasAllergen = (code: string) =>
  ({ allergens: { some: { allergenCode: code } } }) satisfies Prisma.DishWhereInput;
