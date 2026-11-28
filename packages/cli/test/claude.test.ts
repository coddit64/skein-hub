import { describe, it, expect } from 'vitest';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  statSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClaudeAdapter } from '../src/adapters/claude.js';

const runner = { run: async () => ({ code: 0, stdout: '2.1.329 (Claude Code)', stderr: '' }) };
const ctx = () => ({ homeDir: mkdtempSync(join(tmpdir(), 'home-')), hostName: 'server1' });

describe('claude adapter', () => {
  it('writes gateway env per provider and preserves other settings', async () => {
    const c = ctx();
    mkdirSync(join(c.homeDir, '.claude'), { recursive: true });
    writeFileSync(join(c.homeDir, '.claude/settings.json'), JSON.stringify({ theme: 'dark' }));
    const a = createClaudeAdapter(runner);
    expect((await a.applyKey(c, 'openrouter', 'sk-or-key')).status).toBe('applied');
    const s = JSON.parse(readFileSync(join(c.homeDir, '.claude/settings.json'), 'utf8'));
    expect(s.theme).toBe('dark');
    expect(s.env.ANTHROPIC_BASE_URL).toBe('https://openrouter.ai/api');
    expect(s.env.ANTHROPIC_AUTH_TOKEN).toBe('sk-or-key');
    expect(s.env.ANTHROPIC_API_KEY).toBe('');
    expect(statSync(join(c.homeDir, '.claude/settings.json')).mode & 0o777).toBe(0o600);

    await a.applyKey(c, 'opencode-go', 'oc_sk-key');
    const g = JSON.parse(readFileSync(join(c.homeDir, '.claude/settings.json'), 'utf8'));
    expect(g.env.ANTHROPIC_BASE_URL).toBe('https://opencode.ai/inference/go/anthropic');
  });

  it('sets the model, writes an idempotent context block, and removes keys', async () => {
    const c = ctx();
    const a = createClaudeAdapter(runner);
    await a.applyModel(c, { provider: 'openrouter', modelId: 'anthropic/claude-opus-5-5' });
    const s = JSON.parse(readFileSync(join(c.homeDir, '.claude/settings.json'), 'utf8'));
    expect(s.env.ANTHROPIC_MODEL).toBe('anthropic/claude-opus-5-5');

    await a.writeContext(c, '<!-- skein:begin -->\nhello\n<!-- skein:end -->');
    await a.writeContext(c, '<!-- skein:begin -->\nhello again\n<!-- skein:end -->');
    const md = readFileSync(join(c.homeDir, '.claude/CLAUDE.md'), 'utf8');
    expect(md.match(/skein:begin/g)).toHaveLength(1);
    expect(md).toContain('hello again');

    await a.removeKey(c, 'openrouter');
    const after = JSON.parse(readFileSync(join(c.homeDir, '.claude/settings.json'), 'utf8'));
    expect(after.env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
  });

  it('detects the installed CLI', async () => {
    const d = await createClaudeAdapter(runner).detect(ctx());
    expect(d).toMatchObject({ id: 'claude', installed: true, version: '2.1.329' });
  });

  it('finds the binary in ~/.local/bin under a minimal PATH', async () => {
    const c = ctx();
    const dir = join(c.homeDir, '.local/bin');
    mkdirSync(dir, { recursive: true });
    const bin = join(dir, 'claude');
    writeFileSync(bin, '#!/bin/sh\nexit 0\n');
    chmodSync(bin, 0o755);

    const seen: string[] = [];
    const capturing = {
      run: async (cmd: string) => {
        seen.push(cmd);
        return { code: 0, stdout: '2.1.329', stderr: '' };
      },
    };
    const detected = await createClaudeAdapter(capturing).detect(c);
    expect(seen[0]).toBe(bin);
    expect(detected.path).toBe(bin);
  });

  it('only removes the key for the provider whose base URL is active', async () => {
    const c = ctx();
    const a = createClaudeAdapter(runner);
    await a.applyKey(c, 'openrouter', 'sk-or-key');
    await a.applyKey(c, 'opencode-go', 'oc_sk-key');

    await a.removeKey(c, 'openrouter');
    let settings = JSON.parse(readFileSync(join(c.homeDir, '.claude/settings.json'), 'utf8'));
    expect(settings.env.ANTHROPIC_AUTH_TOKEN).toBe('oc_sk-key');

    await a.removeKey(c, 'opencode-go');
    settings = JSON.parse(readFileSync(join(c.homeDir, '.claude/settings.json'), 'utf8'));
    expect(settings.env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
  });

  it('refuses an unknown provider without writing a token', async () => {
    const c = ctx();
    const path = join(c.homeDir, '.claude/settings.json');
    mkdirSync(join(c.homeDir, '.claude'), { recursive: true });
    writeFileSync(path, '{}');
    const a = createClaudeAdapter(runner);
    const result = await a.applyKey(c, 'bogus' as never, 'sk-or-leak');
    expect(result.status).toBe('failed');
    const settings = JSON.parse(readFileSync(path, 'utf8'));
    expect(JSON.stringify(settings)).not.toContain('sk-or-leak');
  });

  it('does not overwrite a settings file it cannot parse', async () => {
    const c = ctx();
    const path = join(c.homeDir, '.claude/settings.json');
    mkdirSync(join(c.homeDir, '.claude'), { recursive: true });
    writeFileSync(path, '{not json');
    const result = await createClaudeAdapter(runner).applyKey(c, 'openrouter', 'sk-x');
    expect(result.status).toBe('failed');
    expect(readFileSync(path, 'utf8')).toBe('{not json');
  });

  it('refuses to write through a symlink', async () => {
    const c = ctx();
    const dir = join(c.homeDir, '.claude');
    mkdirSync(dir, { recursive: true });
    const target = join(c.homeDir, 'target.json');
    writeFileSync(target, '{}');
    symlinkSync(target, join(dir, 'settings.json'));

    const result = await createClaudeAdapter(runner).applyKey(c, 'openrouter', 'sk-x');
    expect(result.status).toBe('failed');
    expect(readFileSync(target, 'utf8')).toBe('{}');
  });

  it('selects the provider key for the task model', async () => {
    const c = ctx();
    const a = createClaudeAdapter();
    await a.applyKey(c, 'openrouter', 'sk-or-key');
    await a.applyKey(c, 'opencode-go', 'oc_sk-key');
    const or = a.buildRunCommand(c, {
      taskId: 't',
      prompt: 'go',
      cwd: '/srv/app',
      policy: 'full',
      model: { provider: 'openrouter', modelId: 'deepseek/deepseek-v4.1-flash' },
      maxBudgetUsd: null,
      env: {},
    });
    expect(or.env?.ANTHROPIC_AUTH_TOKEN).toBe('sk-or-key');
    expect(or.env?.ANTHROPIC_BASE_URL).toBe('https://openrouter.ai/api');
    const go = a.buildRunCommand(c, {
      taskId: 't',
      prompt: 'go',
      cwd: '/srv/app',
      policy: 'full',
      model: { provider: 'opencode-go', modelId: 'deepseek-v4.1-flash' },
      maxBudgetUsd: null,
      env: {},
    });
    expect(go.env?.ANTHROPIC_AUTH_TOKEN).toBe('oc_sk-key');
  });
});
