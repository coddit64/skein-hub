import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Host } from '../src/pages/Host.tsx';

describe('host friendly name', () => {
  it('shows the friendly name and saves a new one', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/config')) {
        return Response.json({
          host: {
            id: 'h1',
            name: 'server1',
            friendlyName: 'thanos',
            status: 'online',
            os: 'linux',
            arch: 'x64',
            pubkeyVerifiedAt: null,
          },
          desired: {
            agents: [{ id: 'claude', enabled: true, defaultModel: null }],
            defaultAgent: 'claude',
            defaultProject: null,
            projects: [],
            labels: {},
            maxPolicy: 'workspace',
            delegationPolicy: 'auto',
          },
          observed: { agents: [{ id: 'claude', installed: true, version: '2.1.329' }] },
        });
      }
      if (url.includes('/models')) return Response.json({ models: [] });
      if (url.includes('/provider-keys')) return Response.json({ keys: [] });
      if (url.includes('/toolchains')) {
        return Response.json({ commands: { claude: 'install-claude' }, archCommands: {} });
      }
      if (url.startsWith('/api/v1/hosts/h1') && init?.method === 'PATCH') {
        return Response.json({ desired: {} });
      }
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter initialEntries={['/hosts/h1']}>
        <Routes>
          <Route path="/hosts/:id" element={<Host />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'thanos (server1)' })).toBeTruthy();
    const hint = screen.getByText(/Shown as/);
    expect(hint).toHaveTextContent('Shown as "thanos (server1)"');
    expect(hint).not.toHaveTextContent('Thanos');
    fireEvent.change(screen.getByLabelText(/friendly name/i), {
      target: { value: 'hulk' },
    });
    expect(screen.getByText(/Shown as/)).toHaveTextContent('Shown as "hulk (server1)"');
    fireEvent.click(screen.getByRole('button', { name: /save name/i }));

    await waitFor(() => {
      const patch = fetchMock.mock.calls.find(
        ([url, init]) => url === '/api/v1/hosts/h1' && init?.method === 'PATCH',
      );
      expect(String(patch?.[1]?.body)).toContain('"friendlyName":"hulk"');
    });
  });
});
