import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Host } from '../src/pages/Host.tsx';

describe('host agent install', () => {
  it('requests installation for a missing agent', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/config')) {
        return Response.json({
          host: { id: 'h1', name: 'server1', status: 'online', pubkeyVerifiedAt: null },
          desired: {
            agents: [{ id: 'claude', enabled: false, defaultModel: null }],
            defaultAgent: null,
            defaultProject: null,
            projects: [],
            labels: {},
            maxPolicy: 'workspace',
            delegationPolicy: 'auto',
          },
          observed: { agents: [{ id: 'claude', installed: false }] },
        });
      }
      if (url.includes('/models')) return Response.json({ models: [] });
      if (url.includes('/provider-keys')) return Response.json({ keys: [] });
      if (url.includes('/toolchains')) {
        return Response.json({
          nodeBase: 'https://nodejs.org/dist/latest-v22.x',
          commands: { claude: 'install-claude', opencode: '', pi: '' },
        });
      }
      if (url.includes('/agents/claude/install')) return Response.json({ ok: true });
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

    expect(await screen.findByText('not installed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /install claude/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/hosts/h1/agents/claude/install',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    expect(await screen.findByText(/install requested/i)).toBeTruthy();
  });
});
