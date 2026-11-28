import {
  makeEnvelope,
  type DelegateAcceptedPayload,
  type DelegateDeniedPayload,
  type DelegateEventPayload,
  type DelegateResultPayload,
} from '@skein/shared';

export type DelegateStart = {
  delegateId: string;
  parentTaskId: string;
  targetHost: string;
  agent: string | null;
  project: string | null;
  prompt: string;
};

export type DelegateManager = {
  start(input: DelegateStart): Promise<{ state: string; text: string }>;
  accepted(payload: DelegateAcceptedPayload): void;
  event(payload: DelegateEventPayload): void;
  result(payload: DelegateResultPayload): void;
  denied(payload: DelegateDeniedPayload): void;
};

type Waiter = {
  resolve: (result: { state: string; text: string }) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
};

export function createDelegateManager(deps: {
  send: (env: import('@skein/shared').Envelope) => Promise<void>;
  onEvent: (payload: DelegateEventPayload) => void;
  hostId: string;
  timeoutMs?: number;
}): DelegateManager {
  const waiters = new Map<string, Waiter>();
  const timeoutMs = deps.timeoutMs ?? 30 * 60 * 1000;

  return {
    async start(input) {
      const promise = new Promise<{ state: string; text: string }>((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(input.delegateId);
          reject(new Error('delegation timed out'));
        }, timeoutMs);
        timer.unref();
        waiters.set(input.delegateId, { resolve, reject, timer });
      });

      try {
        await deps.send(
          makeEnvelope(
            'task.delegate',
            {
              delegateId: input.delegateId,
              parentTaskId: input.parentTaskId,
              targetHost: input.targetHost,
              agent: input.agent,
              project: input.project,
              prompt: input.prompt,
            },
            { hostId: deps.hostId },
          ),
        );
      } catch (err) {
        const waiter = waiters.get(input.delegateId);
        if (waiter) {
          clearTimeout(waiter.timer);
          waiters.delete(input.delegateId);
          waiter.reject(err instanceof Error ? err : new Error(String(err)));
        }
      }
      return promise;
    },

    accepted() {
      // The child task id is carried on events/results; nothing to track here.
    },

    event(payload) {
      if (waiters.has(payload.delegateId)) deps.onEvent(payload);
    },

    result(payload) {
      const waiter = waiters.get(payload.delegateId);
      if (!waiter) return;
      clearTimeout(waiter.timer);
      waiters.delete(payload.delegateId);
      waiter.resolve({ state: payload.state, text: payload.text });
    },

    denied(payload) {
      const waiter = waiters.get(payload.delegateId);
      if (!waiter) return;
      clearTimeout(waiter.timer);
      waiters.delete(payload.delegateId);
      waiter.reject(new Error(payload.reason));
    },
  };
}
