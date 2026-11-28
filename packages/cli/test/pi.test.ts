import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPiAdapter } from '../src/adapters/pi.js';

const runner = { run: async () => ({ code: 0, stdout: '0.9.1', stderr: '' }) };
const ctx = () => ({ homeDir: mkdtempSync(join(tmpdir(), 'home-')), hostName: 'server1' });

describe('pi adapter', () => {
  it('merges auth.json and sets the default model', async () => {
    const c = ctx();
    const dir = join(c.homeDir, '.pi/agent');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'auth.json'), JSON.stringify({ openai: { type: 'api_key', key: 'keep' } }));

    const a = createPiAdapter(runner);
    await a.applyKey(c, 'openrouter', 'sk-or-key');
    await a.applyModel(c, { provider: 'openrouter', modelId: 'anthropic/claude-opus-5-5' });

    const auth = JSON.parse(readFileSync(join(dir, 'auth.json'), 'utf8'));
    expect(auth.openai.key).toBe('keep');
    expect(auth.openrouter).toEqual({ type: 'api_key', key: 'sk-or-key' });

    const settings = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
    expect(settings.defaultProvider).toBe('openrouter');
    expect(settings.defaultModel).toBe('anthropic/claude-opus-5-5');
    expect(statSync(join(dir, 'auth.json')).mode & 0o777).toBe(0o600);
  });

  it('writes the OpenCode Go provider catalog and auth', async () => {
    const c = ctx();
    const a = createPiAdapter(runner);
    await a.applyKey(c, 'opencode-go', 'oc_sk-key');
    await a.applyModel(c, { provider: 'opencode-go', modelId: 'deepseek-v4.1-flash' });

    const auth = JSON.parse(readFileSync(join(c.homeDir, '.pi/agent/auth.json'), 'utf8'));
    expect(auth['opencode-go']).toEqual({ type: 'api_key', key: 'oc_sk-key' });

    const store = JSON.parse(
      readFileSync(join(c.homeDir, '.pi/agent/models-store.json'), 'utf8'),
    );
    expect(store['opencode-go'].models.length).toBeGreaterThan(0);
    expect(store['opencode-go'].models[0].baseUrl).toBe(
      'https://opencode.ai/inference/go/openai/v1',
    );

    const settings = JSON.parse(readFileSync(join(c.homeDir, '.pi/agent/settings.json'), 'utf8'));
    expect(settings.defaultProvider).toBe('opencode-go');
    expect(settings.defaultModel).toBe('deepseek-v4.1-flash');
  });

  it('writes a single managed context block and removes a key', async () => {
    const c = ctx();
    const a = createPiAdapter(runner);
    await a.applyKey(c, 'openrouter', 'sk-or-key');
    await a.writeContext(c, '<!-- skein:begin -->\na\n<!-- skein:end -->');
    await a.writeContext(c, '<!-- skein:begin -->\nb\n<!-- skein:end -->');
    const md = readFileSync(join(c.homeDir, '.pi/agent/AGENTS.md'), 'utf8');
    expect(md.match(/skein:begin/g)).toHaveLength(1);
    expect(md).toContain('b');

    await a.removeKey(c, 'openrouter');
    const auth = JSON.parse(readFileSync(join(c.homeDir, '.pi/agent/auth.json'), 'utf8'));
    expect(auth.openrouter).toBeUndefined();
  });
});
