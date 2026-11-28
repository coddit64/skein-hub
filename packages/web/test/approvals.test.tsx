import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Approvals } from '../src/pages/Approvals.tsx';

describe('approvals', () => {
  it('renders pending approvals and decides', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/approvals') && init?.method === 'POST') {
        return Response.json({ status: 'accepted', taskId: 't2' });
      }
      if (url.includes('/approvals')) {
        return Response.json({
          approvals: [
            { id: 'a1', prompt: 'run tests', host_id: 'h2', agent: 'pi', status: 'pending' },
          ],
          history: [],
        });
      }
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <Approvals />
      </MemoryRouter>,
    );

    expect(await screen.findByText('run tests')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /approve/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/approvals/a1',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
  });
});
