import { z } from 'zod';

export type TaskState =
  | 'queued'
  | 'dispatched'
  | 'running'
  | 'question_pending'
  | 'succeeded'
  | 'failed'
  | 'canceled'
  | 'expired'
  | 'pending_approval';

export type TaskOrigin = 'human' | 'agent' | 'schedule' | 'webhook';

export const TASK_EVENT_TYPES = [
  'run.started',
  'text.delta',
  'text.final',
  'thinking',
  'tool.call',
  'tool.result',
  'usage',
  'question.created',
  'question.answered',
  'run.error',
  'run.finished',
] as const;

export type TaskEventType = (typeof TASK_EVENT_TYPES)[number];

export const TaskEventSchema = z.strictObject({
  seq: z.number().int().positive(),
  type: z.enum(TASK_EVENT_TYPES),
  at: z.string(),
  data: z.record(z.unknown()),
});

export type TaskEvent = z.infer<typeof TaskEventSchema>;

export type TaskSummary = {
  id: string;
  hostId: string;
  agent: 'claude' | 'opencode' | 'pi';
  projectId: string | null;
  promptPreview: string;
  state: TaskState;
  origin: TaskOrigin;
  parentTaskId: string | null;
  depth: number;
  createdAt: string;
  finishedAt: string | null;
};

const ModelSchema = z.object({
  provider: z.enum(['openrouter', 'opencode-go', 'opencode']),
  modelId: z.string().min(1),
});

export const TaskRunPayload = z.object({
  taskId: z.string().length(26),
  hostId: z.string(),
  agent: z.enum(['claude', 'opencode', 'pi']),
  projectId: z.string().nullable(),
  cwd: z.string().nullable(),
  prompt: z.string().min(1).max(20000),
  model: ModelSchema.nullable(),
  policy: z.enum(['read_only', 'workspace', 'full']),
  timeoutS: z.number().int().positive(),
  maxBudgetUsd: z.number().positive().nullable(),
  parentTaskId: z.string().nullable(),
  depth: z.number().int().nonnegative(),
  attachments: z
    .array(
      z.object({
        artifactId: z.string(),
        name: z.string(),
        size: z.number().int().nonnegative(),
        sha256: z.string(),
      }),
    )
    .optional(),
});

export type TaskRunPayload = z.infer<typeof TaskRunPayload>;

export const TaskEventPayload = z.object({
  taskId: z.string(),
  seq: z.number().int().positive(),
  event: TaskEventSchema,
});

export const TaskResultPayload = z.object({
  taskId: z.string(),
  state: z.enum(['succeeded', 'failed', 'canceled']),
  exitCode: z.number().int().nullable(),
  finalText: z.string().default(''),
  error: z.string().optional(),
});

export type TaskResultPayload = z.infer<typeof TaskResultPayload>;

export const TaskCancelPayload = z.object({ taskId: z.string() });

export const TaskQuestionPayload = z.object({
  taskId: z.string(),
  questionId: z.string(),
  prompt: z.string().min(1),
});

export const QuestionAnswerPayload = z.object({
  taskId: z.string(),
  questionId: z.string(),
  answer: z.string(),
  answeredBy: z.string(),
});

export type QuestionAnswerPayload = z.infer<typeof QuestionAnswerPayload>;

export const DelegatePayload = z.object({
  delegateId: z.string(),
  parentTaskId: z.string(),
  targetHost: z.string(),
  agent: z.enum(['claude', 'opencode', 'pi']).nullable(),
  project: z.string().nullable(),
  prompt: z.string().min(1),
});

export type DelegatePayload = z.infer<typeof DelegatePayload>;

export const DelegateAcceptedPayload = z.object({
  delegateId: z.string(),
  taskId: z.string(),
});

export type DelegateAcceptedPayload = z.infer<typeof DelegateAcceptedPayload>;

export const DelegateDeniedPayload = z.object({
  delegateId: z.string(),
  reason: z.string(),
});

export type DelegateDeniedPayload = z.infer<typeof DelegateDeniedPayload>;

export const DelegateEventPayload = z.object({
  delegateId: z.string(),
  taskId: z.string(),
  event: TaskEventSchema,
});

export type DelegateEventPayload = z.infer<typeof DelegateEventPayload>;

export const DelegateResultPayload = z.object({
  delegateId: z.string(),
  taskId: z.string(),
  state: z.enum(['succeeded', 'failed', 'canceled']),
  text: z.string(),
});

export type DelegateResultPayload = z.infer<typeof DelegateResultPayload>;

export const HostsListPayload = z.object({
  hosts: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      status: z.enum(['online', 'offline']),
      agents: z.array(z.string()),
      labels: z.record(z.string()),
    }),
  ),
});

export type HostsListPayload = z.infer<typeof HostsListPayload>;
