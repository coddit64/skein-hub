import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Home } from '../src/pages/Home.tsx';

describe('home dashboard', () => {
  it('summarises the fleet and links each widget', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/hosts')) {
        return Response.json([
          {
            id: 'h1',
            name: 'server1',
            status: 'online',
            os: 'linux',
            arch: 'x64',
            labels: {},
            agents: [
              { id: 'claude', installed: true, version: '2.1.329', enabled: true, defaultModel: null },
            ],
          },
        ]);
      }
      if (url.endsWith('/tasks')) {
        return Response.json({
          tasks: [
            {
              id: 't1',
              hostId: 'h1',
              agent: 'claude',
              projectId: null,
              promptPreview: 'Add retries',
              state: 'running',
              origin: 'human',
              parentTaskId: null,
              depth: 0,
              createdAt: new Date().toISOString(),
              finishedAt: null,
            },
          ],
        });
      }
      if (url.endsWith('/questions')) {
        return Response.json({
          questions: [{ id: 'q1', task_id: 't1', prompt: 'Continue?', asked_at: '', host_id: 'h1', agent: 'claude' }],
        });
      }
      if (url.endsWith('/approvals')) return Response.json({ approvals: [] });
      if (url.includes('/device/pending')) return Response.json({ devices: [] });
      if (url.endsWith('/provider-keys')) {
        return Response.json({
          keys: [{ id: 'k1', provider: 'openrouter', label: 'prod', fingerprint: 'abc', grants: [{ hostId: 'h1', state: 'applied' }] }],
        });
      }
      if (url.includes('/audit')) {
        return Response.json({
          entries: [{ id: 'a1', actor: 'admin', action: 'task.create', target: 't1', at: new Date().toISOString() }],
        });
      }
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Control room' })).toBeTruthy();
    expect(screen.getByRole('region', { name: /install skein on a host/i })).toBeTruthy();
    const telemetry = screen.getByRole('region', { name: 'Fleet telemetry' });
    expect(within(telemetry).getAllByRole('link')).toHaveLength(4);
    expect(screen.getByRole('region', { name: 'Fleet' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Needs attention' })).toBeTruthy();
    expect(screen.getByText('server1')).toBeTruthy();
    expect(screen.getByText('Add retries')).toBeTruthy();
    expect(screen.getByRole('link', { name: /questions waiting/i })).toHaveAttribute(
      'href',
      '/questions',
    );
    expect(screen.getByRole('link', { name: /new task/i })).toHaveAttribute('href', '/tasks');
    expect(
      within(screen.getByRole('link', { name: /hosts without a key/i })).getByText('0'),
    ).toBeTruthy();
  });
});
