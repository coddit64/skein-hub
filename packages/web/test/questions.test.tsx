import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Questions } from '../src/pages/Questions.tsx';

describe('questions page', () => {
  it('lists pending questions and answers them', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/answer') && init?.method === 'POST') return Response.json({ ok: true });
      if (url.endsWith('/questions')) {
        return Response.json({
          questions: [
            {
              id: 'q1',
              task_id: 't1',
              prompt: 'Continue?',
              asked_at: '',
              host_id: 'h1',
              agent: 'claude',
            },
          ],
          history: [],
        });
      }
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <Questions />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Continue?')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/answer/i), { target: { value: 'yes' } });
    fireEvent.click(screen.getByRole('button', { name: /send answer/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/questions/q1/answer',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
  });
});
