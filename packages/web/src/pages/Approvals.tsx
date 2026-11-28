import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  decideApproval,
  getApprovals,
  getHosts,
  type Approval,
  type ApprovalHistory,
  type HostSummary,
} from '../api';
import { Check, Server, ShieldCheck, X } from 'lucide-react';
import { AgentIcon } from '../icons';
import { Empty, PageHeader, Pagination, Panel } from '../components';
import { usePaged } from '../lib/pagination';
import { hostLabel } from '../lib/hostLabel';

export function Approvals() {
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [error, setError] = useState('');
  const [hosts, setHosts] = useState<HostSummary[]>([]);
  const [history, setHistory] = useState<ApprovalHistory[]>([]);
  const pendingPages = usePaged(approvals, 5);
  const historyPages = usePaged(history, 10);

  async function load() {
    try {
      const res = await getApprovals();
      setApprovals(res.approvals);
      setHistory(res.history);
    } catch {
      setError('Could not load approvals');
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

  async function decide(id: string, decision: 'approve' | 'deny') {
    try {
      await decideApproval(id, decision);
      await load();
    } catch {
      setError('Could not record the decision');
    }
  }

  return (
    <main>
      <PageHeader
        title="Approvals"
        subtitle="Cross-host delegation requests waiting for your decision."
      />
      {error ? <p role="alert">{error}</p> : null}
      <Panel icon={<ShieldCheck size={15} aria-hidden="true" />}>
        {approvals.length === 0 ? (
          <Empty icon={<ShieldCheck size={18} aria-hidden="true" />} hint="Hosts with delegation set to `ask` place requests here.">
            No pending delegation approvals.
          </Empty>
        ) : (
          <ul className="approvals">
            {pendingPages.items.map((approval) => (
              <li key={approval.id}>
                <p>{approval.prompt}</p>
                <p className="meta">
                  <span className="inline-icon">
                    <Server size={12} aria-hidden="true" />
                    {hostName(approval.host_id)}
                  </span>{' '}
                  ·{' '}
                  <span className="inline-icon">
                    <AgentIcon id={approval.agent ?? 'claude'} size={12} />
                    {approval.agent ?? 'default agent'}
                  </span>
                </p>
                <div className="row-actions">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => void decide(approval.id, 'approve')}
                  >
                    <Check size={14} aria-hidden="true" />
                    Approve
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={() => void decide(approval.id, 'deny')}
                  >
                    <X size={14} aria-hidden="true" />
                    Deny
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Pagination {...pendingPages} />
      </Panel>

      <Panel title="Recent decisions" icon={<Check size={15} aria-hidden="true" />}>
        {history.length === 0 ? (
          <Empty hint="Approved and denied requests will appear here.">
            No decisions recorded yet.
          </Empty>
        ) : (
          <ul className="approvals history">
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
                    <AgentIcon id={entry.agent ?? 'claude'} size={12} />
                    {entry.agent ?? 'default agent'}
                  </span>{' '}
                  ·{' '}
                  <span className={`badge ${entry.status === 'approved' ? 'ok' : 'danger'}`}>
                    {entry.status}
                  </span>{' '}
                  · {new Date(entry.decided_at).toLocaleString()}
                </p>
                {entry.child_task_id ? (
                  <Link to={`/tasks/${entry.child_task_id}`}>Open child task</Link>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <Pagination {...historyPages} />
      </Panel>
    </main>
  );
}
