import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClaudeAdapter } from '../src/adapters/claude.js';

const ctx = () => ({ homeDir: mkdtempSync(join(tmpdir(), 'home-')), hostName: 'server1' });
const base = {
  taskId: 't',
  prompt: 'fix it',
  cwd: '/srv/app',
  model: { provider: 'openrouter' as const, modelId: 'anthropic/claude-opus-5-5' },
  maxBudgetUsd: null,
  env: {},
};

describe('claude run', () => {
  it('builds policy-specific commands', () => {
    const a = createClaudeAdapter();
    const readOnly = a.buildRunCommand(ctx(), { ...base, policy: 'read_only' });
    expect(readOnly.args).toContain('--permission-mode');
    expect(readOnly.args[readOnly.args.indexOf('--permission-mode') + 1]).toBe('plan');
    expect(readOnly.args).toContain('anthropic/claude-opus-5-5');

    const full = a.buildRunCommand(ctx(), { ...base, policy: 'full' });
    expect(full.args[full.args.indexOf('--permission-mode') + 1]).toBe('bypassPermissions');
  });

  it('maps assistant text, tool calls, and the final result', () => {
    const a = createClaudeAdapter();
    expect(
      a.parseRunLine(
        JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } }),
      ),
    ).toEqual([{ type: 'text', data: { text: 'hi' } }]);
    expect(
      a.parseRunLine(
        JSON.stringify({
          type: 'assistant',
          message: { content: [{ type: 'tool_use', name: 'Bash', input: { cmd: 'ls' } }] },
        }),
      ),
    ).toEqual([{ type: 'tool_call', data: { name: 'Bash', input: { cmd: 'ls' } } }]);
    expect(a.parseRunLine(JSON.stringify({ type: 'result', result: 'done' }))).toEqual([
      { type: 'text', data: { text: 'done' }, final: true },
    ]);
    expect(a.parseRunLine('not json')).toEqual([]);
  });
});
