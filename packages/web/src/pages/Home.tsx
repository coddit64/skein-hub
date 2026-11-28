import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BadgeCheck,
  ChevronRight,
  GitFork,
  KeyRound,
  ListTodo,
  MessageCircleQuestion,
  MonitorSmartphone,
  Plus,
  ScrollText,
  Server,
  ShieldCheck,
} from 'lucide-react';
import {
  getApprovals,
  getAudit,
  getDevices,
  getHosts,
  getProviderKeys,
  getQuestions,
  getTasks,
  getUsageSummary,
  type Approval,
  type HostSummary,
  type OpenQuestion,
  type PendingDevice,
  type ProviderKey,
  type TaskRow,
  type UsageSummary,
} from '../api';
import { Empty, PageHeader, Status } from '../components';
import { InstallHostBanner } from '../InstallHostBanner';
import { ActionIcon, AgentIcon, ArchIcon, OsIcon } from '../icons';
import { isGrantHealthy } from '../lib/grants';
import { hostLabel } from '../lib/hostLabel';

type AuditEntry = { id: string; actor: string; action: string; target: string | null; at: string };

type Data = {
  hosts: HostSummary[];
  tasks: TaskRow[];
  questions: OpenQuestion[];
  approvals: Approval[];
  devices: PendingDevice[];
  keys: ProviderKey[];
  audit: AuditEntry[];
};

const ACTIVE_STATES = new Set(['queued', 'dispatched', 'running', 'question_pending']);

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function lastSevenDays(tasks: TaskRow[]): { label: string; count: number }[] {
  const counts = new Map<string, number>();
  const days: { label: string; count: number }[] = [];
  for (let i = 6; i >= 0; i--) {
    const date = new Date();
    date.setDate(date.getDate() - i);
    counts.set(dayKey(date), 0);
    days.push({ label: date.toLocaleDateString(undefined, { weekday: 'short' }), count: 0 });
  }
  const keys = [...counts.keys()];
  for (const task of tasks) {
    const key = dayKey(new Date(task.createdAt));
    const index = keys.indexOf(key);
    if (index >= 0) days[index].count += 1;
  }
  return days;
}

function SectionHead({
  title,
  meta,
  action,
}: {
  title: string;
  meta?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="loom-section-head">
      <div>
        <h2>{title}</h2>
        {meta ? <p>{meta}</p> : null}
      </div>
      {action ? <div className="loom-section-action">{action}</div> : null}
    </div>
  );
}

