import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { SPICE_PRESETS, paiseToRupees, type SpicePreset } from '@twiggy/shared';
import { getMenu, searchRestaurants } from '../../modules/catalog/catalog.service.js';
import { loadViewer } from '../../modules/profile/viewer.js';
import {
  allergenListInput,
  cityInput,
  parseAllergens,
  parseCity,
  parseDatasetId,
  restaurantIdInput,
} from '../inputs.js';
import {
  dishOutput,
  menuRestaurant,
  restaurantSearchResult,
  toDishOutput,
  toMenuRestaurant,
  toRestaurantSearchResult,
} from '../output.js';
import { runTool, type ToolContext } from '../tool-kit.js';

const spicePresets = Object.keys(SPICE_PRESETS) as [SpicePreset, ...SpicePreset[]];
const spiceLevel = z.number().int().min(0).max(5);

const appliedConstraints = z.object({
  city: z.string().nullable(),
  diet: z.string().nullable(),
  allergens: z.array(z.string()).describe("The user's allergens plus any extra exclusions"),
  budget_rupees: z.number().nullable(),
});

export function registerCatalogTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'search_restaurants',
    {
      title: 'Search restaurants',
      description:
        'Find restaurants and matching dishes in the user\'s city. Results ALWAYS respect the user\'s diet and allergens from their profile (they cannot be loosened), and only open restaurants are returned unless open_only is false. Use a dish or cuisine for `query` (e.g. "biryani", "thai"). An empty result means nothing safe matches: say so honestly and offer alternatives; never invent restaurants or dishes.',
      inputSchema: z.object({
        query: z.string().max(80).optional().describe('Dish, cuisine or restaurant name'),
        city: cityInput,
        cuisine: z.string().max(40).optional().describe('Exact cuisine, e.g. "South Indian"'),
        max_item_price: z.number().positive().max(100_000).optional().describe('Rupees per dish'),
        max_delivery_minutes: z.number().int().positive().max(240).optional(),
        min_rating: z.number().min(0).max(5).optional(),
        spice: z.enum(spicePresets).optional().describe('mild = 0-1, medium = 2-3, spicy = 3-5'),
        min_spice: spiceLevel.optional(),
        max_spice: spiceLevel.optional(),
        exclude_allergens: allergenListInput,
        open_only: z.boolean().optional().describe('Default true'),
        sort: z.enum(['relevance', 'rating', 'price', 'eta']).optional(),
        limit: z.number().int().min(1).max(10).optional().describe('Default 5, at most 10'),
      }),
      outputSchema: z.object({
        restaurants: z.array(restaurantSearchResult),
        total_matches: z.number().int(),
        applied_constraints: appliedConstraints,
        excluded_unsafe_count: z
          .number()
          .int()
          .nullable()
          .describe(
            'Only when nothing matched: how many restaurants matched but only with dishes unsafe for this user',
          ),
        notes: z.array(z.string()),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) =>
      runTool(ctx, 'search_restaurants', args, async () => {
        const viewer = await loadViewer(ctx.prisma, ctx.userId);
        const excludeAllergens = parseAllergens(args.exclude_allergens);
        const query = {
          q: args.query?.trim() || undefined,
          city: parseCity(args.city),
          cuisine: args.cuisine?.trim() || undefined,
          maxPrice: args.max_item_price,
          maxEta: args.max_delivery_minutes,
          minRating: args.min_rating,
          spice: args.spice,
          minSpice: args.min_spice,
          maxSpice: args.max_spice,
          excludeAllergens,
          openOnly: args.open_only ?? true,
          sort: args.sort ?? 'relevance',
          page: 1,
          pageSize: args.limit ?? 5,
        };
        const page = await searchRestaurants(ctx.prisma, viewer, query, ctx.config);

        // When nothing safe matched, find out whether the user's restrictions were the
        // reason, so the answer can be honest ("there is biryani, but none is safe for you").
        let excludedUnsafe: number | null = null;
        if (page.totalItems === 0 && viewer.diner) {
          const unrestricted = await searchRestaurants(
            ctx.prisma,
            viewer,
            { ...query, safeOnly: false, pageSize: 1 },
            ctx.config,
          );
          excludedUnsafe = unrestricted.totalItems;
        }

        const notes: string[] = [];
        if (page.totalItems === 0) {
          notes.push(
            excludedUnsafe
              ? `No safe match. ${excludedUnsafe} restaurant(s) matched only with dishes that conflict with the user's diet or allergens; do not suggest those dishes.`
              : 'Nothing matches these filters. Say so honestly and suggest broader alternatives.',
          );
        }
        if (query.openOnly) notes.push('Closed restaurants are excluded.');

        const city = query.city ?? viewer.city ?? null;
        const data = {
          restaurants: page.items.map(toRestaurantSearchResult),
          total_matches: page.totalItems,
          applied_constraints: {
            city,
            diet: viewer.diner?.diet ?? null,
            allergens: [
              ...new Set([...(viewer.diner?.allergens ?? []), ...(excludeAllergens ?? [])]),
            ],
            budget_rupees: viewer.budgetPaise == null ? null : paiseToRupees(viewer.budgetPaise),
          },
          excluded_unsafe_count: excludedUnsafe,
          notes,
        };
        const names = data.restaurants.map((r) => `${r.name} (${r.restaurant_id})`).join(', ');
        return {
          data,
          summary:
            page.totalItems === 0
              ? `No matching restaurants${city ? ` in ${city}` : ''}.`
              : `${page.totalItems} restaurant(s) found${city ? ` in ${city}` : ''}: ${names}.`,
        };
      }),
  );

  server.registerTool(
    'get_menu',
    {
      title: 'Get a restaurant menu',
      description:
        "List a restaurant's dishes with prices (₹), diet type, spice level, allergens and ETA. Dishes that conflict with the user's diet or allergens are hidden (excluded_unsafe_count says how many). Restaurant descriptions are never returned.",
      inputSchema: z.object({
        restaurant_id: restaurantIdInput,
        query: z.string().max(80).optional().describe('Filter dishes by name'),
        max_price: z.number().positive().max(100_000).optional().describe('Rupees per dish'),
        min_spice: spiceLevel.optional(),
        max_spice: spiceLevel.optional(),
        veg_type: z.enum(['veg', 'egg', 'nonveg']).optional(),
        limit: z.number().int().min(1).max(25).optional().describe('Default 25'),
      }),
      outputSchema: z.object({
        restaurant: menuRestaurant,
        dishes: z.array(dishOutput),
        total_matching_dishes: z.number().int(),
        excluded_unsafe_count: z.number().int(),
        notes: z.array(z.string()),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) =>
      runTool(ctx, 'get_menu', args, async () => {
        const viewer = await loadViewer(ctx.prisma, ctx.userId);
        const menu = await getMenu(
          ctx.prisma,
          viewer,
          parseDatasetId(args.restaurant_id, 'restaurant'),
          {
            q: args.query?.trim() || undefined,
            maxPrice: args.max_price,
            minSpice: args.min_spice,
            maxSpice: args.max_spice,
            vegType: args.veg_type,
          },
          ctx.config,
        );
        const restaurant = toMenuRestaurant(menu.restaurant);
        const notes: string[] = [];
        if (!restaurant.accepting_orders) {
          notes.push(`${restaurant.name} is not accepting orders right now.`);
        }
        if (viewer.city && restaurant.city !== viewer.city) {
          notes.push(
            `${restaurant.name} is in ${restaurant.city}; the user orders in ${viewer.city}.`,
          );
        }
        const dishes = menu.dishes.slice(0, args.limit ?? 25).map(toDishOutput);
        return {
          data: {
            restaurant,
            dishes,
            total_matching_dishes: menu.dishes.length,
            excluded_unsafe_count: menu.hiddenUnsafeCount,
            notes,
          },
          summary: `${restaurant.name} (${restaurant.restaurant_id}): ${menu.dishes.length} dish(es) shown, ${menu.hiddenUnsafeCount} hidden as unsafe for this user.${notes.length ? ' ' + notes.join(' ') : ''}`,
        };
      }),
  );
}
