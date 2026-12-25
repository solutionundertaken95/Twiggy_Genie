import type { Allergen, City } from '@twiggy/shared';
import type { PrismaClient } from '../../db/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Diner } from '../../safety/dish-policy.js';
import type { Coordinates } from '../catalog/city-centroids.js';

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Everything the commerce services need to know about the caller, loaded once per request
 * from the database (never from request input). `diner` is null until onboarding is done.
 */
export interface Viewer {
  userId: string;
  diner: Diner | null;
  city: City | null;
  budgetPaise: number | null;
  profileVersion: number | null;
  /** Exact coordinates of the default address, when it has them and is in `city`. */
  exactLocation: Coordinates | null;
}

export async function loadViewer(db: Db, userId: string): Promise<Viewer> {
  const [profile, allergens, defaultAddress] = await Promise.all([
    db.userProfile.findUnique({ where: { userId } }),
    db.userAllergen.findMany({ where: { userId }, select: { allergenCode: true } }),
    db.address.findFirst({ where: { userId, isDefault: true } }),
  ]);

  const exactLocation =
    defaultAddress &&
    defaultAddress.lat != null &&
    defaultAddress.lng != null &&
    defaultAddress.city === profile?.city
      ? { lat: defaultAddress.lat, lng: defaultAddress.lng }
      : null;

  return {
    userId,
    diner: profile
      ? { diet: profile.diet, allergens: allergens.map((a) => a.allergenCode as Allergen) }
      : null,
    city: profile?.city ?? null,
    budgetPaise: profile?.budgetPaise ?? null,
    profileVersion: profile?.profileVersion ?? null,
    exactLocation,
  };
}
