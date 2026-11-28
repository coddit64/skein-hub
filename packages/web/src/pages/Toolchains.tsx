import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { getToolchains, saveToolchains, type Toolchains } from '../api';
import { Field, PageHeader } from '../components';
import { AgentIcon } from '../icons';

const AGENTS: {
  id: keyof Toolchains['commands'];
  label: string;
  description: string;
}[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    description: "Anthropic's coding agent, installed with the official installer.",
  },
  {
    id: 'opencode',
    label: 'opencode',
    description: 'Terminal coding agent with native provider keys.',
  },
  {
    id: 'pi',
    label: 'Pi',
    description: 'Minimal agent harness from pi.dev.',
  },
];

export function Toolchains() {
  const [config, setConfig] = useState<Toolchains | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getToolchains()
      .then(setConfig)
      .catch(() => setError('Could not load toolchains'));
  }, []);

  function updateCommand(agent: keyof Toolchains['commands'], value: string) {
    if (!config) return;
    setConfig({ ...config, commands: { ...config.commands, [agent]: value } });
    setSaved(false);
  }

  function updateArch(
    arch: 'x64' | 'arm64',
    agent: keyof Toolchains['commands'],
    value: string,
  ) {
    if (!config) return;
    setConfig({
      ...config,
      archCommands: {
        ...config.archCommands,
        [arch]: { ...config.archCommands[arch], [agent]: value },
      },
    });
    setSaved(false);
  }

  async function save() {
    if (!config) return;
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      setConfig(await saveToolchains(config));
      setSaved(true);
    } catch {
      setError('Could not save toolchains');
    } finally {
      setSaving(false);
    }
  }

  if (!config) {
    return (
      <main>
        <PageHeader
          title="Toolchains"
          subtitle="Install commands used by setup and remote installs."
        />
        {error ? <p role="alert">{error}</p> : <p className="muted">Loading…</p>}
      </main>
    );
  }

  return (
    <main>
      <PageHeader
        title="Toolchains"
        subtitle="Install commands hosts use when setup offers a missing agent, or when you install one from a host page."
      >
        <button type="button" className="primary" onClick={() => void save()} disabled={saving}>
          <Check size={14} aria-hidden="true" />
          {saving ? 'Saving…' : 'Save'}
        </button>
      </PageHeader>

      <div className="toolchain-list">
        {AGENTS.map((agent) => (
          <section key={agent.id} className="toolchain-card">
            <header className="toolchain-head">
              <span className="toolchain-icon">
                <AgentIcon id={agent.id} size={20} />
              </span>
              <div>
                <h2>{agent.label}</h2>
                <p>{agent.description}</p>
              </div>
            </header>

            <div className="toolchain-fields">
              <div className="span-2">
                <Field
                  label="Default install command"
                  htmlFor={`${agent.id}-default`}
                  hint="Used when the host has no architecture override."
                >
                  <input
                    id={`${agent.id}-default`}
                    value={config.commands[agent.id]}
                    placeholder={`install command for ${agent.id}`}
                    onChange={(e) => updateCommand(agent.id, e.target.value)}
                  />
                </Field>
              </div>
              <Field label="x86_64 override" htmlFor={`${agent.id}-x64`}>
                <input
                  id={`${agent.id}-x64`}
                  value={config.archCommands.x64?.[agent.id] ?? ''}
                  placeholder="Used when the host reports x64"
                  onChange={(e) => updateArch('x64', agent.id, e.target.value)}
                />
              </Field>
              <Field label="arm64 override" htmlFor={`${agent.id}-arm64`}>
                <input
                  id={`${agent.id}-arm64`}
                  value={config.archCommands.arm64?.[agent.id] ?? ''}
                  placeholder="Used when the host reports arm64"
                  onChange={(e) => updateArch('arm64', agent.id, e.target.value)}
                />
              </Field>
            </div>
          </section>
        ))}
      </div>

      <div className="form-actions">
        <span className="form-hint">
          Leave a command empty to stop offering that agent for install.
        </span>
        {error ? <span role="alert">{error}</span> : null}
        {saved ? <span role="status">Saved</span> : null}
      </div>
    </main>
  );
}
