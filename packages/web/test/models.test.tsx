import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Models } from '../src/pages/Models.tsx';

describe('models page', () => {
  it('groups models by provider and refreshes catalogs', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/auth/me')) {
        return Response.json({ user: { id: 'u', email: 'a@e.com', platformAdmin: true } });
      }
      if (url.endsWith('/admin/models/refresh') && init?.method === 'POST') {
        return Response.json({ openrouter: 3, opencode: 2, 'opencode-go': 1 });
      }
      return Response.json({
        models: [
          { provider: 'openrouter', modelId: 'deepseek/deepseek-v4.1-flash', displayName: 'DeepSeek', context: 1000000, agentIds: {} },
          { provider: 'opencode-go', modelId: 'deepseek-v4.1-flash', displayName: 'DeepSeek Go', context: 1000000, agentIds: {} },
        ],
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<Models />);
    expect(await screen.findByText('deepseek/deepseek-v4.1-flash')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /OpenCode Go/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /refresh catalogs/i }));
    await waitFor(() => expect(screen.getByText(/OpenRouter: 3/)).toBeTruthy());
  });
});
