/** Calls to /api/auth: our own sign-in (email + password, phone code, Google, two-factor). */
import { api } from './api';

export type ApiRole = 'ADMIN' | 'ORGANIZER' | 'NOMINEE' | 'VOTER' | 'VENDOR';
export type SignupRole = 'ORGANIZER' | 'VENDOR' | 'VOTER';

export interface PublicUser {
  id: string;
  email: string | null;
  phone: string | null;
  name: string;
  role: ApiRole;
  verificationStatus: 'PENDING' | 'VERIFIED' | 'REJECTED';
  emailVerified: boolean;
  phoneVerified: boolean;
  twoFactorEnabled: boolean;
  avatarUrl: string | null;
}

export interface SessionBody {
  user: PublicUser;
  /** Signed in, but a two-factor code is still needed. */
  mfaRequired: boolean;
  /** An admin who has not set up an authenticator yet. */
  mfaSetupRequired: boolean;
}

export interface Providers {
  password: boolean;
  google: boolean;
  phone: boolean;
}

interface Notice {
  status: string;
  message: string;
}

const post = <T,>(path: string, body?: unknown) => api<T>(`/api/auth${path}`, { method: 'POST', body: body ?? {} });

export const authApi = {
  me: () => api<SessionBody>('/api/auth/me'),
  providers: () => api<Providers>('/api/auth/providers'),

  signUp: (body: { name: string; email: string; password: string; role: SignupRole }) => post<Notice>('/signup', body),
  resendVerification: (email: string) => post<Notice>('/resend-verification', { email }),
  verifyEmail: (token: string) => post<SessionBody>('/verify-email', { token }),
  signIn: (email: string, password: string) => post<SessionBody>('/login', { email, password }),

  forgotPassword: (email: string) => post<Notice>('/forgot-password', { email }),
  resetPassword: (token: string, password: string) => post<Notice>('/reset-password', { token, password }),
  changePassword: (currentPassword: string, newPassword: string) => post<{ status: string }>('/change-password', { currentPassword, newPassword }),

  logout: () => post<void>('/logout'),
  logoutEverywhere: () => post<void>('/logout-all'),

  phoneStart: (phone: string) => post<Notice>('/phone/start', { phone }),
  phoneVerify: (body: { phone: string; code: string; name?: string; role?: SignupRole }) => post<SessionBody>('/phone/verify', body),

  /** Full-page redirect target; Google sends the browser back to /api/auth/google/callback. */
  googleUrl: (opts: { role?: SignupRole; next?: string } = {}) => {
    const qs = new URLSearchParams();
    if (opts.role) qs.set('role', opts.role);
    if (opts.next) qs.set('next', opts.next);
    const s = qs.toString();
    return `/api/auth/google${s ? `?${s}` : ''}`;
  },

  twoFactorSetup: () => post<{ secret: string; otpauthUri: string }>('/2fa/setup'),
  twoFactorVerify: (code: string) => post<SessionBody & { recoveryCodes?: string[] }>('/2fa/verify', { code }),
  twoFactorRecovery: (code: string) => post<SessionBody & { remaining?: number }>('/2fa/recovery', { code }),
};

/** Plain-language text for the `?error=` codes the Google callback redirects with. */
export const googleErrorText = (code: string | null): string | null => {
  if (!code) return null;
  switch (code) {
    case 'google_cancelled': return 'Google sign-in was cancelled.';
    case 'google_unavailable': return 'Google sign-in is not available right now. Use your email instead.';
    case 'google_state': return 'That sign-in link expired. Please try again.';
    case 'account_suspended': return 'This account is suspended. Contact support for help.';
    case 'google_email_unverified': return 'Your Google email is not verified, so we could not sign you in.';
    default: return 'We could not sign you in with Google. Please try again.';
  }
};
