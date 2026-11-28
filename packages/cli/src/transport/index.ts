import type { DaemonConfig } from '../config.js';
import { createPollTransport } from './poll.js';
import type { Transport, TransportOptions } from './types.js';
import { createWsTransport } from './ws.js';

export type { Transport, TransportOptions } from './types.js';

export function createTransport(cfg: DaemonConfig, opts: TransportOptions): Transport {
  if (opts.pollOnly) return createPollTransport(cfg, opts);
  return createWsTransport(cfg, opts);
}
