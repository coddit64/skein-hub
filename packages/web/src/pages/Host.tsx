import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { resolveInstallCommand, type AgentId } from '@skein/shared';
import {
  deleteProject,
  getAgentVersions,
  getHostConfig,
  getHubVersion,
  getModels,
  getProviderKeys,
  getToolchains,
  installAgent,
  patchHost,
  revokeHost,
  rotateHost,
  updateHost,
  type HostConfigResponse,
  type ModelRow,
  type ProviderKey,
  type Toolchains,
} from '../api';
import {
  Ban,
  BookOpenText,
  Bot,
  Check,
  CircleCheck,
  CircleDashed,
  Clock,
  Cpu,
  Download,
  FolderGit2,
  KeyRound,
  Monitor,
  PackageCheck,
  Power,
  RefreshCw,
  Shield,
  Tag,
} from 'lucide-react';
import { Field, PageHeader, Panel, Status } from '../components';
import { isGrantHealthy } from '../lib/grants';
import { hostLabel } from '../lib/hostLabel';
import { isOlder } from '../lib/versions';
import { AgentIcon } from '../icons';

type AgentState = {
  id: string;
  enabled: boolean;
  defaultModel: { provider: string; modelId: string } | null;
};

export function Host() {
  const { id = '' } = useParams();
  const [config, setConfig] = useState<HostConfigResponse | null>(null);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [keys, setKeys] = useState<ProviderKey[]>([]);
  const [toolchains, setToolchains] = useState<Toolchains | null>(null);
  const [latest, setLatest] = useState<Record<string, string | null>>({});
  const [hubVersion, setHubVersion] = useState('');
  const [installNotice, setInstallNotice] = useState('');
  const [updateNotice, setUpdateNotice] = useState('');
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [rotatedToken, setRotatedToken] = useState('');
  const [labelsText, setLabelsText] = useState('');
  const [friendlyName, setFriendlyName] = useState('');
  const [modelDrafts, setModelDrafts] = useState<Record<string, string>>({});
  const [savingModel, setSavingModel] = useState('');
  const [maxPolicyDraft, setMaxPolicyDraft] = useState<'read_only' | 'workspace' | 'full'>(
    'workspace',
  );
  const [savingPolicy, setSavingPolicy] = useState(false);

  async function load() {
    try {
      const [configRes, modelsRes, keysRes, toolchainsRes] = await Promise.all([
        getHostConfig(id),
        getModels(),
        getProviderKeys(),
        getToolchains().catch(() => null),
      ]);
      setConfig(configRes);
      setMaxPolicyDraft(configRes.desired.maxPolicy);
      setModels(modelsRes.models);
      setKeys(keysRes.keys);
      setToolchains(toolchainsRes);
      setFriendlyName(configRes.host.friendlyName ?? '');
      setLabelsText(
        Object.entries(configRes.desired.labels)
          .map(([key, value]) => `${key}=${value}`)
          .join(', '),
      );
      setError('');
    } catch {
      setError('Could not load this host');
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (!config) return;
    getHubVersion(config.host.updateRing ?? 'stable')
      .then(setHubVersion)
      .catch(() => {});
  }, [config?.host.updateRing]);

  useEffect(() => {
    if (!config) return;
    getAgentVersions(config.host.updateRing ?? 'stable')
      .then((res) => setLatest(res.latest))
      .catch(() => {});
  }, [config?.host.updateRing]);

  async function toggle(agent: AgentState) {
    if (!config) return;
    setActionError('');
    const enabled = !agent.enabled;
    let defaultAgent = config.desired.defaultAgent;
    if (!enabled && defaultAgent === agent.id) {
      defaultAgent = config.desired.agents.find((a) => a.id !== agent.id && a.enabled)?.id ?? null;
    }
    try {
      await patchHost(id, {
        agents: [{ id: agent.id, enabled, defaultModel: agent.defaultModel }],
        ...(defaultAgent !== config.desired.defaultAgent ? { defaultAgent } : {}),
      });
      await load();
    } catch {
      setActionError('Could not update the agent');
    }
  }

  function savedModelValue(agent: AgentState): string {
    return agent.defaultModel
      ? `${agent.defaultModel.provider}|${agent.defaultModel.modelId}`
      : '';
  }

  function modelValue(agent: AgentState): string {
    return modelDrafts[agent.id] ?? savedModelValue(agent);
  }

  async function saveModel(agent: AgentState) {
    const value = modelValue(agent);
    const separator = value.indexOf('|');
    const defaultModel =
      separator === -1
        ? null
        : { provider: value.slice(0, separator), modelId: value.slice(separator + 1) };
    setActionError('');
    setSavingModel(agent.id);
    try {
      await patchHost(id, {
        agents: [{ id: agent.id, enabled: agent.enabled, defaultModel }],
      });
      setModelDrafts((current) => {
        const next = { ...current };
        delete next[agent.id];
        return next;
      });
      await load();
    } catch {
      setActionError('Could not save the model');
    } finally {
      setSavingModel('');
    }
  }

  async function saveMaxPolicy() {
    setActionError('');
    setSavingPolicy(true);
    try {
      await patchHost(id, { maxPolicy: maxPolicyDraft });
      await load();
    } catch {
      setActionError('Could not save the policy');
    } finally {
      setSavingPolicy(false);
    }
  }

  function isNewer(latestVersion: string | null | undefined, installed?: string): boolean {
    return isOlder(installed, latestVersion);
  }

  async function requestHostUpdate() {
    setActionError('');
    setUpdateNotice('');
    setUpdating(true);
    try {
      await updateHost(id);
      setUpdateNotice('Update requested. The host will reconnect when it finishes.');
    } catch {
      setActionError('Could not request the host update');
    } finally {
      setUpdating(false);
    }
  }

  async function install(agentId: string, update = false) {
    setActionError('');
    setInstallNotice('');
    try {
      await installAgent(id, agentId);
      setInstallNotice(
        `${update ? 'Update' : 'Install'} requested for ${agentId}. The host will report back shortly.`,
      );
    } catch {
      setActionError('Could not request the install');
    }
  }

  async function toggleMaintenance() {
    setActionError('');
    try {
      await patchHost(id, { maintenance: !host.maintenance });
      await load();
    } catch {
      setActionError('Could not change maintenance mode');
    }
  }

  async function rotate() {
    setActionError('');
    try {
      const res = await rotateHost(id);
      setRotatedToken(res.token);
    } catch {
      setActionError('Could not rotate the host token');
    }
  }

  async function revoke() {
    if (!window.confirm('Revoke this host? Its token stops working immediately.')) return;
    setActionError('');
    try {
      await revokeHost(id);
      setRotatedToken('');
    } catch {
      setActionError('Could not revoke the host');
    }
  }

  async function saveFriendlyName(value: string) {
    setActionError('');
    try {
      await patchHost(id, { friendlyName: value.trim() || null });
      await load();
    } catch {
      setActionError('Could not update the display name');
    }
  }

  async function setDefaultAgent(value: string) {
    setActionError('');
    try {
      await patchHost(id, { defaultAgent: value || null });
      await load();
    } catch {
      setActionError('Could not set the default agent');
    }
  }

  if (error) return <main><p role="alert">{error}</p></main>;
  if (!config) return <main><p className="muted">Loading…</p></main>;

  const { host, desired, observed } = config;
  const hostGrants = keys.flatMap((key) =>
    key.grants
      .filter((grant) => grant.hostId === id)
      .map((grant) => ({ key, grant })),
  );
  const granted = hostGrants.some(({ grant }) => isGrantHealthy(grant.state));
  const observedAgent = (agentId: string) =>
    observed.agents.find((agent) => agent.id === agentId);
  const versionOf = (agentId: string) => observedAgent(agentId)?.version;
  const installedOf = (agentId: string) => !!observedAgent(agentId)?.installed;
  const installedCount = observed.agents.filter((agent) => agent.installed).length;
  const enabledCount = desired.agents.filter((agent) => agent.enabled).length;
  const healthyGrants = hostGrants.filter(({ grant }) => isGrantHealthy(grant.state)).length;

  return (
    <main>
      <PageHeader
        title={hostLabel(host)}
        subtitle={
          <>
            <span className="meta-inline">{host.id}</span>
            {host.os || host.arch ? (
              <span className="meta-inline">
                <Monitor size={13} aria-hidden="true" />
                {host.os ?? 'linux'}
                <Cpu size={13} aria-hidden="true" />
                {host.arch ?? '—'}
              </span>
            ) : null}
            {host.lastSeen ? (
              <span className="meta-inline">
                <Clock size={13} aria-hidden="true" />
                last seen {new Date(host.lastSeen).toLocaleString()}
              </span>
            ) : null}
            <span className="meta-inline">
              <PackageCheck size={13} aria-hidden="true" />
              Skein {host.skeinVersion ?? 'unknown'}
            </span>
          </>
        }
      >
        <Status state={host.status} />
        <button type="button" onClick={() => void requestHostUpdate()} disabled={updating}>
          <Download size={14} aria-hidden="true" />
          {updating ? 'Requesting…' : 'Update host'}
        </button>
        <button type="button" onClick={() => void toggleMaintenance()}>
          <Power size={14} aria-hidden="true" />
          {host.maintenance ? 'End maintenance' : 'Maintenance mode'}
        </button>
        <button type="button" onClick={() => void rotate()}>
          <RefreshCw size={14} aria-hidden="true" />
          Rotate token
        </button>
        <button type="button" className="danger" onClick={() => void revoke()}>
          <Ban size={14} aria-hidden="true" />
          Revoke host
        </button>
      </PageHeader>

      {rotatedToken ? (
        <p className="join-code">
          New host token (shown once): <code>{rotatedToken}</code>
        </p>
      ) : null}
      {granted ? null : <p className="banner warn">No provider key granted for this host.</p>}
      {isOlder(host.skeinVersion, hubVersion) ? (
        <p className="banner warn">
          Skein {hubVersion} is available for this host. It will update on the{' '}
          {host.updateRing ?? 'stable'} ring.
        </p>
      ) : null}
      {actionError ? <p role="alert">{actionError}</p> : null}
      {installNotice ? (
        <p className="notice info" role="status">
          <Download size={14} aria-hidden="true" />
          <span>{installNotice}</span>
        </p>
      ) : null}
      {updateNotice ? (
        <p className="notice info" role="status">
          <RefreshCw size={14} aria-hidden="true" />
          <span>{updateNotice}</span>
        </p>
      ) : null}

      <div className="stat-strip">
        <div className="stat">
          <span>
            <PackageCheck size={13} aria-hidden="true" />
            Agents installed
          </span>
          <strong>
            {installedCount}/{desired.agents.length}
          </strong>
        </div>
        <div className="stat">
          <span>
            <Power size={13} aria-hidden="true" />
            Enabled
          </span>
          <strong>{enabledCount}</strong>
        </div>
        <div className="stat">
          <span>
            <KeyRound size={13} aria-hidden="true" />
            Key grants
          </span>
          <strong>{healthyGrants}</strong>
        </div>
        <div className="stat">
          <span>
            <FolderGit2 size={13} aria-hidden="true" />
            Projects
          </span>
          <strong>{desired.projects.length}</strong>
        </div>
      </div>

      <div className="detail-grid">
        <div className="detail-column">
          <Panel
            title="Agents"
            icon={<Bot size={15} aria-hidden="true" />}
            action={<span>{desired.agents.length} registered</span>}
          >
            {desired.agents.length === 0 ? (
              <p className="muted">No agents registered yet. Run `skein setup` on the host.</p>
            ) : (
              <ul className="agents-list">
                {desired.agents.map((agent) => {
                  const command = resolveInstallCommand(
                    toolchains,
                    agent.id as AgentId,
                    host.arch ?? '',
                  );
                  return (
                    <li key={agent.id} className="agent">
                      <div className="agent-head">
                        <label>
                          <input
                            type="checkbox"
                            className="switch"
                            checked={agent.enabled}
                            onChange={() => void toggle(agent)}
                          />
                          <AgentIcon id={agent.id} />
                          Enable {agent.id}
                        </label>
                        <span className="version">
                          {installedOf(agent.id) ? (
                            <CircleCheck size={12} aria-hidden="true" />
                          ) : (
                            <CircleDashed size={12} aria-hidden="true" />
                          )}
                          {installedOf(agent.id)
                            ? versionOf(agent.id) ?? 'installed'
                            : 'not installed'}
                        </span>
                      </div>
                      <div className="agent-controls">
                        <select
                          aria-label={`model for ${agent.id}`}
                          value={modelValue(agent)}
                          onChange={(event) =>
                            setModelDrafts((current) => ({
                              ...current,
                              [agent.id]: event.target.value,
                            }))
                          }
                        >
                          <option value="">No default model</option>
                          {models.map((model) => (
                            <option
                              key={`${model.provider}|${model.modelId}`}
                              value={`${model.provider}|${model.modelId}`}
                            >
                              {model.provider}/{model.modelId}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => void saveModel(agent)}
                          disabled={
                            savingModel === agent.id ||
                            modelValue(agent) === savedModelValue(agent)
                          }
                        >
                          <Check size={13} aria-hidden="true" />
                          {savingModel === agent.id ? 'Saving…' : 'Save model'}
                        </button>
                        {!installedOf(agent.id) && command ? (
                          <button type="button" onClick={() => void install(agent.id)}>
                            <Download size={13} aria-hidden="true" />
                            Install {agent.id}
                          </button>
                        ) : installedOf(agent.id) &&
                          command &&
                          isNewer(latest[agent.id], versionOf(agent.id)) ? (
                          <button type="button" onClick={() => void install(agent.id, true)}>
                            <Download size={13} aria-hidden="true" />
                            Update to {latest[agent.id]}
                          </button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          <Panel
            title="Keys"
            icon={<KeyRound size={15} aria-hidden="true" />}
            action={<span>{healthyGrants} ready</span>}
          >
            {hostGrants.length === 0 ? (
              <p className="muted">No key grants on this host.</p>
            ) : (
              <div className="data-table">
                {hostGrants.map(({ key, grant }) => (
                  <div
                    key={`${key.id}-${grant.hostId}`}
                    className="row"
                    style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}
                  >
                    <span className="inline-icon">
                      <KeyRound size={13} aria-hidden="true" />
                      {key.provider} · {key.label}
                    </span>
                    <Status state={grant.state} />
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel title="Projects" icon={<FolderGit2 size={15} aria-hidden="true" />}>
            {desired.projects.length === 0 ? (
              <p className="muted">No projects registered.</p>
            ) : (
              desired.projects.map((project) => (
                <div key={project.name} className="project-row">
                  <span className="inline-icon">
                    <FolderGit2 size={13} aria-hidden="true" />
                    {project.name}
                  </span>
                  <code>{project.path}</code>
                  <button
                    type="button"
                    className="danger"
                    onClick={() => {
                      const row = observed.projects?.find(
                        (entry) => entry.name === project.name,
                      );
                      if (row?.id) void deleteProject(id, row.id).then(load);
                    }}
                  >
                    <Ban size={12} aria-hidden="true" />
                    Remove
                  </button>
                </div>
              ))
            )}
          </Panel>
        </div>

        <div className="detail-column">
          <Panel title="Display name" icon={<Tag size={15} aria-hidden="true" />}>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void saveFriendlyName(friendlyName);
              }}
            >
              <Field
                label="Friendly name"
                htmlFor="friendly-name"
                hint={
                  friendlyName.trim()
                    ? `Shown as "${friendlyName.trim()} (${host.name})". Leave empty to show only "${host.name}".`
                    : `Shown as "${host.name}". Enter a friendly name to show it before the hostname.`
                }
              >
                <input
                  id="friendly-name"
                  value={friendlyName}
                  placeholder={host.name}
                  onChange={(event) => setFriendlyName(event.target.value)}
                />
              </Field>
              <div className="form-actions">
                <button type="submit" className="primary">
                  <Check size={13} aria-hidden="true" />
                  Save name
                </button>
                {host.friendlyName ? (
                  <button
                    type="button"
                    onClick={() => {
                      setFriendlyName('');
                      void saveFriendlyName('');
                    }}
                  >
                    Clear
                  </button>
                ) : null}
              </div>
            </form>
          </Panel>

          <Panel title="Policy" icon={<Shield size={15} aria-hidden="true" />}>
            <Field label="Default agent" htmlFor="default-agent">
              <select
                id="default-agent"
                value={desired.defaultAgent ?? ''}
                onChange={(event) => void setDefaultAgent(event.target.value)}
              >
                <option value="">None</option>
                {desired.agents
                  .filter((agent) => agent.enabled)
                  .map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.id}
                    </option>
                  ))}
              </select>
            </Field>
            <Field
              label="Update channel"
              htmlFor="update-ring"
              hint="Beta follows the vendor's beta tag where one exists."
            >
              <select
                id="update-ring"
                value={host.updateRing ?? 'stable'}
                onChange={(event) => {
                  void patchHost(id, { updateRing: event.target.value }).then(load);
                }}
              >
                <option value="stable">stable</option>
                <option value="beta">beta</option>
              </select>
            </Field>
            <Field
              label="Max policy"
              htmlFor="max-policy"
              hint="Ceiling for every task this host can run."
            >
              <select
                id="max-policy"
                value={maxPolicyDraft}
                onChange={(event) =>
                  setMaxPolicyDraft(
                    event.target.value as 'read_only' | 'workspace' | 'full',
                  )
                }
              >
                <option value="read_only">read_only</option>
                <option value="workspace">workspace</option>
                <option value="full">full</option>
              </select>
            </Field>
            {maxPolicyDraft !== desired.maxPolicy ? (
              <div className="form-actions">
                <button
                  type="button"
                  className="primary"
                  onClick={() => void saveMaxPolicy()}
                  disabled={savingPolicy}
                >
                  {savingPolicy ? 'Saving…' : 'Save policy'}
                </button>
              </div>
            ) : null}
            {desired.agents.some((agent) => agent.id === 'pi' && agent.enabled) &&
            maxPolicyDraft !== 'full' ? (
              <p className="field-hint">Pi requires max policy full.</p>
            ) : null}
            <dl className="kv" style={{ marginTop: 16 }}>
              <dt>Delegation</dt>
              <dd>{desired.delegationPolicy}</dd>
            </dl>
          </Panel>

          <Panel title="Labels" icon={<Tag size={15} aria-hidden="true" />}>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const labels = Object.fromEntries(
                  labelsText
                    .split(',')
                    .map((entry) => entry.trim())
                    .filter(Boolean)
                    .map((entry) => {
                      const [key, ...rest] = entry.split('=');
                      return [key.trim(), rest.join('=').trim()];
                    }),
                );
                void patchHost(id, { labels }).then(load);
              }}
            >
              <Field
                label="Labels"
                htmlFor="labels"
                hint="Comma separated, for example role=frontend, has=gpu."
              >
                <input
                  id="labels"
                  value={labelsText}
                  onChange={(event) => setLabelsText(event.target.value)}
                  placeholder="role=frontend, has=gpu"
                />
              </Field>
              <div className="form-actions">
                <button type="submit">
                  <Check size={13} aria-hidden="true" />
                  Save labels
                </button>
              </div>
            </form>
          </Panel>

          <Panel title="Context" icon={<BookOpenText size={15} aria-hidden="true" />}>
            <p>
              Managed block for {host.name}:{' '}
              {desired.agents.filter((agent) => agent.enabled).length} enabled agent(s), labels{' '}
              {Object.entries(desired.labels)
                .map(([key, value]) => `${key}=${value}`)
                .join(', ') || 'none'}.
            </p>
            <p className="muted" style={{ marginBottom: 0 }}>
              The tenant playbook compiles into each agent&apos;s instructions on the next config
              apply. Edit it under Context.
            </p>
          </Panel>
        </div>
      </div>
    </main>
  );
}
