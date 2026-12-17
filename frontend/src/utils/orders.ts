import { secureId } from '../config/api';
import { api, ApiError } from '../lib/api';

export interface IssuedTicket {
  code: string;
  tierName: string;
  attendeeName: string;
}

export interface OrderResult {
  type: 'ticket' | 'vote' | 'listing';
  /** Ticket codes; each opens /ticket-lookup?id=. */
  ticketIds?: string[];
  tickets?: IssuedTicket[];
  votes?: number;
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

/** The API returns ticket codes; pages also read them as `ticketIds`. */
const normalizeResult = (r: OrderResult | undefined): OrderResult | undefined =>
  r && r.tickets ? { ...r, ticketIds: r.tickets.map((t) => t.code) } : r;

const post = async <T,>(path: string, body?: unknown): Promise<T> => {
  try {
    // The session cookie identifies signed-in buyers; anonymous voter ids are not used.
    const payload = body && typeof body === 'object' && 'voterId' in body ? { ...(body as Record<string, unknown>), voterId: undefined } : body;
    const data = await api<T & { result?: OrderResult }>(path, { method: 'POST', body: payload ?? {} });
    return (data.result ? { ...data, result: normalizeResult(data.result) } : data) as T;
  } catch (err) {
    if (err instanceof ApiError) throw new OrderError(err.message, err.status);
    throw err;
  }
};

/** Stable id for anonymous voters (the server identifies signed-in voters by their session). */
export const getVoterId = () => {
  let id = localStorage.getItem('anonVoterId');
  if (!id) {
    id = secureId().slice(0, 8);
    localStorage.setItem('anonVoterId', id);
  }
  return id;
};

/** Prices the order on the server. Free orders come back already `paid`. */
export const createOrder = async (req: OrderRequest): Promise<CreatedOrder> => {
  if (req.type === 'listing') {
    // The API sends a listing for review and returns the fee to pay, if it is still unpaid.
    const sent = await post<{ payment?: CreatedOrder }>(`/api/me/listings/${encodeURIComponent(req.listingId)}/submit`);
    return sent.payment ?? { reference: '', status: 'paid', subtotal: 0, fee: 0, total: 0, currency: 'GHS', result: { type: 'listing', listingId: req.listingId } };
  }
  return post<CreatedOrder>('/api/orders', req);
};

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
