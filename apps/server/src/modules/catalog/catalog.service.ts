import {
  ALLERGEN_LABELS,
  ALLERGENS,
  CITIES,
  DIETS,
  SPICE_PRESETS,
  paiseToRupees,
  type Allergen,
  type CatalogMetaDto,
  type City,
  type DishDto,
  type DishSearchQuery,
  type DishWithRestaurantDto,
  type MenuDto,
  type MenuQuery,
  type Page,
  type RestaurantDetailDto,
  type RestaurantSearchQuery,
  type RestaurantSummaryDto,
} from '@twiggy/shared';
import type { AppConfig } from '../../config/env.js';
import type { PrismaClient } from '../../db/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { notFound } from '../../lib/errors.js';
import { haversineKm } from '../../lib/geo.js';
import { formatMinuteOfDay } from '../../lib/time.js';
import { orderAcceptance } from '../../safety/availability.js';
import { assessDish } from '../../safety/dish-policy.js';
import type { Viewer } from '../profile/viewer.js';
import { getCityCentroids, type Coordinates } from './city-centroids.js';
import { roundKm, travelMinutes } from './eta.js';

export type CatalogConfig = Pick<AppConfig, 'DELIVERY_SPEED_KMPH' | 'ENFORCE_OPENING_HOURS'>;

const restaurantWithDishes = {
  dishes: { include: { allergens: { select: { allergenCode: true } } } },
} satisfies Prisma.RestaurantInclude;
type RestaurantRecord = Prisma.RestaurantGetPayload<{ include: typeof restaurantWithDishes }>;
type DishRecord = RestaurantRecord['dishes'][number];

/** Per-restaurant facts computed once: distance, travel time, order acceptance. */
interface RestaurantContext {
  distanceKm: number;
  travelMinutes: number;
  acceptingOrders: boolean;
}

// ─────────────── Context helpers ───────────────

/** Where we deliver to: exact address coordinates, else the city centre (documented fallback). */
function deliveryPoint(
  viewer: Viewer | null,
  city: City,
  centroids: Map<City, Coordinates>,
): Coordinates {
  if (viewer?.exactLocation && viewer.city === city) return viewer.exactLocation;
  const centre = centroids.get(city);
  if (!centre) throw new Error(`No centroid for ${city}`);
  return centre;
}

function restaurantContext(
  restaurant: RestaurantRecord,
  viewer: Viewer | null,
  centroids: Map<City, Coordinates>,
  config: CatalogConfig,
  now: Date,
): RestaurantContext {
  const distanceKm = haversineKm(restaurant, deliveryPoint(viewer, restaurant.city, centroids));
  return {
    distanceKm,
    travelMinutes: travelMinutes(distanceKm, config.DELIVERY_SPEED_KMPH),
    acceptingOrders: orderAcceptance(restaurant, now, config.ENFORCE_OPENING_HOURS).accepting,
  };
}

export function toDishDto(dish: DishRecord, viewer: Viewer | null, travel: number): DishDto {
  const allergens = dish.allergens.map((a) => a.allergenCode as Allergen).sort();
  return {
    id: dish.id,
    restaurantId: dish.restaurantId,
    name: dish.name,
    baseName: dish.baseName,
    variant: dish.variant,
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
    spiceLevel: dish.spiceLevel,
    allergens,
    priceRupees: paiseToRupees(dish.pricePaise),
    prepMinutes: dish.prepMinutes,
    etaMinutes: dish.prepMinutes + travel,
    rating: dish.rating,
    isAvailable: dish.isAvailable,
    safety: viewer?.diner ? assessDish(viewer.diner, { ...dish, allergens }) : null,
  };
}

// ─────────────── Dish filtering (shared by search, menus and dish search) ───────────────

interface DishFilter {
  q?: string;
  maxPrice?: number;
  minSpice?: number;
  maxSpice?: number;
  spice?: keyof typeof SPICE_PRESETS;
  vegType?: DishDto['vegType'];
  excludeAllergens?: Allergen[];
  safeOnly?: boolean;
  maxEta?: number;
}

const normalise = (text: string) => text.toLowerCase();

