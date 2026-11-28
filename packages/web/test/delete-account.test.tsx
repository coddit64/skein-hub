import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DeleteAccount } from '../src/pages/DeleteAccount.tsx';

describe('delete account page', () => {
  it('confirms a token and reports the scheduled deletion', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ ok: true, status: 'scheduled' }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter initialEntries={['/account/delete#token=abc123456789']}>
        <DeleteAccount />
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/account/deletion/confirm',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    expect(await screen.findByText(/scheduled for deletion/i)).toBeTruthy();
  });

  it('cancels a token and reports the restored workspace', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter initialEntries={['/account/delete#cancel=abc123456789']}>
        <DeleteAccount />
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/account/deletion/cancel',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    expect(await screen.findByText(/deletion cancelled/i)).toBeTruthy();
  });
});
