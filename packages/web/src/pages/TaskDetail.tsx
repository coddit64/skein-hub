import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  answerQuestion,
  cancelTask,
  getTask,
  getTaskEvents,
  getTaskTree,
  getHosts,
  retryTask,
  type HostSummary,
  type PendingQuestion,
  type TaskEvent,
  type TaskRow,
} from '../api';
import {
  Ban,
  Bot,
  Clock,
  GitFork,
  ListTodo,
  MessageCircleQuestion,
  ScrollText,
  Server,
  Target,
  UserRound,
  Play,
} from 'lucide-react';
import { Empty, PageHeader, Panel, Status } from '../components';
import { hostLabel } from '../lib/hostLabel';

const TERMINAL = new Set(['succeeded', 'failed', 'canceled', 'expired']);

export function TaskDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [task, setTask] = useState<(TaskRow & { prompt: string }) | null>(null);
  const [events, setEvents] = useState<TaskEvent[]>([]);
  const [question, setQuestion] = useState<PendingQuestion | null>(null);
  const [tree, setTree] = useState<TaskRow[]>([]);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [hosts, setHosts] = useState<HostSummary[]>([]);
  const lastSeq = useRef(0);

  useEffect(() => {
    getHosts()
      .then((rows) => setHosts(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stream: EventSource | null = null;

    async function poll() {
      try {
        const res = await getTaskEvents(id, lastSeq.current);
        if (!active) return;
        if (res.events.length > 0) {
          setEvents((prev) => [...prev, ...res.events]);
          lastSeq.current = res.events[res.events.length - 1].seq;
          for (const event of res.events) {
            if (event.type === 'question.created') {
              setQuestion({
                id: String(event.data.questionId),
                prompt: String(event.data.prompt),
              });
            } else if (event.type === 'question.answered') {
              setQuestion((prev) =>
                prev && prev.id === String(event.data.questionId) ? null : prev,
              );
            }
          }
        }
        setTask((prev) => (prev ? { ...prev, state: res.state } : prev));
        if (!TERMINAL.has(res.state)) timer = setTimeout(poll, 700);
      } catch {
        if (active) timer = setTimeout(poll, 700);
      }
    }

    async function initial() {
      try {
        const [res, treeRes] = await Promise.all([getTask(id), getTaskTree(id)]);
        if (!active) return;
        setTask(res.task);
        setEvents(res.events);
        setQuestion(res.pendingQuestion);
        for (const event of res.events) {
          if (event.type === 'question.created') {
            setQuestion({
              id: String(event.data.questionId),
              prompt: String(event.data.prompt),
            });
          }
        }
        setTree(treeRes.tasks ?? []);
        lastSeq.current = res.events.at(-1)?.seq ?? 0;
        if (!TERMINAL.has(res.task.state)) {
          if (typeof EventSource !== 'undefined') {
            const source = new EventSource(`/api/v1/tasks/${id}/stream?after=${lastSeq.current}`);
            stream = source;
            source.onmessage = (message) => {
              try {
                const event = JSON.parse(message.data) as TaskEvent;
                lastSeq.current = Math.max(lastSeq.current, event.seq);
                setEvents((prev) => [...prev, event]);
                if (event.type === 'question.created') {
                  setQuestion({
                    id: String(event.data.questionId),
                    prompt: String(event.data.prompt),
                  });
                } else if (event.type === 'question.answered') {
                  setQuestion((prev) =>
                    prev && prev.id === String(event.data.questionId) ? null : prev,
                  );
                }
              } catch {
                // ignore malformed frames
              }
            };
            source.addEventListener('done', (message) => {
              try {
                const data = JSON.parse((message as MessageEvent).data) as { state: string };
                setTask((prev) => (prev ? { ...prev, state: data.state } : prev));
              } catch {
                // ignore
              }
              source.close();
            });
            source.onerror = () => {
              source.close();
              timer = setTimeout(poll, 700);
            };
          } else {
            timer = setTimeout(poll, 700);
          }
        }
      } catch {
        setError('Could not load the task');
      }
    }

    void initial();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      stream?.close();
    };
  }, [id]);

  async function submitAnswer(event: React.FormEvent) {
    event.preventDefault();
    if (!question) return;
    try {
      await answerQuestion(question.id, answer);
      setQuestion(null);
      setAnswer('');
    } catch {
      setError('Could not send the answer');
    }
  }

  async function retry() {
    try {
      const res = await retryTask(id);
      navigate(`/tasks/${res.taskId}`);
    } catch {
      setError('Could not retry the task');
    }
  }

  async function cancel() {
    try {
      await cancelTask(id);
    } catch {
      setError('Could not cancel the task');
    }
  }

  if (error) return <main><p role="alert">{error}</p></main>;
  if (!task) return <main><p className="muted">Loading…</p></main>;

  const text = events
    .filter((event) => event.type === 'text.delta' || event.type === 'text.final')
    .map((event) => String(event.data.text ?? ''))
    .join('');
  const tools = events.filter(
    (event) => event.type === 'tool.call' || event.type === 'tool.result',
  );
  const errors = events.filter((event) => event.type === 'run.error');
  const truncated = errors.some((event) => event.data.truncated === true);
  const canCancel = ['queued', 'dispatched', 'running', 'question_pending'].includes(task.state);
  const hostDisplay = (() => {
    const host = hosts.find((entry) => entry.id === task.hostId);
    return host ? hostLabel(host) : task.hostId;
  })();

  return (
    <main>
      <PageHeader title={task.promptPreview} subtitle={`Task ${task.id} on ${hostDisplay}`}>
        <Status state={task.state} />
        {canCancel ? (
          <button type="button" className="danger" onClick={() => void cancel()}>
            <Ban size={14} aria-hidden="true" />
            Cancel task
          </button>
        ) : (
          <button type="button" onClick={() => void retry()}>
            <Play size={14} aria-hidden="true" />
            Retry task
          </button>
        )}
      </PageHeader>

      <div className="task-meta">
        <div>
          <span>
            <Bot size={12} aria-hidden="true" /> Agent
          </span>
          <strong>{task.agent}</strong>
        </div>
        <div>
          <span>
            <Server size={12} aria-hidden="true" /> Host
          </span>
          <strong>{task.hostId}</strong>
        </div>
        <div>
          <span>
            <UserRound size={12} aria-hidden="true" /> Origin
          </span>
          <strong>{task.origin}</strong>
        </div>
        <div>
          <span>
            <Clock size={12} aria-hidden="true" /> Created
          </span>
          <strong>{new Date(task.createdAt).toLocaleString()}</strong>
        </div>
        <div>
          <span>
            <Target size={12} aria-hidden="true" /> Depth
          </span>
          <strong>{task.depth}</strong>
        </div>
      </div>

      {question ? (
        <Panel
          title="Waiting on you"
          icon={<MessageCircleQuestion size={15} aria-hidden="true" />}
          className="attention"
        >
          <form onSubmit={submitAnswer} className="question-form">
            <p>{question.prompt}</p>
            <div className="field">
              <label htmlFor="answer">Answer</label>
              <textarea id="answer" value={answer} onChange={(e) => setAnswer(e.target.value)} />
            </div>
            <div className="form-actions">
              <button type="submit" className="primary" disabled={answer.trim() === ''}>
                <MessageCircleQuestion size={14} aria-hidden="true" />
                Send answer
              </button>
            </div>
          </form>
        </Panel>
      ) : null}

      {truncated ? (
        <p role="status" className="banner warn">
          Transcript truncated at 5 MB.
        </p>
      ) : null}

      {errors.length > 0 ? (
        <Panel title="Errors" icon={<Ban size={15} aria-hidden="true" />}>
          <ul className="errors">
            {errors.map((event) => (
              <li key={event.seq}>{String(event.data.error ?? 'run error')}</li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {tree.length > 1 ? (
        <Panel title="Delegated tasks" icon={<GitFork size={15} aria-hidden="true" />}>
          <ul className="task-list">
            {tree.slice(1).map((child) => (
              <li key={child.id}>
                <a href={`/tasks/${child.id}`}>{child.promptPreview}</a>
                <Status state={child.state} />
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Panel
        title="Transcript"
        icon={<ScrollText size={15} aria-hidden="true" />}
        action={text ? <span>{text.length.toLocaleString()} chars</span> : null}
      >
        <pre className="transcript">{text || 'Waiting for output…'}</pre>
        {tools.length > 0 ? (
          <ul className="tool-list">
            {tools.map((tool) => (
              <li key={`${tool.seq}`}>
                {tool.type}: {JSON.stringify(tool.data).slice(0, 200)}
              </li>
            ))}
          </ul>
        ) : null}
        {!text && !question ? (
          <Empty hint="The daemon will stream output here as the agent works.">
            Nothing yet.
          </Empty>
        ) : null}
      </Panel>
    </main>
  );
}
