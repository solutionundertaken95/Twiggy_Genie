import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createQueryClient } from './query-client';
import { routes } from './routes';

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe('app routes', () => {
  it('renders the landing page and shows the live API status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ data: { status: 'ok', version: '0.1.0' } }), {
          status: 200,
        }),
      ),
    );

    renderAt('/');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      /tell me what you're craving/i,
    );
    expect(await screen.findByText('API online · v0.1.0')).toBeInTheDocument();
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
});
