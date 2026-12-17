/**
 * Typed calls for the Phase 5 API: payouts, admin, contact, newsletter, broadcasts, uploads.
 * Marketplace calls live in utils/marketplace.ts next to their Firebase versions.
 */
import { api, ApiError } from './api';

// ---------------------------------------------------------------------------
// Payouts
// ---------------------------------------------------------------------------
export type PayoutMethod =
  | { type: 'momo'; momoProvider: 'MTN' | 'Telecel' | 'AT'; accountNumber: string; accountName: string; updatedAt?: number }
  | { type: 'bank'; bankName: string; accountNumber: string; accountName: string; updatedAt?: number };

export interface Balance {
  earned: number;
  onHold: number;
  inProgress: number;
  withdrawn: number;
  available: number;
  minWithdrawal: number;
  events: Array<{ eventId: string; title: string; earned: number; onHold: number; releasesAt: string | null }>;
}

export type WithdrawalStatus = 'pending' | 'approved' | 'paid' | 'rejected';

export interface Withdrawal {
  id: string;
  amount: number;
  status: WithdrawalStatus;
  destination: PayoutMethod;
  note: string | null;
  requestedAt: number;
  processedAt: number | null;
  organizer?: { id: string; name: string; email: string | null; phone: string | null };
}

export const payoutApi = {
  method: () => api<{ payout: PayoutMethod | null }>('/api/me/payout').then((r) => r.payout),
  saveMethod: (m: PayoutMethod) => api<{ payout: PayoutMethod }>('/api/me/payout', { method: 'PUT', body: m }).then((r) => r.payout),
  balance: () => api<Balance>('/api/me/balance'),
  withdrawals: () => api<{ withdrawals: Withdrawal[] }>('/api/me/withdrawals').then((r) => r.withdrawals),
  request: (amount: number) => api<{ withdrawal: Withdrawal; balance: Balance }>('/api/me/withdrawals', { method: 'POST', body: { amount } }),
  revenue: (days: number, eventId?: string) =>
    api<{ days: Array<{ date: string; ticketRevenue: number; votingRevenue: number; ticketCount: number; voteCount: number }> }>(
      '/api/me/revenue', { query: { days, eventId } },
    ).then((r) => r.days),
};

export const describeDestination = (m: PayoutMethod | null | undefined) => {
  if (!m) return 'No payout details';
  const where = m.type === 'momo' ? `${m.momoProvider === 'AT' ? 'AT Money' : m.momoProvider === 'Telecel' ? 'Telecel Cash' : 'MTN MoMo'}` : m.bankName;
  return `${where} · ${m.accountNumber} · ${m.accountName}`;
};

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
export interface AdminOverview {
  pendingOrganizers: number;
  pendingEvents: number;
  pendingListings: number;
  pendingWithdrawals: number;
  newMessages: number;
  refundsToReview: number;
  users: number;
  paidOrders: number;
  sales: number;
  platformRevenue: number;
}

export interface AdminUser {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: 'ADMIN' | 'ORGANIZER' | 'NOMINEE' | 'VOTER' | 'VENDOR';
  status: 'active' | 'suspended';
  verificationStatus: 'PENDING' | 'VERIFIED' | 'REJECTED';
  emailVerified: boolean;
  phoneVerified: boolean;
  twoFactorEnabled: boolean;
  organizerProfile: { companyName?: string; registrationNumber?: string; ghanaCardNumber?: string } | null;
  createdAt: number;
}

export interface AdminOrder {
  reference: string;
  kind: 'ticket' | 'vote' | 'listing';
  status: 'pending' | 'paid' | 'failed' | 'needs_refund' | 'refunded';
  channel: 'web' | 'ussd';
  eventTitle: string | null;
  buyerName: string | null;
  buyerEmail: string | null;
  buyerPhone: string | null;
  quantity: number;
  subtotal: number;
  fee: number;
  total: number;
  createdAt: number;
  paidAt: number | null;
}

export interface FinanceSettings { ticketFeePercent: number; voteFeePercent: number; vendorListingFee: number }

export interface ContactMessage { id: string; name: string; email: string; subject: string; message: string; status: 'new' | 'read'; createdAt: number }

