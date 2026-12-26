import type { RestaurantSummaryDto } from '@twiggy/shared';

/** null when the restaurant would accept an order right now. */
export function availabilityLabel(
  r: Pick<RestaurantSummaryDto, 'isOpen' | 'acceptingOrders' | 'openHours'>,
): string | null {
  if (!r.isOpen) return 'Closed';
  if (!r.acceptingOrders) return `Opens ${r.openHours.split('-')[0]}`;
  return null;
}
