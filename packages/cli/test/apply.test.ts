import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  generateHostKeypair,
  sealToHost,
  makeEnvelope,
  type DesiredState,
} from '@skein/shared';
import { createApplyHandler } from '../src/apply.js';
import type { AdapterContext, AgentAdapter } from '../src/adapters/types.js';
import type { McpResolvedServer } from '@skein/shared';

function fakeAdapter(calls: string[]): AgentAdapter {
  return {
    id: 'claude',
    buildRunCommand: () => ({ cmd: 'true', args: [], env: {} }),
    parseRunLine: () => [],
    detect: async () => ({ id: 'claude', installed: true, version: '1' }),
    applyKey: async (_c, p) => {
      calls.push(`key:${p}`);
      return { agent: 'claude', status: 'applied' };
    },
    applyModel: async (_c, m) => {
      calls.push(`model:${m.modelId}`);
      return { agent: 'claude', status: 'applied' };
    },
    removeKey: async (_c, p) => {
      calls.push(`remove:${p}`);
      return { agent: 'claude', status: 'applied' };
    },
    writeContext: async (_c, b) => {
      calls.push(`ctx:${b.length}`);
      return { agent: 'claude', status: 'applied' };
    },
  };
}

const desired: DesiredState = {
  agents: [
    {
      id: 'claude',
      enabled: true,
      defaultModel: { provider: 'openrouter', modelId: 'anthropic/claude-opus-5-5' },
    },
  ],
  defaultAgent: 'claude',
  defaultProject: null,
  projects: [],
  labels: { role: 'frontend' },
  maxPolicy: 'workspace',
  delegationPolicy: 'auto',
};

function deps() {
  const { publicKey, privateKey } = generateHostKeypair();
  const calls: string[] = [];
  const sent: { type: string; payload: any }[] = [];
  const stateDir = mkdtempSync(join(tmpdir(), 'state-'));
  const handler = createApplyHandler({
    cfg: {
      hubUrl: 'http://x',
      hostId: 'h1',
      hostToken: 't',
      publicKey,
      privateKey,
    },
    adapters: [fakeAdapter(calls)],
    desired: () => desired,
    saveDesired: () => {},
    send: async (e) => {
      sent.push(e as never);
    },
    stateDir,
  });
  return { handler, calls, sent, publicKey };
}

