export type InstanceInfo = { instanceId: string; version: string };
export type UsageInfo = { seats: number; hosts: number };

export type ControlPlane = {
  register(info: InstanceInfo): Promise<void>;
  heartbeat(usage: UsageInfo): Promise<void>;
};

export function createControlPlane(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): ControlPlane | null {
  const url = env.SKEIN_CONTROL_PLANE_URL;
  if (!url) return null;
  const token = env.SKEIN_CONTROL_PLANE_TOKEN;

  const post = async (path: string, body: unknown): Promise<void> => {
    const res = await fetchImpl(new URL(path, url), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`control plane responded ${res.status}`);
  };

  return {
    register: (info) => post('/register', info),
    heartbeat: (usage) => post('/heartbeat', usage),
  };
}
