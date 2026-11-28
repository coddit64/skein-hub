import '@testing-library/jest-dom/vitest';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Layout } from '../src/Layout.tsx';

afterEach(cleanup);

describe('layout navigation', () => {
  it('renders the menu and logs out', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/auth/me')) return Response.json({ user: { id: 'u1', email: 'a@e.com' } });
      if (url.includes('/auth/logout')) return Response.json({ ok: true });
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter initialEntries={['/fleet']}>
        <Routes>
          <Route
            path="*"
            element={
              <Layout>
                <div>content</div>
              </Layout>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('content')).toBeTruthy();
    expect(screen.getByText('Fleet control plane')).toBeTruthy();
    expect(screen.getByRole('navigation', { name: /main/i })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Control room' })).toHaveAttribute('href', '/console');
    expect(screen.getByRole('link', { name: 'Fleet' })).toHaveClass('active');
    expect(screen.getByRole('link', { name: 'Toolchains' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Account' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /log out/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/auth/logout',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
  });

  it('opens the command palette, filters pages, and closes on escape', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/auth/me')) return Response.json({ user: { id: 'u1', email: 'a@e.com' } });
        return Response.json({}, { status: 404 });
      }),
    );

    render(
      <MemoryRouter initialEntries={['/fleet']}>
        <Routes>
          <Route
            path="*"
            element={
              <Layout>
                <div>content</div>
              </Layout>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByText('content');
    fireEvent.click(screen.getByRole('button', { name: 'Open command palette' }));
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    expect(dialog).toBeTruthy();

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Search pages' }), {
      target: { value: 'toolchains' },
    });
    expect(within(dialog).getByRole('option', { name: /toolchains/i })).toBeTruthy();
    expect(within(dialog).queryByRole('option', { name: /fleet/i })).toBeNull();

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
