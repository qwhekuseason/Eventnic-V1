import { getAuth } from 'firebase/auth';
import { app } from '../config/firebase';
import { apiBaseUrl, secureId } from '../config/api';

export interface OrderResult {
  type: 'ticket' | 'vote' | 'listing';
  ticketIds?: string[];
  voteId?: string;
  listingId?: string;
}

export interface CreatedOrder {
  reference: string;
  status: 'pending' | 'paid';
  subtotal: number;
  fee: number;
  total: number;
  currency: 'GHS';
  email?: string;
  result?: OrderResult;
}

export type OrderRequest =
  | { type: 'listing'; listingId: string }
  | { type: 'ticket'; eventId: string; tierId: string; qty: number; attendeeNames?: string[]; buyerName?: string; buyerEmail?: string; buyerPhone?: string }
  | { type: 'vote'; eventId: string; categoryId: string; nomineeId: string; qty: number; voterId?: string; buyerName?: string; buyerEmail?: string; buyerPhone?: string };

/** Error from the orders API; `status` 0 means the request never got a response. */
export class OrderError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const authHeader = async (): Promise<Record<string, string>> => {
  const token = await getAuth(app).currentUser?.getIdToken().catch(() => null);
  return token ? { Authorization: `Bearer ${token}` } : {};
};

const post = async <T,>(path: string, body?: unknown): Promise<T> => {
  let res: Response;
  try {
    res = await fetch(`${apiBaseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new OrderError('We could not reach Eventnic. Check your connection and try again.', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new OrderError(data.error || 'Something went wrong. Please try again.', res.status);
  return data as T;
};

/** Stable id for anonymous voters (signed-in voters are identified by their account). */
export const getVoterId = () => {
  const uid = getAuth(app).currentUser?.uid;
  if (uid) return uid;
  let id = localStorage.getItem('anonVoterId');
  if (!id) {
    id = secureId().slice(0, 8);
    localStorage.setItem('anonVoterId', id);
  }
  return id;
};

/** Prices the order on the server. Free orders come back already `paid`. */
export const createOrder = (req: OrderRequest) => post<CreatedOrder>('/api/orders', req);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Asks the server to issue what was paid for. Retries network errors and 5xx a few times with
 * backoff — it is idempotent, and the Paystack webhook finishes the order anyway if we give up.
 */
export const completeOrder = async (reference: string, attempts = 4): Promise<OrderResult> => {
  for (let i = 0; ; i++) {
    try {
      const data = await post<{ result: OrderResult }>(`/api/orders/${encodeURIComponent(reference)}/complete`);
      return data.result;
    } catch (err) {
      const retryable = err instanceof OrderError && (err.status === 0 || err.status >= 500);
      if (!retryable || i >= attempts - 1) throw err;
      await sleep(Math.random() * Math.min(4000, 500 * 2 ** i));
    }
  }
};
