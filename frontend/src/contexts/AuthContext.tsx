import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import type { ReactNode } from 'react';
import { ApiError } from '../lib/api';
import { authApi } from '../lib/authApi';
import type { PublicUser, SessionBody } from '../lib/authApi';

export type Role = 'ADMIN' | 'ORGANIZER' | 'NOMINEE' | 'VOTER' | 'VENDOR';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  status?: 'active' | 'suspended' | 'pending';
  verificationStatus?: 'PENDING' | 'VERIFIED' | 'REJECTED';
  companyName?: string;
  registrationNumber?: string;
  phone?: string;
  ghanaCardNumber?: string;
  verificationDocumentUrl?: string;
  votePrice?: number;
  balance?: number;
  imageUrl?: string;
  bio?: string;
  socialLink?: string;
  /** API mode only. */
  emailVerified?: boolean;
  twoFactorEnabled?: boolean;
}

interface AuthContextType {
  user: User | null;
  /** Signed in and past two-factor, if the account needs it. */
  isAuthenticated: boolean;
  login: (userData: User) => void;
  logout: () => Promise<void>;
  /** API mode: signed in, but a two-factor code is still needed (`user` is set). */
  mfaRequired: boolean;
  /** API mode: an admin who must set up an authenticator first. */
  mfaSetupRequired: boolean;
  /** API mode: store the session a sign-in call returned. */
  applySession: (body: SessionBody) => User;
  /** API mode: re-read the session from the server. */
  refresh: () => Promise<User | null>;
}

export function roleHomePath(role: Role): string {
  switch (role) {
    case 'ADMIN': return '/admin';
    case 'ORGANIZER': return '/dashboard';
    case 'NOMINEE': return '/nominee';
    case 'VOTER': return '/voter-dashboard';
    case 'VENDOR': return '/vendor';
    default: return '/';
  }
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const Splash = () => (
  <div className="min-h-screen bg-background flex items-center justify-center" aria-busy="true" aria-label="Loading">
    <img src="/eventnic.png" alt="" className="w-10 h-10 animate-pulse" />
  </div>
);

export const fromPublicUser = (u: PublicUser): User => ({
  id: u.id,
  name: u.name,
  email: u.email ?? '',
  role: u.role,
  status: 'active',
  verificationStatus: u.verificationStatus,
  phone: u.phone ?? undefined,
  imageUrl: u.avatarUrl ?? undefined,
  emailVerified: u.emailVerified,
  twoFactorEnabled: u.twoFactorEnabled,
});

/** Sign-in through our own API: an HttpOnly session cookie, read back through /api/auth/me. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<{ user: User; mfaRequired: boolean; mfaSetupRequired: boolean } | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const applySession = useCallback((body: SessionBody) => {
    const user = fromPublicUser(body.user);
    setSession({ user, mfaRequired: body.mfaRequired, mfaSetupRequired: body.mfaSetupRequired });
    return user;
  }, []);

  const refresh = useCallback(async () => {
    try {
      return applySession(await authApi.me());
    } catch (err) {
      // 401 just means signed out; keep the current state on network trouble.
      if (err instanceof ApiError && err.status === 401) setSession(null);
      else console.error('Could not load the session', err);
      return null;
    }
  }, [applySession]);

  useEffect(() => {
    // Loading the session from the server on mount (an external system), not derived state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh().finally(() => setIsLoading(false));
  }, [refresh]);

  // Pick up sign-outs and role changes made in another tab or by an admin.
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [refresh]);

  const login = useCallback((userData: User) => {
    setSession((prev) => ({ user: userData, mfaRequired: prev?.mfaRequired ?? false, mfaSetupRequired: prev?.mfaSetupRequired ?? false }));
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setSession(null);
    }
  }, []);

  if (isLoading) return <Splash />;

  return (
    <AuthContext.Provider
      value={{
        user: session?.user ?? null,
        isAuthenticated: !!session && !session.mfaRequired,
        login,
        logout,
        mfaRequired: session?.mfaRequired ?? false,
        mfaSetupRequired: session?.mfaSetupRequired ?? false,
        applySession,
        refresh,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}


export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
