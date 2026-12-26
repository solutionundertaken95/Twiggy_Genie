import type { City } from '@twiggy/shared';
import { orderAcceptance, type RestaurantHours } from './availability.js';
import { assessDish, type Diner, type DishSafetyFacts } from './dish-policy.js';

/**
 * The rules that decide whether a dish may be ordered by this person right now.
 * Pure functions shared by cart changes, checkout preview, the placement transaction and
 * reorder — so every path (REST, MCP, Genie) enforces exactly the same thing.
 */

export type OrderViolationCode =
  | 'OUT_OF_DELIVERY_AREA'
  | 'RESTAURANT_CLOSED'
  | 'DISH_UNAVAILABLE'
  | 'DIET_VIOLATION'
  | 'ALLERGEN_VIOLATION';

export interface OrderViolation {
  code: OrderViolationCode;
  message: string;
  dishId?: string;
  allergens?: string[];
}

export interface OrderingDish extends DishSafetyFacts {
  id: string;
  name: string;
  isAvailable: boolean;
  restaurant: RestaurantHours & { name: string; city: City };
}

export interface Orderer {
  diner: Diner;
  city: City;
}

/** The first rule this dish breaks, or null when it may be ordered. */
export function checkDishOrderable(
  orderer: Orderer,
  dish: OrderingDish,
  now: Date,
  enforceHours: boolean,
): OrderViolation | null {
  const { restaurant } = dish;
  if (restaurant.city !== orderer.city) {
    return {
      code: 'OUT_OF_DELIVERY_AREA',
      dishId: dish.id,
      message: `${restaurant.name} is in ${restaurant.city}; you are ordering in ${orderer.city}`,
    };
  }
  const acceptance = orderAcceptance(restaurant, now, enforceHours);
  if (!acceptance.accepting) {
    return {
      code: 'RESTAURANT_CLOSED',
      dishId: dish.id,
      message:
        acceptance.reason === 'OUTSIDE_HOURS'
          ? `${restaurant.name} is outside its opening hours right now`
          : `${restaurant.name} is closed and is not accepting orders`,
    };
  }
  if (!dish.isAvailable) {
    return {
      code: 'DISH_UNAVAILABLE',
      dishId: dish.id,
      message: `${dish.name} is currently unavailable`,
    };
  }

  const safety = assessDish(orderer.diner, dish);
  const diet = safety.reasons.find((r) => r.code === 'DIET_VIOLATION');
  if (diet) {
    return {
      code: 'DIET_VIOLATION',
      dishId: dish.id,
      message: `${dish.name} doesn't match your ${orderer.diner.diet} diet: ${diet.message}`,
    };
  }
  const allergy = safety.reasons.find((r) => r.code === 'ALLERGEN_VIOLATION');
  if (allergy) {
    return {
      code: 'ALLERGEN_VIOLATION',
      dishId: dish.id,
      allergens: allergy.allergens,
      message: `${dish.name} contains ${allergy.allergens?.join(', ')}, which you are allergic to`,
    };
  }
  return null;
}

/** Every violation in a cart (one per dish at most). Empty array = safe to order. */
export function evaluateCart(
  orderer: Orderer,
  dishes: readonly OrderingDish[],
  now: Date,
  enforceHours: boolean,
): OrderViolation[] {
  return dishes
    .map((dish) => checkDishOrderable(orderer, dish, now, enforceHours))
    .filter((violation): violation is OrderViolation => violation !== null);
}

/**
 * The spending cap for this order: the profile budget, tightened by a cap set in the
 * current conversation (Genie). It can only ever get stricter, never looser.
 */
export function effectiveBudgetPaise(
  profileBudgetPaise: number | null,
  conversationCapPaise?: number | null,
): number | null {
  const caps = [profileBudgetPaise, conversationCapPaise].filter((c): c is number => c != null);
  return caps.length > 0 ? Math.min(...caps) : null;
}
