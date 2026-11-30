import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../store/auth';

function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth-page">
      <header className="auth-header">
        <Link to="/" className="logo">
          ClassicChat
        </Link>
        <nav>
          <Link to="/login">Sign in</Link>
          <Link to="/register">Register</Link>
        </nav>
      </header>
      <main className="auth-main">{children}</main>
    </div>
  );
}

function useSubmit() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { error, setError, busy, run };
}

export function LoginPage() {
  const setUser = useAuth((s) => s.setUser);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const { error, busy, run } = useSubmit();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => setUser((await api.auth.login(email, password, remember)).user));
  };

  return (
    <AuthLayout>
      <form className="auth-box" onSubmit={submit}>
        <h2>Sign in</h2>
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        <label className="checkbox">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Keep me signed in
        </label>
        {error && <div className="form-error">{error}</div>}
        <button className="btn primary" disabled={busy}>
          Sign in
        </button>
        <Link to="/forgot-password">Forgot password?</Link>
      </form>
    </AuthLayout>
  );
}

export function RegisterPage() {
  const setUser = useAuth((s) => s.setUser);
  const [form, setForm] = useState({ email: '', username: '', password: '', confirm: '' });
  const { error, setError, busy, run } = useSubmit();
  const update = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (form.password !== form.confirm) return setError('Passwords do not match');
    void run(async () => setUser((await api.auth.register(form.email, form.username, form.password)).user));
  };

  return (
    <AuthLayout>
      <form className="auth-box" onSubmit={submit}>
        <h2>Register</h2>
        <label>
          Email
          <input type="email" value={form.email} onChange={update('email')} required autoFocus />
        </label>
        <label>
          Username <small>(cannot be changed later)</small>
          <input value={form.username} onChange={update('username')} required minLength={3} maxLength={32} pattern="[A-Za-z0-9_.\-]+" />
        </label>
        <label>
          Password
          <input type="password" value={form.password} onChange={update('password')} required minLength={8} />
        </label>
        <label>
          Confirm password
          <input type="password" value={form.confirm} onChange={update('confirm')} required minLength={8} />
        </label>
        {error && <div className="form-error">{error}</div>}
        <button className="btn primary" disabled={busy}>
          Create account
        </button>
      </form>
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const { error, busy, run } = useSubmit();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api.auth.forgotPassword(email);
      setSent(true);
    });
  };

  return (
    <AuthLayout>
      <form className="auth-box" onSubmit={submit}>
        <h2>Forgot password</h2>
        {sent ? (
          <p>If this email is registered, a reset link has been sent. Check your inbox.</p>
        ) : (
          <>
            <label>
              Enter your email to reset password
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
            </label>
            {error && <div className="form-error">{error}</div>}
            <button className="btn primary" disabled={busy}>
              Send reset link
            </button>
          </>
        )}
        <Link to="/login">Back to sign in</Link>
      </form>
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const { error, setError, busy, run } = useSubmit();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setError('Passwords do not match');
    void run(async () => {
      await api.auth.resetPassword(params.get('token') ?? '', password);
      navigate('/login');
    });
  };

  return (
    <AuthLayout>
      <form className="auth-box" onSubmit={submit}>
        <h2>Choose a new password</h2>
        <label>
          New password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoFocus />
        </label>
        <label>
          Confirm password
          <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={8} />
        </label>
        {error && <div className="form-error">{error}</div>}
        <button className="btn primary" disabled={busy}>
          Set password
        </button>
      </form>
    </AuthLayout>
  );
}
