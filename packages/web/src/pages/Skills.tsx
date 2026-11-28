import { useEffect, useState } from 'react';
import { BookOpen, ExternalLink, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import {
  createSkill,
  deleteSkill,
  getHosts,
  getSkillCatalog,
  getSkills,
  installCatalogSkill,
  reapplySkill,
  setSkillEnabled,
  type HostSummary,
  type SkillCatalogMeta,
  type SkillFile,
  type SkillRow,
} from '../api';
import { Empty, Field, PageHeader, Pagination, Panel } from '../components';
import { usePaged } from '../lib/pagination';
import { hostLabel } from '../lib/hostLabel';

const AGENTS = ['claude', 'opencode', 'pi'] as const;

export function Skills() {
  const [skills, setSkills] = useState<SkillRow[]>([]);
  const [hosts, setHosts] = useState<HostSummary[]>([]);
  const [message, setMessage] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<SkillFile[]>([]);
  const [targets, setTargets] = useState<Record<string, Record<string, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [catalog, setCatalog] = useState<SkillCatalogMeta[]>([]);
  const [catalogTargets, setCatalogTargets] = useState<Record<string, Record<string, boolean>>>({});
  const [catalogQuery, setCatalogQuery] = useState('');
  const [catalogCategory, setCatalogCategory] = useState('all');
  const [installing, setInstalling] = useState<string | null>(null);

  async function load() {
    try {
      const [skillRes, hostRows, catalogRes] = await Promise.all([
        getSkills(),
        getHosts(),
        getSkillCatalog(),
      ]);
      setSkills(skillRes.skills);
      setHosts(hostRows);
      setCatalog(catalogRes.entries);
    } catch {
      setMessage('Could not load skills');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function toggleTarget(hostId: string, agent: string) {
    setTargets((prev) => ({
      ...prev,
      [hostId]: { ...(prev[hostId] ?? {}), [agent]: !prev[hostId]?.[agent] },
    }));
  }

  async function readFiles(list: FileList | null) {
    if (!list?.length) {
      setFiles([]);
      return;
    }
    const loaded: SkillFile[] = [];
    for (const file of Array.from(list)) {
      if (file.size > 256 * 1024) {
        setMessage(`${file.name} is larger than 256 KB`);
        return;
      }
      loaded.push({ path: file.name, content: await file.text() });
    }
    setFiles(loaded);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');
    const targetList = hosts.flatMap((host) =>
      AGENTS.filter((agent) => targets[host.id]?.[agent]).map((agent) => ({
        hostId: host.id,
        agent,
      })),
    );
    if (targetList.length === 0) {
      setMessage('Select at least one host and agent');
      return;
    }
    setBusy(true);
    try {
      await createSkill({
        name,
        description,
        body,
        files,
        targets: targetList,
      });
      setMessage('Skill queued for apply');
      setName('');
      setDescription('');
      setBody('');
      setFiles([]);
      setTargets({});
      await load();
    } catch {
      setMessage('Could not create the skill');
    } finally {
      setBusy(false);
    }
  }

  async function toggle(skill: SkillRow) {
    try {
      await setSkillEnabled(skill.id, !skill.enabled);
      await load();
    } catch {
      setMessage('Could not change the skill state');
    }
  }

  async function reapply(id: string) {
    try {
      await reapplySkill(id);
      setMessage('Skill apply queued');
    } catch {
      setMessage('Could not reapply the skill');
    }
  }

  function toggleCatalogTarget(hostId: string, agent: string) {
    setCatalogTargets((prev) => ({
      ...prev,
      [hostId]: { ...(prev[hostId] ?? {}), [agent]: !prev[hostId]?.[agent] },
    }));
  }

  const catalogTargetsList = hosts.flatMap((host) =>
    AGENTS.filter((agent) => catalogTargets[host.id]?.[agent]).map((agent) => ({
      hostId: host.id,
      agent,
    })),
  );
  const catalogCategories = [...new Set(catalog.map((entry) => entry.category))].sort();
  const filteredCatalog = catalog.filter((entry) => {
    if (catalogCategory !== 'all' && entry.category !== catalogCategory) return false;
    const query = catalogQuery.trim().toLowerCase();
    return (
      !query ||
      entry.title.toLowerCase().includes(query) ||
      entry.name.toLowerCase().includes(query) ||
      entry.description.toLowerCase().includes(query)
    );
  });
  const catalogPages = usePaged(filteredCatalog, 6);
  const installedNames = new Set(skills.map((skill) => skill.name));

  async function install(entry: SkillCatalogMeta) {
    if (catalogTargetsList.length === 0) {
      setMessage('Select catalog install targets first');
      return;
    }
    setInstalling(entry.id);
    setMessage('');
    try {
      await installCatalogSkill(entry.id, catalogTargetsList);
      setMessage(`Installed ${entry.title}`);
      await load();
    } catch {
      setMessage('Could not install the catalog skill');
    } finally {
      setInstalling(null);
    }
  }

  async function remove(id: string) {
    try {
      await deleteSkill(id);
      await load();
    } catch {
      setMessage('Could not delete the skill');
    }
  }

  return (
    <main>
      <PageHeader
        title="Skills"
        subtitle="Install Agent Skills on hosts and agents. SKILL.md is generated from the name, description and instructions."
      />
      {message ? <p role="status">{message}</p> : null}
      <div className="split">
        <Panel title="Add skill" icon={<Plus size={15} aria-hidden="true" />}>
          <form onSubmit={submit}>
            <div className="field-grid">
              <Field label="Skill name" htmlFor="skill-name" hint="lowercase letters, numbers and hyphens">
                <input
                  id="skill-name"
                  pattern="[a-z0-9][a-z0-9-]*"
                  maxLength={64}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </Field>
              <Field label="Description" htmlFor="skill-description" hint="Used for model discovery.">
                <input
                  id="skill-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  required
                />
              </Field>
              <div className="span-2 field">
                <label htmlFor="skill-body">Instructions (SKILL.md body)</label>
                <textarea
                  id="skill-body"
                  rows={8}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              </div>
              <div className="span-2 field">
                <label htmlFor="skill-files">Supporting files (optional, text only)</label>
                <input
                  id="skill-files"
                  type="file"
                  multiple
                  onChange={(e) => void readFiles(e.target.files)}
                />
                {files.length > 0 ? (
                  <span className="field-hint">{files.map((file) => file.path).join(', ')}</span>
                ) : null}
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
                            onChange={() => toggleTarget(host.id, agent)}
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
              <button type="submit" className="primary" disabled={busy || !name.trim() || !description.trim()}>
                {busy ? 'Applying…' : 'Add and apply'}
              </button>
            </div>
          </form>
        </Panel>

        <Panel title="Installed skills" icon={<BookOpen size={15} aria-hidden="true" />}>
          {skills.length === 0 ? (
            <Empty hint="Add a skill on the left.">No skills configured.</Empty>
          ) : (
            <ul className="stored-keys">
              {skills.map((skill) => (
                <li key={skill.id}>
                  <div className="key-line">
                    <strong>{skill.name}</strong>
                    {!skill.enabled ? ' · disabled' : ''}
                    {skill.files.length > 0 ? ` · ${skill.files.length} supporting file(s)` : ''}
                  </div>
                  <p className="muted">{skill.description}</p>
                  <ul className="grant-list">
                    {skill.assignments.map((assignment) => {
                      const host = hosts.find((entry) => entry.id === assignment.hostId);
                      return (
                        <li key={`${assignment.hostId}-${assignment.agent}`}>
                          <span>
                            {host ? hostLabel(host) : assignment.hostId} — {assignment.agent} —{' '}
                            {assignment.state}
                            {assignment.lastError ? ` (${assignment.lastError})` : ''}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  <div className="form-actions">
                    <button type="button" onClick={() => void toggle(skill)}>
                      {skill.enabled ? 'Disable' : 'Enable'}
                    </button>
                    <button type="button" onClick={() => void reapply(skill.id)}>
                      <RefreshCw size={13} aria-hidden="true" />
                      Reapply
                    </button>
                    <button type="button" className="danger" onClick={() => void remove(skill.id)}>
                      <Trash2 size={13} aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel
        title="Skill catalog"
        icon={<Sparkles size={15} aria-hidden="true" />}
        action={<span>{filteredCatalog.length} skills</span>}
      >
        <div className="skill-catalog-intro">
          <p>
            Curated from addyosmani/agent-skills and the official Anthropic skills repository.
            Pick install targets once, then install any skill with one click.
          </p>
          <div className="skill-catalog-toolbar">
            <input
              aria-label="Search skill catalog"
              placeholder="Search name or description"
              value={catalogQuery}
              onChange={(event) => {
                setCatalogQuery(event.target.value);
                catalogPages.setPage(1);
              }}
            />
            <select
              aria-label="Skill category"
              value={catalogCategory}
              onChange={(event) => {
                setCatalogCategory(event.target.value);
                catalogPages.setPage(1);
              }}
            >
              <option value="all">All categories</option>
              {catalogCategories.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
            <span className={catalogTargetsList.length > 0 ? 'muted' : 'banner warn'}>
              {catalogTargetsList.length > 0
                ? `${catalogTargetsList.length} install target(s) selected`
                : 'Select targets below before installing'}
            </span>
          </div>
          <div className="skill-catalog-targets">
            {hosts.map((host) => (
              <div key={host.id} className="skill-catalog-target">
                <span>{hostLabel(host)}</span>
                {AGENTS.map((agent) => (
                  <label key={agent}>
                    <input
                      type="checkbox"
                      checked={!!catalogTargets[host.id]?.[agent]}
                      onChange={() => toggleCatalogTarget(host.id, agent)}
                    />
                    {agent}
                  </label>
                ))}
              </div>
            ))}
          </div>
        </div>

        {filteredCatalog.length === 0 ? (
          <Empty hint="Try another search or category.">No catalog skills match.</Empty>
        ) : (
          <>
            <div className="skill-catalog-grid">
              {catalogPages.items.map((entry) => {
                const installed = installedNames.has(entry.name);
                return (
                  <article className="skill-catalog-card" key={entry.id}>
                    <div className="skill-catalog-head">
                      <div>
                        <h3>{entry.title}</h3>
                        <span className="skill-catalog-meta">
                          {entry.category} · {entry.license} · {entry.fileCount} file
                          {entry.fileCount === 1 ? '' : 's'}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="primary"
                        disabled={installed || installing === entry.id || catalogTargetsList.length === 0}
                        onClick={() => void install(entry)}
                      >
                        {installed ? 'Installed' : installing === entry.id ? 'Installing…' : 'Install'}
                      </button>
                    </div>
                    <p>{entry.description}</p>
                    <div className="skill-catalog-source">
                      <span>{entry.author}</span>
                      <a href={entry.source} target="_blank" rel="noreferrer">
                        Source
                        <ExternalLink size={11} aria-hidden="true" />
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
            <Pagination {...catalogPages} />
          </>
        )}
      </Panel>
    </main>
  );
}
