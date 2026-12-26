import type { OrderStatus } from '@twiggy/shared';
import type { Logger } from 'pino';
import type { AppConfig } from '../config/env.js';
import type { PrismaClient } from '../db/prisma.js';

export type SimulatorConfig = Pick<
  AppConfig,
  | 'SIMULATOR_TICK_MS'
  | 'ORDER_PREPARE_AFTER_SECONDS'
  | 'ORDER_DISPATCH_AFTER_SECONDS'
  | 'ORDER_DELIVER_AFTER_SECONDS'
>;

export interface OrderTransition {
  orderId: string;
  userId: string;
  from: OrderStatus;
  to: OrderStatus;
  at: Date;
}

/** The happy path. CANCELLED and DELIVERED have no next step. */
const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'PREPARING',
  PREPARING: 'OUT_FOR_DELIVERY',
  OUT_FOR_DELIVERY: 'DELIVERED',
};

/** How long an order stays in a status before the simulator moves it on. */
function secondsIn(status: OrderStatus, config: SimulatorConfig): number | null {
  switch (status) {
    case 'ACCEPTED':
      return config.ORDER_PREPARE_AFTER_SECONDS;
    case 'PREPARING':
      return config.ORDER_DISPATCH_AFTER_SECONDS;
    case 'OUT_FOR_DELIVERY':
      return config.ORDER_DELIVER_AFTER_SECONDS;
    default:
      return null; // DELIVERED: finished
  }
}

/**
 * One simulator step: moves every order whose `nextTransitionAt` has passed one status
 * forward. All state lives in the database, so after a restart the next tick simply picks
 * up overdue orders — nothing is kept in memory.
 *
 * - FOR UPDATE SKIP LOCKED: two server instances (or an overlapping tick) never process the
 *   same order, and an order being cancelled right now (locked) is skipped until next tick.
 * - The UPDATE repeats `status = <what we read>`, so a stale read can never move an order twice.
 * - History rows are unique per (order, status), so a step can never be recorded twice.
 */
export async function advanceDueOrders(
  prisma: PrismaClient,
  config: SimulatorConfig,
  now = new Date(),
): Promise<OrderTransition[]> {
  return prisma.$transaction(
    async (tx) => {
      const due = await tx.$queryRaw<Array<{ id: string; userId: string; status: OrderStatus }>>`
        SELECT id, "userId", status::text AS status
        FROM "Order"
        WHERE "nextTransitionAt" <= ${now}
          AND status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')
        ORDER BY "nextTransitionAt"
        LIMIT 50
        FOR UPDATE SKIP LOCKED`;

      const transitions: OrderTransition[] = [];
      for (const order of due) {
        const next = NEXT_STATUS[order.status];
        if (!next) continue;
        const wait = secondsIn(next, config);
        const updated = await tx.order.updateMany({
          where: { id: order.id, status: order.status },
          data: {
            status: next,
            nextTransitionAt: wait == null ? null : new Date(now.getTime() + wait * 1000),
            ...(next === 'DELIVERED' ? { deliveredAt: now } : {}),
          },
        });
        if (updated.count !== 1) continue;
        await tx.orderStatusHistory.createMany({
          data: [
            {
              orderId: order.id,
              fromStatus: order.status,
              toStatus: next,
              actor: 'SIMULATOR',
              createdAt: now,
            },
          ],
          skipDuplicates: true,
        });
        transitions.push({
          orderId: order.id,
          userId: order.userId,
          from: order.status,
          to: next,
          at: now,
        });
      }
      return transitions;
    },
    { maxWait: 10_000, timeout: 20_000 },
  );
}

/**
 * Runs `advanceDueOrders` every SIMULATOR_TICK_MS. A tick never overlaps the previous one,
 * and a failing tick (e.g. a dropped connection) is logged and retried on the next tick.
 * `onTransition` lets realtime updates (Phase 8) push status changes to the browser.
 */
export function startOrderSimulator(options: {
  prisma: PrismaClient;
  config: SimulatorConfig;
  logger: Logger;
  onTransition?: (transition: OrderTransition) => void;
}): { stop: () => void } {
  const { prisma, config, logger, onTransition } = options;
  let running = false;

  const timer = setInterval(() => {
    if (running) return;
    running = true;
    advanceDueOrders(prisma, config)
      .then((transitions) => {
        for (const t of transitions) {
          logger.info({ orderId: t.orderId, from: t.from, to: t.to }, 'Order status advanced');
          onTransition?.(t);
        }
      })
      .catch((error: unknown) => logger.error({ err: error }, 'Order simulator tick failed'))
      .finally(() => {
        running = false;
      });
  }, config.SIMULATOR_TICK_MS);
  timer.unref();

  return { stop: () => clearInterval(timer) };
}
