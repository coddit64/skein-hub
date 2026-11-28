import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Audit } from '../src/pages/Audit.tsx';

describe('audit', () => {
  it('renders audit entries', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          entries: [
            { id: 'e1', actor: 'admin', action: 'task.create', target: 't1', at: '2026-11-20' },
          ],
        }),
      }),
    );
    render(
      <MemoryRouter>
        <Audit />
      </MemoryRouter>,
    );
    expect(await screen.findByText('task.create')).toBeTruthy();
  });
});
