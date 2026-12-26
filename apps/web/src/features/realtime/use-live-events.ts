import { useQueryClient } from '@tanstack/react-query';
import type { RealtimeEvent } from '@twiggy/shared';
import { useEffect } from 'react';
import { cartKey } from '@/features/cart/cart-api';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

/** Maps a pushed event to the cached data that is now out of date. */
export function queriesToRefresh(event: RealtimeEvent): ReadonlyArray<readonly unknown[]> {
  switch (event.type) {
    case 'cart.updated':
      return [cartKey];
    case 'order.status':
      return event.orderId ? [['order', event.orderId], ['orders']] : [['order'], ['orders']];
  }
}

/**
 * Opens one Server-Sent Events stream (/api/events) while the user is signed in.
 * Events are only hints: we refetch from the REST API, which stays the source of truth.
 * EventSource reconnects by itself after network drops.
 */
export function useLiveEvents(enabled: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return;
    const source = new EventSource(`${API_BASE_URL}/api/events`, { withCredentials: true });
    const onEvent = (message: MessageEvent<string>) => {
      try {
        const event = JSON.parse(message.data) as RealtimeEvent;
        for (const queryKey of queriesToRefresh(event)) {
          void queryClient.invalidateQueries({ queryKey });
        }
      } catch {
        // ignore malformed events
      }
    };
    source.addEventListener('cart.updated', onEvent);
    source.addEventListener('order.status', onEvent);
    return () => source.close();
  }, [enabled, queryClient]);
}