export function Home() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [usage, setUsage] = useState<UsageSummary | null>(null);

  useEffect(() => {
    Promise.all([
      getHosts(),
      getTasks(),
      getQuestions(),
      getApprovals(),
      getDevices(),
      getProviderKeys(),
      getAudit(),
    ])
      .then(([hosts, tasks, questions, approvals, devices, keys, audit]) => {
        setData({
          hosts,
          tasks: tasks.tasks,
          questions: questions.questions,
          approvals: approvals.approvals,
          devices: devices.devices,
          keys: keys.keys,
          audit: audit.entries,
        });
      })
      .catch(() => setError('Could not load the dashboard'));
    getUsageSummary().then(setUsage).catch(() => {});
  }, []);

  if (error)
    return (
      <main>
        <p role="alert">{error}</p>
      </main>
    );
  if (!data)
    return (
      <main>
        <p className="muted">Loading…</p>
      </main>
    );

  const online = data.hosts.filter((host) => host.status === 'online').length;
  const activeTasks = data.tasks.filter((task) => ACTIVE_STATES.has(task.state));
  const hostsWithoutKeys = data.hosts.filter(
    (host) =>
      !data.keys.some((key) =>
        key.grants.some((grant) => grant.hostId === host.id && isGrantHealthy(grant.state)),
      ),
  );
  const attention = [
    {
      to: '/questions',
      icon: MessageCircleQuestion,
      label: 'Questions waiting',
      detail: 'Agents blocked on a human answer',
      count: data.questions.length,
    },
    {
      to: '/approvals',
      icon: ShieldCheck,
      label: 'Delegation approvals',
      detail: 'Cross-host requests waiting for a decision',
      count: data.approvals.length,
    },
    {
      to: '/device',
      icon: MonitorSmartphone,
      label: 'Devices to approve',
      detail: 'Hosts waiting to join the fleet',
      count: data.devices.length,
    },
    {
      to: '/keys',
      icon: KeyRound,
      label: 'Hosts without a key',
      detail: 'Machines that cannot run a provider-backed task',
      count: hostsWithoutKeys.length,
    },
  ];
  const expiringKeys = data.keys.filter((key) => {
    if (!key.expiresAt) return false;
    return new Date(key.expiresAt).getTime() <= Date.now() + 30 * 86_400_000;
  }).length;
  attention.push({
    to: '/keys',
    icon: KeyRound,
    label: 'Keys expiring',
    detail: 'Provider keys expiring within 30 days or already expired',
    count: expiringKeys,
  });
  const needsAttention = attention.reduce((sum, item) => sum + item.count, 0);
  const activity = lastSevenDays(data.tasks);
  const maxActivity = Math.max(1, ...activity.map((day) => day.count));
  const recentTasks = data.tasks.slice(0, 5);
  const visibleHosts = data.hosts.slice(0, 6);
  const taskCountForHost = (hostId: string) =>
    activeTasks.filter((task) => task.hostId === hostId).length;

  const signals = [
    {
      to: '/fleet',
      icon: Server,
      label: 'Hosts online',
      value: online,
      suffix: `/ ${data.hosts.length}`,
      detail:
        data.hosts.length === 0
          ? 'no hosts yet'
          : online === data.hosts.length
            ? 'whole fleet'
            : `${data.hosts.length - online} offline`,
    },
    {
      to: '/tasks',
      icon: ListTodo,
      label: 'Tasks in flight',
      value: activeTasks.length,
      suffix: `/ ${data.tasks.length}`,
      detail: activeTasks.length === 0 ? 'all quiet' : 'streaming now',
    },
    {
      to: '/questions',
      icon: MessageCircleQuestion,
      label: 'Open questions',
      value: data.questions.length,
      suffix: '',
      detail: data.questions.length === 0 ? 'nothing blocked' : 'waiting for you',
    },
    {
      to: '/audit',
      icon: ScrollText,
      label: 'Audit events',
      value: data.audit.length,
      suffix: '',
      detail: 'recent activity',
    },
  ];

  return (
    <main className="control-room">
      <PageHeader
        title="Control room"
        subtitle="Fleet health, queued work, and everything that needs a decision right now."
      >
        <Link to="/tasks" className="btn primary">
          <Plus size={14} aria-hidden="true" />
          New task
        </Link>
        <Link to="/fleet" className="btn">
          <Server size={14} aria-hidden="true" />
          Fleet
        </Link>
      </PageHeader>

      <div className="control-meta">
        <span className="live-dot" aria-hidden="true" />
        <span className="mono">live</span>
        <span className="control-meta-sep" aria-hidden="true">
          ·
        </span>
        <span>
          {online} of {data.hosts.length} hosts online
        </span>
        <span className="control-meta-sep" aria-hidden="true">
          ·
        </span>
        <span>
          {activeTasks.length} task{activeTasks.length === 1 ? '' : 's'} in flight
        </span>
      </div>

      <InstallHostBanner />

      <section className="telemetry-strip" aria-label="Fleet telemetry">
        {signals.map((signal) => {
          const Icon = signal.icon;
          return (
            <Link key={signal.label} to={signal.to} className="telemetry-cell">
              <span className="telemetry-label">
                <Icon size={13} aria-hidden="true" />
                {signal.label}
              </span>
              <span className="telemetry-value">
                {signal.value}
                {signal.suffix ? <small>{signal.suffix}</small> : null}
              </span>
              <span className="telemetry-detail">
                {signal.detail}
                <ChevronRight size={12} aria-hidden="true" />
              </span>
            </Link>
          );
        })}
      </section>

      <div className="loom-console-grid">
        <section className="loom-fleet" aria-label="Fleet">
          <SectionHead
            title="Fleet"
            meta="Hosts dial out; the hub never reaches in."
            action={
              <Link to="/fleet" className="loom-link">
                View fleet <ArrowRight size={12} aria-hidden="true" />
              </Link>
            }
          />
          <div
            className="health-meter"
            role="progressbar"
            aria-label={`${online} of ${data.hosts.length} hosts online`}
            aria-valuemin={0}
            aria-valuemax={Math.max(1, data.hosts.length)}
            aria-valuenow={online}
          >
            <span
              style={{
                width: `${data.hosts.length === 0 ? 0 : (online / data.hosts.length) * 100}%`,
              }}
            />
          </div>
          {visibleHosts.length === 0 ? (
            <Empty
              icon={<Server size={18} aria-hidden="true" />}
              hint="Run the install command above, then `skein login` and approve it under Devices."
            >
              No hosts joined yet.
            </Empty>
          ) : (
            <div className="host-thread">
              {visibleHosts.map((host) => {
                const inFlight = taskCountForHost(host.id);
                return (
                  <Link key={host.id} to={`/hosts/${host.id}`} className="host-row">
                    <span className="host-rail" aria-hidden="true">
                      <span className={`dot ${host.status}`} />
                    </span>
                    <span className="host-name">
                      <strong>{hostLabel(host)}</strong>
                      <span className="host-system">
                        <OsIcon size={12} aria-hidden="true" />
                        {host.os ?? 'linux'}
                        <ArchIcon size={12} aria-hidden="true" />
                        {host.arch ?? '—'}
                      </span>
                    </span>
                    <span className="host-agents">
                      {host.agents
                        .filter((agent) => agent.installed)
                        .map((agent) => (
                          <span key={agent.id} className="chip on">
                            <AgentIcon id={agent.id} size={11} />
                            {agent.id}
                            {agent.version ? <span className="chip-version">{agent.version}</span> : null}
                          </span>
                        ))}
                      {host.agents.every((agent) => !agent.installed) ? (
                        <span className="muted">no agents</span>
                      ) : null}
                    </span>
                    <span className="host-signal">
                      {inFlight > 0 ? (
                        <span className="host-task-count mono">{inFlight} in flight</span>
                      ) : null}
                      <Status state={host.status} />
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
          {data.hosts.length > visibleHosts.length ? (
            <Link to="/fleet" className="loom-more-link">
              +{data.hosts.length - visibleHosts.length} more hosts
              <ArrowRight size={12} aria-hidden="true" />
            </Link>
          ) : null}
        </section>

        <section className="loom-decisions" aria-label="Needs attention">
          <SectionHead
            title="Needs attention"
            meta="Decisions the fleet is waiting on."
            action={
              <span className={needsAttention > 0 ? 'panel-count active' : 'panel-count'}>
                {needsAttention}
              </span>
            }
          />
          <div className="decision-list">
            {attention.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={`${item.to}-${item.label}`}
                  to={item.to}
                  className={item.count > 0 ? 'decision-row active' : 'decision-row'}
                >
                  <span className="decision-icon">
                    <Icon size={16} aria-hidden="true" />
                  </span>
                  <span className="decision-copy">
                    <strong>{item.label}</strong>
                    <small>{item.detail}</small>
                  </span>
                  <span className={item.count > 0 ? 'decision-count active' : 'decision-count'}>
                    {item.count}
                  </span>
                </Link>
              );
            })}
          </div>
          {needsAttention === 0 ? (
            <p className="decision-clear">
              <BadgeCheck size={14} aria-hidden="true" />
              Nothing needs a decision right now.
            </p>
          ) : null}
        </section>
      </div>

      <div className="loom-work-grid">
        <section className="loom-activity" aria-label="Task activity">
          <SectionHead
            title="Task activity"
            meta="Last seven days"
            action={
              <Link to="/tasks" className="loom-link">
                All tasks <ArrowRight size={12} aria-hidden="true" />
              </Link>
            }
          />
          <div
            className="activity-chart"
            role="img"
            aria-label="Tasks created per day over the last seven days"
          >
            {activity.map((day, index) => (
              <div key={`${day.label}-${index}`} className="bar-column">
                <span className="bar-value">{day.count}</span>
                <div className="bar-track">
                  <div
                    className="bar"
                    style={{
                      height: day.count === 0 ? 0 : `${Math.max(4, (day.count / maxActivity) * 100)}%`,
                    }}
                  />
                </div>
                <span className="bar-label">{day.label}</span>
              </div>
            ))}
          </div>
          <p className="form-hint chart-note">
            Tasks created each day. Open Tasks to start another or inspect a run.
          </p>

          <div className="recent-task-band">
            <SectionHead
              title="Recent tasks"
              action={
                <Link to="/tasks" className="loom-link">
                  All <ArrowRight size={12} aria-hidden="true" />
                </Link>
              }
            />
            {recentTasks.length === 0 ? (
              <Empty
                icon={<ListTodo size={18} aria-hidden="true" />}
                hint="Start one from the Tasks page."
              >
                No tasks yet.
              </Empty>
            ) : (
              <ul className="task-list">
                {recentTasks.map((task) => (
                  <li key={task.id}>
                    <Link to={`/tasks/${task.id}`}>{task.promptPreview}</Link>
                    <Status state={task.state} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <aside className="loom-side" aria-label="Usage and audit">
          <section className="loom-usage" aria-label="Reported usage">
            <SectionHead title="Reported usage" meta="Tokens and cost" />
            {usage && usage.reported > 0 ? (
              <>
                <div className="usage-grid">
                  <div>
                    <span>Cost</span>
                    <strong>${usage.totals.costUsd.toFixed(4)}</strong>
                  </div>
                  <div>
                    <span>Input tokens</span>
                    <strong>{usage.totals.inputTokens.toLocaleString()}</strong>
                  </div>
                  <div>
                    <span>Output tokens</span>
                    <strong>{usage.totals.outputTokens.toLocaleString()}</strong>
                  </div>
                </div>
                <ul className="dash-activity">
                  {Object.entries(usage.byAgent).map(([agent, value]) => (
                    <li key={agent}>
                      <AgentIcon id={agent} size={12} />
                      <span>{agent}</span>
                      <time>${value.costUsd.toFixed(4)}</time>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="muted">
                No usage reported yet. Claude Code reports tokens and cost; Pi/opencode do not expose
                usage in headless text mode.
              </p>
            )}
          </section>

          <section className="loom-audit" aria-label="Recent activity">
            <SectionHead
              title="Recent activity"
              meta="Audit trail"
              action={
                <Link to="/audit" className="loom-link">
                  Audit <ArrowRight size={12} aria-hidden="true" />
                </Link>
              }
            />
            {data.audit.length === 0 ? (
              <p className="muted">No activity yet.</p>
            ) : (
              <ul className="dash-activity">
                {data.audit.slice(0, 6).map((entry) => (
                  <li key={entry.id}>
                    <ActionIcon action={entry.action} size={12} />
                    <span>{entry.action}</span>
                    <time>{new Date(entry.at).toLocaleDateString()}</time>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>

      <div className="console-foot">
        <span>
          <GitFork size={12} aria-hidden="true" /> Agents delegate through the hub — never host-to-host.
        </span>
        <span className="mono">relay live · outbound 443 only</span>
      </div>
    </main>
  );
}
