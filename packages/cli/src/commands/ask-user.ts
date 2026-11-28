import { ipcRequest } from '../ipc.js';

export async function runAskUser(
  opts: { env?: NodeJS.ProcessEnv; argv?: string[]; timeoutMs?: number } = {},
): Promise<string> {
  const env = opts.env ?? process.env;
  const socket = env.SKEIN_SOCKET;
  const token = env.SKEIN_TASK_TOKEN;
  if (!socket || !token) throw new Error('not running inside a Skein task');

  const prompt = (opts.argv ?? process.argv.slice(2)).join(' ').trim();
  if (!prompt) throw new Error('usage: skein ask-user "question"');

  const timeoutMs = opts.timeoutMs ?? 30 * 60 * 1000;
  const response = (await ipcRequest(
    socket,
    { op: 'question', token, prompt },
    timeoutMs + 1000,
  )) as { ok?: boolean; answer?: string; error?: string };

  if (!response.ok) throw new Error(response.error ?? 'question failed');
  return response.answer ?? '';
}
