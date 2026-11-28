import { useEffect, useState } from 'react';
import { FileText, Plus, Trash2 } from 'lucide-react';
import {
  createTemplate,
  deleteTemplate,
  getHosts,
  getTemplates,
  type HostSummary,
  type TaskTemplate,
} from '../api';
import { Empty, Field, PageHeader, Panel } from '../components';

export function Templates() {
  const [templates, setTemplates] = useState<TaskTemplate[]>([]);
  const [hosts, setHosts] = useState<HostSummary[]>([]);
  const [message, setMessage] = useState('');
  const [name, setName] = useState('');
  const [hostId, setHostId] = useState('');
  const [agent, setAgent] = useState('pi');
  const [path, setPath] = useState('');
  const [prompt, setPrompt] = useState('');
  const [policy, setPolicy] = useState('full');

  async function load() {
    try {
      const [templateRes, hostRes] = await Promise.all([getTemplates(), getHosts()]);
      setTemplates(templateRes.templates);
      setHosts(hostRes);
    } catch {
      setMessage('Could not load templates');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');
    try {
      await createTemplate({
        name,
        hostId: hostId || null,
        agent,
        path: path.trim() || null,
        prompt,
        policy,
      });
      setName('');
      setPrompt('');
      setMessage('Template saved');
      await load();
    } catch {
      setMessage('Could not save the template');
    }
  }

  async function remove(id: string) {
    try {
      await deleteTemplate(id);
      await load();
    } catch {
      setMessage('Could not delete the template');
    }
  }

  return (
    <main>
      <PageHeader
        title="Templates"
        subtitle="Reusable task presets for the Tasks page."
      />
      {message ? <p role="status">{message}</p> : null}
      <div className="split">
        <Panel title="New template" icon={<Plus size={15} aria-hidden="true" />}>
          <form onSubmit={create}>
            <div className="field-grid">
              <Field label="Name" htmlFor="template-name">
                <input id="template-name" value={name} onChange={(e) => setName(e.target.value)} required />
              </Field>
              <Field label="Host (optional)" htmlFor="template-host">
                <select id="template-host" value={hostId} onChange={(e) => setHostId(e.target.value)}>
                  <option value="">Any host</option>
                  {hosts.map((host) => (
                    <option key={host.id} value={host.id}>
                      {host.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Agent" htmlFor="template-agent">
                <select id="template-agent" value={agent} onChange={(e) => setAgent(e.target.value)}>
                  <option value="claude">claude</option>
                  <option value="opencode">opencode</option>
                  <option value="pi">pi</option>
                </select>
              </Field>
              <Field label="Policy" htmlFor="template-policy">
                <select id="template-policy" value={policy} onChange={(e) => setPolicy(e.target.value)}>
                  <option value="read_only">read_only</option>
                  <option value="workspace">workspace</option>
                  <option value="full">full</option>
                </select>
              </Field>
              <Field label="Project path" htmlFor="template-path">
                <input id="template-path" value={path} onChange={(e) => setPath(e.target.value)} />
              </Field>
              <div className="span-2 field">
                <label htmlFor="template-prompt">Prompt</label>
                <textarea
                  id="template-prompt"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  required
                />
              </div>
            </div>
            <div className="form-actions">
              <button type="submit" className="primary">
                Save template
              </button>
            </div>
          </form>
        </Panel>

        <Panel title="Saved templates" icon={<FileText size={15} aria-hidden="true" />}>
          {templates.length === 0 ? (
            <Empty hint="Create one on the left.">No templates yet.</Empty>
          ) : (
            <ul className="schedule-list">
              {templates.map((template) => (
                <li key={template.id}>
                  <strong>{template.name}</strong>
                  <span className="muted">
                    {template.agent} · {template.policy} · {template.path ?? 'host default path'}
                  </span>
                  <span className="muted">{template.prompt.slice(0, 120)}</span>
                  <div className="row-actions">
                    <button type="button" className="danger" onClick={() => void remove(template.id)}>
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
