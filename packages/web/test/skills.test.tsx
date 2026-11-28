import '@testing-library/jest-dom/vitest';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Skills } from '../src/pages/Skills.tsx';

afterEach(() => cleanup());

describe('skills page', () => {
  it('shows the paginated catalog with install actions', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/skills/catalog')) {
          return Response.json({
            entries: Array.from({ length: 8 }, (_, index) => ({
              id: `entry-${index}`,
              name: `skill-${index}`,
              title: `Skill ${index}`,
              description: `Catalog skill ${index}`,
              category: index % 2 ? 'Engineering' : 'Testing',
              source: 'https://github.com/example/skills',
              license: 'MIT',
              author: 'example',
              fileCount: 1,
            })),
          });
        }
        if (url.endsWith('/skills')) return Response.json({ skills: [] });
        if (url.endsWith('/hosts')) {
          return Response.json([
            { id: 'h1', name: 'server1', status: 'online', labels: {}, agents: [] },
          ]);
        }
        return Response.json({}, { status: 404 });
      }),
    );
    render(
      <MemoryRouter>
        <Skills />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Skill 0')).toBeTruthy();
    expect(screen.getByText('1–6 of 8')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Install' })).toHaveLength(6);
  });
});
