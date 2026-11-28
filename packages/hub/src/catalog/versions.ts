import type { AgentId } from '@skein/shared';

const PACKAGES: Record<AgentId, string> = {
  claude: '@anthropic-ai/claude-code',
  opencode: 'opencode-ai',
  pi: '@earendil-works/pi-coding-agent',
};

export type LatestVersions = Record<AgentId, string | null>;

export type UpdateChannel = 'stable' | 'beta';
const cache = new Map<UpdateChannel, { at: number; versions: LatestVersions }>();
const TTL = 10 * 60_000;

export async function latestAgentVersions(
  fetchImpl: typeof fetch = fetch,
  now: number = Date.now(),
  channel: UpdateChannel = 'stable',
): Promise<LatestVersions> {
  const hit = cache.get(channel);
  if (hit && now - hit.at < TTL) return hit.versions;
  const entries = await Promise.all(
    (Object.keys(PACKAGES) as AgentId[]).map(async (agent) => {
      try {
        const res = await fetchImpl(
          `https://registry.npmjs.org/${PACKAGES[agent]}/${channel === 'beta' ? 'beta' : 'latest'}`,
          {
            signal: AbortSignal.timeout(8000),
          },
        );
        if (!res.ok) return [agent, null] as const;
        const body = (await res.json()) as { version?: string };
        return [agent, body.version ?? null] as const;
      } catch {
        return [agent, null] as const;
      }
    }),
  );
  const versions = Object.fromEntries(entries) as LatestVersions;
  cache.set(channel, { at: now, versions });
  return versions;
}

export function isNewer(latest: string | null, installed: string | null | undefined): boolean {
  if (!latest || !installed) return false;
  const parse = (value: string) => value.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const a = parse(latest);
  const b = parse(installed);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}
