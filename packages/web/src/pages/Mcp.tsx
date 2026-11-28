import { useEffect, useState } from 'react';
import { Plug, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  ApiError,
  checkMcpServer,
  createMcpServer,
  deleteMcpServer,
  getHosts,
  getMcpCatalog,
  getMcpServers,
  reapplyMcpServer,
  setMcpAssignments,
  updateMcpServer,
  type HostSummary,
  type McpCatalogEntry,
  type McpServerRow,
} from '../api';
import { Empty, Field, PageHeader, Pagination, Panel } from '../components';
import { usePaged } from '../lib/pagination';
import { sealForHosts } from '../lib/seal';
import { hostLabel } from '../lib/hostLabel';

const AGENTS = ['claude', 'opencode', 'pi'] as const;

function parsePairs(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const index = trimmed.indexOf('=');
    if (index <= 0) continue;
    out[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
  }
  return out;
}

export function Mcp() {
  const [servers, setServers] = useState<McpServerRow[]>([]);
  const [hosts, setHosts] = useState<HostSummary[]>([]);
  const [catalog, setCatalog] = useState<McpCatalogEntry[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [name, setName] = useState('');
  const [transport, setTransport] = useState<'stdio' | 'http'>('stdio');
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [cwd, setCwd] = useState('');
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [envText, setEnvText] = useState('');
  const [headerText, setHeaderText] = useState('');
  const [targets, setTargets] = useState<Record<string, Record<string, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const catalogPages = usePaged(catalog, 6);
  const serverPages = usePaged(servers, 4);

  async function load() {
    try {
      const [mcp, hostRows, catalogRes] = await Promise.all([
        getMcpServers(),
        getHosts(),
        getMcpCatalog(),
      ]);
      setServers(mcp.servers);
      setHosts(hostRows);
      setCatalog(catalogRes.entries);
    } catch {
      setMessage('Could not load MCP servers');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function toggle(hostId: string, agent: string) {
    setTargets((prev) => ({
      ...prev,
      [hostId]: { ...(prev[hostId] ?? {}), [agent]: !prev[hostId]?.[agent] },
    }));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');
    const chosen = hosts.filter((host) =>
      AGENTS.some((agent) => targets[host.id]?.[agent]),
    );
    if (chosen.length === 0) {
      setMessage('Select at least one host and agent');
      return;
    }
    setBusy(true);
    try {
      const env = parsePairs(envText);
      const headers = parsePairs(headerText);
      const hasSecrets = envText.trim() !== '' || headerText.trim() !== '';
      const sealedConfigs = hasSecrets
        ? await sealForHosts(chosen, JSON.stringify({ env, headers }))
        : [];
      const targetList = chosen.flatMap((host) =>
        AGENTS.filter((agent) => targets[host.id]?.[agent]).map((agent) => ({
          hostId: host.id,
          agent,
        })),
      );
      if (editingId) {
        await setMcpAssignments(editingId, {
          targets: targetList,
          ...(sealedConfigs.length > 0 ? { sealedConfigs } : {}),
        });
        await updateMcpServer(editingId, {
          name,
          transport,
          command: transport === 'stdio' ? command.trim() : null,
          args: transport === 'stdio' ? args.split('\n').map((a) => a.trim()).filter(Boolean) : [],
          cwd: cwd.trim() || null,
          url: transport === 'http' ? url.trim() : null,
          description: description.trim() || null,
        });
        setMessage('MCP server updated');
        setEditingId(null);
      } else {
        await createMcpServer({
          name,
          transport,
          command: transport === 'stdio' ? command.trim() : null,
          args: transport === 'stdio' ? args.split('\n').map((a) => a.trim()).filter(Boolean) : [],
          cwd: cwd.trim() || null,
          url: transport === 'http' ? url.trim() : null,
          description: description.trim() || null,
          targets: targetList,
          sealedConfigs,
        });
        setMessage('MCP server queued for apply');
      }
      setName('');
      setCommand('');
      setUrl('');
      setEnvText('');
      setHeaderText('');
      setTargets({});
      await load();
    } catch (err) {
      setMessage(err instanceof ApiError ? err.message : 'Could not save the MCP server');
    } finally {
      setBusy(false);
    }
  }

  function startEdit(server: McpServerRow) {
    setEditingId(server.id);
    setName(server.name);
    setTransport(server.transport);
    setCommand(server.command ?? '');
    setArgs(server.args.join('\n'));
    setCwd(server.cwd ?? '');
    setUrl(server.url ?? '');
    setDescription(server.description ?? '');
    setEnvText('');
    setHeaderText('');
    const next: Record<string, Record<string, boolean>> = {};
    for (const assignment of server.assignments) {
      next[assignment.hostId] = {
        ...(next[assignment.hostId] ?? {}),
        [assignment.agent]: true,
      };
    }
    setTargets(next);
    setMessage('Edit mode: leave env/headers blank to keep existing sealed values');
  }

  function useTemplate(entry: McpCatalogEntry) {
    setName(entry.name);
    setTransport(entry.transport);
    setCommand(entry.command ?? '');
    setArgs(entry.args.join('\n'));
    setCwd(entry.cwd ?? '');
    setUrl(entry.url ?? '');
    setDescription(entry.description);
    setEnvText(Object.keys(entry.env).map((key) => `${key}=`).join('\n'));
    setHeaderText(Object.keys(entry.headers).map((key) => `${key}=${entry.headers[key]}`).join('\n'));
    setMessage(entry.note);
  }
  async function toggleServer(server: McpServerRow) {
    try {
      await updateMcpServer(server.id, { enabled: !server.enabled });
      await load();
    } catch {
      setMessage('Could not change the MCP state');
    }
  }

  async function check(id: string) {
    try {
      setChecking(id);
      await checkMcpServer(id);
      setMessage('Health check requested');
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await load();
    } catch {
      setMessage('Could not check the MCP server');
    } finally {
      setChecking(null);
    }
  }

  async function remove(id: string) {
    try {
      await deleteMcpServer(id);
      await load();
    } catch {
      setMessage('Could not delete the MCP server');
    }
  }

  async function reapply(id: string) {
    try {
      await reapplyMcpServer(id);
      setMessage('MCP apply queued');
    } catch {
      setMessage('Could not reapply the MCP server');
    }
  }

  return (
    <main>
      <PageHeader
        title="MCP"
        subtitle="Install MCP servers on hosts and agents. Environment variables and headers are sealed to each host in this browser."
      />
      {message ? <p role="status">{message}</p> : null}
      <div className="split">
        <Panel
          title={editingId ? 'Edit MCP server' : 'Add MCP server'}
          icon={<Plus size={15} aria-hidden="true" />}
        >
          {!editingId && catalog.length > 0 ? (
            <>
              <div className="mcp-catalog">
              {catalogPages.items.map((entry) => (
                <button key={entry.id} type="button" onClick={() => useTemplate(entry)}>
                  <strong>{entry.name}</strong> · {entry.category}
                  <span>{entry.description}</span>
                  <small>
                    {entry.note} ·{' '}
                    {entry.source.includes('obot.ai')
                      ? 'obot.ai top 15'
                      : entry.source.includes('mcpmarket')
                        ? 'MCP Market leaderboard'
                        : 'Official source'}
                  </small>
                </button>
              ))}
              </div>
              <Pagination {...catalogPages} />
            </>
          ) : null}
          <form onSubmit={submit}>
            <div className="field-grid">
              <Field label="Name" htmlFor="mcp-name">
                <input id="mcp-name" value={name} onChange={(e) => setName(e.target.value)} required />
              </Field>
              <Field label="Transport" htmlFor="mcp-transport">
                <select
                  id="mcp-transport"
                  value={transport}
                  onChange={(e) => setTransport(e.target.value as 'stdio' | 'http')}
                >
                  <option value="stdio">stdio</option>
                  <option value="http">HTTP</option>
                </select>
              </Field>
              {transport === 'stdio' ? (
                <>
                  <Field label="Command" htmlFor="mcp-command">
                    <input
                      id="mcp-command"
                      placeholder="npx"
                      value={command}
                      onChange={(e) => setCommand(e.target.value)}
                      required
                    />
                  </Field>
                  <Field label="Working directory" htmlFor="mcp-cwd">
                    <input id="mcp-cwd" value={cwd} onChange={(e) => setCwd(e.target.value)} />
                  </Field>
                  <div className="span-2 field">
                    <label htmlFor="mcp-args">Arguments (one per line)</label>
                    <textarea id="mcp-args" value={args} onChange={(e) => setArgs(e.target.value)} />
                  </div>
                </>
              ) : (
                <div className="span-2 field">
                  <label htmlFor="mcp-url">MCP URL</label>
                  <input
                    id="mcp-url"
                    type="url"
                    placeholder="https://example.com/mcp"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    required
                  />
                </div>
              )}
              <div className="span-2 field">
                <label htmlFor="mcp-env">Environment (KEY=value, one per line)</label>
                <textarea id="mcp-env" value={envText} onChange={(e) => setEnvText(e.target.value)} />
              </div>
              <div className="span-2 field">
                <label htmlFor="mcp-headers">Headers (KEY=value, one per line)</label>
                <textarea
                  id="mcp-headers"
                  value={headerText}
                  onChange={(e) => setHeaderText(e.target.value)}
                />
              </div>
              <div className="span-2 field">
                <label htmlFor="mcp-description">Description</label>
                <input
                  id="mcp-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
            </div>

            <fieldset>
              <legend>Targets</legend>
              <div className="host-grant-list">
                {hosts.map((host) => (
                  <div key={host.id} className="host-grant">
                    <span>{hostLabel(host)}</span>
                    <span className="inline-icon">
                      {AGENTS.map((agent) => (
                        <label key={agent}>
                          <input
                            type="checkbox"
                            checked={!!targets[host.id]?.[agent]}
                            onChange={() => toggle(host.id, agent)}
                          />
                          {agent}
                        </label>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </fieldset>
            <div className="form-actions">
              <button type="submit" className="primary" disabled={busy || !name.trim()}>
                {busy ? 'Applying…' : editingId ? 'Save changes' : 'Add and apply'}
              </button>
              {editingId ? (
                <button type="button" onClick={() => setEditingId(null)}>
                  Cancel edit
                </button>
              ) : null}
            </div>
          </form>
        </Panel>

        <Panel title="Configured MCP servers" icon={<Plug size={15} aria-hidden="true" />}>
          {servers.length === 0 ? (
            <Empty hint="Add a server on the left.">No MCP servers configured.</Empty>
          ) : (
            <ul className="stored-keys">
              {serverPages.items.map((server) => (
                <li key={server.id}>
                  <div className="key-line">
                    <strong>{server.name}</strong> · {server.transport}
                    {!server.enabled ? ' · disabled' : ''}
                    {server.transport === 'stdio'
                      ? ` · ${server.command ?? ''} ${server.args.join(' ')}`
                      : ` · ${server.url ?? ''}`}
                  </div>
                  <ul className="grant-list">
                    {server.assignments.map((assignment) => {
                      const host = hosts.find((entry) => entry.id === assignment.hostId);
                      return (
                        <li key={`${assignment.hostId}-${assignment.agent}`}>
                          <span>
                            {host ? hostLabel(host) : assignment.hostId} — {assignment.agent} —{' '}
                            {assignment.state}
                            {assignment.health ? ` · ${assignment.health}` : ''}
                            {assignment.healthError
                              ? ` (${assignment.healthError})`
                              : assignment.lastError
                                ? ` (${assignment.lastError})`
                                : ''}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  <div className="form-actions">
                    <button type="button" onClick={() => startEdit(server)}>
                      Edit
                    </button>
                    <button type="button" onClick={() => void toggleServer(server)}>
                      {server.enabled ? 'Disable' : 'Enable'}
                    </button>
                    <button type="button" onClick={() => void check(server.id)} disabled={checking === server.id}>
                      <RefreshCw size={13} aria-hidden="true" />
                      {checking === server.id ? 'Checking…' : 'Check'}
                    </button>
                    <button type="button" onClick={() => void reapply(server.id)}>
                      Reapply
                    </button>
                    <button type="button" className="danger" onClick={() => void remove(server.id)}>
                      <Trash2 size={13} aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <Pagination {...serverPages} />
        </Panel>
      </div>
    </main>
  );
}
