import '@testing-library/jest-dom/vitest';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Fleet } from '../src/pages/Fleet.tsx';

afterEach(() => cleanup());

describe('fleet', () => {
  it('renders hosts and their status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('/dl/version')) return new Response('0.2.0', { status: 200 });
        return {
          ok: true,
          json: async () => [
            {
              id: 'h1',
              name: 'server1',
              status: 'online',
              lastSeen: new Date().toISOString(),
              labels: { role: 'frontend' },
              skeinVersion: '0.1.0',
              agents: [{ id: 'claude', enabled: true, defaultModel: null }],
            },
          ],
        };
      }),
    );
    render(
      <MemoryRouter>
        <Fleet />
      </MemoryRouter>,
    );
    expect(await screen.findByText('server1')).toBeTruthy();
    expect(screen.getByRole('region', { name: /install skein on a host/i })).toBeTruthy();
    expect(await screen.findByText(/update available/i)).toBeTruthy();
    expect(screen.getAllByText(/online/i).length).toBeGreaterThan(0);
  });

  it('filters by status, name, labels and multiple agents', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [
          {
            id: 'h1',
            name: 'alpha',
            status: 'online',
            lastSeen: '',
            labels: { role: 'frontend' },
            agents: [{ id: 'claude', enabled: true, installed: true, defaultModel: null }],
          },
          {
            id: 'h2',
            name: 'beta',
            status: 'offline',
            lastSeen: '',
            labels: {},
            agents: [{ id: 'pi', enabled: true, installed: true, defaultModel: null }],
          },
          {
            id: 'h3',
            name: 'gamma',
            status: 'online',
            lastSeen: '',
            labels: { role: 'backend' },
            agents: [
              { id: 'claude', enabled: true, installed: true, defaultModel: null },
              { id: 'pi', enabled: true, installed: true, defaultModel: null },
            ],
          },
        ],
      }),
    );
    render(
      <MemoryRouter>
        <Fleet />
      </MemoryRouter>,
    );
    expect(await screen.findByText('alpha')).toBeTruthy();

    const statusGroup = screen.getByRole('group', { name: /host status/i });
    fireEvent.click(within(statusGroup).getByRole('button', { name: 'offline' }));
    await waitFor(() => expect(screen.queryByText('alpha')).toBeNull());
    expect(screen.getByText('beta')).toBeTruthy();

    fireEvent.click(within(statusGroup).getByRole('button', { name: 'all' }));
    fireEvent.change(screen.getByLabelText(/search hosts/i), { target: { value: 'backend' } });
    await waitFor(() => expect(screen.queryByText('alpha')).toBeNull());
    expect(screen.getByText('gamma')).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/search hosts/i), { target: { value: '' } });
    fireEvent.click(screen.getAllByRole('button', { name: /^claude/i })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: /^pi/i })[0]);
    await waitFor(() => expect(screen.queryByText('alpha')).toBeNull());
    expect(screen.getByText('gamma')).toBeTruthy();
    expect(screen.queryByText('beta')).toBeNull();

    fireEvent.click(screen.getAllByRole('button', { name: /has labels/i })[0]);
    expect(screen.getByText('gamma')).toBeTruthy();
  });
});
