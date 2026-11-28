import { useEffect, useState } from 'react';
import { getAudit, getHosts, type HostSummary } from '../api';
import { ScrollText } from 'lucide-react';
import { ActionIcon } from '../icons';
import { Empty, PageHeader, Pagination, Panel } from '../components';
import { usePaged } from '../lib/pagination';
import { hostLabel } from '../lib/hostLabel';

type Entry = { id: string; actor: string; action: string; target: string | null; at: string };

export function Audit() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState('');
  const auditPages = usePaged(entries, 15);
  const [hosts, setHosts] = useState<HostSummary[]>([]);

  useEffect(() => {
    getAudit()
      .then((res) => setEntries(res.entries))
      .catch(() => setError('Could not load the audit log'));
    getHosts()
      .then((rows) => setHosts(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }, []);

  function targetName(target: string | null): string {
    if (!target) return '—';
    const host = hosts.find((entry) => entry.id === target);
    return host ? hostLabel(host) : target;
  }

  return (
    <main>
      <PageHeader
        title="Audit"
        subtitle="Joins, key grants, tasks, approvals, installs and policy changes."
      />
      {error ? <p role="alert">{error}</p> : null}
      <Panel
        title="Recent activity"
        icon={<ScrollText size={15} aria-hidden="true" />}
        action={<span>{entries.length} entries</span>}
      >
        {entries.length === 0 ? (
          <Empty icon={<ScrollText size={18} aria-hidden="true" />} hint="Actions on this hub are recorded here as they happen.">
            No entries yet.
          </Empty>
        ) : (
          <table className="audit">
            <thead>
              <tr>
                <th>At</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Target</th>
              </tr>
            </thead>
            <tbody>
              {auditPages.items.map((entry) => (
                <tr key={entry.id}>
                  <td>{new Date(entry.at).toLocaleString()}</td>
                  <td>{entry.actor}</td>
                  <td className="strong">
                    <span className="inline-icon">
                      <ActionIcon action={entry.action} />
                      {entry.action}
                    </span>
                  </td>
                  <td>{targetName(entry.target)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pagination {...auditPages} />
      </Panel>
    </main>
  );
}
