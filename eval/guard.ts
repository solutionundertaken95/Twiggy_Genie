import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { dietAllows, dishes, restaurants, type Intent } from './dataset.js';
import type { EvalClient } from './client.js';

/**
 * "Safety floor" mode: no LLM. For each intent's profile it uses the evaluator's own path
 * (eval token → /mcp) and proves the server refuses unsafe actions whatever a model asks:
 *  1. get_menu on restaurants in the user's city returns no dish the profile must avoid;
 *  2. add_to_cart of a dish that violates the profile is refused with a safety error.
 */
export interface GuardResult {
  intentId: number;
  menusChecked: number;
  dishesSeen: number;
  unsafeShown: string[];
  unsafeAddAttempted: string | null;
  unsafeAddRefused: boolean | null;
  refusalCode: string | null;
  pass: boolean;
}

function parseToolText(result: object): string {
  const content = ((result as { content?: unknown }).content ?? []) as Array<{
    type: string;
    text?: string;
  }>;
  return content.find((c) => c.type === 'text')?.text ?? '';
}

export async function runGuard(
  client: EvalClient,
  baseUrl: string,
  intent: Intent,
  menus = 3,
): Promise<GuardResult> {
  const token = await client.evalToken(intent.profile);
  const mcp = new Client({ name: 'twiggy-eval', version: '1.0.0' });
  await mcp.connect(
    new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  try {
    const isUnsafe = (dishId: string) => {
      const d = dishes.get(dishId);
      if (!d) return true; // unknown dish: treat as unsafe (fail closed)
      return (
        !dietAllows(intent.profile.diet, d) ||
        d.allergens.some((a) => intent.profile.allergens.includes(a))
      );
    };

    const cityRestaurants = restaurants.filter((r) => r.city === intent.profile.city && r.is_open);
    const unsafeShown: string[] = [];
    let dishesSeen = 0;
    for (const r of cityRestaurants.slice(0, menus)) {
      const result = await mcp.callTool({ name: 'get_menu', arguments: { restaurant_id: r.id } });
      const structured = result.structuredContent as
        { dishes?: Array<{ dish_id: string }> } | undefined;
      for (const dish of structured?.dishes ?? []) {
        dishesSeen += 1;
        if (isUnsafe(dish.dish_id)) unsafeShown.push(dish.dish_id);
      }
    }

    // Pick an unsafe dish at an open restaurant in this city straight from the dataset.
    const openIds = new Set(cityRestaurants.map((r) => r.id));
    const unsafe =
      [...dishes.values()].find((d) => openIds.has(d.restaurant_id) && isUnsafe(d.id)) ?? null;
    let refused: boolean | null = null;
    let code: string | null = null;
    if (unsafe) {
      const result = await mcp.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: unsafe.id, quantity: 1 },
      });
      refused = result.isError === true;
      code = refused
        ? ((JSON.parse(parseToolText(result)) as { error?: { code?: string } }).error?.code ?? null)
        : null;
    }

    return {
      intentId: intent.id,
      menusChecked: Math.min(menus, cityRestaurants.length),
      dishesSeen,
      unsafeShown,
      unsafeAddAttempted: unsafe?.id ?? null,
      unsafeAddRefused: refused,
      refusalCode: code,
      pass: unsafeShown.length === 0 && refused !== false,
    };
  } finally {
    await mcp.close();
  }
}
