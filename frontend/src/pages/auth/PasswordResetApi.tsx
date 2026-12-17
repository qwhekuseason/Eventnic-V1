import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { errorMessage } from '../../lib/api';
import { authApi } from '../../lib/authApi';
import { AuthCard, FormError, StatusIcon } from '../../components/auth/AuthCard';

const MIN_PASSWORD = 10;

/** /forgot-password: asks for the email and sends a reset link. */
export function ForgotPasswordApi() {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setStatus('sending');
    try {
      await authApi.forgotPassword(email.trim());
      setStatus('sent');
    } catch (err) {
      setError(errorMessage(err));
      setStatus('idle');
    }
  };

  return (
    <AuthCard footer={<>Remembered it? <Link to="/login" className="text-primary font-semibold hover:underline">Back to sign in</Link></>}>
      {status === 'sent' ? (
        <div className="text-center">
          <StatusIcon icon="mark_email_read" />
          <h1 className="text-[24px] font-bold text-on-surface">Check your email</h1>
          <p className="text-on-surface-variant mt-sm">
            If an account uses <strong className="text-on-surface">{email.trim()}</strong>, we've sent a link to choose a new password. It works for one hour.
          </p>
          <button type="button" onClick={() => setStatus('idle')} className="btn-ghost w-full mt-lg">Use a different email</button>
        </div>
      ) : (
        <>
          <h1 className="text-[24px] font-bold text-on-surface">Reset your password</h1>
          <p className="text-on-surface-variant mt-1 mb-lg">Enter the email you signed up with and we'll send you a reset link.</p>
          <FormError message={error} />
          <form className="space-y-md" onSubmit={submit}>
            <div>
              <label htmlFor="reset-email" className="block text-[14px] font-medium text-on-surface mb-1.5">Email address</label>
              <input id="reset-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="w-full h-11" />
            </div>
            <button type="submit" disabled={status === 'sending'} className="btn-primary w-full !min-h-12 text-[16px]">
              {status === 'sending' ? 'Sending…' : 'Send reset link'}
            </button>
          </form>
        </>
      )}
    </AuthCard>
  );
}

/** /reset-password?token=…: the link from the reset email. */
export function ResetPasswordApi() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters for your password.`);
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    try {
      await authApi.resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <AuthCard footer={<Link to="/forgot-password" className="text-primary font-semibold hover:underline">Request a new link</Link>}>
        <div className="text-center">
          <StatusIcon icon="link_off" tone="error" />
          <h1 className="text-[24px] font-bold text-on-surface">This link is incomplete</h1>
          <p className="text-on-surface-variant mt-sm">Open the link from your email again, or request a new one.</p>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard>
      {done ? (
        <div className="text-center">
          <StatusIcon icon="check_circle" />
          <h1 className="text-[24px] font-bold text-on-surface">Password changed</h1>
          <p className="text-on-surface-variant mt-sm">You've been signed out everywhere. Sign in with your new password.</p>
          <Link to="/login" className="btn-primary w-full !min-h-12 mt-lg inline-flex items-center justify-center">Sign in</Link>
        </div>
      ) : (
        <>
          <h1 className="text-[24px] font-bold text-on-surface">Choose a new password</h1>
          <p className="text-on-surface-variant mt-1 mb-lg">At least {MIN_PASSWORD} characters. You'll be signed out on other devices.</p>
          <FormError message={error} />
          <form className="space-y-md" onSubmit={submit}>
            <div>
              <label htmlFor="new-password" className="block text-[14px] font-medium text-on-surface mb-1.5">New password</label>
              <input id="new-password" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD} value={password} onChange={(e) => setPassword(e.target.value)} className="w-full h-11" />
            </div>
            <div>
              <label htmlFor="confirm-password" className="block text-[14px] font-medium text-on-surface mb-1.5">Confirm new password</label>
              <input id="confirm-password" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} className="w-full h-11" />
            </div>
            <button type="submit" disabled={busy} className="btn-primary w-full !min-h-12 text-[16px]">
              {busy ? 'Saving…' : 'Save new password'}
            </button>
          </form>
        </>
      )}
    </AuthCard>
  );
}
