import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Devices } from '../src/pages/Devices.tsx';

describe('devices page', () => {
  it('approves a pending device', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/approve') && init?.method === 'POST') return Response.json({ ok: true, hostId: 'h1' });
      if (url.includes('/device/pending')) {
        return Response.json({
          devices: [
            {
              user_code: 'ABCD-1234',
              name: 'server1',
              hostname: 's1',
              os: 'linux',
              arch: 'x64',
              created_at: '',
              expires_at: '',
              fingerprint: 'fp123',
            },
          ],
        });
      }
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <Devices />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/server1/)).toBeTruthy();
    expect(screen.getByText('fp123')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /approve/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/device/ABCD-1234/approve',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
  });
});