function makeDishPredicate(
  filter: DishFilter,
  viewer: Viewer | null,
  queryMatchesRestaurant: boolean,
) {
  const preset = filter.spice ? SPICE_PRESETS[filter.spice] : undefined;
  const minSpice = filter.minSpice ?? preset?.min;
  const maxSpice = filter.maxSpice ?? preset?.max;
  // Signed-in users only see dishes they can safely eat unless they explicitly ask otherwise.
  const safeOnly = filter.safeOnly ?? Boolean(viewer?.diner);
  const q = filter.q ? normalise(filter.q) : undefined;

  return (dish: DishDto): boolean =>
    dish.isAvailable &&
    (filter.maxPrice === undefined || dish.priceRupees <= filter.maxPrice) &&
    (minSpice === undefined || dish.spiceLevel >= minSpice) &&
    (maxSpice === undefined || dish.spiceLevel <= maxSpice) &&
    (filter.vegType === undefined || dish.vegType === filter.vegType) &&
    (filter.maxEta === undefined || dish.etaMinutes <= filter.maxEta) &&
    !(filter.excludeAllergens ?? []).some((allergen) => dish.allergens.includes(allergen)) &&
    (!safeOnly || dish.safety === null || dish.safety.safe) &&
    (q === undefined || queryMatchesRestaurant || normalise(dish.name).includes(q));
}

function cuisineMatchesQuery(restaurant: RestaurantRecord, q: string | undefined): boolean {
  return Boolean(q) && normalise(restaurant.cuisine).includes(normalise(q ?? ''));
}

function nameMatchesQuery(restaurant: RestaurantRecord, q: string | undefined): boolean {
  return Boolean(q) && normalise(restaurant.name).includes(normalise(q ?? ''));
}

/**
 * "biryani" is a food query: it must match dish names or cuisines, never just a restaurant
 * name (the dataset has a Healthy restaurant called "Biryani Hub 70"). Only when a query
 * matches no food at all is it treated as a restaurant-name search ("Royal Corner").
 */
function isFoodQuery(restaurants: RestaurantRecord[], q: string | undefined): boolean {
  if (!q) return false;
  const needle = normalise(q);
  return restaurants.some(
    (r) =>
      normalise(r.cuisine).includes(needle) ||
      r.dishes.some((d) => normalise(d.name).includes(needle)),
  );
}

/** City to search: explicit parameter, else the signed-in user's delivery city, else all cities. */
function searchCity(requested: City | undefined, viewer: Viewer | null): City | undefined {
  return requested ?? viewer?.city ?? undefined;
}

async function loadRestaurants(
  prisma: PrismaClient,
  where: Prisma.RestaurantWhereInput,
): Promise<RestaurantRecord[]> {
  return prisma.restaurant.findMany({
    where,
    include: restaurantWithDishes,
    orderBy: { id: 'asc' },
  });
}

function summarise(
  restaurant: RestaurantRecord,
  context: RestaurantContext,
): Omit<
  RestaurantSummaryDto,
  'etaMinutes' | 'matchingDishCount' | 'priceRangeRupees' | 'topMatches'
> {
  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    rating: restaurant.rating,
    priceBand: restaurant.priceBand,
    openHours: `${formatMinuteOfDay(restaurant.openMinute)}-${formatMinuteOfDay(restaurant.closeMinute)}`,
    isOpen: restaurant.isOpen,
    acceptingOrders: context.acceptingOrders,
    distanceKm: roundKm(context.distanceKm),
  };
}

const byRatingThenPrice = (a: DishDto, b: DishDto) =>
  b.rating - a.rating || a.priceRupees - b.priceRupees;

// ─────────────── Public operations ───────────────

