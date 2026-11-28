import type { Envelope } from '@skein/shared';

export type Transport = {
  start(): Promise<void>;
  send(env: Envelope): Promise<void>;
  stop(): Promise<void>;
};

export type TransportOptions = {
  onMessage(env: Envelope): Promise<void>;
  heartbeatMs?: number;
  pollTimeoutMs?: number;
  backoffMs?: number;
  pollOnly?: boolean;
  configDir?: string;
};
