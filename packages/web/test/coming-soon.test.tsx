import '@testing-library/jest-dom/vitest';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ComingSoon } from '../src/pages/ComingSoon.tsx';

describe('coming soon', () => {
  it('shows agent, identity and enterprise roadmap items with brand images', () => {
    render(
      <MemoryRouter>
        <ComingSoon />
      </MemoryRouter>,
    );
    for (const name of [
      'Hermes Agent',
      'Codex Agent',
      'Antigravity Agent',
      'DeepSeek Code',
      'GLM Code',
      'Aider',
      'Qwen Code',
      'Kimi CLI',
      'Cline',
      'Goose',
      'OpenHands',
      'Local inference & routing',
      'Git & pull-request workflows',
      'Sandboxed tasks & guardrails',
      'OAuth / OIDC',
      'RBAC',
      'Per-project/team budgets',
      'Dedicated HA hub + managed backups',
      'SLA & support tiers',
      'Host scheduling by labels',
      'Object-storage backups',
      'PostgreSQL / HA option',
      'OpenTelemetry',
      'Prompt & tool-call tracing',
      'Task replay & diff review',
      'Mobile app & push',
      'TUI & API SDK',
      'Teams & Enterprise',
    ]) {
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    }
    expect(screen.getByAltText('Nous Research logo')).toHaveAttribute(
      'src',
      '/logos/hermes.svg',
    );
    expect(screen.getByAltText('OpenAI logo')).toHaveAttribute('src', '/logos/codex.svg');
    expect(screen.getByAltText('Google logo')).toHaveAttribute(
      'src',
      '/logos/antigravity.svg',
    );
  });
});
