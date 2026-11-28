import { useEffect, useState } from 'react';
import { api, type ProviderKey } from '../api';
import { keyFingerprint, sealForHosts } from '../lib/seal';
import {
  Ban,
  Check,
  Fingerprint,
  KeyRound,
  LockKeyhole,
  Network,
  Plus,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { Empty, Field, PageHeader, Pagination, Panel } from '../components';
import { isGrantHealthy } from '../lib/grants';
import { usePaged } from '../lib/pagination';
import { hostLabel } from '../lib/hostLabel';

type HostRow = {
  id: string;
  name: string;
  friendlyName?: string | null;
  pubkey: string;
  fingerprint: string;
  pubkeyVerifiedAt: string | null;
};

export function Keys() {
  const [hosts, setHosts] = useState<HostRow[]>([]);
  const [keys, setKeys] = useState<ProviderKey[]>([]);
  const [provider, setProvider] = useState<'openrouter' | 'opencode-go' | 'opencode'>('openrouter');
  const [label, setLabel] = useState('');
  const [key, setKey] = useState('');
  const [expires, setExpires] = useState('');
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [verified, setVerified] = useState<Record<string, boolean>>({});
  const [message, setMessage] = useState('');
  const [grantingKeyId, setGrantingKeyId] = useState('');
  const [grantSecret, setGrantSecret] = useState('');
  const [grantHostId, setGrantHostId] = useState('');
  const [grantVerified, setGrantVerified] = useState(false);
  const [grantMessage, setGrantMessage] = useState('');
  const keyPages = usePaged(keys, 5);

  async function load() {
    try {
      const [hostsRes, keysRes] = await Promise.all([
        api<HostRow[]>('/hosts'),
        api<{ keys: ProviderKey[] }>('/provider-keys'),
      ]);
      setHosts(hostsRes);
      setKeys(keysRes.keys);
    } catch {
      setMessage('Could not load keys');
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chosen = hosts.filter((host) => selected[host.id]);
  const unverified = chosen.filter((host) => !host.pubkeyVerifiedAt && !verified[host.id]);
  const canSubmit =
    key.trim() !== '' && label.trim() !== '' && chosen.length > 0 && unverified.length === 0;
  const missing = hosts.filter(
    (host) =>
      !keys.some((stored) =>
        stored.grants.some(
          (grant) => grant.hostId === host.id && isGrantHealthy(grant.state),
        ),
      ),
  );
  const selectedGrantHost = hosts.find((host) => host.id === grantHostId);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');
    try {
      const grants = await sealForHosts(chosen, key);
      await api('/provider-keys', {
        method: 'POST',
        body: JSON.stringify({
          provider,
          label,
          fingerprint: keyFingerprint(key),
          grants,
          expiresAt: expires ? new Date(expires).toISOString() : null,
          confirmedFingerprints: Object.fromEntries(
            chosen.map((host) => [host.id, host.fingerprint]),
          ),
        }),
      });
      setMessage('Key granted.');
      setKey('');
      await load();
    } catch {
      setMessage('Could not grant the key.');
    }
  }

  async function revoke(keyId: string, hostId: string) {
    setMessage('');
    try {
      await api(`/provider-keys/${keyId}/grants/${hostId}`, { method: 'DELETE' });
      await load();
    } catch {
      setMessage('Could not revoke the grant.');
    }
  }

  function beginGrant(stored: ProviderKey) {
    const eligible = hosts.find(
      (host) =>
        !stored.grants.some(
          (grant) => grant.hostId === host.id && isGrantHealthy(grant.state),
        ),
    );
    setGrantingKeyId(stored.id);
    setGrantSecret('');
    setGrantHostId(eligible?.id ?? '');
    setGrantVerified(false);
    setGrantMessage('');
  }

  function cancelGrant() {
    setGrantingKeyId('');
    setGrantSecret('');
    setGrantHostId('');
    setGrantVerified(false);
    setGrantMessage('');
  }

  async function grantExisting(event: React.FormEvent, stored: ProviderKey) {
    event.preventDefault();
    const host = hosts.find((entry) => entry.id === grantHostId);
    if (!host) return;
    setGrantMessage('');
    setMessage('');
    try {
      const sealed = (await sealForHosts([host], grantSecret))[0];
      await api(`/provider-keys/${stored.id}/grants`, {
        method: 'POST',
        body: JSON.stringify({
          hostId: host.id,
          sealedBlob: sealed.sealedBlob,
          confirmedFingerprints: { [host.id]: host.fingerprint },
        }),
      });
      setGrantMessage('Key granted.');
      setGrantSecret('');
      setGrantingKeyId('');
      await load();
    } catch {
      setGrantMessage('Could not grant the key.');
    }
  }

  function hostName(hostId: string): string {
    return hosts.find((host) => host.id === hostId)?.name ?? hostId;
  }

  return (
    <main>
      <PageHeader
        title="Keys"
        subtitle="Sealed in this browser to each host's public key. The hub stores ciphertext and a fingerprint, never a plaintext provider key."
      />

      {missing.length > 0 ? (
        <p className="banner warn">{missing.length} host(s) have no provider key.</p>
      ) : null}

      <div className="split">
        <Panel title="Add provider key" icon={<KeyRound size={15} aria-hidden="true" />}>
          <form onSubmit={submit} autoComplete="off">
            <div className="field-grid">
              <Field label="Provider" htmlFor="provider">
                <select
                  id="provider"
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as 'openrouter' | 'opencode-go' | 'opencode')}
                >
                  <option value="openrouter">OpenRouter</option>
                  <option value="opencode-go">OpenCode Go</option>
                  <option value="opencode">OpenCode Zen</option>
                </select>
              </Field>
              <Field label="Label" htmlFor="label">
                <input
                  id="label"
                  name="provider-label"
                  autoComplete="off"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                />
              </Field>
              <Field label="Expires (optional)" htmlFor="key-expires">
                <input
                  id="key-expires"
                  type="date"
                  value={expires}
                  onChange={(e) => setExpires(e.target.value)}
                />
              </Field>
              <div className="span-2 field">
                <label htmlFor="key">Provider key</label>
                <input
                  id="key"
                  type="password"
                  autoComplete="new-password"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
                <span className="field-hint">
                  Sealed before it leaves this tab; the hub cannot read it.
                </span>
              </div>
            </div>

            <fieldset>
              <legend>Grant to hosts</legend>
              {hosts.length === 0 ? (
                <p className="muted">No hosts registered yet.</p>
              ) : (
                hosts.map((host) => (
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
                    <code className="fingerprint">
                      <Fingerprint size={11} aria-hidden="true" />
                      {host.fingerprint}
                    </code>
                    <span />
                    {host.pubkeyVerifiedAt || !selected[host.id] ? null : (
                      <label className="verify">
                        <input
                          type="checkbox"
                          checked={!!verified[host.id]}
                          onChange={(e) =>
                            setVerified((prev) => ({ ...prev, [host.id]: e.target.checked }))
                          }
                        />
                        I verified this host&apos;s fingerprint
                      </label>
                    )}
                  </div>
                ))
              )}
            </fieldset>

            <div className="form-actions">
              <button type="submit" className="primary" disabled={!canSubmit}>
                <Plus size={14} aria-hidden="true" />
                Add key
              </button>
              {message ? <span role="status">{message}</span> : null}
            </div>
          </form>
        </Panel>

        <Panel title="How custody works" icon={<ShieldCheck size={15} aria-hidden="true" />}>
          <ol className="custody-steps">
            <li>
              <strong>
                <LockKeyhole size={13} aria-hidden="true" /> Seal.
              </strong> The browser encrypts the key to a host public key. Only that
              machine&apos;s daemon can open it.
            </li>
            <li>
              <strong>
                <Network size={13} aria-hidden="true" /> Relay.
              </strong> The hub stores ciphertext and delivers it over the host&apos;s
              outbound connection.
            </li>
            <li>
              <strong>
                <Check size={13} aria-hidden="true" /> Apply.
              </strong> The daemon writes it into the agent&apos;s own config and
              acknowledges. Revoking a grant removes it on the next message.
            </li>
          </ol>
          <p className="muted">
            The first grant asks you to confirm each host&apos;s fingerprint. Compare it with{' '}
            <code>skein status</code> on the machine.
          </p>
        </Panel>
      </div>

      <Panel
        title="Existing keys"
        icon={<KeyRound size={15} aria-hidden="true" />}
        action={<span>{keys.length}</span>}
      >
        {keys.length === 0 ? (
          <Empty icon={<KeyRound size={18} aria-hidden="true" />} hint="Add a key above and grant it to one or more hosts.">
            No keys stored yet.
          </Empty>
        ) : (
          <ul className="stored-keys">
            {keyPages.items.map((stored) => (
              <li key={stored.id}>
                <div className="key-line">
                  <strong>{stored.label}</strong> · {stored.provider} ·{' '}
                  <code>{stored.fingerprint}</code>
                  {stored.expiresAt ? (
                    <span className="muted">
                      {' '}
                      · expires {new Date(stored.expiresAt).toLocaleDateString()}
                    </span>
                  ) : null}
                  {hosts.length > 0 ? (
                    <button type="button" onClick={() => beginGrant(stored)}>
                      Grant to host
                    </button>
                  ) : null}
                </div>
                <ul className="grant-list">
                  {stored.grants.map((grant) => (
                    <li key={grant.hostId}>
                      <span>
                        {hostName(grant.hostId)}{' '}
                        <span className="muted">({grant.hostId.slice(-6)})</span> —{' '}
                        {grant.state}
                      </span>
                      {grant.state === 'revoked' ? null : (
                        <button
                          type="button"
                          className="danger"
                          onClick={() => void revoke(stored.id, grant.hostId)}
                        >
                          <Ban size={13} aria-hidden="true" />
                          Revoke
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {grantingKeyId === stored.id ? (
                  <form
                    className="grant-form"
                    onSubmit={(event) => void grantExisting(event, stored)}
                    autoComplete="off"
                  >
                    <p className="muted">
                      The plaintext key is not kept in this browser. Re-enter it to seal it
                      to another host.
                    </p>
                    <Field
                      label="Re-enter provider key"
                      htmlFor={`grant-secret-${stored.id}`}
                    >
                      <input
                        id={`grant-secret-${stored.id}`}
                        type="password"
                        autoComplete="new-password"
                        value={grantSecret}
                        onChange={(event) => setGrantSecret(event.target.value)}
                        required
                      />
                    </Field>
                    <Field label="Grant to host" htmlFor={`grant-host-${stored.id}`}>
                      <select
                        id={`grant-host-${stored.id}`}
                        value={grantHostId}
                        onChange={(event) => {
                          setGrantHostId(event.target.value);
                          setGrantVerified(false);
                        }}
                        required
                      >
                        <option value="">Select a host</option>
                        {hosts.map((host) => (
                          <option key={host.id} value={host.id}>
                            {hostLabel(host)} — {host.fingerprint}
                          </option>
                        ))}
                      </select>
                    </Field>
                    {selectedGrantHost && !selectedGrantHost.pubkeyVerifiedAt ? (
                      <label className="verify">
                        <input
                          type="checkbox"
                          checked={grantVerified}
                          onChange={(event) => setGrantVerified(event.target.checked)}
                        />
                        I verified this host&apos;s fingerprint
                      </label>
                    ) : null}
                    <div className="form-actions">
                      <button
                        type="submit"
                        className="primary"
                        disabled={
                          !grantSecret.trim() ||
                          !grantHostId ||
                          (!!selectedGrantHost &&
                            !selectedGrantHost.pubkeyVerifiedAt &&
                            !grantVerified)
                        }
                      >
                        <Check size={14} aria-hidden="true" />
                        Grant key
                      </button>
                      <button type="button" onClick={cancelGrant}>
                        Cancel
                      </button>
                      {grantMessage ? <span role="status">{grantMessage}</span> : null}
                    </div>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <Pagination {...keyPages} />
      </Panel>
    </main>
  );
}
