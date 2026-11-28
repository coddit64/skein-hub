export function createRateLimiter(opts: {
  windowMs: number;
  max: number;
  maxKeys?: number;
}): (key: string, now?: number) => boolean {
  const hits = new Map<string, number[]>();

  return (key: string, now: number = Date.now()): boolean => {
    const recent = (hits.get(key) ?? []).filter((at) => now - at < opts.windowMs);
    hits.set(key, recent);
    if (recent.length >= opts.max) return true;
    recent.push(now);

    const maxKeys = opts.maxKeys ?? 10_000;
    while (hits.size > maxKeys) {
      const oldest = hits.keys().next().value;
      if (oldest === undefined) break;
      hits.delete(oldest);
    }
    return false;
  };
}
