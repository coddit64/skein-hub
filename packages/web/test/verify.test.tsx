import '@testing-library/jest-dom/vitest';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Verify } from '../src/pages/Verify.tsx';

afterEach(cleanup);

describe('verify page', () => {
  it('posts the code and navigates home', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({ user: { id: 'u1', email: 'a@e.com', tenantId: 't1' } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter initialEntries={['/verify?email=a%40e.com']}>
        <Routes>
          <Route path="/verify" element={<Verify />} />
          <Route path="/console" element={<div>dashboard page</div>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('heading', { name: /every agent\. one skein/i }),
    ).toBeTruthy();
    expect(screen.getByRole('group', { name: /theme/i })).toBeTruthy();
    expect(screen.getByText(/free and open source/i)).toBeTruthy();
    expect(screen.queryByText(/self-hosted/i)).toBeNull();
    fireEvent.change(screen.getByLabelText(/verification code/i), {
      target: { value: '12 34-56' },
    });
    expect(screen.getByLabelText(/verification code/i)).toHaveValue('123456');
    fireEvent.click(screen.getByRole('button', { name: /verify email/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/auth/signup/verify',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    expect(await screen.findByText('dashboard page')).toBeTruthy();
  });

  it('explains verification throttling', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ error: 'too many attempts' }, { status: 429 })),
    );
    render(
      <MemoryRouter initialEntries={['/verify?email=a%40e.com']}>
        <Routes>
          <Route path="/verify" element={<Verify />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/verification code/i), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: /verify email/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many attempts/i);
  });

  it('explains the resend cooldown', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ error: 'please wait' }, { status: 429 })),
    );
    render(
      <MemoryRouter initialEntries={['/verify?email=a%40e.com']}>
        <Routes>
          <Route path="/verify" element={<Verify />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /resend code/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/wait a minute/i);
  });

  it('asks the visitor to start from signup when the email is missing', () => {
    render(
      <MemoryRouter initialEntries={['/verify']}>
        <Routes>
          <Route path="/verify" element={<Verify />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByLabelText(/verification code/i)).toBeNull();
    expect(screen.getByRole('link', { name: /create an account/i })).toHaveAttribute(
      'href',
      '/signup',
    );
  });
});
