import { describe, it, expect } from 'vitest';
import { createDelegateManager } from '../src/delegates.js';

describe('delegate manager', () => {
  it('resolves a delegate from accepted + result, forwarding events', async () => {
    const events: string[] = [];
    const dm = createDelegateManager({
      send: async () => {},
      onEvent: (e) => events.push(e.event.type),
      hostId: 'h1',
    });
    const pending = dm.start({
      delegateId: 'd1',
      parentTaskId: 't1',
      targetHost: 'server2',
      agent: null,
      project: '/srv/app',
      prompt: 'go',
    });
    dm.accepted({ delegateId: 'd1', taskId: 't2' });
    dm.event({
      delegateId: 'd1',
      taskId: 't2',
      event: { seq: 1, type: 'text.delta', at: '', data: { text: 'x' } },
    });
    dm.result({ delegateId: 'd1', taskId: 't2', state: 'succeeded', text: 'done' });
    await expect(pending).resolves.toEqual({ state: 'succeeded', text: 'done' });
    expect(events).toContain('text.delta');
  });

  it('rejects a denied delegate', async () => {
    const dm = createDelegateManager({
      send: async () => {},
      onEvent: () => {},
      hostId: 'h1',
    });
    const pending = dm.start({
      delegateId: 'd1',
      parentTaskId: 't1',
      targetHost: 'server2',
      agent: null,
      project: '/srv/app',
      prompt: 'go',
    });
    dm.denied({ delegateId: 'd1', reason: 'delegation disabled' });
    await expect(pending).rejects.toThrow(/delegation disabled/);
  });
});
