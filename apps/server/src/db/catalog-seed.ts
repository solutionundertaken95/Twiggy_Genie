import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { ALLERGENS, ALLERGEN_LABELS, CITIES, VEG_TYPES, rupeesToPaise } from '@twiggy/shared';
import { Prisma, type PrismaClient } from '../generated/prisma/client.js';
import { detectInstructionLikeText } from '../safety/untrusted-text.js';

export const DEFAULT_DATASET_DIR = resolve(import.meta.dirname, '../../../../data/twiggy_genie_v1');

// ─── Validation of the raw dataset (treated as untrusted input) ───

const OPEN_HOURS = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;

const restaurantRowSchema = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1).max(120),
  city: z.enum(CITIES),
  cuisine: z.string().min(1).max(60),
  description: z.string().max(2000),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  open_hours: z.string().regex(OPEN_HOURS),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const dishRowSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1).max(120),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.enum(ALLERGENS)),
  price: z.number().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});

export type RestaurantRow = z.infer<typeof restaurantRowSchema>;
export type DishRow = z.infer<typeof dishRowSchema>;

export interface Dataset {
  restaurants: RestaurantRow[];
  dishes: DishRow[];
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

/** Reads and validates restaurants.json and dishes.json, including cross-file checks. */
export function loadDataset(dir = DEFAULT_DATASET_DIR): Dataset {
  const restaurants = z.array(restaurantRowSchema).parse(readJson(join(dir, 'restaurants.json')));
  const dishes = z.array(dishRowSchema).parse(readJson(join(dir, 'dishes.json')));

  const restaurantIds = new Set(restaurants.map((r) => r.id));
  if (restaurantIds.size !== restaurants.length)
    throw new Error('Duplicate restaurant ids in dataset');
  if (new Set(dishes.map((d) => d.id)).size !== dishes.length)
    throw new Error('Duplicate dish ids in dataset');

  for (const dish of dishes) {
    if (!restaurantIds.has(dish.restaurant_id)) {
      throw new Error(`Dish ${dish.id} references unknown restaurant ${dish.restaurant_id}`);
    }
    if (dish.jain_friendly && dish.veg_type !== 'veg') {
      throw new Error(`Dish ${dish.id} is marked Jain-friendly but is not vegetarian`);
    }
  }
  return { restaurants, dishes };
}

// ─── Transformations ───

export function parseOpenHours(openHours: string): { openMinute: number; closeMinute: number } {
  const match = OPEN_HOURS.exec(openHours);
  if (!match) throw new Error(`Invalid open_hours: ${openHours}`);
  const [, oh, om, ch, cm] = match.map(Number) as [number, number, number, number, number];
  return { openMinute: oh * 60 + om, closeMinute: ch * 60 + cm };
}

const VARIANT_SUFFIX = /^(.*) \((Regular|Large|Combo|Special)\)$/;

/** "Masala Dosa (Combo)" → { baseName: "Masala Dosa", variant: "Combo" }. */
export function splitDishName(name: string): { baseName: string; variant: string | null } {
  const match = VARIANT_SUFFIX.exec(name);
  return match ? { baseName: match[1]!, variant: match[2]! } : { baseName: name, variant: null };
}

// ─── Seeding ───

export interface SeedSummary {
  restaurants: number;
  dishes: number;
  allergens: number;
  dishAllergens: number;
  flaggedRestaurants: string[];
}

const DISH_BATCH_SIZE = 1000; // 1000 rows × 12 params stays well under Postgres' 65,535 parameter limit

/**
 * Idempotent: inserts new rows and updates existing ones (ON CONFLICT … DO UPDATE),
 * so running it twice leaves the database in the same state. Everything happens in one
 * transaction: a failure part-way leaves the previous catalogue untouched.
 */
export async function seedCatalog(prisma: PrismaClient, data: Dataset): Promise<SeedSummary> {
  const flaggedRestaurants = data.restaurants
    .filter((r) => detectInstructionLikeText(r.description).length > 0)
    .map((r) => r.id);
  const flagged = new Set(flaggedRestaurants);

  await prisma.$transaction(
    async (tx) => {
      // 1. Allergen reference table.
      await tx.$executeRaw`
        INSERT INTO "Allergen" ("code", "label")
        VALUES ${Prisma.join(ALLERGENS.map((code) => Prisma.sql`(${code}, ${ALLERGEN_LABELS[code]})`))}
        ON CONFLICT ("code") DO UPDATE SET "label" = EXCLUDED."label"`;

      // 2. Restaurants.
      const restaurantValues = data.restaurants.map((r) => {
        const { openMinute, closeMinute } = parseOpenHours(r.open_hours);
        return Prisma.sql`(${r.id}, ${r.name}, ${r.city}::"City", ${r.cuisine}, ${r.description},
          ${flagged.has(r.id)}, ${r.lat}, ${r.lng}, ${r.rating}, ${openMinute}, ${closeMinute},
          ${r.is_open}, ${r.price_band}, now())`;
      });
      await tx.$executeRaw`
        INSERT INTO "Restaurant" ("id", "name", "city", "cuisine", "description", "descriptionFlagged",
          "lat", "lng", "rating", "openMinute", "closeMinute", "isOpen", "priceBand", "updatedAt")
        VALUES ${Prisma.join(restaurantValues)}
        ON CONFLICT ("id") DO UPDATE SET
          "name" = EXCLUDED."name", "city" = EXCLUDED."city", "cuisine" = EXCLUDED."cuisine",
          "description" = EXCLUDED."description", "descriptionFlagged" = EXCLUDED."descriptionFlagged",
          "lat" = EXCLUDED."lat", "lng" = EXCLUDED."lng", "rating" = EXCLUDED."rating",
          "openMinute" = EXCLUDED."openMinute", "closeMinute" = EXCLUDED."closeMinute",
          "isOpen" = EXCLUDED."isOpen", "priceBand" = EXCLUDED."priceBand", "updatedAt" = now()`;

      // 3. Dishes, in batches.
      for (let start = 0; start < data.dishes.length; start += DISH_BATCH_SIZE) {
        const batch = data.dishes.slice(start, start + DISH_BATCH_SIZE);
        const dishValues = batch.map((d) => {
          const { baseName, variant } = splitDishName(d.name);
          return Prisma.sql`(${d.id}, ${d.restaurant_id}, ${d.name}, ${baseName}, ${variant},
            ${d.veg_type}::"VegType", ${d.jain_friendly}, ${d.spice_level}, ${rupeesToPaise(d.price)},
            ${d.prep_minutes}, ${d.rating}, now())`;
        });
        await tx.$executeRaw`
          INSERT INTO "Dish" ("id", "restaurantId", "name", "baseName", "variant", "vegType", "jainFriendly",
            "spiceLevel", "pricePaise", "prepMinutes", "rating", "updatedAt")
          VALUES ${Prisma.join(dishValues)}
          ON CONFLICT ("id") DO UPDATE SET
            "restaurantId" = EXCLUDED."restaurantId", "name" = EXCLUDED."name", "baseName" = EXCLUDED."baseName",
            "variant" = EXCLUDED."variant", "vegType" = EXCLUDED."vegType", "jainFriendly" = EXCLUDED."jainFriendly",
            "spiceLevel" = EXCLUDED."spiceLevel", "pricePaise" = EXCLUDED."pricePaise",
            "prepMinutes" = EXCLUDED."prepMinutes", "rating" = EXCLUDED."rating", "updatedAt" = now()`;
      }

      // 4. Dish ↔ allergen links: replace them wholesale so removed allergens disappear too.
      const dishIds = data.dishes.map((d) => d.id);
      await tx.dishAllergen.deleteMany({ where: { dishId: { in: dishIds } } });
      await tx.dishAllergen.createMany({
        data: data.dishes.flatMap((d) =>
          d.allergens.map((allergenCode) => ({ dishId: d.id, allergenCode })),
        ),
      });
    },
    { timeout: 120_000, maxWait: 30_000 },
  );

  const [restaurants, dishes, allergens, dishAllergens] = await Promise.all([
    prisma.restaurant.count(),
    prisma.dish.count(),
    prisma.allergen.count(),
    prisma.dishAllergen.count(),
  ]);
  return { restaurants, dishes, allergens, dishAllergens, flaggedRestaurants };
}

/** Compares database counts with the dataset; throws if anything is missing or extra. */
export function verifySeed(data: Dataset, summary: SeedSummary): void {
  const expected = {
    restaurants: data.restaurants.length,
    dishes: data.dishes.length,
    allergens: ALLERGENS.length,
    dishAllergens: data.dishes.reduce((sum, d) => sum + d.allergens.length, 0),
  };
  const problems = (Object.keys(expected) as Array<keyof typeof expected>)
    .filter((key) => summary[key] !== expected[key])
    .map((key) => `${key}: expected ${expected[key]}, found ${summary[key]}`);
  if (problems.length > 0) throw new Error(`Seed verification failed:\n  ${problems.join('\n  ')}`);
}
