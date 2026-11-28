import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { TaskDetail } from '../src/pages/TaskDetail.tsx';

describe('task detail', () => {
  it('shows the transcript, answers a question, and cancels', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/events')) return Response.json({ events: [], state: 'running' });
      if (url.endsWith('/answer')) return Response.json({ ok: true });
      if (url.endsWith('/cancel')) return Response.json({ ok: true });
      return Response.json({
        task: {
          id: 't1',
          hostId: 'h1',
          agent: 'claude',
          projectId: null,
          prompt: 'go',
          promptPreview: 'go',
          state: 'running',
          origin: 'human',
          parentTaskId: null,
          depth: 0,
          createdAt: '',
          finishedAt: null,
        },
        events: [{ seq: 1, type: 'text.delta', at: '', data: { text: 'working' } }],
        pendingQuestion: { id: 'q1', prompt: 'Continue?' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const view = render(
      <MemoryRouter initialEntries={['/tasks/t1']}>
        <Routes>
          <Route path="/tasks/:id" element={<TaskDetail />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('working')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/answer/i), { target: { value: 'yes' } });
    fireEvent.click(screen.getByRole('button', { name: /send answer/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/questions/q1/answer',
        expect.objectContaining({ method: 'POST' }),
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/tasks/t1/cancel',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    view.unmount();
  });

  it('shows a question that arrives with the transcript', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/events')) return Response.json({ events: [], state: 'question_pending' });
        if (url.includes('/tree')) return Response.json({ tasks: [] });
        return Response.json({
          task: {
            id: 't1',
            hostId: 'h1',
            agent: 'claude',
            projectId: null,
            prompt: 'go',
            promptPreview: 'go',
            state: 'question_pending',
            origin: 'human',
            parentTaskId: null,
            depth: 0,
            createdAt: '',
            finishedAt: null,
          },
          events: [
            {
              seq: 1,
              type: 'question.created',
              at: '',
              data: { questionId: 'q1', prompt: 'Continue?' },
            },
          ],
          pendingQuestion: null,
        });
      }),
    );
    const view = render(
      <MemoryRouter initialEntries={['/tasks/t1']}>
        <Routes>
          <Route path="/tasks/:id" element={<TaskDetail />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Continue?')).toBeTruthy();
    view.unmount();
  });
});