export const adminApi = {
  overview: () => api<AdminOverview>('/api/admin/overview'),
  users: (q: { q?: string; role?: string; status?: string; verification?: string; cursor?: string | null }) =>
    api<{ users: AdminUser[]; nextCursor: string | null }>('/api/admin/users', { query: { ...q, limit: 50 } }),
  updateUser: (id: string, body: { status?: AdminUser['status']; verificationStatus?: AdminUser['verificationStatus']; role?: AdminUser['role']; note?: string }) =>
    api<AdminUser>(`/api/admin/users/${id}`, { method: 'PATCH', body }),
  orders: (q: { kind?: string; status?: string; q?: string; cursor?: string | null }) =>
    api<{ orders: AdminOrder[]; nextCursor: string | null }>('/api/admin/orders', { query: { ...q, limit: 50 } }),
  finance: () => api<FinanceSettings>('/api/admin/settings/finance'),
  saveFinance: (body: FinanceSettings) => api<FinanceSettings>('/api/admin/settings/finance', { method: 'PUT', body }),
  withdrawals: (status?: WithdrawalStatus) => api<{ withdrawals: Withdrawal[] }>('/api/admin/withdrawals', { query: { status } }).then((r) => r.withdrawals),
  decideWithdrawal: (id: string, action: 'approve' | 'reject' | 'paid', note?: string) =>
    api<Withdrawal>(`/api/admin/withdrawals/${id}/${action}`, { method: 'POST', body: note ? { note } : {} }),
  messages: () => api<{ messages: ContactMessage[] }>('/api/admin/messages').then((r) => r.messages),
  markRead: (ids: string[]) => api('/api/admin/messages/read', { method: 'POST', body: { ids } }),
  subscribers: () => api<{ subscribers: Array<{ email: string; createdAt: number }> }>('/api/admin/subscribers').then((r) => r.subscribers),
};

// ---------------------------------------------------------------------------
// Site
// ---------------------------------------------------------------------------
export interface Profile { name: string; avatarUrl: string; organizer: { companyName?: string; registrationNumber?: string; ghanaCardNumber?: string } }

export const siteApi = {
  contact: (body: { name: string; email: string; subject?: string; message: string }) => api('/api/contact', { method: 'POST', body }),
  subscribe: (email: string) => api('/api/newsletter', { method: 'POST', body: { email } }),
  profile: () => api<Profile>('/api/me/profile'),
  saveProfile: (body: { name?: string; avatarUrl?: string; organizer?: Profile['organizer'] }) => api<Profile>('/api/me/profile', { method: 'PATCH', body }),
  broadcasts: (eventId: string) =>
    api<{ broadcasts: Array<{ id: string; subject: string; message: string; recipientCount: number; sentBy: string; sentAt: number }> }>(`/api/events/${eventId}/broadcasts`)
      .then((r) => r.broadcasts),
  sendBroadcast: (eventId: string, body: { subject: string; message: string; audience: 'attendees' | 'voters' | 'all' }) =>
    api<{ id: string; recipientCount: number }>(`/api/events/${eventId}/broadcasts`, { method: 'POST', body }),
};

// ---------------------------------------------------------------------------
// Photo uploads (signed, straight to Cloudinary)
// ---------------------------------------------------------------------------
export type UploadPurpose = 'listing' | 'event' | 'avatar' | 'nominee';

/** Uploads one image and returns its https URL. Throws ApiError with a readable message. */
export async function uploadImage(file: File, purpose: UploadPurpose): Promise<string> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new ApiError(422, 'bad_type', 'Use a JPG, PNG or WebP photo.');
  const signed = await api<{ uploadUrl: string; fields: Record<string, string>; maxBytes: number }>('/api/uploads/sign', { method: 'POST', body: { purpose } });
  if (file.size > signed.maxBytes) throw new ApiError(422, 'too_big', `Photos can be up to ${Math.round(signed.maxBytes / 1024 / 1024)} MB.`);
  const form = new FormData();
  for (const [k, v] of Object.entries(signed.fields)) form.append(k, v);
  form.append('file', file);
  let res: Response;
  try {
    res = await fetch(signed.uploadUrl, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) });
  } catch {
    throw new ApiError(0, 'offline', 'The photo did not upload. Check your connection and try again.');
  }
  const data = (await res.json().catch(() => ({}))) as { secure_url?: string; error?: { message?: string } };
  if (!res.ok || !data.secure_url) throw new ApiError(res.status, 'upload_failed', data.error?.message || 'The photo did not upload. Please try again.');
  return data.secure_url;
}
