import { Router } from 'express';
import { currentUserId } from '../auth/identity.js';
import type { RealtimeHub } from './hub.js';

const KEEP_ALIVE_MS = 25_000;

/** GET /api/events — one Server-Sent Events stream per browser tab, for the signed-in user. */
export function eventsRouter(hub: RealtimeHub): Router {
  const router = Router();
  router.get('/', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // stop reverse proxies from buffering the stream
    });
    res.write('retry: 5000\n\n'); // browser reconnect delay

    const unsubscribe = hub.subscribe(currentUserId(req), (event) => {
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    });
    // Comment lines keep idle connections from being closed by proxies.
    const keepAlive = setInterval(() => res.write(': ping\n\n'), KEEP_ALIVE_MS);

    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  });
  return router;
}
