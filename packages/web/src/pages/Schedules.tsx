import { useEffect, useState } from 'react';
import { CalendarClock, Play, Plus, Trash2 } from 'lucide-react';
import {
  createSchedule,
  deleteSchedule,
  getHosts,
  getSchedules,
  runSchedule,
  setScheduleEnabled,
  type HostSummary,
  type ScheduleRow,
} from '../api';
import { Empty, Field, PageHeader, Panel } from '../components';

export function Schedules() {
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [hosts, setHosts] = useState<HostSummary[]>([]);
  const [message, setMessage] = useState('');
  const [hook, setHook] = useState<{ url: string; token: string } | null>(null);
  const [name, setName] = useState('');
  const [hostId, setHostId] = useState('');
  const [agent, setAgent] = useState('pi');
  const [path, setPath] = useState('');
  const [prompt, setPrompt] = useState('');
  const [policy, setPolicy] = useState('full');
  const [kind, setKind] = useState<'interval' | 'webhook'>('interval');
  const [minutes, setMinutes] = useState('60');

  async function load() {
    try {
      const [scheduleRes, hostRes] = await Promise.all([getSchedules(), getHosts()]);
      setSchedules(scheduleRes.schedules);
      setHosts(hostRes);
      setHostId((current) => current || hostRes[0]?.id || '');
    } catch {
      setMessage('Could not load schedules');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');
    try {
      const result = await createSchedule({
        hostId,
        agent,
        name,
        path: path.trim() || null,
        prompt,
        policy,
        kind,
        intervalSeconds: kind === 'interval' ? Number(minutes) * 60 : null,
      });
      if (result.token) {
        setHook({
          url: `${window.location.origin}/api/v1/hooks/${result.id}`,
          token: result.token,
        });
      }
      setName('');
      setPrompt('');
      setMessage('Schedule created');
      await load();
    } catch {
      setMessage('Could not create the schedule');
    }
  }

  async function toggle(row: ScheduleRow) {
    try {
      await setScheduleEnabled(row.id, !row.enabled);
      await load();
    } catch {
      setMessage('Could not update the schedule');
    }
  }

  async function remove(id: string) {
    try {
      await deleteSchedule(id);
      await load();
    } catch {
      setMessage('Could not delete the schedule');
    }
  }

  async function run(id: string) {
    try {
      await runSchedule(id);
      setMessage('Task started');
    } catch {
      setMessage('Could not run the schedule');
    }
  }

  return (
    <main>
      <PageHeader
        title="Schedules"
        subtitle="Recurring tasks and webhook-triggered work. Interval schedules run at the chosen cadence."
      />
      {message ? <p role="status">{message}</p> : null}
      {hook ? (
        <p className="join-code">
          Webhook URL: <code>{hook.url}</code>
          <br />
          Bearer token (shown once): <code>{hook.token}</code>
        </p>
      ) : null}

      <div className="split">
        <Panel title="New schedule" icon={<Plus size={15} aria-hidden="true" />}>
          <form onSubmit={create}>
            <div className="field-grid">
              <Field label="Name" htmlFor="schedule-name">
                <input id="schedule-name" value={name} onChange={(e) => setName(e.target.value)} required />
              </Field>
              <Field label="Host" htmlFor="schedule-host">
                <select id="schedule-host" value={hostId} onChange={(e) => setHostId(e.target.value)}>
                  {hosts.map((host) => (
                    <option key={host.id} value={host.id}>
                      {host.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Agent" htmlFor="schedule-agent">
                <select id="schedule-agent" value={agent} onChange={(e) => setAgent(e.target.value)}>
                  <option value="claude">claude</option>
                  <option value="opencode">opencode</option>
                  <option value="pi">pi</option>
                </select>
              </Field>
              <Field label="Policy" htmlFor="schedule-policy">
                <select id="schedule-policy" value={policy} onChange={(e) => setPolicy(e.target.value)}>
                  <option value="read_only">read_only</option>
                  <option value="workspace">workspace</option>
                  <option value="full">full</option>
                </select>
              </Field>
              <Field label="Project path" htmlFor="schedule-path">
                <input id="schedule-path" value={path} onChange={(e) => setPath(e.target.value)} />
              </Field>
              <Field label="Trigger" htmlFor="schedule-kind">
                <select
                  id="schedule-kind"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as 'interval' | 'webhook')}
                >
                  <option value="interval">Every N minutes</option>
                  <option value="webhook">Webhook</option>
                </select>
              </Field>
              {kind === 'interval' ? (
                <Field label="Interval (minutes)" htmlFor="schedule-minutes">
                  <input
                    id="schedule-minutes"
                    type="number"
                    min="1"
                    value={minutes}
                    onChange={(e) => setMinutes(e.target.value)}
                  />
                </Field>
              ) : null}
              <div className="span-2 field">
                <label htmlFor="schedule-prompt">Prompt</label>
                <textarea
                  id="schedule-prompt"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  required
                />
              </div>
            </div>
            <div className="form-actions">
              <button type="submit" className="primary" disabled={!hostId || !prompt.trim()}>
                Create schedule
              </button>
            </div>
          </form>
        </Panel>

        <Panel title="Schedules" icon={<CalendarClock size={15} aria-hidden="true" />}>
          {schedules.length === 0 ? (
            <Empty hint="Create one on the left.">No schedules yet.</Empty>
          ) : (
            <ul className="schedule-list">
              {schedules.map((row) => (
                <li key={row.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={row.enabled}
                      onChange={() => void toggle(row)}
                    />
                    <strong>{row.name}</strong>
                  </label>
                  <span className="muted">
                    {row.agent} · {row.kind === 'interval' ? `every ${Math.round((row.intervalSeconds ?? 0) / 60)}m` : 'webhook'}
                    {row.nextRunAt ? ` · next ${new Date(row.nextRunAt).toLocaleString()}` : ''}
                  </span>
                  <div className="row-actions">
                    <button type="button" onClick={() => void run(row.id)}>
                      <Play size={12} aria-hidden="true" />
                      Run now
                    </button>
                    <button type="button" className="danger" onClick={() => void remove(row.id)}>
                      <Trash2 size={12} aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </main>
  );
}
