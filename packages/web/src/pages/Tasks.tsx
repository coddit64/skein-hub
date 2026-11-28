import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  createTask,
  getHosts,
  getModels,
  getTasks,
  getTemplates,
  uploadPortalArtifact,
  type HostSummary,
  type ModelRow,
  type TaskRow,
  type TaskTemplate,
} from '../api';
import { ListTodo, Play } from 'lucide-react';
import { Empty, Field, PageHeader, Pagination, Panel, Status } from '../components';
import { usePaged } from '../lib/pagination';
import { hostLabel } from '../lib/hostLabel';

const POLICY_RANK: Record<string, number> = { read_only: 0, workspace: 1, full: 2 };

export function Tasks() {
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [hosts, setHosts] = useState<HostSummary[]>([]);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [templates, setTemplates] = useState<TaskTemplate[]>([]);
  const [modelChoice, setModelChoice] = useState('');
  const [hostId, setHostId] = useState('');
  const [agent, setAgent] = useState('claude');
  const [path, setPath] = useState('');
  const [policy, setPolicy] = useState('workspace');
  const [prompt, setPrompt] = useState('');
  const [maxBudget, setMaxBudget] = useState('');
  const [attachFile, setAttachFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const taskPages = usePaged(tasks, 10);

  useEffect(() => {
    Promise.all([getTasks(), getHosts(), getModels(), getTemplates()])
      .then(([taskRes, hostRes, modelRes, templateRes]) => {
        setTasks(taskRes.tasks);
        setHosts(hostRes);
        setModels(modelRes.models);
        setTemplates(templateRes.templates);
        setHostId(hostRes[0]?.id ?? '');
      })
      .catch(() => setError('Could not load tasks'));
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    try {
      const [modelProvider, modelId] = modelChoice.split('|');
      let artifactIds: string[] | undefined;
      if (attachFile) {
        const uploaded = await uploadPortalArtifact(attachFile, [hostId]);
        artifactIds = [uploaded.artifact.id];
      }
      const { taskId } = await createTask({
        hostId,
        agent,
        path: path.trim() || null,
        prompt,
        policy,
        model: modelChoice ? { provider: modelProvider, modelId } : null,
        maxBudgetUsd: maxBudget.trim() ? Number(maxBudget) : null,
        artifactIds,
      });
      navigate(`/tasks/${taskId}`);
    } catch {
      setError('Could not start the task');
    }
  }

  const selectedHost = hosts.find((host) => host.id === hostId);
  const hostPolicy = selectedHost?.maxPolicy ?? 'workspace';
  const policyCapped = (POLICY_RANK[policy] ?? 1) > (POLICY_RANK[hostPolicy] ?? 1);
  const effectivePolicy = policyCapped ? hostPolicy : policy;
  const piBlocked = agent === 'pi' && effectivePolicy !== 'full';

  return (
    <main>
      <PageHeader
        title="Tasks"
        subtitle="Send a prompt to an agent on any host and follow the transcript live."
      />

      <div className="split">
        <Panel>
          <form onSubmit={submit}>
            <div className="field span-2">
              <label htmlFor="task-template">Template (optional)</label>
              <select
                id="task-template"
                defaultValue=""
                onChange={(event) => {
                  const template = templates.find((row) => row.id === event.target.value);
                  if (!template) return;
                  if (template.hostId) setHostId(template.hostId);
                  setAgent(template.agent);
                  setPath(template.path ?? '');
                  setPolicy(template.policy);
                  setPrompt(template.prompt);
                  setModelChoice(
                    template.model
                      ? `${template.model.provider}|${template.model.modelId}`
                      : '',
                  );
                }}
              >
                <option value="">Start from scratch</option>
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-grid">
              <Field label="Host" htmlFor="host">
                <select id="host" value={hostId} onChange={(e) => setHostId(e.target.value)}>
                  {hosts.length === 0 ? <option value="">No hosts registered</option> : null}
                  {hosts.map((host) => (
                    <option key={host.id} value={host.id}>
                      {hostLabel(host)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Agent" htmlFor="agent">
                <select id="agent" value={agent} onChange={(e) => setAgent(e.target.value)}>
                  <option value="claude">claude</option>
                  <option value="opencode">opencode</option>
                  <option value="pi">pi</option>
                </select>
              </Field>
              <Field
                label="Policy"
                htmlFor="policy"
                hint={
                  policyCapped
                    ? `This host caps tasks at ${hostPolicy}. Raise Max policy on the host page.`
                    : agent === 'pi' && policy !== 'full'
                      ? 'Pi requires full policy.'
                      : undefined
                }
              >
                <select id="policy" value={policy} onChange={(e) => setPolicy(e.target.value)}>
                  <option value="read_only">read_only</option>
                  <option value="workspace">workspace</option>
                  <option value="full">full</option>
                </select>
              </Field>
              <div className="span-2 field">
                <label htmlFor="task-model">Model (optional)</label>
                <select
                  id="task-model"
                  value={modelChoice}
                  onChange={(e) => setModelChoice(e.target.value)}
                >
                  <option value="">Host default</option>
                  {models.map((model) => (
                    <option
                      key={`${model.provider}|${model.modelId}`}
                      value={`${model.provider}|${model.modelId}`}
                    >
                      {model.provider} · {model.displayName}
                    </option>
                  ))}
                </select>
              </div>
              <Field label="Project path" htmlFor="path">
                <input
                  id="path"
                  placeholder="/srv/app"
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                />
              </Field>
              <Field label="Max budget (USD, optional)" htmlFor="max-budget">
                <input
                  id="max-budget"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={maxBudget}
                  onChange={(e) => setMaxBudget(e.target.value)}
                />
              </Field>
              <Field label="File (optional)" htmlFor="task-file" hint="Uploaded to the hub and placed in the task workspace.">
                <input
                  id="task-file"
                  type="file"
                  onChange={(e) => setAttachFile(e.target.files?.[0] ?? null)}
                />
              </Field>
              <div className="span-2 field">
                <label htmlFor="prompt">Prompt</label>
                <textarea id="prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
              </div>
            </div>
            <p className="form-hint">The path must already be registered as a project on the host.</p>
            <div className="form-actions">
              <button
                type="submit"
                className="primary"
                disabled={!hostId || prompt.trim() === '' || piBlocked}
              >
                <Play size={14} aria-hidden="true" />
                Start task
              </button>
              {error ? <span role="alert">{error}</span> : null}
            </div>
          </form>
        </Panel>

        <Panel
          title="Recent"
          icon={<ListTodo size={15} aria-hidden="true" />}
          action={<span>{tasks.length}</span>}
        >
          {tasks.length === 0 ? (
            <Empty icon={<ListTodo size={18} aria-hidden="true" />} hint="Start a task on the left and it will appear here.">
              No tasks yet.
            </Empty>
          ) : (
            <ul className="task-list">
              {taskPages.items.map((task) => (
                <li key={task.id}>
                  <a href={`/tasks/${task.id}`}>{task.promptPreview}</a>
                  <Status state={task.state} />
                </li>
              ))}
            </ul>
          )}
          <Pagination {...taskPages} />
        </Panel>
      </div>
    </main>
  );
}
