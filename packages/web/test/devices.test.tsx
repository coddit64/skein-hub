import '@testing-library/jest-dom/vitest';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Devices } from '../src/pages/Devices.tsx';

afterEach(cleanup);

describe('devices page', () => {
  it('approves the code from the query string', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/approve') && init?.method === 'POST') return Response.json({ ok: true, hostId: 'h1' });
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter initialEntries={['/device?code=ABCD-1234']}>
        <Devices />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText(/device code/i)).toHaveValue('ABCD-1234');
    fireEvent.click(screen.getByRole('button', { name: /approve/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/device/ABCD-1234/approve',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
  });

  it('denies a manually entered code', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/deny') && init?.method === 'POST') return Response.json({ ok: true });
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <Devices />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/device code/i), {
      target: { value: 'WXYZ-9876' },
    });
    fireEvent.click(screen.getByRole('button', { name: /deny/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/device/WXYZ-9876/deny',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
  });
});
