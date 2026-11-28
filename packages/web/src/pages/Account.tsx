import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Clock,
  Fingerprint,
  KeyRound,
  LockKeyhole,
  Shield,
  ShieldCheck,
  Trash2,
  UserRound,
} from 'lucide-react';
import {
  ApiError,
  changePassword,
  enableTotp,
  getAccount,
  requestAccountDeletion,
  setupTotp,
  type AccountInfo,
} from '../api';
import { Field, PageHeader, Panel } from '../components';

export function Account() {
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [error, setError] = useState('');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [totpSetup, setTotpSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteMessage, setDeleteMessage] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deleteSaving, setDeleteSaving] = useState(false);

  useEffect(() => {
    getAccount()
      .then((res) => setAccount(res.account))
      .catch(() => setError('Could not load your account'));
  }, []);

  async function beginTotp() {
    setError('');
    try {
      const res = await setupTotp();
      setTotpSetup({ secret: res.secret, qr: await QRCode.toDataURL(res.otpauth) });
    } catch {
      setError('Could not start two-factor setup');
    }
  }

  async function confirmTotp() {
    setError('');
    try {
      const res = await enableTotp(totpCode);
      setRecoveryCodes(res.recoveryCodes);
      setTotpSetup(null);
      setTotpCode('');
      const accountRes = await getAccount();
      setAccount(accountRes.account);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not enable two-factor');
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setMessage('');
    if (next.length < 12) {
      setError('New password must be at least 12 characters.');
      return;
    }
    if (next !== confirm) {
      setError('New password and confirmation do not match.');
      return;
    }
    setSaving(true);
    try {
      const res = await changePassword(current, next);
      setCurrent('');
      setNext('');
      setConfirm('');
      setMessage(
        res.otherSessionsSignedOut > 0
          ? `Password changed. ${res.otherSessionsSignedOut} other session(s) signed out.`
          : 'Password changed.',
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not change the password');
    } finally {
      setSaving(false);
    }
  }

  async function requestDelete(event: React.FormEvent) {
    event.preventDefault();
    setDeleteError('');
    setDeleteMessage('');
    setDeleteSaving(true);
    try {
      await requestAccountDeletion(deletePassword);
      setDeletePassword('');
      setDeleteMessage('Check your email for the confirmation link.');
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Could not start account deletion');
    } finally {
      setDeleteSaving(false);
    }
  }

  return (
    <main>
      <PageHeader
        title="Account"
        subtitle="Your operator profile, session and password for this hub."
      />
      {error && !account ? <p role="alert">{error}</p> : null}
      {account ? (
        <div className="account-grid">
          <div className="account-column">
          <Panel title="Profile" icon={<UserRound size={15} aria-hidden="true" />}>
            <dl className="kv">
              <dt>Email</dt>
              <dd>{account.email}</dd>
              <dt>User ID</dt>
              <dd>{account.id}</dd>
              <dt>Tenant</dt>
              <dd>
                {account.tenantName} <span className="muted">({account.tenantId})</span>
              </dd>
              <dt>Member since</dt>
              <dd>{new Date(account.createdAt).toLocaleString()}</dd>
              <dt>Two-factor</dt>
              <dd>
                <span className="inline-icon">
                  {account.totpEnabled ? (
                    <ShieldCheck size={13} aria-hidden="true" />
                  ) : (
                    <Shield size={13} aria-hidden="true" />
                  )}
                  {account.totpEnabled ? 'Enabled' : 'Not enabled'}
                </span>
              </dd>
            </dl>
            <p className="muted account-note">
              <Fingerprint size={13} aria-hidden="true" />
              This session is signed to this browser. Signing out removes it from the hub.
            </p>
          </Panel>

          <Panel title="Two-factor authentication" icon={<ShieldCheck size={15} aria-hidden="true" />}>
            {recoveryCodes.length > 0 ? (
              <>
                <p className="muted">
                  Save these recovery codes. Each works once if you lose your authenticator.
                </p>
                <pre className="recovery-codes">{recoveryCodes.join('\n')}</pre>
                <button type="button" onClick={() => setRecoveryCodes([])}>
                  I saved them
                </button>
              </>
            ) : account.totpEnabled ? (
              <p className="muted">Two-factor authentication is enabled for this account.</p>
            ) : totpSetup ? (
              <>
                <p className="muted">
                  Scan this with an authenticator, then enter the current code.
                </p>
                <img className="totp-qr" src={totpSetup.qr} alt="Two-factor QR code" />
                <p>
                  Secret: <code>{totpSetup.secret}</code>
                </p>
                <Field label="Authenticator code" htmlFor="totp-code">
                  <input
                    id="totp-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                  />
                </Field>
                <div className="form-actions">
                  <button type="button" className="primary" onClick={() => void confirmTotp()}>
                    <Check size={14} aria-hidden="true" />
                    Enable two-factor
                  </button>
                  <button type="button" onClick={() => setTotpSetup(null)}>
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="muted">
                  Protect sign-in with a time-based one-time code from your authenticator.
                </p>
                <button type="button" className="primary" onClick={() => void beginTotp()}>
                  <KeyRound size={14} aria-hidden="true" />
                  Set up two-factor
                </button>
              </>
            )}
          </Panel>

          <Panel title="Sessions" icon={<Clock size={15} aria-hidden="true" />}>
            <dl className="kv">
              <dt>This session</dt>
              <dd>
                {account.currentSession
                  ? `Created ${new Date(account.currentSession.createdAt).toLocaleString()}`
                  : 'Unknown'}
              </dd>
              <dt>Expires</dt>
              <dd>
                {account.currentSession
                  ? new Date(account.currentSession.expiresAt).toLocaleString()
                  : '—'}
              </dd>
              <dt>All sessions</dt>
              <dd>{account.activeSessions} active</dd>
            </dl>
            <p className="muted account-note">
              <KeyRound size={13} aria-hidden="true" />
              Changing your password signs out every other session.
            </p>
          </Panel>
          </div>

          <div className="account-column">
          <Panel title="Change password" icon={<LockKeyhole size={15} aria-hidden="true" />}>
            <form onSubmit={submit}>
              <Field label="Current password" htmlFor="current-password">
                <input
                  id="current-password"
                  type="password"
                  autoComplete="current-password"
                  value={current}
                  onChange={(e) => setCurrent(e.target.value)}
                  required
                />
              </Field>
              <Field
                label="New password"
                htmlFor="new-password"
                hint="At least 12 characters."
              >
                <input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  value={next}
                  onChange={(e) => setNext(e.target.value)}
                  required
                />
              </Field>
              <Field label="Confirm new password" htmlFor="confirm-password">
                <input
                  id="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  required
                />
              </Field>
              <div className="form-actions">
                <button type="submit" className="primary" disabled={saving}>
                  <Check size={14} aria-hidden="true" />
                  {saving ? 'Changing…' : 'Change password'}
                </button>
                {message ? <span role="status">{message}</span> : null}
              </div>
              {error ? <p role="alert">{error}</p> : null}
            </form>
            <p className="muted account-note">
              <Shield size={13} aria-hidden="true" />
              You stay signed in here; every other session is signed out.
            </p>
          </Panel>

          <Panel title="Delete account" icon={<Trash2 size={15} aria-hidden="true" />}>
            <p className="muted">
              {account.tenantAdmin
                ? 'Deleting your account deletes this whole workspace, including its hosts, tasks, artifacts and every user, after a 7-day grace period.'
                : 'Deleting your account removes only your login. The workspace and its fleet stay available to its other users.'}
            </p>
            <form onSubmit={requestDelete}>
              <Field label="Password" htmlFor="delete-password">
                <input
                  id="delete-password"
                  type="password"
                  autoComplete="current-password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  required
                />
              </Field>
              <div className="form-actions">
                <button type="submit" className="btn danger" disabled={deleteSaving}>
                  <Trash2 size={14} aria-hidden="true" />
                  {deleteSaving ? 'Sending…' : 'Email confirmation link'}
                </button>
                {deleteMessage ? <span role="status">{deleteMessage}</span> : null}
              </div>
              {deleteError ? <p role="alert">{deleteError}</p> : null}
            </form>
            <p className="muted account-note">
              Nothing is deleted until you open the link in your email.
            </p>
          </Panel>

          </div>
        </div>
      ) : null}
      <footer className="account-footer">
        <span>Free and open source · Apache-2.0</span>
      </footer>
    </main>
  );
}
