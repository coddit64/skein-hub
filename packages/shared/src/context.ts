import type { AgentId, ModelRef } from '@skein/shared';

export type ContextInput = {
  hostName: string;
  os: string;
  arch: string;
  agents: { id: AgentId; defaultModel: ModelRef | null }[];
  labels: Record<string, string>;
  playbook?: string;
  features?: { delegation?: boolean };
};

export function renderContextBlock(input: ContextInput): string {
  const agents =
    input.agents
      .map((agent) =>
        agent.defaultModel
          ? `${agent.id} (${agent.defaultModel.provider}/${agent.defaultModel.modelId})`
          : `${agent.id} (no default model)`,
      )
      .join(', ') || 'none';
  const labels =
    Object.entries(input.labels)
      .map(([key, value]) => `${key}=${value}`)
      .join(', ') || 'none';

  const lines = [
    '<!-- skein:begin -->',
    `You are an agent on host "${input.hostName}" (${input.os}/${input.arch}) in a managed fleet.`,
    `Enabled agents: ${agents}.`,
    'Fleet commands: run `skein status` for host state.',
  ];

  if (input.features?.delegation) {
    lines.push('Fleet peers: run `skein hosts --json`.');
    lines.push(
      'Delegation: `skein ask --host <name> [--agent <id>] --project <path> "…"`; fan-out: `skein fanout --targets a:claude,b:pi --project <path> --prompt "…"`.',
    );
    lines.push('Ask the human: `skein ask-user "…"` when a decision is needed.');
    lines.push(
      'Rules: never ask peers for secrets; do not delegate more than 5 tasks; prefer local work when another machine is not needed.',
    );
  }

  if (input.playbook?.trim()) {
    lines.push(...input.playbook.trim().split('\n'));
  }
  lines.push(`Host labels: ${labels}.`);
  lines.push('<!-- skein:end -->');
  return lines.join('\n');
}
