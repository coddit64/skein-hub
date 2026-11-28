import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  approveDevice,
  denyDevice,
  getDevices,
  type PendingDevice,
} from '../api';
import { Check, Cpu, Fingerprint, Laptop, Monitor, MonitorSmartphone, X } from 'lucide-react';
import { Empty, PageHeader, Panel } from '../components';

export function Devices() {
  const [devices, setDevices] = useState<PendingDevice[]>([]);
  const [params] = useSearchParams();
  const highlight = params.get('code') ?? '';
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function load() {
    try {
      setDevices((await getDevices()).devices);
    } catch {
      setError('Could not load pending devices');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function decide(code: string, action: 'approve' | 'deny') {
    setError('');
    setMessage('');
    try {
      if (action === 'approve') {
        await approveDevice(code);
        setMessage(`Approved ${code}`);
      } else {
        await denyDevice(code);
        setMessage(`Denied ${code}`);
      }
      await load();
    } catch {
      setError('Could not record the decision');
    }
  }

  return (
    <main>
      <PageHeader
        title="Devices"
        subtitle="Approve hosts that ran skein login. Compare the fingerprint with the one printed in the terminal."
      />
      {highlight ? <p className="banner">Waiting for code: {highlight}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {message ? <p role="status">{message}</p> : null}
      <Panel
        title="Pending"
        icon={<MonitorSmartphone size={15} aria-hidden="true" />}
        action={<span>{devices.length}</span>}
      >
        {devices.length === 0 ? (
          <Empty icon={<Laptop size={18} aria-hidden="true" />} hint="Run `skein login` on a host; its code appears here until approved.">
            No pending devices.
          </Empty>
        ) : (
          <ul className="devices">
            {devices.map((device) => (
              <li
                key={device.user_code}
                className={device.user_code === highlight ? 'highlight' : ''}
              >
                <strong>
                  {device.name} <span className="code">({device.user_code})</span>
                </strong>
                <p className="meta">
                  {device.hostname} ·{' '}
                  <span className="inline-icon">
                    <Monitor size={12} aria-hidden="true" />
                    {device.os}
                  </span>
                  <span className="inline-icon">
                    <Cpu size={12} aria-hidden="true" />
                    {device.arch}
                  </span>{' '}
                  ·{' '}
                  <span className="inline-icon">
                    <Fingerprint size={12} aria-hidden="true" />
                    <code>{device.fingerprint}</code>
                  </span>
                </p>
                <div className="row-actions">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => void decide(device.user_code, 'approve')}
                  >
                    <Check size={14} aria-hidden="true" />
                    Approve
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={() => void decide(device.user_code, 'deny')}
                  >
                    <X size={14} aria-hidden="true" />
                    Deny
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </main>
  );
}
