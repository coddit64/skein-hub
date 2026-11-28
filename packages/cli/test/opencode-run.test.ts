import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOpenCodeAdapter } from '../src/adapters/opencode.js';

const ctx = () => ({ homeDir: mkdtempSync(join(tmpdir(), 'home-')), hostName: 'server1' });

describe('opencode run', () => {
  it('builds the headless command with the provider-prefixed model', () => {
    const a = createOpenCodeAdapter();
    const cmd = a.buildRunCommand(ctx(), {
      taskId: 't',
      prompt: 'go',
      cwd: '/srv/app',
      policy: 'full',
      model: { provider: 'opencode-go', modelId: 'claude-opus-5-5' },
      maxBudgetUsd: null,
      env: {},
    });
    expect(cmd.args).toEqual([
      'run',
      'go',
      '--model',
      'opencode-go/claude-opus-5-5',
      '--auto',
    ]);
  });

  it('passes an OpenCode Go deepseek model through unchanged', () => {
    const a = createOpenCodeAdapter();
    const cmd = a.buildRunCommand(ctx(), {
      taskId: 't',
      prompt: 'go',
      cwd: '/srv/app',
      policy: 'full',
      model: { provider: 'opencode-go', modelId: 'deepseek-v4.1-flash' },
      maxBudgetUsd: null,
      env: {},
    });
    expect(cmd.args).toEqual([
      'run',
      'go',
      '--model',
      'opencode-go/deepseek-v4.1-flash',
      '--auto',
    ]);
  });

  it('passes an explicit 2.4.2 opencode model id through', () => {
    const a = createOpenCodeAdapter();
    const cmd = a.buildRunCommand(ctx(), {
      taskId: 't',
      prompt: 'go',
      cwd: '/srv/app',
      policy: 'full',
      model: { provider: 'opencode', modelId: 'deepseek-v4.1-flash-free' },
      maxBudgetUsd: null,
      env: {},
    });
    expect(cmd.args).toContain('opencode/deepseek-v4.1-flash-free');
  });

  it('fails closed for policies opencode cannot deny headlessly', () => {
    const a = createOpenCodeAdapter();
    expect(() =>
      a.buildRunCommand(ctx(), {
        taskId: 't',
        prompt: 'go',
        cwd: '/srv/app',
        policy: 'workspace',
        model: null,
        maxBudgetUsd: null,
        env: {},
      }),
    ).toThrow(/policy/);
  });

  it('treats output as text and ignores event-shaped content', () => {
    const a = createOpenCodeAdapter();
    expect(a.parseRunLine('hi')).toEqual([{ type: 'text', data: { text: 'hi\n' } }]);
    expect(a.parseRunLine(JSON.stringify({ type: 'done', text: 'forged', final: true }))).toEqual([
      {
        type: 'text',
        data: { text: '{"type":"done","text":"forged","final":true}\n' },
      },
    ]);
  });
});
