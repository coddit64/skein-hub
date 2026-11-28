import { useEffect, useState } from 'react';
import { renderContextBlock } from '@skein/shared';
import { getContext, saveContext } from '../api';
import { BookOpenText, Check, Eye } from 'lucide-react';
import { PageHeader, Panel } from '../components';

export function Context() {
  const [playbook, setPlaybook] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    getContext()
      .then((res) => setPlaybook(res.playbook))
      .catch(() => setMessage('Could not load the playbook'));
  }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');
    try {
      const res = await saveContext(playbook);
      setPlaybook(res.playbook);
      setMessage('Saved');
    } catch {
      setMessage('Could not save the playbook');
    }
  }

  const preview = renderContextBlock({
    hostName: 'example-host',
    os: 'linux',
    arch: 'x64',
    agents: [],
    labels: {},
    playbook,
    features: { delegation: true },
  });

  return (
    <main>
      <PageHeader
        title="Context"
        subtitle="A tenant-wide playbook compiled into every agent's managed instructions on the next config apply."
      />
      <div className="context-grid">
        <Panel title="Playbook" icon={<BookOpenText size={15} aria-hidden="true" />}>
          <form onSubmit={save}>
            <div className="field">
              <label htmlFor="playbook">Playbook</label>
              <textarea
                id="playbook"
                value={playbook}
                onChange={(event) => setPlaybook(event.target.value)}
              />
            </div>
            <div className="form-actions">
              <button type="submit" className="primary">
                <Check size={14} aria-hidden="true" />
                Save playbook
              </button>
              {message ? <span role="status">{message}</span> : null}
            </div>
          </form>
        </Panel>

        <Panel
          title="Preview"
          icon={<Eye size={15} aria-hidden="true" />}
          action={<span>example-host · linux/x64</span>}
        >
          <pre className="transcript">{preview}</pre>
        </Panel>
      </div>
    </main>
  );
}
