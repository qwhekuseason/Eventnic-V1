import { HttpError } from './auth';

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
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) throw new HttpError(500, 'Payment verification is not configured');

  const res = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${secret}` },
  });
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
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) throw new HttpError(500, 'Payments are not configured');

  const res = await fetch('https://api.paystack.co/charge', {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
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
