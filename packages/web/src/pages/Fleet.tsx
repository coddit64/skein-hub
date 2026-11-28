import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ApiError,
  createJoinCode,
  getHosts,
  getHubVersion,
  type HostSummary,
} from '../api';
import { Activity, Bot, Plus, Search, Server, ServerOff, Tag, X } from 'lucide-react';
import { Empty, PageHeader, Panel, Status } from '../components';
import { InstallHostBanner } from '../InstallHostBanner';
import { AgentIcon, ArchIcon, OsIcon } from '../icons';
import { hostLabel } from '../lib/hostLabel';
import { isOlder } from '../lib/versions';

export function Fleet() {
  const [hosts, setHosts] = useState<HostSummary[]>([]);
  const [hubVersions, setHubVersions] = useState<Record<'stable' | 'beta', string>>({
    stable: '',
    beta: '',
  });
  const [joinCode, setJoinCode] = useState('');
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'all' | 'online' | 'offline'>('all');
  const [agentFilter, setAgentFilter] = useState<string[]>([]);
  const [labelsOnly, setLabelsOnly] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    getHosts()
      .then(setHosts)
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 401) navigate('/login');
        else setError('Could not load hosts');
      });
    Promise.all([getHubVersion('stable'), getHubVersion('beta')])
      .then(([stable, beta]) => setHubVersions({ stable, beta }))
      .catch(() => {});
  }, [navigate]);

  async function addHost() {
    setError('');
    try {
      const { code } = await createJoinCode();
      setJoinCode(code);
    } catch {
      setError('Could not create a join code');
    }
  }

  const online = hosts.filter((host) => host.status === 'online').length;
  const agentSlots = hosts.reduce((sum, host) => sum + host.agents.length, 0);
  const labelled = hosts.filter((host) => Object.keys(host.labels).length > 0).length;
  const filtered = hosts.filter((host) => {
    const haystack = [
      hostLabel(host),
      host.name,
      host.os ?? '',
      host.arch ?? '',
      ...Object.entries(host.labels).flatMap(([key, value]) => [key, value]),
    ]
      .join(' ')
      .toLowerCase();
    if (query.trim() && !haystack.includes(query.trim().toLowerCase())) return false;
    if (status !== 'all' && host.status !== status) return false;
    if (labelsOnly && Object.keys(host.labels).length === 0) return false;
    if (
      agentFilter.length > 0 &&
      !agentFilter.every((id) =>
        host.agents.some((agent) => agent.id === id && agent.installed !== false),
      )
    ) {
      return false;
    }
    return true;
  });
  const filtersActive =
    query.trim() !== '' || status !== 'all' || labelsOnly || agentFilter.length > 0;
  const agentCounts = ['claude', 'opencode', 'pi'].map((id) => ({
    id,
    count: hosts.filter((host) =>
      host.agents.some((agent) => agent.id === id && agent.installed !== false),
    ).length,
  }));
  function toggleAgent(id: string) {
    setAgentFilter((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
    );
  }
  function clearFilters() {
    setQuery('');
    setStatus('all');
    setAgentFilter([]);
    setLabelsOnly(false);
  }

  return (
    <main>
      <PageHeader
        title="Fleet"
        subtitle="Every machine running Skein, its agents, and what needs attention."
      >
        <button type="button" className="primary" onClick={() => void addHost()}>
          <Plus size={15} aria-hidden="true" />
          Add host
        </button>
      </PageHeader>

      <InstallHostBanner />

      <div className="stat-strip">
        <div className="stat">
          <span>
            <Server size={13} aria-hidden="true" />
            Hosts
          </span>
          <strong>{hosts.length}</strong>
        </div>
        <div className="stat">
          <span>
            <Activity size={13} aria-hidden="true" />
            Reachable
          </span>
          <strong>{online}</strong>
        </div>
        <div className="stat">
          <span>
            <Bot size={13} aria-hidden="true" />
            Agent slots
          </span>
          <strong>{agentSlots}</strong>
        </div>
        <div className="stat">
          <span>
            <Tag size={13} aria-hidden="true" />
            Labelled hosts
          </span>
          <strong>{labelled}</strong>
        </div>
      </div>

      {joinCode ? (
        <p className="join-code">
          Join code <code>{joinCode}</code> — on the host run{' '}
          <code>skein join --hub {window.location.origin} --code {joinCode}</code>
        </p>
      ) : null}

      {error ? <p role="alert">{error}</p> : null}

      <Panel
        title="Hosts"
        icon={<Server size={15} aria-hidden="true" />}
        action={
          <span>
            {hosts.length === 0
              ? 'None yet'
              : filtersActive
                ? `${filtered.length} of ${hosts.length} shown`
                : `${hosts.length} registered`}
          </span>
        }
        className="fleet-panel"
      >
        {hosts.length === 0 ? (
          <Empty
            icon={<ServerOff size={18} aria-hidden="true" />}
            hint="Run the install command above, then `skein login` and approve it on the Devices page."
          >
            No hosts yet. Add one to get started.
          </Empty>
        ) : (
          <>
            <div className="fleet-filters">
              <div className="fleet-filter-row">
                <label className="fleet-search">
                  <Search size={14} aria-hidden="true" />
                  <span className="sr-only">Search hosts</span>
                  <input
                    aria-label="Search hosts"
                    placeholder="Search name, label, OS or architecture"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                <div className="fleet-segment" role="group" aria-label="Host status">
                  {(['all', 'online', 'offline'] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={status === value ? 'active' : ''}
                      aria-pressed={status === value}
                      onClick={() => setStatus(value)}
                    >
                      {value}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className={labelsOnly ? 'fleet-filter-toggle active' : 'fleet-filter-toggle'}
                  aria-pressed={labelsOnly}
                  onClick={() => setLabelsOnly((value) => !value)}
                >
                  <Tag size={12} aria-hidden="true" />
                  Has labels
                </button>
                {filtersActive ? (
                  <button type="button" className="fleet-clear" onClick={clearFilters}>
                    <X size={12} aria-hidden="true" />
                    Clear
                  </button>
                ) : null}
              </div>
              <div className="fleet-filter-row">
                <span className="fleet-filter-label">Agents</span>
                {agentCounts.map(({ id, count }) => (
                  <button
                    key={id}
                    type="button"
                    className={agentFilter.includes(id) ? 'fleet-agent-filter active' : 'fleet-agent-filter'}
                    aria-pressed={agentFilter.includes(id)}
                    onClick={() => toggleAgent(id)}
                  >
                    <AgentIcon id={id} size={12} />
                    {id}
                    <span>{count}</span>
                  </button>
                ))}
                <span className="fleet-filter-hint">
                  {agentFilter.length > 1 ? 'hosts with all selected' : 'filter by installed agent'}
                </span>
              </div>
            </div>

            {filtered.length === 0 ? (
              <Empty
                icon={<ServerOff size={18} aria-hidden="true" />}
                hint="Try a different name, status, agent, or clear the filters."
              >
                No hosts match these filters.
              </Empty>
            ) : (
              <div className="fleet-grid">
                {filtered.map((host) => (
              <article key={host.id} className={`fleet-card ${host.status}`}>
                <div className="fleet-card-head">
                  <span className={`dot ${host.status}`} aria-hidden="true" />
                  <div className="fleet-identity">
                    <a href={`/hosts/${host.id}`} className="host-name">
                      {hostLabel(host)}
                    </a>
                    <span className="fleet-host-meta">
                      <OsIcon size={12} aria-hidden="true" />
                      {host.os ?? 'linux'}
                      <ArchIcon size={12} aria-hidden="true" />
                      {host.arch ?? '—'}
                    </span>
                  </div>
                  <Status state={host.status} />
                </div>

                <div className="fleet-agents" aria-label={`Agents on ${hostLabel(host)}`}>
                  {host.agents.length === 0 ? (
                    <span className="fleet-no-agents">No agents installed</span>
                  ) : (
                    host.agents.map((agent) => (
                      <div
                        key={agent.id}
                        className={`fleet-agent ${agent.enabled ? 'enabled' : ''} ${
                          agent.installed ? 'installed' : 'missing'
                        }`}
                      >
                        <AgentIcon id={agent.id} size={14} />
                        <span className="fleet-agent-name">{agent.id}</span>
                        <span className="fleet-agent-version">
                          {agent.version ?? (agent.installed ? 'installed' : 'not installed')}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                <div className="fleet-card-foot">
                  <span className="labels">
                    <Tag size={12} aria-hidden="true" />
                    {Object.entries(host.labels)
                      .map(([key, value]) => `${key}=${value}`)
                      .join(', ') || 'No labels'}
                  </span>
                  <span className="fleet-foot-right">
                    {isOlder(host.skeinVersion, hubVersions[host.updateRing ?? 'stable']) ? (
                      <span className="badge warn">Update available</span>
                    ) : null}
                    <a className="fleet-open" href={`/hosts/${host.id}`}>
                      Open host →
                    </a>
                  </span>
                </div>
              </article>
            ))}
              </div>
            )}
          </>
        )}
      </Panel>

      <p className="fleet-note">
        New hosts: run the install command above, then <code>skein login</code> and approve the
        code under Devices. Join codes remain available for scripted installs.
      </p>
    </main>
  );
}
