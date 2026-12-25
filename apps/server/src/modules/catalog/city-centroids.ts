import type { City } from '@twiggy/shared';
import type { PrismaClient } from '../../db/prisma.js';

export interface Coordinates {
  lat: number;
  lng: number;
}

/**
 * The "centre" of each city = the average position of its restaurants in the dataset.
 * Used as the delivery location when a user has no exact coordinates (always the case
 * for evaluation users, who only supply a city). Deterministic and documented.
 * The catalogue never changes at runtime, so the result is cached per Prisma client.
 */
const cache = new WeakMap<PrismaClient, Promise<Map<City, Coordinates>>>();

export function getCityCentroids(prisma: PrismaClient): Promise<Map<City, Coordinates>> {
  let pending = cache.get(prisma);
  if (!pending) {
    pending = prisma.restaurant
      .groupBy({ by: ['city'], _avg: { lat: true, lng: true } })
      .then(
        (rows) =>
          new Map(
            rows.map((row) => [row.city, { lat: row._avg.lat ?? 0, lng: row._avg.lng ?? 0 }]),
          ),
      );
    pending.catch(() => cache.delete(prisma)); // don't cache failures
    cache.set(prisma, pending);
  }
  return pending;
}

/** Addresses with coordinates must be plausibly inside the chosen city. */
export const MAX_DISTANCE_FROM_CITY_CENTRE_KM = 35;
