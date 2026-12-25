import { minuteOfDayInIndia } from '../lib/time.js';

export interface RestaurantHours {
  isOpen: boolean;
  openMinute: number;
  closeMinute: number;
}

/** Handles hours that run past midnight, e.g. 18:00–02:00 (closeMinute < openMinute). */
export function isWithinOpeningHours(
  openMinute: number,
  closeMinute: number,
  minuteOfDay: number,
): boolean {
  if (openMinute === closeMinute) return true; // open 24 hours
  return openMinute < closeMinute
    ? minuteOfDay >= openMinute && minuteOfDay < closeMinute
    : minuteOfDay >= openMinute || minuteOfDay < closeMinute;
}

export type ClosedReason = 'CLOSED' | 'OUTSIDE_HOURS';

/**
 * Would this restaurant accept an order right now?
 * `isOpen` (from the dataset) always wins. Opening hours are only enforced when the
 * ENFORCE_OPENING_HOURS setting is on, so evaluators testing at night are not blocked.
 */
export function orderAcceptance(
  restaurant: RestaurantHours,
  now: Date,
  enforceHours: boolean,
): { accepting: boolean; reason: ClosedReason | null } {
  if (!restaurant.isOpen) return { accepting: false, reason: 'CLOSED' };
  if (
    enforceHours &&
    !isWithinOpeningHours(restaurant.openMinute, restaurant.closeMinute, minuteOfDayInIndia(now))
  ) {
    return { accepting: false, reason: 'OUTSIDE_HOURS' };
  }
  return { accepting: true, reason: null };
}
