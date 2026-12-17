import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AuthBrandPanel from '../../components/AuthBrandPanel';
import Logo from '../../components/Logo';
import { errorMessage } from '../../lib/api';
import { authApi } from '../../lib/authApi';
import type { Providers } from '../../lib/authApi';
import { FormError, GoogleButton, OrDivider, StatusIcon } from '../../components/auth/AuthCard';

const MIN_PASSWORD = 10;

export default function SignUpApi() {
  const [params] = useSearchParams();
  const [accountType, setAccountType] = useState<'ORGANIZER' | 'VENDOR'>(params.get('type') === 'vendor' ? 'VENDOR' : 'ORGANIZER');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [resent, setResent] = useState(false);
  const [providers, setProviders] = useState<Providers | null>(null);

  useEffect(() => {
    authApi.providers().then(setProviders).catch(() => setProviders(null));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters for your password.`);
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    try {
      await authApi.signUp({ name: name.trim(), email: email.trim(), password, role: accountType });
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setBusy(true);
    try {
      await authApi.resendVerification(email.trim());
      setResent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex bg-background">
      {accountType === 'VENDOR' ? (
        <AuthBrandPanel audience="vendor" title="Get booked for more events" subtitle="List your business in the Eventnic marketplace and let organizers come to you." />
      ) : (
        <AuthBrandPanel title="Run your next event on Eventnic" subtitle="Free to start. You only pay a small fee when you sell." />
      )}

      <div className="flex-1 flex flex-col justify-center px-4 sm:px-6 lg:flex-none lg:w-1/2 lg:px-20 xl:px-24">
        <div className="mx-auto w-full max-w-[384px] lg:w-96">
          <div className="mb-8 flex items-center justify-between">
            <Link to="/"><Logo /></Link>
            <Link to="/" className="flex items-center gap-1 text-sm font-medium text-secondary hover:text-primary transition-colors">
              <span className="material-symbols-outlined !text-[18px]" aria-hidden="true">arrow_back</span>
              Home
            </Link>
          </div>

          {sent ? (
            <div className="text-center">
              <StatusIcon icon="mark_email_read" />
              <h1 className="text-[24px] font-bold text-on-surface">Confirm your email</h1>
              <p className="text-on-surface-variant mt-sm">
                We sent a link to <strong className="text-on-surface">{email.trim()}</strong>. Open it to finish creating your account. It may take a minute, so check spam too.
              </p>
              <FormError message={error} />
              <button type="button" onClick={resend} disabled={busy || resent} className="btn-ghost w-full mt-lg">
                {resent ? 'Link sent again' : busy ? 'Sending…' : 'Send the link again'}
              </button>
              <p className="mt-md text-[14px] text-on-surface-variant">
                Already confirmed? <Link to="/login" className="text-primary font-semibold hover:underline">Sign in</Link>
              </p>
            </div>
          ) : (
            <>
              <h1 className="mt-6 text-[24px] font-bold text-on-surface">Create an account</h1>
              <p className="mt-2 text-sm text-secondary">
                Already have an account?{' '}
                <Link to="/login" className="font-medium text-primary hover:text-primary-container transition-colors">Sign in</Link>
              </p>

              <div className="mt-8">
                <FormError message={error} />
                <form className="space-y-5" onSubmit={submit}>
                  <fieldset>
                    <legend className="block text-sm font-medium text-on-surface mb-2">I want to</legend>
                    <div className="grid grid-cols-2 gap-2" role="radiogroup">
                      {([
                        ['ORGANIZER', 'event', 'Run events', 'Sell tickets & run voting'],
                        ['VENDOR', 'storefront', 'List my business', 'Get booked by organizers'],
                      ] as const).map(([value, icon, title, sub]) => (
                        <button
                          key={value}
                          type="button"
                          role="radio"
                          aria-checked={accountType === value}
                          onClick={() => setAccountType(value)}
                          className={`text-left rounded-xl border p-3 ${accountType === value ? 'border-primary bg-primary/5 ring-2 ring-primary/20' : 'border-outline-variant hover:border-outline'}`}
                        >
                          <span className={`material-symbols-outlined !text-[22px] ${accountType === value ? 'text-primary' : 'text-on-surface-variant'}`} aria-hidden="true">{icon}</span>
                          <span className="block text-[14px] font-semibold text-on-surface mt-1">{title}</span>
                          <span className="block text-[12px] text-on-surface-variant">{sub}</span>
                        </button>
                      ))}
                    </div>
                  </fieldset>

                  {providers?.google && (
                    <>
                      <GoogleButton href={authApi.googleUrl({ role: accountType })} label="Sign up with Google" />
                      <OrDivider />
                    </>
                  )}

                  <div>
                    <label htmlFor="name" className="block text-sm font-medium text-on-surface">{accountType === 'VENDOR' ? 'Your name or business name' : 'Full name'}</label>
                    <input id="name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} className="mt-1 block w-full h-11" />
                  </div>
                  <div>
                    <label htmlFor="email" className="block text-sm font-medium text-on-surface">Email address</label>
                    <input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="you@example.com" className="mt-1 block w-full h-11" />
                  </div>
                  <div>
                    <label htmlFor="password" className="block text-sm font-medium text-on-surface">Password</label>
                    <input id="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={MIN_PASSWORD} className="mt-1 block w-full h-11" aria-describedby="password-hint" />
                    <p id="password-hint" className="mt-1.5 text-[13px] text-on-surface-variant">At least {MIN_PASSWORD} characters. A short phrase is easy to remember.</p>
                  </div>
                  <div>
                    <label htmlFor="confirm" className="block text-sm font-medium text-on-surface">Confirm password</label>
                    <input id="confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required className="mt-1 block w-full h-11" />
                  </div>
                  <button type="submit" disabled={busy} className="btn-primary w-full !min-h-12 text-[16px]">
                    {busy ? 'Creating account…' : 'Create account'}
                  </button>
                  <p className="text-[12px] text-on-surface-variant text-center">
                    By signing up you agree to our <Link to="/terms-of-service" className="underline">Terms</Link> and <Link to="/privacy-policy" className="underline">Privacy Policy</Link>.
                  </p>
                </form>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
