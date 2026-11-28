import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Tasks } from '../src/pages/Tasks.tsx';

describe('tasks page', () => {
  it('lists tasks and posts a new one', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/hosts')) {
        return Response.json([
          {
            id: 'h1',
            name: 'server1',
            status: 'online',
            labels: {},
            maxPolicy: 'workspace',
            agents: [],
          },
        ]);
      }
      if (url.endsWith('/models')) return Response.json({ models: [] });
      if (url.endsWith('/templates')) return Response.json({ templates: [] });
      if (url.endsWith('/tasks') && init?.method === 'POST') {
        return Response.json({ taskId: 't1' });
      }
      if (url.endsWith('/tasks')) {
        return Response.json({
          tasks: [
            {
              id: 't1',
              hostId: 'h1',
              agent: 'claude',
              projectId: null,
              promptPreview: 'old task',
              state: 'succeeded',
              origin: 'human',
              parentTaskId: null,
              depth: 0,
              createdAt: '',
              finishedAt: '',
            },
          ],
        });
      }
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <Tasks />
      </MemoryRouter>,
    );

    expect(await screen.findByText('old task')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/prompt/i), { target: { value: 'run tests' } });
    fireEvent.click(screen.getByRole('button', { name: /start task/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/tasks',
        expect.objectContaining({ method: 'POST' }),
      ),
    );

    fireEvent.change(screen.getByLabelText(/^agent$/i), { target: { value: 'pi' } });
    expect(screen.getByText(/pi requires full policy/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /start task/i })).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/^policy$/i), { target: { value: 'full' } });
    expect(screen.getByText(/this host caps tasks at workspace/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /start task/i })).toBeDisabled();
  });
});
