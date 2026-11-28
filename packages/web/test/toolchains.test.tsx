import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Toolchains } from '../src/pages/Toolchains.tsx';

describe('toolchains page', () => {
  it('edits and saves the install commands', async () => {
    const config = {
      commands: { claude: 'install-claude', opencode: '', pi: '' },
      archCommands: { x64: { claude: 'install-claude-x64' } },
    };
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') return Response.json(JSON.parse(String(init.body)));
      return Response.json(config);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<Toolchains />);
    const input = await screen.findByDisplayValue('install-claude');
    fireEvent.change(input, { target: { value: 'curl claude' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/toolchains',
        expect.objectContaining({ method: 'PUT' }),
      ),
    );
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(String(put?.[1]?.body)).toContain('curl claude');
    expect(String(put?.[1]?.body)).toContain('install-claude-x64');
  });
});
