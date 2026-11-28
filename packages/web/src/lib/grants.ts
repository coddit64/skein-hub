const HEALTHY_GRANT_STATES = new Set(['active', 'applied']);

/**
 * A grant is usable once the hub has queued it (`active`) and remains usable
 * after the host confirms it was written to the agent config (`applied`).
 */
export function isGrantHealthy(state: string): boolean {
  return HEALTHY_GRANT_STATES.has(state);
}
