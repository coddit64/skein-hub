import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, MonitorSmartphone, X } from 'lucide-react';
import { approveDevice, denyDevice } from '../api';
import { PageHeader, Panel } from '../components';

export function Devices() {
  const [params] = useSearchParams();
  const [code, setCode] = useState(params.get('code') ?? '');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function decide(action: 'approve' | 'deny') {
    const value = code.trim();
    if (!value) {
      setError('Enter the code printed by `skein login`.');
      return;
    }
    setError('');
    setMessage('');
    setBusy(true);
    try {
      if (action === 'approve') {
        await approveDevice(value);
        setMessage(`Approved ${value}`);
      } else {
        await denyDevice(value);
        setMessage(`Denied ${value}`);
      }
      setCode('');
    } catch {
      setError(action === 'approve' ? 'Could not approve that code' : 'Could not deny that code');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <PageHeader
        title="Devices"
        subtitle="Run `skein login` on a host, then enter the one-time code it prints. Compare the fingerprint in the terminal before you approve."
      />
      {error ? <p role="alert">{error}</p> : null}
      {message ? <p role="status">{message}</p> : null}
      <Panel title="Approve a host" icon={<MonitorSmartphone size={15} aria-hidden="true" />}>
        <p className="muted">
          Codes are single-use and expire after 15 minutes. Only platform or tenant admins can
          approve a host.
        </p>
        <label htmlFor="device-code">Device code</label>
        <input
          id="device-code"
          name="device-code"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          placeholder="ABCD-EFGH-JKLM"
          autoComplete="off"
          spellCheck={false}
        />
        <div className="row-actions">
          <button type="button" className="primary" disabled={busy} onClick={() => void decide('approve')}>
            <Check size={14} aria-hidden="true" />
            Approve
          </button>
          <button type="button" className="danger" disabled={busy} onClick={() => void decide('deny')}>
            <X size={14} aria-hidden="true" />
            Deny
          </button>
        </div>
      </Panel>
    </main>
  );
}
