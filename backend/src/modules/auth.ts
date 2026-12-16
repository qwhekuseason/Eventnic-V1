import { Request } from 'express';
import { getAuth, DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Returns the verified Firebase token for the request, or null when no/invalid Bearer token is sent. */
export const getOptionalCaller = async (req: Request): Promise<DecodedIdToken | null> => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) return null;
  try {
    return await getAuth().verifyIdToken(authHeader.split('Bearer ')[1]);
  } catch {
    return null;
  }
};

export const requireCaller = async (req: Request): Promise<DecodedIdToken> => {
  const caller = await getOptionalCaller(req);
  if (!caller) throw new HttpError(401, 'Unauthorized');
  return caller;
};

export const getCallerRole = async (uid: string): Promise<string | null> => {
  const snap = await getFirestore().collection('users').doc(uid).get();
  return snap.exists ? (snap.data()?.role ?? null) : null;
};

/** Throws unless the caller is an ADMIN, the event's organizer, or one of its co-admins. */
export const assertCanManageEvent = async (caller: DecodedIdToken, eventId: string): Promise<void> => {
  if ((await getCallerRole(caller.uid)) === 'ADMIN') return;

  const snap = await getFirestore().collection('events').doc(eventId).get();
  if (!snap.exists) throw new HttpError(404, 'Event not found');

  const event = snap.data() as any;
  const email = (caller.email || '').toLowerCase();
  const isOrganizer = (event.organizerEmail || '').toLowerCase() === email;
  const isCoAdmin = (event.coAdmins || []).some((a: any) => (a.email || '').toLowerCase() === email);
  if (!email || (!isOrganizer && !isCoAdmin)) throw new HttpError(403, 'You do not manage this event');
};
