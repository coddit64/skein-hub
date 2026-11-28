import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { getAuthConfig, login } from '../api';
import { AuthBrand } from '../AuthBrand';
import { ThemeToggle } from '../ThemeToggle';
import { ArrowLeft, ArrowRight, Loader2 } from 'lucide-react';

function safeNext(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/console';
  return value;
}

export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [signupEnabled, setSignupEnabled] = useState(false);
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const navigate = useNavigate();

  useEffect(() => {
    getAuthConfig()
      .then((res) => setSignupEnabled(res.signupEnabled))
      .catch(() => setSignupEnabled(false));
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      await login(email, password);
      navigate(next, { replace: true });
    } catch {
      setError('Sign in failed. Check your email and password.');
    } finally {
      setSaving(false);
    }
  }

  const signupHref = next === '/console' ? '/signup' : `/signup?next=${encodeURIComponent(next)}`;

  return (
    <div className="login">
      <ThemeToggle className="login-theme" />
      <AuthBrand />

      <section className="login-panel">
        <Link to="/" className="login-back">
          <ArrowLeft size={14} aria-hidden="true" />
          Back to skein
        </Link>
        <div className="login-form-wrap">
          <p className="eyebrow">Welcome back</p>
          <h2>Sign in</h2>
          <p className="login-lede">Access your fleet control plane.</p>
          <form onSubmit={submit} aria-busy={saving}>
            <div className="field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="primary login-submit" disabled={saving}>
              {saving ? <Loader2 size={15} className="spin" aria-hidden="true" /> : null}
              Sign in
              {!saving ? <ArrowRight size={15} aria-hidden="true" /> : null}
            </button>
            {error ? <p role="alert">{error}</p> : null}
          </form>
          {signupEnabled ? (
            <p className="login-alt">
              New to Skein? <Link to={signupHref}>Create an account</Link>
            </p>
          ) : (
            <p className="login-alt muted">
              Accounts are managed by your hub administrator.
            </p>
          )}
        </div>
        <p className="login-legal">Outbound 443 only · No inbound ports</p>
      </section>
    </div>
  );
}
