import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Admin } from '../src/pages/Admin.tsx';

describe('admin page', () => {
  it('lists tenants and their users', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          tenants: [
            {
              id: 't1',
              name: 'acme',
              createdAt: '2026-01-01T00:00:00.000Z',
              hostCount: 2,
              users: [
                { id: 'u1', email: 'owner@acme.test', platformAdmin: false, createdAt: '' },
              ],
            },
          ],
        }),
      ),
    );
    render(<Admin />);
    expect((await screen.findAllByText('acme')).length).toBeGreaterThan(0);
    expect(screen.getByText('owner@acme.test')).toBeTruthy();
    expect(screen.getByText(/2 host/)).toBeTruthy();
  });
});
