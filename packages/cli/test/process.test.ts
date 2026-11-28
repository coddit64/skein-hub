import { describe, it, expect } from 'vitest';
import { runProcess } from '../src/adapters/process.js';
import type { RunEvent } from '../src/adapters/run-types.js';

const node = process.execPath;
const args = (body: string) => ['-e', body];

const parseLine = (line: string): RunEvent[] => {
  const parsed = JSON.parse(line) as { text?: string; final?: boolean };
  return parsed.text
    ? [{ type: 'text' as const, data: { text: parsed.text }, final: parsed.final }]
    : [];
};

describe('process runner', () => {
  it('streams parsed lines and returns final text', async () => {
    const events: RunEvent[] = [];
    const result = await runProcess(
      {
        cmd: node,
        args: args(
          `console.log(JSON.stringify({text:'a'})); console.log(JSON.stringify({text:'b',final:true}))`,
        ),
        env: process.env,
      },
      {
        cwd: process.cwd(),
        signal: new AbortController().signal,
        timeoutMs: 5000,
        parseLine,
        onEvent: (e) => events.push(e),
      },
    );
    expect(events.map((e) => e.data.text)).toEqual(['a', 'b']);
    expect(result.finalText).toBe('b');
    expect(result.exitCode).toBe(0);
  });

  it('kills the process group on abort', async () => {
    const controller = new AbortController();
    const started = Date.now();
    const run = runProcess(
      { cmd: node, args: args('setInterval(()=>{},1000)'), env: process.env },
      {
        cwd: process.cwd(),
        signal: controller.signal,
        timeoutMs: 60000,
        parseLine,
        onEvent: () => {},
      },
    );
    setTimeout(() => controller.abort(), 50);
    const result = await run;
    expect(Date.now() - started).toBeLessThan(3000);
    expect(result.exitCode).not.toBe(0);
  });
});
