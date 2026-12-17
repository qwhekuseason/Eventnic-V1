/**
 * Shared helpers for the Postgres-backed API: typed errors, request identity, money and dates.
 */
import { eq } from 'drizzle-orm';
import * as s from '../db/schema';
import { anonContext, withRequestDb, systemContext, type AppDatabase, type DbContext, type Tx } from '../db/client';
import type { SessionInfo } from '../auth/service';

/** A failure the caller should see; `code` is stable for the frontend to branch on. */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

export const notFound = (what: string) => new ApiError(404, 'not_found', `${what} not found.`);

/**
 * The database identity for a request. An admin who hasn't passed two-factor yet gets no
 * extra powers: they act as a signed-out visitor until they do.
 */
export function contextFor(auth: SessionInfo | undefined): DbContext {
  if (!auth || auth.mfaRequired) return anonContext;
  return { userId: auth.user.id, role: auth.user.role };
}

export const asUser = <T>(db: AppDatabase, auth: SessionInfo | undefined, fn: (tx: Tx) => Promise<T>) =>
  withRequestDb(db, contextFor(auth), fn);
export const asSystem = <T>(db: AppDatabase, fn: (tx: Tx) => Promise<T>) => withRequestDb(db, systemContext, fn);

export function requireUser(auth: SessionInfo | undefined): SessionInfo {
  if (!auth) throw new ApiError(401, 'not_signed_in', 'Please sign in to continue.');
  if (auth.mfaRequired) throw new ApiError(403, 'two_factor_required', 'Enter your two-factor code to continue.');
  return auth;
}

export const isAdmin = (auth: SessionInfo | undefined) => Boolean(auth && !auth.mfaRequired && auth.user.role === 'ADMIN');

// ---------------------------------------------------------------------------
// Money: stored in pesewas (integers); the API speaks GH₵ with up to 2 decimals.
// ---------------------------------------------------------------------------
export const toPesewas = (cedis: number) => Math.round(cedis * 100);
export const toCedis = (pesewas: number) => pesewas / 100;

export interface Fees {
  ticketFeePercent: number;
  voteFeePercent: number;
  vendorListingFeePesewas: number;
}

const DEFAULT_FEES = { ticketFeePercent: 2.5, voteFeePercent: 10, vendorListingFee: 50 };

const pct = (value: unknown, fallback: number) => {
  const n = Number(value);
  return value !== undefined && value !== null && value !== '' && Number.isFinite(n) && n >= 0 ? n : fallback;
};

/** Platform fees from platform_settings['finance'], with the same defaults as the UI. */
export async function loadFees(tx: Tx): Promise<Fees> {
  const [row] = await tx.select({ value: s.platformSettings.value }).from(s.platformSettings).where(eq(s.platformSettings.key, 'finance')).limit(1);
  const v = (row?.value ?? {}) as Record<string, unknown>;
  return {
    ticketFeePercent: pct(v.deductionFeePercent, DEFAULT_FEES.ticketFeePercent),
    voteFeePercent: pct(v.voteFeePercent ?? v.deductionFeePercent, DEFAULT_FEES.voteFeePercent),
    vendorListingFeePesewas: toPesewas(pct(v.vendorListingFee, DEFAULT_FEES.vendorListingFee)),
  };
}

/**
 * Fee on top of the subtotal unless the organizer absorbs it, in which case it comes out of
 * their payout instead. All in pesewas; `payout` is what the organizer earns.
 */
export function priceOrder(unitPesewas: number, qty: number, feePercent: number, organizerAbsorbsFee: boolean) {
  const subtotal = Math.max(0, unitPesewas) * qty;
  const platformFee = Math.min(subtotal, Math.round((subtotal * Math.max(0, feePercent)) / 100));
  const fee = organizerAbsorbsFee ? 0 : platformFee;
  return { subtotal, fee, total: subtotal + fee, payout: organizerAbsorbsFee ? subtotal - platformFee : subtotal };
}

// ---------------------------------------------------------------------------
// Dates: Ghana is UTC+0 with no daylight saving, so local dates map straight to UTC.
// ---------------------------------------------------------------------------
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

export function startsAt(date: string | undefined | null, time: string | undefined | null): Date | null {
  if (!date || !DATE.test(date)) return null;
  const d = new Date(`${date}T${time && TIME.test(time) ? time : '00:00'}:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function endOfDay(date: string | undefined | null): Date | null {
  if (!date || !DATE.test(date)) return null;
  const d = new Date(`${date}T23:59:59.999Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const isoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '');
export const isoTime = (d: Date | null) => (d ? d.toISOString().slice(11, 16) : '');

/** Opaque keyset cursor: base64url("<iso timestamp>|<uuid>"). */
export const encodeCursor = (at: Date, id: string) => Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
export function decodeCursor(cursor: unknown): { at: Date; id: string } | null {
  if (typeof cursor !== 'string' || cursor.length > 200) return null;
  const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const d = new Date(at);
  return id && /^[0-9a-f-]{36}$/i.test(id) && !Number.isNaN(d.getTime()) ? { at: d, id } : null;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Maps a Postgres error to a friendly ApiError where we know what it means. */
export function friendlyDbError(err: unknown, messages: Partial<Record<string, string>> = {}): never {
  const e = err as { code?: string; cause?: { code?: string; constraint?: string } };
  const code = e.cause?.code ?? e.code;
  if (code === '42501') throw new ApiError(403, 'forbidden', messages['42501'] ?? 'You do not have permission to do that.');
  if (code === '23505') throw new ApiError(409, 'conflict', messages['23505'] ?? 'That already exists.');
  if (code === '23503') throw new ApiError(409, 'in_use', messages['23503'] ?? 'That is still in use and cannot be removed.');
  if (code === '23514') throw new ApiError(422, 'invalid', messages['23514'] ?? 'Some values are not allowed.');
  throw err;
}

export function requireAdmin(auth: SessionInfo | undefined): SessionInfo {
  const me = requireUser(auth);
  if (me.user.role !== 'ADMIN') throw new ApiError(403, 'forbidden', 'Only an admin can do that.');
  return me;
}

export function requireRole(auth: SessionInfo | undefined, ...roles: Array<SessionInfo['user']['role']>): SessionInfo {
  const me = requireUser(auth);
  if (me.user.role !== 'ADMIN' && !roles.includes(me.user.role)) {
    throw new ApiError(403, 'forbidden', 'Your account type cannot do that.');
  }
  return me;
}

export const escapeHtml = (v: string) =>
  v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A short plain notification email in Eventnic's style. Every line is escaped. */
export function noticeEmail(greeting: string, lines: string[], action?: { label: string; url: string }) {
  const text = [`Hi ${greeting},`, '', ...lines, ...(action ? ['', `${action.label}: ${action.url}`] : []), '', '— Eventnic'].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1c1b1f;max-width:520px">
<p>Hi ${escapeHtml(greeting)},</p>${lines.map((l) => `<p>${escapeHtml(l).replace(/\n/g, '<br/>')}</p>`).join('')}${action
    ? `<p><a href="${escapeHtml(action.url)}" style="background:#5b3fd6;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">${escapeHtml(action.label)}</a></p>`
    : ''}<p style="color:#888;font-size:13px">— Eventnic</p></div>`;
  return { text, html };
}

/** Keyset page size: default 20, at most 100. */
export const pageSize = (v: unknown, fallback = 20) => Math.min(100, Math.max(1, Math.floor(Number(v)) || fallback));
