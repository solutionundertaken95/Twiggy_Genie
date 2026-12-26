import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ALLERGENS, CITIES, DIETS } from '@twiggy/shared';
import { getPreferenceInsights } from '../../modules/profile/insights.service.js';
import { getProfile } from '../../modules/profile/profile.service.js';
import { runTool, type ToolContext } from '../tool-kit.js';

export function registerProfileTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'get_user_preferences',
    {
      title: "The user's food preferences",
      description:
        "The user's city, diet, allergens and budget (the server enforces these on every search and order), their spice and cuisine preferences, and what they usually order. Read-only: preferences are changed in the Twiggy app.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        city: z.enum(CITIES).nullable(),
        diet: z.enum(DIETS).nullable(),
        allergens: z.array(z.enum(ALLERGENS)),
        budget_rupees: z.number().nullable().describe('Default spending cap per order'),
        max_spice_level: z.number().int().nullable(),
        preferred_cuisines: z.array(z.string()),
        insights: z.object({
          order_count: z.number().int(),
          delivered_count: z.number().int(),
          average_order_rupees: z.number().nullable(),
          top_dishes: z.array(
            z.object({ dish_id: z.string(), name: z.string(), times_ordered: z.number().int() }),
          ),
          top_restaurants: z.array(
            z.object({
              restaurant_id: z.string(),
              name: z.string(),
              times_ordered: z.number().int(),
            }),
          ),
        }),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) =>
      runTool(ctx, 'get_user_preferences', args, async () => {
        const [profile, insights] = await Promise.all([
          getProfile(ctx.prisma, ctx.userId),
          getPreferenceInsights(ctx.prisma, ctx.userId),
        ]);
        // Name and email are deliberately left out: a food assistant doesn't need them.
        const data = {
          city: profile.city,
          diet: profile.diet,
          allergens: profile.allergens,
          budget_rupees: profile.budgetRupees,
          max_spice_level: profile.maxSpiceLevel,
          preferred_cuisines: profile.preferredCuisines,
          insights: {
            order_count: insights.orderCount,
            delivered_count: insights.deliveredCount,
            average_order_rupees: insights.averageOrderRupees,
            top_dishes: insights.topDishes.map((d) => ({
              dish_id: d.dishId,
              name: d.name,
              times_ordered: d.timesOrdered,
            })),
            top_restaurants: insights.topRestaurants.map((r) => ({
              restaurant_id: r.restaurantId,
              name: r.name,
              times_ordered: r.timesOrdered,
            })),
          },
        };
        const allergens = data.allergens.length ? data.allergens.join(', ') : 'none';
        return {
          data,
          summary: `Diet ${data.diet ?? 'not set'}, allergens ${allergens}, city ${data.city ?? 'not set'}, budget ${
            data.budget_rupees == null ? 'none' : `₹${data.budget_rupees}`
          }, ${data.insights.order_count} past order(s).`,
        };
      }),
  );
}
