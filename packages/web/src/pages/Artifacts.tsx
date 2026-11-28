import { useEffect, useState } from 'react';
import { Package } from 'lucide-react';
import { getArtifacts, getHosts, type ArtifactRow, type HostSummary } from '../api';
import { Empty, PageHeader, Pagination, Panel } from '../components';
import { usePaged } from '../lib/pagination';
import { hostLabel } from '../lib/hostLabel';

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function Artifacts() {
  const [artifacts, setArtifacts] = useState<ArtifactRow[]>([]);
  const [hosts, setHosts] = useState<HostSummary[]>([]);
  const [error, setError] = useState('');
  const artifactPages = usePaged(artifacts, 10);

  useEffect(() => {
    Promise.all([getArtifacts(), getHosts()])
      .then(([a, h]) => {
        setArtifacts(a.artifacts);
        setHosts(h);
      })
      .catch(() => setError('Could not load artifacts'));
  }, []);

  function hostName(id: string): string {
    const host = hosts.find((entry) => entry.id === id);
    return host ? hostLabel(host) : id;
  }

  return (
    <main>
      <PageHeader
        title="Artifacts"
        subtitle="Files shared through the hub. Hosts upload and pull them over outbound HTTPS."
      />
      {error ? <p role="alert">{error}</p> : null}
      <Panel title="Shared files" icon={<Package size={15} aria-hidden="true" />}>
        {artifacts.length === 0 ? (
          <Empty hint="Use `skein artifact upload` on a host.">No artifacts yet.</Empty>
        ) : (
          <ul className="artifact-list">
            {artifactPages.items.map((artifact) => (
              <li key={artifact.id}>
                <div>
                  <strong>{artifact.name}</strong>
                  <span className="muted">
                    {' '}
                    · {size(artifact.size)} · from {artifact.origin === 'portal' ? 'portal' : hostName(artifact.hostId)} · expires{' '}
                    {new Date(artifact.expiresAt).toLocaleString()}
                  </span>
                </div>
                <code title={artifact.sha256}>{artifact.sha256.slice(0, 16)}…</code>
                <a href={`/api/v1/artifacts/${artifact.id}/download`}>Download</a>
              </li>
            ))}
          </ul>
        )}
        <Pagination {...artifactPages} />
      </Panel>
    </main>
  );
}
