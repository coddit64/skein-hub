import '@testing-library/jest-dom/vitest';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Host } from '../src/pages/Host.tsx';

afterEach(cleanup);

function hostFetch() {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/dl/version') return new Response('0.2.0', { status: 200 });
    if (url.endsWith('/config')) {
      return Response.json({
        host: {
          id: 'h1',
          name: 'server1',
          status: 'online',
          pubkeyVerifiedAt: null,
          skeinVersion: '0.1.0',
          updateRing: 'stable',
        },
        desired: {
          agents: [
            {
              id: 'claude',
              enabled: true,
              defaultModel: {
                provider: 'openrouter',
                modelId: 'anthropic/claude-opus-5-5',
              },
            },
          ],
          defaultAgent: 'claude',
          defaultProject: null,
          projects: [{ name: 'app', path: '/srv/app' }],
          labels: { role: 'frontend' },
          maxPolicy: 'workspace',
          delegationPolicy: 'auto',
        },
        observed: { agents: [{ id: 'claude', installed: true, version: '2.1.329' }] },
      });
    }
    if (url.includes('/models')) {
      return Response.json({
        models: [
          {
            provider: 'openrouter',
            modelId: 'anthropic/claude-opus-5-5',
            displayName: 'Claude Opus 5.5',
            context: 1000,
            agentIds: {},
          },
          {
            provider: 'openrouter',
            modelId: 'deepseek/deepseek-v4.1-flash',
            displayName: 'DeepSeek V4.1 Flash',
            context: 1000,
            agentIds: {},
          },
        ],
      });
    }
    if (url.includes('/provider-keys')) {
      return Response.json({
        keys: [
          {
            id: 'k1',
            provider: 'openrouter',
            label: 'prod',
            fingerprint: 'abc',
            grants: [
              {
                hostId: 'h1',
                state: 'applied',
                lastError: null,
                updatedAt: new Date().toISOString(),
              },
            ],
          },
        ],
      });
    }
    if (url.startsWith('/api/v1/hosts/h1') && init?.method === 'PATCH') {
      return Response.json({ desired: {} });
    }
    if (url === '/api/v1/hosts/h1/update' && init?.method === 'POST') {
      return Response.json({ ok: true, ring: 'stable' });
    }
    return Response.json({}, { status: 404 });
  });
}

function renderHost() {
  render(
    <MemoryRouter initialEntries={['/hosts/h1']}>
      <Routes>
        <Route path="/hosts/:id" element={<Host />} />
      </Routes>
    </MemoryRouter>,
  );
}

function patchCall(fetchMock: ReturnType<typeof hostFetch>) {
  return fetchMock.mock.calls.find(
    ([url, init]) => String(url) === '/api/v1/hosts/h1' && init?.method === 'PATCH',
  );
}

describe('host detail', () => {
  it('renders settings, observed agents, key state, and patches toggles', async () => {
    const fetchMock = hostFetch();
    vi.stubGlobal('fetch', fetchMock);
    renderHost();

    expect(await screen.findByText('server1')).toBeTruthy();
    expect(screen.queryByText(/no provider key granted/i)).toBeNull();
    expect(screen.getByText('2.1.329')).toBeTruthy();
    expect(screen.getByLabelText(/default agent/i)).toBeTruthy();
    expect(screen.getByRole('heading', { name: /keys/i })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /context/i })).toBeTruthy();
    expect(await screen.findByText(/skein 0\.2\.0 is available/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /update host/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/hosts/h1/update',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    const updateNotice = await screen.findByText(/update requested/i);
    expect(updateNotice.closest('.notice')).toHaveClass('info');

    fireEvent.click(screen.getByLabelText(/enable claude/i));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/hosts/h1',
        expect.objectContaining({ method: 'PATCH' }),
      ),
    );
  });

  it('saves an agent model only when Save model is clicked', async () => {
    const fetchMock = hostFetch();
    vi.stubGlobal('fetch', fetchMock);
    renderHost();

    expect(await screen.findByText('server1')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/model for claude/i), {
      target: { value: 'openrouter|deepseek/deepseek-v4.1-flash' },
    });
    expect(patchCall(fetchMock)).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: /save model/i }));
    await waitFor(() => expect(patchCall(fetchMock)).toBeTruthy());
    const body = JSON.parse(String(patchCall(fetchMock)![1]?.body));
    expect(body.agents[0].defaultModel).toEqual({
      provider: 'openrouter',
      modelId: 'deepseek/deepseek-v4.1-flash',
    });
  });

  it('saves the max policy only when Save policy is clicked', async () => {
    const fetchMock = hostFetch();
    vi.stubGlobal('fetch', fetchMock);
    renderHost();

    expect(await screen.findByText('server1')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/max policy/i), { target: { value: 'full' } });
    expect(patchCall(fetchMock)).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: /save policy/i }));
    await waitFor(() => expect(patchCall(fetchMock)).toBeTruthy());
    expect(JSON.parse(String(patchCall(fetchMock)![1]?.body))).toMatchObject({
      maxPolicy: 'full',
    });
  });
});
