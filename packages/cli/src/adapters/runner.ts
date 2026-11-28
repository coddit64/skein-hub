import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { CommandRunner } from './types.js';

const exec = promisify(execFile);

export const defaultRunner: CommandRunner = {
  async run(cmd, args) {
    try {
      const { stdout, stderr } = await exec(cmd, args, { timeout: 5000 });
      return { code: 0, stdout, stderr };
    } catch (err) {
      const e = err as { code?: number; stdout?: string; stderr?: string };
      return {
        code: typeof e.code === 'number' ? e.code : 1,
        stdout: e.stdout ?? '',
        stderr: e.stderr ?? '',
      };
    }
  },
};
