import type {
  AgentId,
  ApplyResult,
  DetectedAgent,
  McpResolvedServer,
  ModelRef,
  SkillPack,
  ProviderId,
} from '@skein/shared';
import type { AdapterContext, RunAdapter } from './run-types.js';

export type {
  AdapterContext,
  RunAdapter,
  RunCommand,
  RunEvent,
  RunRequest,
  RunResult,
} from './run-types.js';

export interface CommandRunner {
  run(
    cmd: string,
    args: string[],
  ): Promise<{ code: number; stdout: string; stderr: string }>;
}

export type CompleteAgentAdapter = AgentAdapter & RunAdapter;

export interface AgentAdapter extends Partial<RunAdapter> {
  id: AgentId;
  detect(ctx: AdapterContext): Promise<DetectedAgent>;
  applyKey(ctx: AdapterContext, provider: ProviderId, key: string): Promise<ApplyResult>;
  applyModel(ctx: AdapterContext, model: ModelRef): Promise<ApplyResult>;
  removeKey(ctx: AdapterContext, provider: ProviderId): Promise<ApplyResult>;
  writeContext(ctx: AdapterContext, block: string): Promise<ApplyResult>;
  applyMcp?(ctx: AdapterContext, servers: McpResolvedServer[]): Promise<ApplyResult>;
  mcpStatus?(
    ctx: AdapterContext,
    names: string[],
  ): Promise<{ name: string; health: 'connected' | 'failed' | 'unknown'; error?: string }[]>;
  applySkills?(ctx: AdapterContext, skills: SkillPack[]): Promise<ApplyResult>;
}
