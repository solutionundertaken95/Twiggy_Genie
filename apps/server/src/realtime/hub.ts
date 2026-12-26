import type { Request, RequestHandler } from 'express';
import type { RealtimeEvent } from '@twiggy/shared';

type Listener = (event: RealtimeEvent) => void;

/** At most this many open event streams per user (tabs/devices); the oldest is dropped. */
const MAX_STREAMS_PER_USER = 5;

/**
 * In-process publish/subscribe for Server-Sent Events. One Node process, no Redis: fine for
 * a single instance (the project rules exclude Redis). With several instances, a user's
 * browser would only hear events raised on the instance it is connected to; the UI also
 * refetches on focus, so nothing is lost permanently.
 */
export class RealtimeHub {
  private readonly listeners = new Map<string, Set<Listener>>();

  subscribe(userId: string, listener: Listener): () => void {
    const set = this.listeners.get(userId) ?? new Set<Listener>();
    if (set.size >= MAX_STREAMS_PER_USER) {
      const oldest = set.values().next().value;
      if (oldest) set.delete(oldest);
    }
    set.add(listener);
    this.listeners.set(userId, set);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(userId);
    };
  }

  publish(userId: string, event: RealtimeEvent): void {
    for (const listener of this.listeners.get(userId) ?? []) listener(event);
  }

  connectionCount(userId: string): number {
    return this.listeners.get(userId)?.size ?? 0;
  }
}

/**
 * Publishes events once a state-changing request has SUCCEEDED (2xx, non-GET). Used on the
 * cart/orders REST routes and on /mcp, so a change made by Genie or an external MCP client
 * shows up in the user's open browser tabs too.
 */
export function publishAfterWrite(
  hub: RealtimeHub,
  events: (req: Request) => RealtimeEvent[],
): RequestHandler {
  return (req, res, next) => {
    if (req.method !== 'GET') {
      res.on('finish', () => {
        if (!req.auth || res.statusCode >= 400) return;
        for (const event of events(req)) hub.publish(req.auth.userId, event);
      });
    }
    next();
  };
}
