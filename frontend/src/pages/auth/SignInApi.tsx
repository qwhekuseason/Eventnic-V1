import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import AuthBrandPanel from '../../components/AuthBrandPanel';
import Logo from '../../components/Logo';
import { useAuth } from '../../contexts/AuthContext';
import { ApiError, errorMessage } from '../../lib/api';
import { authApi, googleErrorText } from '../../lib/authApi';
import type { Providers, SignupRole } from '../../lib/authApi';
import { FormError, GoogleButton, OrDivider } from '../../components/auth/AuthCard';
import { destinationAfterSignIn, safeNext } from '../../lib/authNav';

type Mode = 'email' | 'phone';
type PhoneStep = 'number' | 'code' | 'profile';

export default function SignInApi() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const { applySession } = useAuth();

  const [providers, setProviders] = useState<Providers | null>(null);
  const [mode, setMode] = useState<Mode>('email');
  const [error, setError] = useState(googleErrorText(params.get('error')) ?? '');
  const [busy, setBusy] = useState(false);

  // Email
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [unverified, setUnverified] = useState(false);
  const [resent, setResent] = useState(false);

  // Phone
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [phoneStep, setPhoneStep] = useState<PhoneStep>('number');
  const [name, setName] = useState('');
  const [role, setRole] = useState<SignupRole>('VOTER');

  useEffect(() => {
    authApi.providers().then(setProviders).catch(() => setProviders({ password: true, google: false, phone: false }));
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const signInWithEmail = (e: React.FormEvent) => {
    e.preventDefault();
    setUnverified(false);
    setResent(false);
    void run(async () => {
      try {
        const body = await authApi.signIn(email.trim(), password);
        applySession(body);
        navigate(destinationAfterSignIn(body, next), { replace: true });
      } catch (err) {
        if (err instanceof ApiError && err.code === 'email_not_verified') setUnverified(true);
        throw err;
      }
    });
  };

  const resend = () => run(async () => {
    await authApi.resendVerification(email.trim());
    setResent(true);
  });

  const sendCode = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await authApi.phoneStart(phone.trim());
      setPhoneStep('code');
    });
  };

  const verifyCode = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      try {
        const body = await authApi.phoneVerify({
          phone: phone.trim(),
          code: code.trim(),
          ...(phoneStep === 'profile' ? { name: name.trim(), role } : {}),
        });
        applySession(body);
        navigate(destinationAfterSignIn(body, next), { replace: true });
      } catch (err) {
        if (err instanceof ApiError && err.code === 'profile_required') {
          setPhoneStep('profile');
          return;
        }
        throw err;
      }
    });
  };

  const switchMode = (m: Mode) => {
    setMode(m);
    setError('');
  };

  return (
    <div className="min-h-screen w-full flex bg-background">
      <div className="flex-1 flex flex-col justify-center px-4 sm:px-6 lg:flex-none lg:w-1/2 lg:px-20 xl:px-[96px]">
        <div className="mx-auto w-full max-w-[420px] lg:w-[420px]">
          <div className="mb-8 flex items-center justify-between">
            <Link to="/"><Logo /></Link>
            <Link to="/" className="flex items-center gap-1 text-sm font-medium text-secondary hover:text-primary transition-colors">
              <span className="material-symbols-outlined !text-[18px]" aria-hidden="true">arrow_back</span>
              Home
            </Link>
          </div>
          <h1 className="mt-6 text-[24px] font-bold text-on-surface">Sign in to your account</h1>
          <p className="mt-2 text-sm text-secondary">
            New to Eventnic?{' '}
            <Link to="/signup" className="font-medium text-primary hover:text-primary-container transition-colors">Create a free account</Link>
          </p>

          <div className="mt-8">
            {providers?.google && (
              <>
                <GoogleButton href={authApi.googleUrl({ next: next ?? undefined })} />
                <OrDivider />
              </>
            )}

            {providers?.phone && (
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-surface-container mb-lg" role="tablist" aria-label="Sign in with">
                {(['email', 'phone'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    aria-selected={mode === m}
                    onClick={() => switchMode(m)}
                    className={`h-10 rounded-lg text-[14px] font-medium transition-colors ${mode === m ? 'bg-surface text-on-surface shadow-sm' : 'text-on-surface-variant hover:text-on-surface'}`}
                  >
                    {m === 'email' ? 'Email' : 'Phone number'}
                  </button>
                ))}
              </div>
            )}

            <FormError message={error} />

            {mode === 'email' ? (
              <form className="space-y-5" onSubmit={signInWithEmail}>
                {unverified && (
                  <div className="rounded-xl bg-primary/8 border border-primary/20 px-md py-sm text-[14px] text-on-surface">
                    {resent ? 'We sent a new confirmation link. Check your inbox and spam folder.' : (
                      <>Confirm your email first. <button type="button" onClick={resend} disabled={busy} className="font-semibold text-primary hover:underline">Send the link again</button></>
                    )}
                  </div>
                )}
                <div>
                  <label htmlFor="email" className="block text-sm font-medium text-on-surface">Email address</label>
                  <input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="you@example.com" className="mt-1 block w-full h-11" />
                </div>
                <div>
                  <label htmlFor="password" className="block text-sm font-medium text-on-surface">Password</label>
                  <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required className="mt-1 block w-full h-11" />
                </div>
                <div className="flex justify-end text-sm -mt-2">
                  <Link to="/forgot-password" className="font-medium text-primary hover:text-primary-container transition-colors">Forgot password?</Link>
                </div>
                <button type="submit" disabled={busy} className="btn-primary w-full !min-h-12 text-[16px]">
                  {busy ? 'Signing in…' : 'Sign in'}
                </button>
              </form>
            ) : phoneStep === 'number' ? (
              <form className="space-y-5" onSubmit={sendCode}>
                <div>
                  <label htmlFor="phone" className="block text-sm font-medium text-on-surface">Phone number</label>
                  <input id="phone" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required placeholder="024 123 4567" className="mt-1 block w-full h-11" />
                  <p className="mt-1.5 text-[13px] text-on-surface-variant">We'll text you a 6-digit code.</p>
                </div>
                <button type="submit" disabled={busy} className="btn-primary w-full !min-h-12 text-[16px]">
                  {busy ? 'Sending…' : 'Send code'}
                </button>
              </form>
            ) : (
              <form className="space-y-5" onSubmit={verifyCode}>
                <p className="text-[14px] text-on-surface-variant">
                  Enter the code we sent to <strong className="text-on-surface">{phone.trim()}</strong>.{' '}
                  <button type="button" className="font-semibold text-primary hover:underline" onClick={() => { setPhoneStep('number'); setCode(''); }}>Change number</button>
                </p>
                <div>
                  <label htmlFor="code" className="block text-sm font-medium text-on-surface">6-digit code</label>
                  <input
                    id="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="\d{6}"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    required
                    className="mt-1 block w-full h-11 tracking-[0.4em] text-center text-[18px]"
                  />
                </div>
                {phoneStep === 'profile' && (
                  <fieldset className="space-y-4 rounded-xl border border-outline-variant p-md">
                    <legend className="px-1 text-[14px] font-semibold text-on-surface">You're new here. Tell us about you.</legend>
                    <div>
                      <label htmlFor="name" className="block text-sm font-medium text-on-surface">Your name</label>
                      <input id="name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} className="mt-1 block w-full h-11" />
                    </div>
                    <div>
                      <label htmlFor="role" className="block text-sm font-medium text-on-surface">I want to</label>
                      <select id="role" value={role} onChange={(e) => setRole(e.target.value as SignupRole)} className="mt-1 block w-full h-11">
                        <option value="VOTER">Buy tickets and vote</option>
                        <option value="ORGANIZER">Run events</option>
                        <option value="VENDOR">List my business</option>
                      </select>
                    </div>
                  </fieldset>
                )}
                <button type="submit" disabled={busy || code.length !== 6} className="btn-primary w-full !min-h-12 text-[16px]">
                  {busy ? 'Checking…' : phoneStep === 'profile' ? 'Create account' : 'Sign in'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>

      <AuthBrandPanel title="Welcome back" subtitle="Pick up where you left off — your events, sales and votes are waiting." />
    </div>
  );
}
