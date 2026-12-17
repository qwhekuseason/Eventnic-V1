import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { errorMessage } from '../../lib/api';
import { authApi } from '../../lib/authApi';
import { AuthCard, StatusIcon } from '../../components/auth/AuthCard';
import { destinationAfterSignIn } from '../../lib/authNav';

/** Landing page for the link in the confirmation email. Confirms, signs in, then moves on. */
export default function VerifyEmail() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { applySession } = useAuth();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<'checking' | 'failed'>(token ? 'checking' : 'failed');
  const [error, setError] = useState(token ? '' : 'This link is missing its code. Open the link from your email again.');
  const started = useRef(false);

  useEffect(() => {
    // The token works once, so don't send it twice (React StrictMode runs effects twice).
    if (started.current) return;
    started.current = true;
    if (!token) return;
    authApi.verifyEmail(token)
      .then((body) => {
        applySession(body);
        navigate(destinationAfterSignIn(body, null), { replace: true });
      })
      .catch((err) => {
        setState('failed');
        setError(errorMessage(err));
      });
  }, [token, applySession, navigate]);

  return (
    <AuthCard footer={<Link to="/login" className="text-primary font-semibold hover:underline">Back to sign in</Link>}>
      <div className="text-center" aria-live="polite">
        {state === 'checking' ? (
          <>
            <StatusIcon icon="hourglass_top" tone="neutral" />
            <h1 className="text-[24px] font-bold text-on-surface">Confirming your email…</h1>
          </>
        ) : (
          <>
            <StatusIcon icon="link_off" tone="error" />
            <h1 className="text-[24px] font-bold text-on-surface">We couldn't confirm your email</h1>
            <p className="text-on-surface-variant mt-sm">{error}</p>
            <p className="text-on-surface-variant mt-sm text-[14px]">Links expire after a day. Sign in and we'll offer to send a new one.</p>
          </>
        )}
      </div>
    </AuthCard>
  );
}
