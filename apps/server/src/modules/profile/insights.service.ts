import { paiseToRupees } from '@twiggy/shared';
import type { PrismaClient } from '../../db/prisma.js';

/** What we have learned from a user's past orders (preference memory). */
export interface PreferenceInsights {
  orderCount: number;
  deliveredCount: number;
  /** Average total of non-cancelled orders; null before the first order. */
  averageOrderRupees: number | null;
  topDishes: Array<{ dishId: string; name: string; timesOrdered: number }>;
  topRestaurants: Array<{ restaurantId: string; name: string; timesOrdered: number }>;
}

const RECENT_ORDERS = 50;
const TOP_N = 5;

/** Counts how often each key appears and returns the most frequent first. */
function topCounts<T extends { key: string }>(entries: T[]): Array<T & { count: number }> {
  const counts = new Map<string, T & { count: number }>();
  for (const entry of entries) {
    const existing = counts.get(entry.key);
    if (existing) existing.count += 1;
    else counts.set(entry.key, { ...entry, count: 1 });
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, TOP_N);
}

/**
 * Derived from the user's last 50 non-cancelled orders. Read-only and computed on demand,
 * so it can never drift from the order history it summarises.
 */
export async function getPreferenceInsights(
  prisma: PrismaClient,
  userId: string,
): Promise<PreferenceInsights> {
  const orders = await prisma.order.findMany({
    where: { userId, status: { not: 'CANCELLED' } },
    orderBy: { placedAt: 'desc' },
    take: RECENT_ORDERS,
    include: {
      restaurant: { select: { id: true, name: true } },
      items: { select: { dishId: true, dishName: true } },
    },
  });

  const totalPaise = orders.reduce((sum, order) => sum + order.totalPaise, 0);
  return {
    orderCount: orders.length,
    deliveredCount: orders.filter((o) => o.status === 'DELIVERED').length,
    averageOrderRupees:
      orders.length === 0 ? null : paiseToRupees(Math.round(totalPaise / orders.length)),
    // "times ordered" = number of orders containing the dish, not the quantity.
    topDishes: topCounts(
      orders.flatMap((o) => o.items.map((i) => ({ key: i.dishId, name: i.dishName }))),
    ).map((d) => ({ dishId: d.key, name: d.name, timesOrdered: d.count })),
    topRestaurants: topCounts(
      orders.map((o) => ({ key: o.restaurant.id, name: o.restaurant.name })),
    ).map((r) => ({ restaurantId: r.key, name: r.name, timesOrdered: r.count })),
  };
}
