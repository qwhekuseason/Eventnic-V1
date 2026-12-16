import { useState } from 'react';
import { Link } from 'react-router-dom';
import { getAuth, sendPasswordResetEmail } from 'firebase/auth';
import { app } from '../config/firebase';
import Logo from '../components/Logo';

export default function ForgotPasswordEventnic() {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setStatus('sending');
    try {
      await sendPasswordResetEmail(getAuth(app), email.trim(), { url: `${window.location.origin}/login` });
      setStatus('sent');
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'auth/user-not-found') {
        // Don't reveal which emails have accounts — show the same confirmation.
        setStatus('sent');
      } else if (code === 'auth/invalid-email') {
        setError('Enter a valid email address.');
        setStatus('idle');
      } else if (code === 'auth/too-many-requests') {
        setError('Too many attempts. Please wait a few minutes and try again.');
        setStatus('idle');
      } else {
        setError('We could not send the reset email. Please try again.');
        setStatus('idle');
      }
    }
  };

  return (
    <main className="min-h-screen w-full flex items-center justify-center bg-surface-container-low px-margin py-xxl">
      <div className="w-full max-w-[420px]">
        <Link to="/" className="flex justify-center mb-xl" aria-label="Eventnic home">
          <Logo />
        </Link>
        <div className="bg-surface rounded-2xl border border-outline-variant shadow-lg p-lg sm:p-xl">
          {status === 'sent' ? (
            <div className="text-center">
              <span className="w-14 h-14 rounded-full bg-emerald-500/12 text-emerald-600 inline-flex items-center justify-center mb-md">
                <span className="material-symbols-outlined">mark_email_read</span>
              </span>
              <h1 className="text-[24px] font-bold text-on-surface">Check your email</h1>
              <p className="text-on-surface-variant mt-sm">
                If an account exists for <strong className="text-on-surface">{email.trim()}</strong>, we've sent a link to reset your password. It may take a minute — check spam too.
              </p>
              <button onClick={() => setStatus('idle')} className="btn-ghost w-full mt-lg">Use a different email</button>
            </div>
          ) : (
            <>
              <h1 className="text-[24px] font-bold text-on-surface">Reset your password</h1>
              <p className="text-on-surface-variant mt-1 mb-lg">Enter the email you signed up with and we'll send you a reset link.</p>
              {error && <p className="mb-md rounded-xl bg-error-container text-on-error-container text-[14px] px-md py-sm">{error}</p>}
              <form className="space-y-md" onSubmit={handleSubmit}>
                <div>
                  <label htmlFor="reset-email" className="block text-[14px] font-medium text-on-surface mb-1.5">Email address</label>
                  <input
                    id="reset-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full h-11"
                  />
                </div>
                <button type="submit" disabled={status === 'sending'} className="btn-primary w-full !min-h-12 text-[16px]">
                  {status === 'sending' ? 'Sending…' : 'Send reset link'}
                </button>
              </form>
            </>
          )}
        </div>
        <p className="text-center mt-lg text-[14px] text-on-surface-variant">
          Remembered it? <Link to="/login" className="text-primary font-semibold hover:underline">Back to sign in</Link>
        </p>
      </div>
    </main>
  );
}
