import { roleHomePath } from '../contexts/AuthContext';
import type { SessionBody } from './authApi';

/** Only same-site paths, so a crafted ?next= can't send people elsewhere. */
export const safeNext = (raw: string | null) => (raw && raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\') ? raw : null);

/** Where to go after a sign-in call: the two-factor step if needed, else ?next or the role's home. */
export const destinationAfterSignIn = (body: SessionBody, next: string | null) => {
  if (body.mfaRequired) return `/two-factor${next ? `?next=${encodeURIComponent(next)}` : ''}`;
  return next ?? roleHomePath(body.user.role);
};
