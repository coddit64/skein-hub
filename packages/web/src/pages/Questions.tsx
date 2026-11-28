import { useEffect, useState } from 'react';
import {
  answerQuestion,
  getHosts,
  getQuestions,
  type AnsweredQuestion,
  type HostSummary,
  type OpenQuestion,
} from '../api';
import { MessageCircleQuestion, Send, Server } from 'lucide-react';
import { AgentIcon } from '../icons';
import { Empty, PageHeader, Pagination, Panel } from '../components';
import { usePaged } from '../lib/pagination';
import { hostLabel } from '../lib/hostLabel';

export function Questions() {
  const [questions, setQuestions] = useState<OpenQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [hosts, setHosts] = useState<HostSummary[]>([]);
  const [history, setHistory] = useState<AnsweredQuestion[]>([]);
  const pendingPages = usePaged(questions, 5);
  const historyPages = usePaged(history, 10);

  async function load() {
    try {
      const res = await getQuestions();
      setQuestions(res.questions);
      setHistory(res.history);
    } catch {
      setError('Could not load questions');
    }
  }

  useEffect(() => {
    void load();
    getHosts()
      .then((rows) => setHosts(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }, []);

  function hostName(id: string): string {
    const host = hosts.find((entry) => entry.id === id);
    return host ? hostLabel(host) : id;
  }

  async function answer(id: string) {
    try {
      await answerQuestion(id, answers[id] ?? '');
      setAnswers((prev) => ({ ...prev, [id]: '' }));
      await load();
    } catch {
      setError('Could not send the answer');
    }
  }

  return (
    <main>
      <PageHeader
        title="Questions"
        subtitle="Agents waiting on a human answer. Each one blocks its task until you respond."
      />
      {error ? <p role="alert">{error}</p> : null}
      <Panel icon={<MessageCircleQuestion size={15} aria-hidden="true" />}>
        {questions.length === 0 ? (
          <Empty icon={<MessageCircleQuestion size={18} aria-hidden="true" />} hint="Questions appear here when an agent calls `skein ask-user`.">
            No pending questions.
          </Empty>
        ) : (
          <ul className="questions">
            {pendingPages.items.map((question) => (
              <li key={question.id}>
                <p>{question.prompt}</p>
                <p className="meta">
                  <span className="inline-icon">
                    <Server size={12} aria-hidden="true" />
                    {hostName(question.host_id)}
                  </span>{' '}
                  ·{' '}
                  <span className="inline-icon">
                    <AgentIcon id={question.agent} size={12} />
                    {question.agent}
                  </span>{' '}
                  · task <a href={`/tasks/${question.task_id}`}>{question.task_id}</a>
                </p>
                <div className="answer-row">
                  <div className="field">
                    <label htmlFor={`answer-${question.id}`}>Answer</label>
                    <input
                      id={`answer-${question.id}`}
                      value={answers[question.id] ?? ''}
                      onChange={(event) =>
                        setAnswers((prev) => ({ ...prev, [question.id]: event.target.value }))
                      }
                    />
                  </div>
                  <button type="button" className="primary" onClick={() => void answer(question.id)}>
                    <Send size={14} aria-hidden="true" />
                    Send answer
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Pagination {...pendingPages} />
      </Panel>

      <Panel title="Answered questions" icon={<MessageCircleQuestion size={15} aria-hidden="true" />}>
        {history.length === 0 ? (
          <Empty hint="Answered questions will appear here.">No answered questions yet.</Empty>
        ) : (
          <ul className="questions history">
            {historyPages.items.map((entry) => (
              <li key={entry.id}>
                <p>{entry.prompt}</p>
                <p className="meta">
                  <span className="inline-icon">
                    <Server size={12} aria-hidden="true" />
                    {hostName(entry.host_id)}
                  </span>{' '}
                  ·{' '}
                  <span className="inline-icon">
                    <AgentIcon id={entry.agent} size={12} />
                    {entry.agent}
                  </span>{' '}
                  · answered {new Date(entry.answered_at).toLocaleString()} · task{' '}
                  <a href={`/tasks/${entry.task_id}`}>{entry.task_id}</a>
                </p>
                <p className="answer-shown">{entry.answer}</p>
              </li>
            ))}
          </ul>
        )}
        <Pagination {...historyPages} />
      </Panel>
    </main>
  );
}
