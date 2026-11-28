import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { ApiError, signup } from '../api';
import { AuthBrand, BrandCredit } from '../AuthBrand';
import { Field } from '../components';
import { ThemeToggle } from '../ThemeToggle';

function signupError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 422) {
      return 'Disposable email addresses are not supported. Please use a permanent email address.';
    }
    if (err.status === 409) return 'That email is already registered. Sign in instead.';
    if (err.status === 429) return 'Too many attempts. Wait a few minutes and try again.';
    if (err.status === 404) return 'Signup is not enabled on this hub.';
  }
  return 'Could not create the account. Try again.';
}

export function Signup() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    if (password.length < 12) {
      setError('Password must be at least 12 characters.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      await signup(name, email, password);
      navigate(`/verify?email=${encodeURIComponent(email)}`);
    } catch (err) {
      setError(signupError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="login">
      <ThemeToggle className="login-theme" />
      <AuthBrand foot={<BrandCredit />} />

      <section className="login-panel">
        <h2>Create account</h2>
        <p>Set up your workspace. We&apos;ll email a six-digit code to verify it.</p>
        <form onSubmit={submit} aria-busy={saving}>
          <Field
            label="Workspace name"
            htmlFor="signup-name"
            hint="Your team or company name."
          >
            <input
              id="signup-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="organization"
              required
            />
          </Field>
          <Field label="Email" htmlFor="signup-email">
            <input
              id="signup-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
              required
            />
          </Field>
          <Field label="Password" htmlFor="signup-password" hint="At least 12 characters.">
            <input
              id="signup-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              required
            />
          </Field>
          <Field label="Confirm password" htmlFor="signup-confirm">
            <input
              id="signup-confirm"
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              required
            />
          </Field>
          <button type="submit" className="primary" disabled={saving}>
            {saving ? 'Creating…' : 'Create account'}
            {saving ? null : <ArrowRight size={15} aria-hidden="true" />}
          </button>
          {error ? <p role="alert">{error}</p> : null}
        </form>
        <p className="muted">
          <Link to="/login">Already have an account? Sign in</Link>
        </p>
      </section>
    </div>
  );
}
