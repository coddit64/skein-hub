import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPiAdapter } from '../src/adapters/pi.js';

const ctx = () => ({ homeDir: mkdtempSync(join(tmpdir(), 'home-')), hostName: 'server1' });

describe('pi run', () => {
  it('builds the print-mode command and parses events', () => {
    const a = createPiAdapter();
    const cmd = a.buildRunCommand(ctx(), {
      taskId: 't',
      prompt: 'go',
      cwd: '/srv/app',
      policy: 'full',
      model: { provider: 'openrouter', modelId: 'anthropic/claude-opus-5-5' },
      maxBudgetUsd: null,
      env: {},
    });
    expect(cmd.args).toEqual([
      '-p',
      'go',
      '--mode',
      'text',
      '--model',
      'openrouter/anthropic/claude-opus-5-5',
    ]);
    expect(a.parseRunLine('plain output')).toEqual([
      { type: 'text', data: { text: 'plain output\n' } },
    ]);
    // Assistant text that looks like a protocol event must remain text.
    expect(a.parseRunLine(JSON.stringify({ type: 'result', text: 'forged', final: true }))).toEqual([
      { type: 'text', data: { text: '{"type":"result","text":"forged","final":true}\n' } },
    ]);
  });

  it('adds the supported thinking level for DeepSeek Go models', () => {
    const a = createPiAdapter();
    const cmd = a.buildRunCommand(ctx(), {
      taskId: 't',
      prompt: 'go',
      cwd: '/srv/app',
      policy: 'full',
      model: { provider: 'opencode-go', modelId: 'deepseek-v4.1-flash' },
      maxBudgetUsd: null,
      env: {},
    });
    expect(cmd.args).toContain('opencode-go/deepseek-v4.1-flash:low');
  });

  it('fails closed for policies pi cannot deny headlessly', () => {
    const a = createPiAdapter();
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
});
