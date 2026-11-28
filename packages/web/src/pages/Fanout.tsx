import { useEffect, useState } from 'react';
import { createFanout, getHosts, uploadPortalArtifact, type HostSummary } from '../api';
import { GitFork, Send, Server } from 'lucide-react';
import { Empty, Field, PageHeader, Panel, Status } from '../components';
import { hostLabel } from '../lib/hostLabel';

export function Fanout() {
  const [hosts, setHosts] = useState<HostSummary[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [path, setPath] = useState('');
  const [policy, setPolicy] = useState('workspace');
  const [prompt, setPrompt] = useState('');
  const [result, setResult] = useState<{
    taskIds: string[];
    errors: { hostId: string; error: string }[];
  } | null>(null);
  const [error, setError] = useState('');
  const [attachFile, setAttachFile] = useState<File | null>(null);

  useEffect(() => {
    getHosts()
      .then(setHosts)
      .catch(() => setError('Could not load hosts'));
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setResult(null);
    const parsed = hosts
      .filter((host) => selected[host.id])
      .map((host) => ({ hostId: host.id }));
    if (parsed.length === 0) {
      setError('Select at least one host');
      return;
    }
    try {
      const artifactIds = attachFile
        ? [(await uploadPortalArtifact(attachFile, parsed.map((target) => target.hostId))).artifact.id]
        : undefined;
      setResult(
        await createFanout({
          targets: parsed,
          path: path.trim() || null,
          prompt,
          policy,
          artifactIds,
        }),
      );
    } catch {
      setError('Could not fan out the task');
    }
  }

  return (
    <main>
      <PageHeader
        title="Fan out"
        subtitle="Send one prompt to several hosts at once and compare what each returns."
      />

      <div className="split">
        <Panel>
          <form onSubmit={submit}>
            <fieldset>
              <legend>Hosts</legend>
              <div className="host-grant-list">
                {hosts.map((host) => (
                  <div key={host.id} className="host-grant">
                    <label>
                      <input
                        type="checkbox"
                        checked={!!selected[host.id]}
                        onChange={(e) =>
                          setSelected((prev) => ({ ...prev, [host.id]: e.target.checked }))
                        }
                      />
                      <Server size={13} aria-hidden="true" />
                      {hostLabel(host)}
                    </label>
                    <span className="fingerprint">{host.status}</span>
                  </div>
                ))}
              </div>
            </fieldset>
            <div className="field-grid">
              <Field label="Project path" htmlFor="path">
                <input id="path" value={path} onChange={(e) => setPath(e.target.value)} />
              </Field>
              <Field label="Policy" htmlFor="fanout-policy">
                <select
                  id="fanout-policy"
                  value={policy}
                  onChange={(e) => setPolicy(e.target.value)}
                >
                  <option value="read_only">read_only</option>
                  <option value="workspace">workspace</option>
                  <option value="full">full</option>
                </select>
              </Field>
            </div>
            <Field label="File (optional)" htmlFor="fanout-file" hint="Uploaded once and placed in each target task's workspace.">
              <input
                id="fanout-file"
                type="file"
                onChange={(e) => setAttachFile(e.target.files?.[0] ?? null)}
              />
            </Field>
            <div className="field">
              <label htmlFor="prompt">Prompt</label>
              <textarea id="prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
            </div>
            <div className="form-actions">
              <button type="submit" className="primary" disabled={prompt.trim() === ''}>
                <Send size={14} aria-hidden="true" />
                Fan out
              </button>
              {error ? <span role="alert">{error}</span> : null}
            </div>
          </form>
        </Panel>

        <Panel
          title="Results"
          icon={<GitFork size={15} aria-hidden="true" />}
          action={result ? <span>{result.taskIds.length} started</span> : null}
        >
          {result ? (
            <>
              <ul className="task-list">
                {result.taskIds.map((id) => (
                  <li key={id}>
                    <a href={`/tasks/${id}`}>task {id}</a>
                    <Status state="queued" />
                  </li>
                ))}
              </ul>
              {result.errors.length > 0 ? (
                <ul className="errors">
                  {result.errors.map((entry) => (
                    <li key={entry.hostId}>
                      {entry.hostId}: {entry.error}
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : (
            <Empty icon={<Send size={18} aria-hidden="true" />} hint="Pick hosts on the left, write a prompt, and run it.">
              No fan-out run yet.
            </Empty>
          )}
        </Panel>
      </div>
    </main>
  );
}
