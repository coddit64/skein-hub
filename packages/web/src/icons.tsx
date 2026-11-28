import type { LucideIcon } from 'lucide-react';
import {
  Ban,
  Bot,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CircleX,
  Cpu,
  LoaderCircle,
  MessageCircleQuestion,
  Monitor,
  Pi,
  Sparkles,
  SquareTerminal,
  WifiOff,
  Download,
  KeyRound,
  ListTodo,
  ScrollText,
  Server,
  UserRound,
} from 'lucide-react';

export const HostIcon = Monitor;
export const OsIcon = Monitor;
export const ArchIcon = Cpu;

export function AgentIcon({ id, size = 14 }: { id: string; size?: number }) {
  const Icon: LucideIcon =
    id === 'claude' ? Sparkles : id === 'opencode' ? SquareTerminal : id === 'pi' ? Pi : Bot;
  return <Icon size={size} aria-hidden="true" />;
}

export function StatusIcon({ state, size = 12 }: { state: string; size?: number }) {
  if (
    state === 'online' ||
    state === 'succeeded' ||
    state === 'active' ||
    state === 'applied'
  ) {
    return <CircleCheck size={size} aria-hidden="true" />;
  }
  if (state === 'running') {
    return <LoaderCircle size={size} className="spin" aria-hidden="true" />;
  }
  if (state === 'queued' || state === 'dispatched') {
    return <CircleDashed size={size} aria-hidden="true" />;
  }
  if (state === 'question_pending') {
    return <MessageCircleQuestion size={size} aria-hidden="true" />;
  }
  if (state === 'offline') {
    return <WifiOff size={size} aria-hidden="true" />;
  }
  if (state === 'failed' || state === 'error' || state === 'canceled') {
    return <CircleX size={size} aria-hidden="true" />;
  }
  if (state === 'revoked') {
    return <Ban size={size} aria-hidden="true" />;
  }
  return <CircleHelp size={size} aria-hidden="true" />;
}

export function ActionIcon({ action, size = 13 }: { action: string; size?: number }) {
  if (action.startsWith('host.join')) return <Server size={size} aria-hidden="true" />;
  if (action.startsWith('host.agent.install')) return <Download size={size} aria-hidden="true" />;
  if (action.startsWith('key.')) return <KeyRound size={size} aria-hidden="true" />;
  if (action.startsWith('task.')) return <ListTodo size={size} aria-hidden="true" />;
  if (action.startsWith('host.')) return <Server size={size} aria-hidden="true" />;
  if (action.startsWith('audit.')) return <UserRound size={size} aria-hidden="true" />;
  return <ScrollText size={size} aria-hidden="true" />;
}

export function GithubIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}
