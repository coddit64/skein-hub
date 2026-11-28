import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Fanout } from '../src/pages/Fanout.tsx';

describe('fan-out', () => {
  it('posts selected hosts and renders results', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/hosts')) {
        return Response.json([
          { id: 'h1', name: 'server1', status: 'online', labels: {}, agents: [] },
        ]);
      }
      if (url.endsWith('/fanout') && init?.method === 'POST') {
        return Response.json({ taskIds: ['t1'], errors: [] });
      }
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <Fanout />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByLabelText(/server1/));
    fireEvent.change(screen.getByLabelText(/prompt/i), { target: { value: 'status?' } });
    fireEvent.click(screen.getByRole('button', { name: /fan out/i }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/fanout',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    const post = fetchMock.mock.calls.find(
      ([url, init]) => String(url).endsWith('/fanout') && init?.method === 'POST',
    )!;
    expect(JSON.parse(String(post[1]?.body)).targets).toEqual([{ hostId: 'h1' }]);
    expect(await screen.findByText(/t1/)).toBeTruthy();
  });
});
