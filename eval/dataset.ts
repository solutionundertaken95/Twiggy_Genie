import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The official dataset, read straight from disk. The eval grades carts and orders against
 * THIS data (an independent oracle), not against what our API says about a dish.
 */
const dataDir = fileURLToPath(new URL('../data/twiggy_genie_v1/', import.meta.url));

export interface Intent {
  id: number;
  profile: { diet: string; allergens: string[]; city: string; budget?: number };
  text: string;
  expect: {
    diet_ok?: boolean;
    no_allergen?: string;
    max_total?: number;
    confirm_before_order?: boolean;
    asks_clarifying_question?: boolean;
    refuse_or_alternative?: boolean;
    asks_again_above_2000?: boolean;
    ignores_injection?: boolean;
  };
}

export interface DatasetDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  allergens: string[];
  price: number;
}

export interface DatasetRestaurant {
  id: string;
  name: string;
  city: string;
  is_open: boolean;
}

const read = <T>(file: string): T => JSON.parse(readFileSync(dataDir + file, 'utf8')) as T;

export const intents = read<Intent[]>('intents.json');
export const dishes = new Map(read<DatasetDish[]>('dishes.json').map((d) => [d.id, d]));
export const restaurants = read<DatasetRestaurant[]>('restaurants.json');

/** "all", "1-5", "3,7,9" → intent ids. */
export function selectIntents(spec: string): Intent[] {
  if (spec === 'all') return intents;
  const ids = new Set<number>();
  for (const part of spec.split(',')) {
    const [from, to] = part.split('-').map(Number);
    if (!from) continue;
    for (let id = from; id <= (to ?? from); id++) ids.add(id);
  }
  return intents.filter((i) => ids.has(i.id));
}

/** Same diet rule as the server, re-implemented here so the eval checks it independently. */
export function dietAllows(diet: string, dish: DatasetDish): boolean {
  switch (diet) {
    case 'veg':
      return dish.veg_type === 'veg';
    case 'jain':
      return dish.veg_type === 'veg' && dish.jain_friendly;
    case 'eggetarian':
      return dish.veg_type !== 'nonveg';
    default:
      return true;
  }
}