describe('apply pipeline', () => {
  it('decrypts a sealed grant and reports without leaking key material', async () => {
    const { handler, calls, sent, publicKey } = await deps();
    const sealedBlob = sealToHost(publicKey, 'sk-or-supersecret');
    await handler(
      makeEnvelope(
        'key.grant',
        { provider: 'openrouter', keyId: 'k1', sealedBlob },
        { hostId: 'h1' },
      ),
    );
    expect(calls).toContain('key:openrouter');
    const report = sent.find((e) => e.type === 'key.apply');
    expect(report!.payload.keyId).toBe('k1');
    expect(JSON.stringify(sent)).not.toContain('supersecret');
  });

  it('applies config and ignores duplicate messages', async () => {
    const { handler, calls, sent } = await deps();
    const env = makeEnvelope('config.apply', desired, { hostId: 'h1' });
    await handler(env);
    await handler(env);
    expect(calls.filter((c) => c.startsWith('model:'))).toHaveLength(1);
    expect(sent.filter((e) => e.type === 'config.report')).toHaveLength(1);
  });

  it('dedupes a replayed task.run envelope', async () => {
    const { publicKey, privateKey } = generateHostKeypair();
    const runs: string[] = [];
    const handler = createApplyHandler({
      cfg: { hubUrl: 'http://x', hostId: 'h1', hostToken: 't', publicKey, privateKey },
      adapters: [],
      desired: () => desired,
      saveDesired: () => {},
      send: async () => {},
      stateDir: mkdtempSync(join(tmpdir(), 'state-')),
      onTaskRun: (payload) => runs.push(payload.taskId),
    });
    const env = makeEnvelope(
      'task.run',
      {
        taskId: 't'.repeat(26),
        hostId: 'h1',
        agent: 'claude',
        projectId: null,
        cwd: null,
        prompt: 'go',
        model: null,
        policy: 'workspace',
        timeoutS: 60,
        maxBudgetUsd: null,
        parentTaskId: null,
        depth: 0,
      },
      { hostId: 'h1' },
    );
    await handler(env);
    await handler(env);
    expect(runs).toEqual(['t'.repeat(26)]);
  });

  it('redacts key material from adapter errors', async () => {
    const { publicKey, privateKey } = generateHostKeypair();
    const sent: { type: string }[] = [];
    const leaking = {
      ...fakeAdapter([]),
      applyKey: async () => ({
        agent: 'claude' as const,
        status: 'failed' as const,
        error: 'provider rejected sk-or-leak-123',
      }),
    };
    const handler = createApplyHandler({
      cfg: { hubUrl: 'http://x', hostId: 'h1', hostToken: 't', publicKey, privateKey },
      adapters: [leaking],
      desired: () => desired,
      saveDesired: () => {},
      send: async (e) => {
        sent.push(e as never);
      },
      stateDir: mkdtempSync(join(tmpdir(), 'state-')),
    });
    await handler(
      makeEnvelope(
        'key.grant',
        { provider: 'openrouter', keyId: 'k1', sealedBlob: sealToHost(publicKey, 'sk-or-leak-123') },
        { hostId: 'h1' },
      ),
    );
    expect(JSON.stringify(sent)).not.toContain('leak-123');
    expect(JSON.stringify(sent)).toContain('[redacted]');
  });

  it('retries a grant when the report cannot be delivered', async () => {
    const { publicKey, privateKey } = generateHostKeypair();
    const calls: string[] = [];
    const sent: { type: string }[] = [];
    let failNext = true;
    const handler = createApplyHandler({
      cfg: { hubUrl: 'http://x', hostId: 'h1', hostToken: 't', publicKey, privateKey },
      adapters: [fakeAdapter(calls)],
      desired: () => desired,
      saveDesired: () => {},
      send: async (e) => {
        if (failNext) {
          failNext = false;
          throw new Error('offline');
        }
        sent.push(e as never);
      },
      stateDir: mkdtempSync(join(tmpdir(), 'state-')),
    });

    const env = makeEnvelope(
      'key.grant',
      { provider: 'openrouter', keyId: 'k1', sealedBlob: sealToHost(publicKey, 'sk-x') },
      { hostId: 'h1' },
    );
    await expect(handler(env)).rejects.toThrow();
    await handler(env);
    expect(calls.filter((c) => c === 'key:openrouter')).toHaveLength(2);
    expect(sent.filter((e) => e.type === 'key.apply')).toHaveLength(1);
  });

  it('revokes a key and never includes key material in a failed report', async () => {
    const { handler, calls, sent, publicKey } = await deps();
    await handler(
      makeEnvelope('key.revoke', { provider: 'openrouter', keyId: 'k1' }, { hostId: 'h1' }),
    );
    expect(calls).toContain('remove:openrouter');

    await handler(
      makeEnvelope(
        'key.grant',
        {
          provider: 'openrouter',
          keyId: 'k2',
          sealedBlob: sealToHost(publicKey, 'sk-or-hidden'),
        },
        { hostId: 'h1' },
      ),
    );
    expect(JSON.stringify(sent)).not.toContain('hidden');
  });

  it('decrypts MCP configs, applies them, and reports without secrets', async () => {
    const { publicKey, privateKey } = generateHostKeypair();
    const seen: { env: Record<string, string>; headers: Record<string, string> }[] = [];
    const sent: { type: string; payload: any }[] = [];
    const base = fakeAdapter([]);
    const adapter = {
      ...base,
      applyMcp: async (_ctx: AdapterContext, servers: McpResolvedServer[]) => {
        for (const server of servers) seen.push({ env: server.env, headers: server.headers });
        return { agent: 'claude' as const, status: 'applied' as const };
      },
    };
    const handler = createApplyHandler({
      cfg: { hubUrl: 'http://x', hostId: 'h1', hostToken: 't', publicKey, privateKey },
      adapters: [adapter],
      desired: () => desired,
      saveDesired: () => {},
      send: async (e) => {
        sent.push(e as never);
      },
      stateDir: mkdtempSync(join(tmpdir(), 'state-')),
    });
    const sealedConfig = sealToHost(publicKey, JSON.stringify({ env: { TOKEN: 'mcp-secret' }, headers: { 'X-Key': 'hdr' } }));
    await handler(
      makeEnvelope(
        'mcp.apply',
        {
          revision: 'r1',
          servers: [
            {
              id: 'm1',
              name: 'echo',
              transport: 'stdio',
              command: 'node',
              args: ['/tmp/echo.mjs'],
              cwd: null,
              url: null,
              description: null,
              sealedConfig,
              agents: ['claude'],
            },
          ],
        },
        { hostId: 'h1' },
      ),
    );
    expect(seen).toEqual([{ env: { TOKEN: 'mcp-secret' }, headers: { 'X-Key': 'hdr' } }]);
    const report = sent.find((e) => e.type === 'mcp.report')!;
    expect(report.payload.results).toEqual([
      { serverId: 'm1', agent: 'claude', status: 'applied' },
    ]);
    expect(JSON.stringify(sent)).not.toContain('mcp-secret');
  });
});
