import { describe, it, expect } from 'vitest';
import { makeEnvelope, parseEnvelope } from '../src/envelope.js';
import { TaskEventSchema, TaskRunPayload } from '../src/tasks.js';

describe('task types', () => {
  it('accepts a valid task event and rejects seq 0', () => {
    const ok = { seq: 1, type: 'text.delta', at: new Date().toISOString(), data: { text: 'hi' } };
    expect(TaskEventSchema.parse(ok)).toEqual(ok);
    expect(() => TaskEventSchema.parse({ ...ok, seq: 0 })).toThrow();
  });

  it('round-trips task.run and task.event envelopes', () => {
    const run = makeEnvelope('task.run', { taskId: 'x'.repeat(26) }, { hostId: 'h1' });
    expect(parseEnvelope(JSON.stringify(run)).type).toBe('task.run');
    expect(() => TaskRunPayload.parse({})).toThrow();
  });
});
