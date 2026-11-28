import '@testing-library/jest-dom/vitest';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Landing } from '../src/pages/Landing.tsx';

afterEach(cleanup);

function stubFetch(me: 'signed-in' | 'anonymous', signupEnabled: boolean) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('/auth/config')) return Response.json({ signupEnabled });
      if (url.includes('/auth/me')) {
        return me === 'signed-in'
          ? Response.json({ user: { id: 'u1', email: 'a@e.com' } })
          : Response.json({ error: 'unauthorized' }, { status: 401 });
      }
      return Response.json({}, { status: 404 });
    }),
  );
}

describe('public landing page', () => {
  it('presents the product and routes visitors to signup', async () => {
    stubFetch('anonymous', true);
    render(
      <MemoryRouter>
        <Landing />
      </MemoryRouter>,
    );

    expect(
      screen.getAllByRole('heading', { name: /every agent\. one skein\./i }).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByRole('heading', { name: /your agents are scattered/i }),
    ).toBeTruthy();
    expect(screen.getAllByText(/no inbound ports/i).length).toBeGreaterThan(0);
    const createLinks = await screen.findAllByRole('link', { name: /create your hub/i });
    expect(createLinks.every((link) => link.getAttribute('href') === '/signup')).toBe(true);
    expect(createLinks.length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: 'Sign in' })[0]).toHaveAttribute(
      'href',
      '/login',
    );
  });

  it('sends a signed-in visitor back to the control room', async () => {
    stubFetch('signed-in', true);
    render(
      <MemoryRouter>
        <Landing />
      </MemoryRouter>,
    );

    const open = await screen.findAllByRole('link', { name: /open dashboard/i });
    expect(open.length).toBeGreaterThan(0);
    expect(open.every((link) => link.getAttribute('href') === '/console')).toBe(true);
  });
});
