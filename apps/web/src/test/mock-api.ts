import { vi } from 'vitest';

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/**
 * Stubs global fetch with a route table: the first matching `METHOD path-prefix` wins.
 * Each call builds a fresh Response (a body can only be read once). Returns the mock so
 * tests can assert on what the page actually sent.
 */
export function mockApi(routes: Record<string, Handler>) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const path = url.split('?')[0] ?? url;
    for (const [key, handler] of Object.entries(routes)) {
      const [routeMethod, routePath] = key.split(' ');
      if (routeMethod === method && routePath && path.startsWith(routePath)) {
        return Promise.resolve(handler(url, init));
      }
    }
    return Promise.resolve(
      json({ error: { code: 'NOT_FOUND', message: `No mock for ${method} ${url}` } }, 404),
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

export const signedInUser = { id: 'u1', name: 'Asha', email: 'asha@example.com' };

export const onboardedProfile = {
  userId: 'u1',
  name: 'Asha',
  email: 'asha@example.com',
  isEvalAccount: false,
  onboarded: true,
  city: 'Bengaluru',
  diet: 'veg',
  allergens: ['peanut'],
  budgetRupees: 500,
  maxSpiceLevel: null,
  preferredCuisines: [],
  profileVersion: 1,
};

export const emptyCart = {
  id: 'c1',
  version: 1,
  restaurant: null,
  items: [],
  itemCount: 0,
  subtotalRupees: 0,
  totalRupees: 0,
  etaMinutes: null,
  budget: null,
  warnings: [],
};
