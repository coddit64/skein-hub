import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClaudeAdapter } from '../src/adapters/claude.js';
import { createOpenCodeAdapter } from '../src/adapters/opencode.js';
import { createPiAdapter } from '../src/adapters/pi.js';
import type { AdapterContext } from '../src/adapters/types.js';
import type { McpResolvedServer } from '@skein/shared';

const server: McpResolvedServer = {
  id: 'm1',
  name: 'echo',
  transport: 'stdio',
  command: 'node',
  args: ['/tmp/echo.mjs'],
  cwd: null,
  url: null,
  description: null,
  env: { TOKEN: 'secret' },
  headers: {},
};

function ctx(): AdapterContext {
  const homeDir = mkdtempSync(join(tmpdir(), 'mcp-home-'));
  return { homeDir, hostName: 'h1', configHome: homeDir };
}

describe('MCP adapter writers', () => {
  it('writes and removes managed Claude MCP entries without touching user entries', async () => {
    const c = ctx();
    writeFileSync(
      join(c.homeDir, '.claude.json'),
      JSON.stringify({ mcpServers: { mine: { command: 'keep' } }, theme: 'dark' }),
    );
    const adapter = createClaudeAdapter();
    expect((await adapter.applyMcp!(c, [server])).status).toBe('applied');
    const config = JSON.parse(readFileSync(join(c.homeDir, '.claude.json'), 'utf8'));
    expect(config.theme).toBe('dark');
    expect(config.mcpServers.mine).toEqual({ command: 'keep' });
    expect(config.mcpServers['skein-m1']).toMatchObject({
      type: 'stdio',
      command: 'node',
      env: { TOKEN: 'secret' },
    });
    await adapter.applyMcp!(c, []);
    const cleared = JSON.parse(readFileSync(join(c.homeDir, '.claude.json'), 'utf8'));
    expect(cleared.mcpServers['skein-m1']).toBeUndefined();
    expect(cleared.mcpServers.mine).toBeDefined();
  });

  it('writes opencode and Pi MCP entries', async () => {
    const c = ctx();
    mkdirSync(join(c.homeDir, 'opencode'), { recursive: true });
    writeFileSync(
      join(c.homeDir, 'opencode/opencode.json'),
      JSON.stringify({ model: 'openrouter/test', mcp: { mine: { type: 'remote', url: 'https://old' } } }),
    );
    const opencode = createOpenCodeAdapter();
    expect((await opencode.applyMcp!(c, [server])).status).toBe('applied');
    const oc = JSON.parse(readFileSync(join(c.homeDir, 'opencode/opencode.json'), 'utf8'));
    expect(oc.mcp.mine).toBeDefined();
    expect(oc.mcp['skein-m1']).toMatchObject({
      type: 'local',
      command: ['node', '/tmp/echo.mjs'],
      environment: { TOKEN: 'secret' },
    });

    const pi = createPiAdapter();
    expect((await pi.applyMcp!(c, [server])).status).toBe('applied');
    const piConfig = JSON.parse(readFileSync(join(c.homeDir, '.pi/agent/mcp.json'), 'utf8'));
    expect(piConfig.mcpServers['skein-m1']).toMatchObject({
      command: 'node',
      env: { TOKEN: 'secret' },
    });
    await pi.applyMcp!(c, []);
    const cleared = JSON.parse(readFileSync(join(c.homeDir, '.pi/agent/mcp.json'), 'utf8'));
    expect(cleared.mcpServers['skein-m1']).toBeUndefined();
  });
});
