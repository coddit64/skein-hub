import { describe, it, expect } from 'vitest';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOpenCodeAdapter } from '../src/adapters/opencode.js';

const runner = { run: async () => ({ code: 0, stdout: '1.18.15', stderr: '' }) };
const ctx = () => ({ homeDir: mkdtempSync(join(tmpdir(), 'home-')), hostName: 'server1' });

describe('opencode adapter', () => {
  it('creates config, sets key and model, preserves jsonc comments', async () => {
    const c = ctx();
    const dir = join(c.homeDir, '.config/opencode');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'opencode.jsonc'), '{\n  // keep me\n  "theme": "orng"\n}\n');

    const a = createOpenCodeAdapter(runner);
    expect((await a.applyKey(c, 'openrouter', 'sk-or-key')).status).toBe('applied');
    await a.applyModel(c, { provider: 'openrouter', modelId: 'anthropic/claude-opus-5-5' });

    const text = readFileSync(join(dir, 'opencode.jsonc'), 'utf8');
    expect(text).toContain('// keep me');
    expect(text).toContain('openrouter/anthropic/claude-opus-5-5');
    expect(statSync(join(dir, 'opencode.jsonc')).mode & 0o777).toBe(0o600);
    const auth = JSON.parse(
      readFileSync(join(c.homeDir, '.local/share/opencode/auth.json'), 'utf8'),
    );
    expect(auth.openrouter).toEqual({ type: 'api', key: 'sk-or-key' });
  });

  it('imports an OpenRouter key into the 2.4.2 credential store', async () => {
    const c = ctx();
    mkdirSync(join(c.homeDir, '.opencode/bin'), { recursive: true });
    const fake = join(c.homeDir, '.opencode/bin/opencode');
    writeFileSync(fake, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    let imported: Array<Record<string, unknown>> = [];
    let importedPath = '';
    const runner = {
      run: async (cmd: string, args: string[]) => {
        expect(cmd).toBe(fake);
        expect(args.slice(0, 2)).toEqual(['auth', 'import']);
        importedPath = args[2];
        imported = JSON.parse(readFileSync(importedPath, 'utf8')) as Array<
          Record<string, unknown>
        >;
        return { code: 0, stdout: '', stderr: '' };
      },
    };
    const a = createOpenCodeAdapter(runner);
    const res = await a.applyKey(c, 'openrouter', 'sk-or-test');
    expect(res.status).toBe('applied');
    expect(imported[0]).toMatchObject({
      id: 'skein-openrouter',
      integrationID: 'openrouter',
      value: { type: 'key', key: 'sk-or-test' },
    });
    expect(existsSync(importedPath)).toBe(false);
    const legacy = JSON.parse(
      readFileSync(join(c.homeDir, '.local/share/opencode/auth.json'), 'utf8'),
    );
    expect(legacy.openrouter).toEqual({ type: 'api', key: 'sk-or-test' });
  });

  it('honours XDG_CONFIG_HOME for the model config', async () => {
    const c = ctx();
    const xdg = mkdtempSync(join(tmpdir(), 'xdg-'));
    await createOpenCodeAdapter(runner).applyModel(
      { ...c, configHome: xdg },
      { provider: 'openrouter', modelId: 'anthropic/claude-opus-5-5' },
    );
    expect(existsSync(join(xdg, 'opencode/opencode.json'))).toBe(true);
  });

  it('keeps OpenCode Zen credentials separate from Go keys', async () => {
    const c = ctx();
    const dir = join(c.homeDir, '.local/share/opencode');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'auth.json'),
      JSON.stringify({ opencode: { type: 'api', key: 'legacy-key' } }),
    );
    const a = createOpenCodeAdapter(runner);
    await a.applyKey(c, 'opencode-go', 'oc_sk-key');
    await a.applyModel(c, { provider: 'opencode-go', modelId: 'claude-opus-5-5' });

    const cfg = JSON.parse(readFileSync(join(c.homeDir, '.config/opencode/opencode.json'), 'utf8'));
    expect(cfg.model).toBe('opencode-go/claude-opus-5-5');
    const auth = JSON.parse(
      readFileSync(join(c.homeDir, '.local/share/opencode/auth.json'), 'utf8'),
    );
    expect(auth['opencode-go']).toEqual({ type: 'api', key: 'oc_sk-key' });
    expect(auth.opencode).toEqual({ type: 'api', key: 'legacy-key' });

    await a.removeKey(c, 'opencode-go');
    const cleared = JSON.parse(
      readFileSync(join(c.homeDir, '.local/share/opencode/auth.json'), 'utf8'),
    );
    expect(cleared['opencode-go']).toBeUndefined();
    expect(cleared.opencode).toEqual({ type: 'api', key: 'legacy-key' });

    await a.writeContext(c, '<!-- skein:begin -->\nctx\n<!-- skein:end -->');
    await a.writeContext(c, '<!-- skein:begin -->\nctx2\n<!-- skein:end -->');
    const md = readFileSync(join(c.homeDir, '.config/opencode/AGENTS.md'), 'utf8');
    expect(md.match(/skein:begin/g)).toHaveLength(1);
    expect(md).toContain('ctx2');
  });
});
