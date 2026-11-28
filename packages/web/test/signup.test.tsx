import '@testing-library/jest-dom/vitest';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Signup } from '../src/pages/Signup.tsx';

afterEach(cleanup);

describe('signup page', () => {
  it('posts signup and navigates to verification', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter initialEntries={['/signup']}>
        <Routes>
          <Route path="/signup" element={<Signup />} />
          <Route path="/verify" element={<div>verify page</div>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText(/free and open source/i)).toBeTruthy();
    expect(screen.queryByText(/self-hosted/i)).toBeNull();
    fireEvent.change(screen.getByLabelText(/workspace name/i), { target: { value: 'acme' } });
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'a@e.com' } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'password-12345' } });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: 'password-12345' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create account/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/auth/signup',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    expect(await screen.findByText('verify page')).toBeTruthy();
  });

  it('explains when the email domain is disposable', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { error: 'disposable email addresses are not allowed' },
          { status: 422 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter initialEntries={['/signup']}>
        <Routes>
          <Route path="/signup" element={<Signup />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByText(/self-hosted/i)).toBeNull();
    fireEvent.change(screen.getByLabelText(/workspace name/i), { target: { value: 'acme' } });
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'a@mailinator.com' } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'password-12345' } });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: 'password-12345' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/disposable email/i);
  });
});
