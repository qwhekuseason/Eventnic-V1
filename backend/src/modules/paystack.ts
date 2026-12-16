import { HttpError } from './auth';

const PAYSTACK_API = 'https://api.paystack.co';
const REQUEST_TIMEOUT_MS = 10_000;
const BACKOFF_BASE_MS = 300;
const BACKOFF_CAP_MS = 3_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Exponential backoff with full jitter; honours a numeric Retry-After header (seconds) when given. */
export const backoffDelay = (attempt: number, retryAfter?: string | null, random = Math.random) => {
  const hinted = Number(retryAfter);
  if (Number.isFinite(hinted) && hinted > 0) return Math.min(hinted * 1000, BACKOFF_CAP_MS);
  return Math.floor(random() * Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** attempt));
};

const isTransientStatus = (status: number) => status === 429 || status >= 500;

/**
 * Calls the Paystack API with a hard timeout. `retries` should only be > 0 for idempotent
 * requests: transient failures (network error, timeout, 429, 5xx) are retried with backoff.
 * Throws HttpError(503) when Paystack stays unreachable, so callers can tell "try again later"
 * apart from "payment not successful".
 */
export const paystackRequest = async (path: string, init: RequestInit, retries = 0): Promise<Response> => {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) throw new HttpError(500, 'Payments are not configured');

  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`${PAYSTACK_API}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (isTransientStatus(res.status)) {
        if (attempt < retries) {
          await sleep(backoffDelay(attempt, res.headers.get('retry-after')));
          continue;
        }
        throw new HttpError(503, 'The payment provider is not responding. Please try again shortly.');
      }
      return res;
    } catch (err) {
      if (err instanceof HttpError) throw err;
      // Network failure or timeout (AbortSignal.timeout → TimeoutError)
      if (attempt < retries) {
        await sleep(backoffDelay(attempt));
        continue;
      }
      throw new HttpError(503, 'The payment provider is not responding. Please try again shortly.');
    }
  }
};

export interface VerifiedPayment {
  reference: string;
  amount: number; // in pesewas
  currency: string;
  email: string;
  metadata: Record<string, any>;
}

/**
 * Confirms a transaction with Paystack's API. Never trust the client's word that a payment
 * succeeded — the reference must resolve to a successful charge on our account.
 */
export const verifyPaystackPayment = async (reference: string): Promise<VerifiedPayment> => {
  // Verifying is a read, so it is safe to retry.
  const res = await paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`, { method: 'GET' }, 2);
  const body: any = await res.json().catch(() => null);

  if (!res.ok || !body?.status || body.data?.status !== 'success') {
    throw new HttpError(402, 'Payment could not be verified');
  }

  let metadata = body.data.metadata || {};
  if (typeof metadata === 'string') {
    try { metadata = JSON.parse(metadata); } catch { metadata = {}; }
  }

  return {
    reference: body.data.reference,
    amount: Number(body.data.amount) || 0,
    currency: body.data.currency,
    email: body.data.customer?.email || '',
    metadata,
  };
};

/**
 * Checks that a verified payment covers at least `expectedSubtotal` (GH₵) for the given event.
 * The platform service fee sits on top of the subtotal, so we only require the face value
 * to be covered — that is the part that must never be skipped.
 */
export const assertPaymentCovers = (payment: VerifiedPayment, eventId: string, expectedSubtotal: number) => {
  if (payment.currency !== 'GHS') throw new HttpError(402, 'Unexpected payment currency');
  if (payment.metadata.event_id && payment.metadata.event_id !== eventId) {
    throw new HttpError(402, 'Payment does not belong to this event');
  }
  if (payment.amount < Math.round(expectedSubtotal * 100)) {
    throw new HttpError(402, 'Payment amount is less than the order total');
  }
};

export type MomoProvider = 'mtn' | 'vod' | 'atl';

/** Maps a Ghana number (+233… or 0…) to Paystack's mobile money provider code by its prefix. */
export const ghanaMomoProvider = (phone: string): { local: string; provider: MomoProvider } | null => {
  const digits = phone.replace(/\D/g, '');
  const local = digits.startsWith('233') ? '0' + digits.slice(3) : digits;
  if (!/^0\d{9}$/.test(local)) return null;
  const prefix = local.slice(0, 3);
  if (['024', '025', '053', '054', '055', '059'].includes(prefix)) return { local, provider: 'mtn' };
  if (['020', '050'].includes(prefix)) return { local, provider: 'vod' };
  if (['026', '027', '056', '057'].includes(prefix)) return { local, provider: 'atl' };
  return null;
};

/**
 * Starts a mobile money charge; the customer approves it on their phone and Paystack then
 * sends `charge.success` to our webhook. Returns Paystack's charge status (e.g. "pay_offline").
 */
export const chargeMobileMoney = async (opts: {
  email: string;
  amount: number; // GH₵
  phone: string;
  provider: MomoProvider;
  reference: string;
  metadata: Record<string, unknown>;
}): Promise<string> => {
  // Creating a charge is not idempotent from our side, so it is never retried.
  const res = await paystackRequest('/charge', {
    method: 'POST',
    body: JSON.stringify({
      email: opts.email,
      amount: Math.round(opts.amount * 100),
      currency: 'GHS',
      reference: opts.reference,
      mobile_money: { phone: opts.phone, provider: opts.provider },
      metadata: opts.metadata,
    }),
  });
  const body: any = await res.json().catch(() => null);
  if (!res.ok || !body?.status) throw new HttpError(402, body?.message || 'Mobile money charge failed');
  return body.data?.status || 'pending';
};
