import { ALLERGENS, CITIES, DIETS, type Allergen, type City, type Diet } from './domain.js';

/** Lower-cases and collapses separators so "Tree-Nuts", "tree_nuts" and " tree  nuts" compare equal. */
function canonicalKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');
}

const CITY_ALIASES: Record<string, City> = {
  bengaluru: 'Bengaluru',
  bangalore: 'Bengaluru',
  mumbai: 'Mumbai',
  bombay: 'Mumbai',
  delhi: 'Delhi',
  'new delhi': 'Delhi',
  hyderabad: 'Hyderabad',
  chennai: 'Chennai',
  madras: 'Chennai',
  pune: 'Pune',
  poona: 'Pune',
};

const DIET_ALIASES: Record<string, Diet> = {
  veg: 'veg',
  vegetarian: 'veg',
  nonveg: 'nonveg',
  'non veg': 'nonveg',
  'non vegetarian': 'nonveg',
  jain: 'jain',
  eggetarian: 'eggetarian',
  eggitarian: 'eggetarian',
};

/**
 * Maps user-facing allergen words to dataset codes. "nuts" is ambiguous, so it maps to
 * BOTH peanut and tree_nut: when in doubt we exclude more, never less.
 */
const ALLERGEN_ALIASES: Record<string, readonly Allergen[]> = {
  peanut: ['peanut'],
  peanuts: ['peanut'],
  groundnut: ['peanut'],
  groundnuts: ['peanut'],
  'tree nut': ['tree_nut'],
  'tree nuts': ['tree_nut'],
  treenut: ['tree_nut'],
  treenuts: ['tree_nut'],
  almond: ['tree_nut'],
  almonds: ['tree_nut'],
  cashew: ['tree_nut'],
  cashews: ['tree_nut'],
  walnut: ['tree_nut'],
  walnuts: ['tree_nut'],
  pistachio: ['tree_nut'],
  pistachios: ['tree_nut'],
  nut: ['peanut', 'tree_nut'],
  nuts: ['peanut', 'tree_nut'],
  dairy: ['dairy'],
  milk: ['dairy'],
  lactose: ['dairy'],
  gluten: ['gluten'],
  wheat: ['gluten'],
  soy: ['soy'],
  soya: ['soy'],
  soybean: ['soy'],
  soybeans: ['soy'],
  egg: ['egg'],
  eggs: ['egg'],
  shellfish: ['shellfish'],
  prawn: ['shellfish'],
  prawns: ['shellfish'],
  shrimp: ['shellfish'],
  shrimps: ['shellfish'],
  crab: ['shellfish'],
  crabs: ['shellfish'],
  lobster: ['shellfish'],
};

export function normalizeCity(input: string): City | null {
  return CITY_ALIASES[canonicalKey(input)] ?? null;
}

export function normalizeDiet(input: string): Diet | null {
  return DIET_ALIASES[canonicalKey(input)] ?? null;
}

export interface AllergenNormalization {
  /** Recognised dataset codes, de-duplicated and in canonical dataset order. */
  allergens: Allergen[];
  /** Inputs we could not map. Callers must reject these: silently dropping one would be unsafe. */
  unknown: string[];
}

export function normalizeAllergens(inputs: readonly string[]): AllergenNormalization {
  const found = new Set<Allergen>();
  const unknown: string[] = [];
  for (const raw of inputs) {
    const mapped = ALLERGEN_ALIASES[canonicalKey(raw)];
    if (mapped) mapped.forEach((code) => found.add(code));
    else unknown.push(raw);
  }
  return { allergens: ALLERGENS.filter((code) => found.has(code)), unknown };
}

/** Exposed for API docs and error messages. */
export const SUPPORTED_VALUES = { cities: CITIES, diets: DIETS, allergens: ALLERGENS } as const;
