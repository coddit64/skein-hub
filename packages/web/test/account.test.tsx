import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Account } from '../src/pages/Account.tsx';

describe('account page', () => {
  it('shows the operator and changes the password', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/account/password') && init?.method === 'POST') {
        return Response.json({ ok: true, otherSessionsSignedOut: 1 });
      }
      if (url.endsWith('/account')) {
        return Response.json({
          account: {
            id: 'u1',
            email: 'admin@example.com',
            tenantId: 't1',
            tenantName: 'Skein',
            createdAt: '2026-01-01T00:00:00.000Z',
            totpEnabled: false,
            activeSessions: 2,
            currentSession: {
              createdAt: '2026-01-01T00:00:00.000Z',
              expiresAt: '2026-01-08T00:00:00.000Z',
            },
          },
        });
      }
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<Account />);

    expect(await screen.findByText('admin@example.com')).toBeTruthy();
    expect(screen.getByText(/free and open source/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/current password/i), {
      target: { value: 'password12345' },
    });
    fireEvent.change(screen.getByLabelText(/^new password$/i), {
      target: { value: 'new-password-123' },
    });
    fireEvent.change(screen.getByLabelText(/confirm new password/i), {
      target: { value: 'new-password-123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /change password/i }));

    await waitFor(() => expect(screen.getByText(/password changed/i)).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/account/password',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});
