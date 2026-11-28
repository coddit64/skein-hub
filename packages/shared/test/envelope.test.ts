import { describe, it, expect } from 'vitest';
import { makeEnvelope, parseEnvelope } from '../src/envelope.js';
import { newId } from '../src/ids.js';

describe('envelope', () => {
  it('round-trips a hello envelope', () => {
    const id = newId();
    const e = makeEnvelope('hello', { cursor: null }, { hostId: 'h1', id });
    expect(e.v).toBe(1);
    expect(parseEnvelope(JSON.stringify(e))).toEqual(e);
  });

  it('rejects an unknown message type', () => {
    const raw = JSON.stringify({
      v: 1,
      id: newId(),
      type: 'nope',
      ts: new Date().toISOString(),
      payload: {},
    });
    expect(() => parseEnvelope(raw)).toThrow();
  });

  it('creates 26-character ULIDs', () => {
    expect(newId()).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(newId() > newId()).toBe(false);
  });
});
