import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { json, mockApi } from '@/test/mock-api';
import { renderAt } from '@/test/render';

describe('app routes', () => {
  it('renders the landing page and shows the live API status', async () => {
    mockApi({
      'GET /api/health': () => json({ data: { status: 'ok', version: '0.1.0' } }),
      'GET /api/auth/get-session': () => json(null),
    });

    renderAt('/');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      /tell me what you're craving/i,
    );
    expect(await screen.findByText('API online · v0.1.0')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('tells the user when the API cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    renderAt('/');

    expect(await screen.findByText('API unreachable', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it('renders a 404 page for unknown routes', () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));
    renderAt('/nowhere');
    expect(screen.getByRole('heading', { name: /couldn't find that page/i })).toBeInTheDocument();
  });

  it('sends signed-out visitors from a protected page to sign in, remembering where they were', async () => {
    mockApi({
      'GET /api/health': () => json({ data: { status: 'ok', version: '0.1.0' } }),
      'GET /api/auth/get-session': () => json(null),
    });

    const { router } = renderAt('/orders');

    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe('?next=%2Forders');
  });
});
