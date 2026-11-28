import { z } from 'zod';
import { newId } from './ids.js';

export const MESSAGE_TYPES = [
  'hello',
  'hello.ok',
  'ack',
  'heartbeat',
  'heartbeat.ok',
  'key.grant',
  'key.revoke',
  'key.apply',
  'config.apply',
  'config.report',
  'tool.install',
  'tool.install.result',
  'host.update',
  'host.update.result',
  'task.run',
  'task.event',
  'task.result',
  'task.cancel',
  'task.question',
  'question.answer',
  'task.delegate',
  'delegate.accepted',
  'delegate.denied',
  'delegate.event',
  'delegate.result',
  'hosts.list',
  'artifact.available',
  'mcp.apply',
  'mcp.check',
  'mcp.report',
  'mcp.status',
  'skill.apply',
  'skill.report',
  'ping',
  'pong',
  'error',
] as const;

export type MessageType = (typeof MESSAGE_TYPES)[number];

export const EnvelopeSchema = z.object({
  v: z.literal(1),
  id: z.string().length(26),
  type: z.enum(MESSAGE_TYPES),
  ts: z.string().datetime(),
  hostId: z.string().optional(),
  taskId: z.string().optional(),
  seq: z.number().int().nonnegative().optional(),
  payload: z.unknown(),
});

export type Envelope = z.infer<typeof EnvelopeSchema>;

export function makeEnvelope(
  type: MessageType,
  payload: unknown,
  opts: { hostId?: string; taskId?: string; id?: string } = {},
): Envelope {
  return {
    v: 1,
    id: opts.id ?? newId(),
    type,
    ts: new Date().toISOString(),
    payload,
    ...(opts.hostId ? { hostId: opts.hostId } : {}),
    ...(opts.taskId ? { taskId: opts.taskId } : {}),
  };
}

export function parseEnvelope(raw: string): Envelope {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error('invalid envelope JSON');
  }
  return EnvelopeSchema.parse(json);
}
