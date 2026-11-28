import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { ApiError, resendSignup, verifySignup } from '../api';
import { AuthBrand, BrandCredit } from '../AuthBrand';
import { Field } from '../components';
import { ThemeToggle } from '../ThemeToggle';

function verifyError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 429) return 'Too many attempts. Wait a few minutes and try again.';
    if (err.status === 409) return 'That email is already registered. Sign in instead.';
    if (err.status === 404) return 'Signup is not enabled on this hub.';
  }
  return 'That code is invalid or has expired.';
}

function resendError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 429) return 'Wait a minute before requesting another code.';
    if (err.status === 404) return 'Signup is not enabled on this hub.';
    if (err.status === 502) return 'Could not send the email. Try again shortly.';
  }
  return 'Could not resend the code. Try again shortly.';
}

export function Verify() {
  const [params] = useSearchParams();
  const email = params.get('email') ?? '';
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [resending, setResending] = useState(false);
  const navigate = useNavigate();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setMessage('');
    setSaving(true);
    try {
      await verifySignup(email, code);
      navigate('/console', { replace: true });
    } catch (err) {
      setError(verifyError(err));
    } finally {
      setSaving(false);
    }
  }

  async function resend() {
    setError('');
    setMessage('');
    setResending(true);
    try {
      await resendSignup(email);
      setMessage(`A new code is on its way to ${email}.`);
    } catch (err) {
      setError(resendError(err));
    } finally {
      setResending(false);
    }
  }

  function updateCode(value: string) {
    setCode(value.replace(/\D/g, '').slice(0, 6));
  }

  return (
    <div className="login">
      <ThemeToggle className="login-theme" />
      <AuthBrand foot={<BrandCredit />} />

      <section className="login-panel">
        <h2>Verify your email</h2>
        <p>
          Enter the six-digit code sent to <strong>{email || 'your email'}</strong>.
        </p>
        {email ? (
          <form onSubmit={submit} aria-busy={saving}>
            <Field
              label="Verification code"
              htmlFor="verify-code"
              hint="Six digits from the email."
            >
              <input
                id="verify-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                pattern="\d{6}"
                autoFocus
                value={code}
                onChange={(e) => updateCode(e.target.value)}
                required
              />
            </Field>
            <div className="form-actions">
              <button
                type="submit"
                className="primary"
                disabled={saving || code.length !== 6}
              >
                {saving ? 'Verifying…' : 'Verify email'}
                {saving ? null : <ArrowRight size={15} aria-hidden="true" />}
              </button>
              <button type="button" onClick={() => void resend()} disabled={resending}>
                {resending ? 'Sending…' : 'Resend code'}
              </button>
            </div>
            {message ? <p role="status">{message}</p> : null}
            {error ? <p role="alert">{error}</p> : null}
          </form>
        ) : (
          <p className="muted">
            Start from the signup page so we know which email to verify.{' '}
            <Link to="/signup">Create an account</Link>
          </p>
        )}
        <p className="muted">
          <Link to="/login">Back to sign in</Link>
        </p>
      </section>
    </div>
  );
}
