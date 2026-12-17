import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { useAuth, roleHomePath } from '../../contexts/AuthContext';
import { errorMessage } from '../../lib/api';
import { authApi } from '../../lib/authApi';
import { AuthCard, FormError, StatusIcon } from '../../components/auth/AuthCard';
import { safeNext } from '../../lib/authNav';

/**
 * /two-factor: enter an authenticator code (or a recovery code) to finish signing in. Admins who
 * have no authenticator yet set one up here first and are shown their recovery codes once.
 */
export default function TwoFactor() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const navigate = useNavigate();
  const { user, mfaRequired, mfaSetupRequired, applySession, logout } = useAuth();

  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!mfaSetupRequired || setup) return;
    authApi.twoFactorSetup().then(setSetup).catch((err) => setError(errorMessage(err)));
  }, [mfaSetupRequired, setup]);

  if (!user) return <Navigate to="/login" replace />;
  if (!mfaRequired && !recoveryCodes) return <Navigate to={next ?? roleHomePath(user.role)} replace />;

  const finish = () => navigate(next ?? roleHomePath(user.role), { replace: true });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (useRecovery) {
        const body = await authApi.twoFactorRecovery(code.trim());
        applySession(body);
        finish();
      } else {
        const body = await authApi.twoFactorVerify(code.trim());
        if (body.recoveryCodes?.length) {
          // Keep the page up until the codes are saved; applying the session would redirect away.
          setRecoveryCodes(body.recoveryCodes);
          applySession(body);
          return;
        }
        applySession(body);
        finish();
      }
    } catch (err) {
      setError(errorMessage(err));
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  if (recoveryCodes) {
    const download = () => {
      const blob = new Blob([`Eventnic recovery codes for ${user.email}\nEach code works once.\n\n${recoveryCodes.join('\n')}\n`], { type: 'text/plain' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'eventnic-recovery-codes.txt';
      a.click();
      URL.revokeObjectURL(a.href);
    };
    return (
      <AuthCard>
        <StatusIcon icon="key" />
        <h1 className="text-[24px] font-bold text-on-surface">Save your recovery codes</h1>
        <p className="text-on-surface-variant mt-sm">
          If you lose your phone, each of these codes signs you in once. We won't show them again.
        </p>
        <ul className="mt-lg grid grid-cols-2 gap-2 rounded-xl bg-surface-container p-md font-mono text-[15px] text-on-surface">
          {recoveryCodes.map((c) => <li key={c}>{c}</li>)}
        </ul>
        <div className="mt-lg grid grid-cols-2 gap-2">
          <button type="button" className="btn-ghost border border-outline-variant" onClick={() => navigator.clipboard?.writeText(recoveryCodes.join('\n'))}>Copy</button>
          <button type="button" className="btn-ghost border border-outline-variant" onClick={download}>Download</button>
        </div>
        <button type="button" className="btn-primary w-full !min-h-12 mt-md" onClick={finish}>I've saved them</button>
      </AuthCard>
    );
  }

  return (
    <AuthCard footer={<button type="button" onClick={cancel} className="text-primary font-semibold hover:underline">Sign in as someone else</button>}>
      {mfaSetupRequired ? (
        <>
          <h1 className="text-[24px] font-bold text-on-surface">Set up two-step sign-in</h1>
          <p className="text-on-surface-variant mt-1">
            Admin accounts need a code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…). Scan this with the app, then enter the 6-digit code it shows.
          </p>
          <div className="my-lg flex flex-col items-center gap-3">
            {setup ? (
              <>
                <div className="rounded-xl bg-white p-3 border border-outline-variant">
                  <QRCodeSVG value={setup.otpauthUri} size={176} />
                </div>
                <details className="text-[13px] text-on-surface-variant w-full">
                  <summary className="cursor-pointer text-center">Can't scan? Enter this key instead</summary>
                  <code className="mt-2 block break-all rounded-lg bg-surface-container p-sm text-center font-mono text-on-surface">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
                </details>
              </>
            ) : (
              <div className="w-[202px] h-[202px] rounded-xl bg-surface-container animate-pulse" aria-label="Loading QR code" />
            )}
          </div>
        </>
      ) : (
        <>
          <h1 className="text-[24px] font-bold text-on-surface">Enter your sign-in code</h1>
          <p className="text-on-surface-variant mt-1 mb-lg">
            {useRecovery ? 'Enter one of the recovery codes you saved when you set up two-step sign-in.' : 'Open your authenticator app and enter the 6-digit code for Eventnic.'}
          </p>
        </>
      )}

      <FormError message={error} />
      <form className="space-y-md" onSubmit={submit}>
        <div>
          <label htmlFor="mfa-code" className="block text-[14px] font-medium text-on-surface mb-1.5">{useRecovery ? 'Recovery code' : '6-digit code'}</label>
          {useRecovery ? (
            <input id="mfa-code" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} className="w-full h-11 font-mono text-center" />
          ) : (
            <input
              id="mfa-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              className="w-full h-11 tracking-[0.4em] text-center text-[18px]"
            />
          )}
        </div>
        <button type="submit" disabled={busy || (mfaSetupRequired && !setup)} className="btn-primary w-full !min-h-12 text-[16px]">
          {busy ? 'Checking…' : mfaSetupRequired ? 'Turn on and continue' : 'Continue'}
        </button>
      </form>
      {!mfaSetupRequired && (
        <button type="button" className="mt-md w-full text-[14px] text-primary font-semibold hover:underline" onClick={() => { setUseRecovery((v) => !v); setCode(''); setError(''); }}>
          {useRecovery ? 'Use my authenticator app' : 'Lost your phone? Use a recovery code'}
        </button>
      )}
    </AuthCard>
  );
}