export async function searchRestaurants(
  prisma: PrismaClient,
  viewer: Viewer | null,
  query: RestaurantSearchQuery,
  config: CatalogConfig,
  now = new Date(),
): Promise<Page<RestaurantSummaryDto>> {
  const city = searchCity(query.city, viewer);
  const [restaurants, centroids] = await Promise.all([
    loadRestaurants(prisma, {
      ...(city ? { city } : {}),
      ...(query.cuisine ? { cuisine: { equals: query.cuisine, mode: 'insensitive' } } : {}),
      ...(query.minRating !== undefined ? { rating: { gte: query.minRating } } : {}),
    }),
    getCityCentroids(prisma),
  ]);

  const foodQuery = isFoodQuery(restaurants, query.q);
  const results: Array<RestaurantSummaryDto & { relevance: number }> = [];
  for (const restaurant of restaurants) {
    const context = restaurantContext(restaurant, viewer, centroids, config, now);
    if (query.openOnly && !context.acceptingOrders) continue;

    const nameMatch = !foodQuery && nameMatchesQuery(restaurant, query.q);
    const wholeRestaurantMatches = nameMatch || cuisineMatchesQuery(restaurant, query.q);
    const matches = restaurant.dishes
      .map((dish) => toDishDto(dish, viewer, context.travelMinutes))
      .filter(makeDishPredicate(query, viewer, wholeRestaurantMatches));
    if (matches.length === 0) continue;

    const prices = matches.map((d) => d.priceRupees);
    results.push({
      ...summarise(restaurant, context),
      etaMinutes: Math.min(...matches.map((d) => d.etaMinutes)),
      matchingDishCount: matches.length,
      priceRangeRupees: { min: Math.min(...prices), max: Math.max(...prices) },
      topMatches: [...matches]
        .sort(query.sort === 'price' ? (a, b) => a.priceRupees - b.priceRupees : byRatingThenPrice)
        .slice(0, 3),
      relevance: nameMatch ? 2 : query.q ? 1 : 0,
    });
  }

  const comparators = {
    relevance: (a: (typeof results)[number], b: (typeof results)[number]) =>
      b.relevance - a.relevance || b.rating - a.rating,
    rating: (a: (typeof results)[number], b: (typeof results)[number]) => b.rating - a.rating,
    price: (a: (typeof results)[number], b: (typeof results)[number]) =>
      (a.priceRangeRupees?.min ?? 0) - (b.priceRangeRupees?.min ?? 0),
    eta: (a: (typeof results)[number], b: (typeof results)[number]) => a.etaMinutes - b.etaMinutes,
  };
  results.sort((a, b) => comparators[query.sort](a, b) || a.id.localeCompare(b.id));

  const start = (query.page - 1) * query.pageSize;
  return {
    items: results
      .slice(start, start + query.pageSize)
      .map(({ relevance: _relevance, ...item }) => item),
    page: query.page,
    pageSize: query.pageSize,
    totalItems: results.length,
    totalPages: Math.ceil(results.length / query.pageSize),
  };
}

async function loadOneRestaurant(
  prisma: PrismaClient,
  restaurantId: string,
): Promise<RestaurantRecord> {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    include: restaurantWithDishes,
  });
  if (!restaurant) throw notFound('Restaurant not found');
  return restaurant;
}

function toDetail(
  restaurant: RestaurantRecord,
  context: RestaurantContext,
  dishes: DishDto[],
): RestaurantDetailDto {
  const prices = dishes.map((d) => d.priceRupees);
  return {
    ...summarise(restaurant, context),
    etaMinutes: dishes.length
      ? Math.min(...dishes.map((d) => d.etaMinutes))
      : context.travelMinutes,
    priceRangeRupees: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
    // Instruction-like (injected) descriptions are withheld everywhere, not just from the LLM.
    description: restaurant.descriptionFlagged ? null : restaurant.description,
    dishCount: restaurant.dishes.length,
  };
}

export async function getRestaurant(
  prisma: PrismaClient,
  viewer: Viewer | null,
  restaurantId: string,
  config: CatalogConfig,
  now = new Date(),
): Promise<RestaurantDetailDto> {
  const [restaurant, centroids] = await Promise.all([
    loadOneRestaurant(prisma, restaurantId),
    getCityCentroids(prisma),
  ]);
  const context = restaurantContext(restaurant, viewer, centroids, config, now);
  const dishes = restaurant.dishes.map((d) => toDishDto(d, viewer, context.travelMinutes));
  return toDetail(restaurant, context, dishes);
}

