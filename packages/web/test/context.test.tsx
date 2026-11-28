import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Context } from '../src/pages/Context.tsx';

describe('context page', () => {
  it('loads, saves, and previews the playbook', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/context') && init?.method === 'PUT') {
        return Response.json({ playbook: 'New playbook' });
      }
      if (url.endsWith('/context')) return Response.json({ playbook: 'Old playbook' });
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <Context />
      </MemoryRouter>,
    );

    const area = await screen.findByLabelText(/playbook/i);
    expect((area as HTMLTextAreaElement).value).toBe('Old playbook');
    fireEvent.change(area, { target: { value: 'New playbook' } });
    fireEvent.click(screen.getByRole('button', { name: /save playbook/i }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/context',
        expect.objectContaining({ method: 'PUT' }),
      ),
    );
    expect(await screen.findByText('Saved')).toBeTruthy();
  });
});
