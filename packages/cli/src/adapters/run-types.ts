import type { ModelRef, Policy } from '@skein/shared';

export interface AdapterContext {
  homeDir: string;
  hostName: string;
  configHome?: string;
}

export type RunRequest = {
  taskId: string;
  prompt: string;
  cwd: string;
  model: ModelRef | null;
  policy: Policy;
  maxBudgetUsd: number | null;
  env: Record<string, string>;
};

export type RunEvent = {
  type: 'text' | 'thinking' | 'tool_call' | 'tool_result' | 'usage' | 'error';
  data: Record<string, unknown>;
  final?: boolean;
};

export type RunResult = {
  exitCode: number | null;
  finalText: string;
  error?: string;
};

export type RunCommand = {
  cmd: string;
  args: string[];
  env: NodeJS.ProcessEnv;
};

export interface RunAdapter {
  buildRunCommand(ctx: AdapterContext, req: RunRequest): RunCommand;
  parseRunLine(line: string): RunEvent[];
}