export async function getMenu(
  prisma: PrismaClient,
  viewer: Viewer | null,
  restaurantId: string,
  query: MenuQuery,
  config: CatalogConfig,
  now = new Date(),
): Promise<MenuDto> {
  const [restaurant, centroids] = await Promise.all([
    loadOneRestaurant(prisma, restaurantId),
    getCityCentroids(prisma),
  ]);
  const context = restaurantContext(restaurant, viewer, centroids, config, now);
  const all = restaurant.dishes.map((d) => toDishDto(d, viewer, context.travelMinutes));
  const dishes = all
    .filter(makeDishPredicate(query, viewer, false))
    .sort((a, b) => a.baseName.localeCompare(b.baseName) || a.priceRupees - b.priceRupees);
  const safeOnly = query.safeOnly ?? Boolean(viewer?.diner);
  return {
    restaurant: toDetail(restaurant, context, all),
    dishes,
    hiddenUnsafeCount: safeOnly ? all.filter((d) => d.safety && !d.safety.safe).length : 0,
  };
}

export async function searchDishes(
  prisma: PrismaClient,
  viewer: Viewer | null,
  query: DishSearchQuery,
  config: CatalogConfig,
  now = new Date(),
): Promise<DishWithRestaurantDto[]> {
  const city = searchCity(query.city, viewer);
  const [restaurants, centroids] = await Promise.all([
    loadRestaurants(prisma, {
      ...(city ? { city } : {}),
      ...(query.cuisine ? { cuisine: { equals: query.cuisine, mode: 'insensitive' } } : {}),
    }),
    getCityCentroids(prisma),
  ]);

  const found: Array<DishWithRestaurantDto & { relevance: number }> = [];
  for (const restaurant of restaurants) {
    const context = restaurantContext(restaurant, viewer, centroids, config, now);
    if (query.openOnly && !context.acceptingOrders) continue;
    const cuisineMatch = cuisineMatchesQuery(restaurant, query.q);
    const predicate = makeDishPredicate(query, viewer, cuisineMatch);
    for (const dish of restaurant.dishes) {
      const dto = toDishDto(dish, viewer, context.travelMinutes);
      if (!predicate(dto)) continue;
      found.push({
        ...dto,
        restaurant: {
          id: restaurant.id,
          name: restaurant.name,
          cuisine: restaurant.cuisine,
          rating: restaurant.rating,
          acceptingOrders: context.acceptingOrders,
          distanceKm: roundKm(context.distanceKm),
        },
        relevance:
          query.q && normalise(dto.name).includes(normalise(query.q)) ? 2 : cuisineMatch ? 1 : 0,
      });
    }
  }

  const comparators = {
    relevance: (a: (typeof found)[number], b: (typeof found)[number]) =>
      b.relevance - a.relevance || byRatingThenPrice(a, b),
    rating: byRatingThenPrice,
    price: (a: DishDto, b: DishDto) => a.priceRupees - b.priceRupees,
    eta: (a: DishDto, b: DishDto) => a.etaMinutes - b.etaMinutes,
  };
  found.sort((a, b) => comparators[query.sort](a, b) || a.id.localeCompare(b.id));
  return found.slice(0, query.limit).map(({ relevance: _relevance, ...dish }) => dish);
}

export async function getDish(
  prisma: PrismaClient,
  viewer: Viewer | null,
  dishId: string,
  config: CatalogConfig,
  now = new Date(),
): Promise<DishWithRestaurantDto> {
  const dish = await prisma.dish.findUnique({
    where: { id: dishId },
    include: {
      allergens: { select: { allergenCode: true } },
      restaurant: { include: restaurantWithDishes },
    },
  });
  if (!dish) throw notFound('Dish not found');
  const context = restaurantContext(
    dish.restaurant,
    viewer,
    await getCityCentroids(prisma),
    config,
    now,
  );
  return {
    ...toDishDto(dish, viewer, context.travelMinutes),
    restaurant: {
      id: dish.restaurant.id,
      name: dish.restaurant.name,
      cuisine: dish.restaurant.cuisine,
      rating: dish.restaurant.rating,
      acceptingOrders: context.acceptingOrders,
      distanceKm: roundKm(context.distanceKm),
    },
  };
}

export async function getMeta(prisma: PrismaClient): Promise<CatalogMetaDto> {
  const cuisines = await prisma.restaurant.findMany({
    distinct: ['cuisine'],
    select: { cuisine: true },
    orderBy: { cuisine: 'asc' },
  });
  return {
    cities: CITIES,
    cuisines: cuisines.map((c) => c.cuisine),
    allergens: ALLERGENS.map((code) => ({ code, label: ALLERGEN_LABELS[code] })),
    diets: DIETS,
  };
}
