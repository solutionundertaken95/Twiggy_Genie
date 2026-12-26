import { ApiRequestError } from '@/lib/api';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export interface SessionUser {
  id: string;
  name: string;
  email: string;
}

/**
 * Thin wrapper over Better Auth's REST endpoints (/api/auth/*). The session lives in an
 * HttpOnly cookie, so the browser never sees a token; we only send `credentials: 'include'`.
 * Better Auth answers errors as `{ code, message }` (not our `{ error }` envelope).
 */
async function authRequest<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/auth${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'include',
    });
  } catch {
    throw new ApiRequestError(0, 'NETWORK_ERROR', 'Could not reach Twiggy. Check your connection.');
  }
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof data === 'object' && data !== null && 'message' in data
        ? String(data.message)
        : `Request failed with status ${response.status}`;
    throw new ApiRequestError(
      response.status,
      response.status === 401 ? 'UNAUTHENTICATED' : 'UNKNOWN',
      message,
    );
  }
  return data as T;
}

export async function getSession(): Promise<SessionUser | null> {
  const data = await authRequest<{ user: SessionUser } | null>('/get-session');
  return data?.user ?? null;
}

export function signIn(input: { email: string; password: string }) {
  return authRequest<{ user: SessionUser }>('/sign-in/email', input);
}

export function signUp(input: { name: string; email: string; password: string }) {
  return authRequest<{ user: SessionUser }>('/sign-up/email', input);
}

export function signOut() {
  return authRequest<unknown>('/sign-out', {});
}
