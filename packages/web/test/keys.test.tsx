import '@testing-library/jest-dom/vitest';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { generateHostKeypair } from '@skein/shared';
import { Keys } from '../src/pages/Keys.tsx';

const { publicKey } = generateHostKeypair();
const hosts = [
  { id: 'h1', name: 'server1', pubkey: publicKey, fingerprint: 'fp', pubkeyVerifiedAt: null },
];

const storedKey = {
  id: 'k0',
  provider: 'openrouter',
  label: 'old',
  fingerprint: 'abcd-1234',
  grants: [{ hostId: 'h1', state: 'active', lastError: null, updatedAt: '' }],
};

function mockFetch(keys: unknown[]) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/hosts')) return Response.json(hosts);
    if (url.endsWith('/provider-keys') && init?.method === 'POST') {
      return Response.json({ keyId: 'k1' });
    }
    if (url.endsWith('/provider-keys') && init?.method === 'DELETE') {
      return Response.json({ ok: true });
    }
    if (url.endsWith('/grants') && init?.method === 'POST') {
      return Response.json({ ok: true });
    }
    if (url.endsWith('/provider-keys')) return Response.json({ keys });
    return Response.json({}, { status: 404 });
  });
}

afterEach(cleanup);

describe('keys page', () => {
  it('seals in the browser and posts ciphertext only', async () => {
    const fetchMock = mockFetch([]);
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <Keys />
      </MemoryRouter>,
    );

    fireEvent.change(await screen.findByLabelText(/provider key/i), {
      target: { value: 'sk-or-plainsecret' },
    });
    fireEvent.change(screen.getByLabelText(/label/i), { target: { value: 'main' } });
    fireEvent.click(screen.getByLabelText(/server1/));
    fireEvent.click(screen.getByLabelText(/i verified/i));
    const button = screen.getByRole('button', { name: /add key/i });
    expect(button).toBeEnabled();
    fireEvent.submit(button.closest('form')!);

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([url, init]) => String(url).endsWith('/provider-keys') && init?.method === 'POST',
      );
      expect(post).toBeTruthy();
    });
    const post = fetchMock.mock.calls.find(
      ([url, init]) => String(url).endsWith('/provider-keys') && init?.method === 'POST',
    )!;
    const body = JSON.parse(String(post[1]?.body));
    expect(JSON.stringify(body)).not.toContain('plainsecret');
    expect(body.grants[0].sealedBlob).toBeTruthy();
    expect(body.confirmedFingerprints.h1).toBe('fp');
  });

  it('lists stored keys and revokes a grant', async () => {
    const fetchMock = mockFetch([storedKey]);
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <Keys />
      </MemoryRouter>,
    );

    expect(await screen.findByText('old')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /revoke/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/provider-keys/k0/grants/h1',
        expect.objectContaining({ method: 'DELETE' }),
      ),
    );
  });

  it('treats an applied grant as healthy', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch([
        {
          ...storedKey,
          grants: [{ hostId: 'h1', state: 'applied', lastError: null, updatedAt: '' }],
        },
      ]),
    );
    render(
      <MemoryRouter>
        <Keys />
      </MemoryRouter>,
    );
    expect(await screen.findByText('old')).toBeTruthy();
    expect(screen.queryByText(/have no provider key/i)).toBeNull();
  });

  it('grants an existing key to a host after re-entering the provider key', async () => {
    const fetchMock = mockFetch([{ ...storedKey, grants: [] }]);
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter>
        <Keys />
      </MemoryRouter>,
    );

    expect(await screen.findByText('old')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /grant to host/i }));
    fireEvent.change(screen.getByLabelText(/re-enter provider key/i), {
      target: { value: 'sk-or-plainsecret' },
    });
    fireEvent.change(screen.getByLabelText(/grant to host/i), { target: { value: 'h1' } });
    fireEvent.click(screen.getByLabelText(/i verified/i));
    fireEvent.click(screen.getByRole('button', { name: /^grant key$/i }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/provider-keys/k0/grants',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    const post = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/provider-keys/k0/grants') && init?.method === 'POST',
    )!;
    const body = JSON.parse(String(post[1]?.body));
    expect(JSON.stringify(body)).not.toContain('plainsecret');
    expect(body.hostId).toBe('h1');
    expect(body.sealedBlob).toBeTruthy();
  });

  it('warns when a host has no provider key', async () => {
    vi.stubGlobal('fetch', mockFetch([]));
    render(
      <MemoryRouter>
        <Keys />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/have no provider key/i)).toBeTruthy();
  });
});
