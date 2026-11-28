import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Host } from '../src/pages/Host.tsx';

function mockFetch() {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/token') && init?.method === 'POST') {
      return Response.json({ token: 'new-token-123' });
    }
    if (url.startsWith('/api/v1/hosts/h1') && init?.method === 'DELETE') {
      return Response.json({ ok: true });
    }
    if (url.endsWith('/config')) {
      return Response.json({
        host: { id: 'h1', name: 'server1', status: 'online', pubkeyVerifiedAt: null },
        desired: {
          agents: [],
          defaultAgent: null,
          defaultProject: null,
          projects: [],
          labels: {},
          maxPolicy: 'workspace',
          delegationPolicy: 'auto',
        },
        observed: { agents: [] },
      });
    }
    if (url.includes('/models')) return Response.json({ models: [] });
    if (url.includes('/provider-keys')) return Response.json({ keys: [] });
    return Response.json({}, { status: 404 });
  });
}

describe('host revoke and rotate', () => {
  it('rotates and revokes a host', async () => {
    vi.stubGlobal('fetch', mockFetch());
    vi.stubGlobal('confirm', () => true);

    render(
      <MemoryRouter initialEntries={['/hosts/h1']}>
        <Routes>
          <Route path="/hosts/:id" element={<Host />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /rotate token/i }));
    expect(await screen.findByText(/new-token-123/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /revoke host/i }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/v1/hosts/h1',
        expect.objectContaining({ method: 'DELETE' }),
      ),
    );
  });
});
