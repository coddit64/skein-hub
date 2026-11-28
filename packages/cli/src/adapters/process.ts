import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { RunCommand, RunEvent, RunResult } from './run-types.js';

const MAX_TEXT = 1024 * 1024;

export async function runProcess(
  cmd: RunCommand,
  opts: {
    cwd: string;
    signal: AbortSignal;
    timeoutMs: number;
    parseLine: (line: string) => RunEvent[];
    onEvent: (event: RunEvent) => void;
  },
): Promise<RunResult> {
  return new Promise((resolve) => {
    let settled = false;
    let aborted = false;
    let stderr = '';
    let finalText = '';
    let accumulated = '';

    const child = spawn(cmd.cmd, cmd.args, {
      cwd: opts.cwd,
      env: cmd.env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const killGroup = (signal: NodeJS.Signals): void => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, signal);
      } catch {
        try {
          child.kill(signal);
        } catch {
          // already gone
        }
      }
    };

    let killTimer: NodeJS.Timeout | null = null;
    const onAbort = (): void => {
      if (aborted) return;
      aborted = true;
      killGroup('SIGTERM');
      killTimer = setTimeout(() => killGroup('SIGKILL'), 5000);
      killTimer.unref();
    };

    const finish = (code: number | null, error?: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      opts.signal.removeEventListener('abort', onAbort);
      resolve({
        exitCode: code,
        finalText: (finalText || accumulated).slice(0, MAX_TEXT),
        ...(error ? { error } : {}),
      });
    };

    const timer = setTimeout(onAbort, opts.timeoutMs);
    opts.signal.addEventListener('abort', onAbort, { once: true });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-4096);
    });

    const lines = createInterface({ input: child.stdout! });
    lines.on('line', (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let events: RunEvent[];
      try {
        events = opts.parseLine(trimmed);
      } catch {
        return;
      }
      for (const event of events) {
        if (event.type === 'text') {
          const text = String(event.data.text ?? '');
          if (event.final) finalText = text;
          else accumulated += text;
        }
        opts.onEvent(event);
      }
    });

    child.on('error', (err) => finish(null, err.message));
    child.on('close', (code) => {
      if (aborted) finish(null, stderr || 'aborted');
      else finish(code, code === 0 ? undefined : stderr || undefined);
    });
  });
}
