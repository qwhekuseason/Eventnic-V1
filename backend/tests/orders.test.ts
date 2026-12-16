import { describe, it, expect, jest, beforeEach } from '@jest/globals';

/* ------------------------------------------------------------------ */
/* In-memory Firestore: enough of the API for finalizeOrder. Transactions are serialized, which
 * mirrors Firestore's guarantee for transactions touching the same documents.                 */
/* ------------------------------------------------------------------ */
type Data = Record<string, any>;
const store = new Map<string, Data>();
let txnQueue: Promise<unknown> = Promise.resolve();

const docRef = (path: string) => ({
  path,
  get: async () => ({ exists: store.has(path), data: () => (store.has(path) ? structuredClone(store.get(path)) : undefined) }),
  set: async (d: Data) => { store.set(path, structuredClone(d)); },
  update: async (d: Data) => { store.set(path, { ...(store.get(path) || {}), ...structuredClone(d) }); },
});
const fakeDb = {
  collection: (name: string) => ({ doc: (id: string) => docRef(`${name}/${id}`) }),
  runTransaction: (fn: (t: any) => Promise<unknown>) => {
    const run = txnQueue.then(async () => {
      const writes: Array<() => void> = [];
      const t = {
        get: (ref: any) => ref.get(),
        set: (ref: any, d: Data) => { writes.push(() => store.set(ref.path, structuredClone(d))); },
        update: (ref: any, d: Data) => { writes.push(() => store.set(ref.path, { ...(store.get(ref.path) || {}), ...structuredClone(d) })); },
      };
      const out = await fn(t);
      writes.forEach((w) => w()); // commit only if fn didn't throw
      return out;
    });
    txnQueue = run.catch(() => undefined);
    return run;
  },
};

jest.mock('firebase-admin/firestore', () => ({ getFirestore: () => fakeDb, Transaction: class {} }));
jest.mock('firebase-admin/auth', () => ({ getAuth: jest.fn() }));

const verifyPaystackPayment = jest.fn<(ref: string) => Promise<any>>();
jest.mock('../src/modules/paystack', () => ({
  ...(jest.requireActual('../src/modules/paystack') as object),
  verifyPaystackPayment: (ref: string) => verifyPaystackPayment(ref),
}));
jest.mock('../src/modules/tickets', () => ({ emailTickets: jest.fn(async () => undefined) }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { finalizeOrder, priceOrder } = require('../src/modules/orders') as typeof import('../src/modules/orders');

/* ------------------------------------------------------------------ */
const future = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);

const seed = (overrides: { quantity?: number; sold?: number; total?: number; type?: 'ticket' | 'vote' } = {}) => {
  store.clear();
  store.set('events/evt1', {
    id: 'evt1', status: 'published', date: future,
    ticketTiers: [{ id: 'vip', name: 'VIP', price: 100, quantity: overrides.quantity ?? 10, sold: overrides.sold ?? 0 }],
    votingCategories: [{ id: 'cat1', name: 'Best', nominees: [{ id: 'n1', name: 'Ama', votes: 0 }] }],
  });
  const total = overrides.total ?? 210;
  store.set('orders/tkt-abc', {
    reference: 'tkt-abc', type: overrides.type ?? 'ticket', status: 'pending', eventId: 'evt1',
    tierId: 'vip', categoryId: 'cat1', nomineeId: 'n1', voterId: 'v1',
    qty: 2, attendeeNames: ['A', 'B'], buyerName: 'Kofi', buyerEmail: 'kofi@example.com', buyerPhone: '',
    userId: null, unitPrice: 100, subtotal: total ? 200 : 0, fee: total ? 10 : 0, total, currency: 'GHS', createdAt: 1,
  });
};

const paid = (amount = 21000) => ({ reference: 'tkt-abc', amount, currency: 'GHS', email: 'kofi@example.com', metadata: {} });
const ticketCount = () => [...store.keys()].filter((k) => k.startsWith('tickets/')).length;

describe('priceOrder', () => {
  it('adds the fee on top of the subtotal', () => {
    expect(priceOrder(100, 2, 2.5, false)).toEqual({ subtotal: 200, fee: 5, total: 205 });
  });
  it('drops the fee when the organizer absorbs it', () => {
    expect(priceOrder(100, 2, 10, true)).toEqual({ subtotal: 200, fee: 0, total: 200 });
  });
  it('rounds to pesewas', () => {
    expect(priceOrder(3.33, 3, 2.5, false)).toEqual({ subtotal: 9.99, fee: 0.25, total: 10.24 });
  });
});

describe('finalizeOrder', () => {
  beforeEach(() => {
    verifyPaystackPayment.mockReset();
    verifyPaystackPayment.mockResolvedValue(paid());
  });

  it('issues tickets once and marks the order paid', async () => {
    seed();
    const result = await finalizeOrder('tkt-abc');
    expect(result.ticketIds).toHaveLength(2);
    expect(ticketCount()).toBe(2);
    expect(store.get('orders/tkt-abc')!.status).toBe('paid');
    expect(store.get('events/evt1')!.ticketTiers[0].sold).toBe(2);
    expect(store.has('payments/tkt-abc')).toBe(true);
  });

  it('is idempotent: a repeat call returns the same tickets without charging or issuing again', async () => {
    seed();
    const first = await finalizeOrder('tkt-abc');
    const second = await finalizeOrder('tkt-abc');
    expect(second).toEqual(first);
    expect(ticketCount()).toBe(2);
    expect(verifyPaystackPayment).toHaveBeenCalledTimes(1);
  });

  it('issues only once when the browser and the webhook race', async () => {
    seed();
    const [a, b] = await Promise.all([finalizeOrder('tkt-abc'), finalizeOrder('tkt-abc', paid())]);
    expect(a).toEqual(b);
    expect(ticketCount()).toBe(2);
    expect(store.get('events/evt1')!.ticketTiers[0].sold).toBe(2);
  });

  it('flags an underpaid order for refund and issues nothing', async () => {
    seed();
    verifyPaystackPayment.mockResolvedValue(paid(20000)); // GH₵200 paid, GH₵210 due
    await expect(finalizeOrder('tkt-abc')).rejects.toMatchObject({ status: 422 });
    expect(store.get('orders/tkt-abc')!.status).toBe('needs_refund');
    expect(ticketCount()).toBe(0);
  });

  it('flags a paid order for refund when the tickets sold out meanwhile', async () => {
    seed({ quantity: 10, sold: 9 });
    await expect(finalizeOrder('tkt-abc')).rejects.toMatchObject({ status: 409 });
    const order = store.get('orders/tkt-abc')!;
    expect(order.status).toBe('needs_refund');
    expect(order.refundReason).toMatch(/Not enough tickets/);
    expect(ticketCount()).toBe(0);
    // and a later retry (e.g. the webhook) reports the refund instead of trying again
    await expect(finalizeOrder('tkt-abc')).rejects.toMatchObject({ status: 409 });
  });

  it('does not contact Paystack for free orders', async () => {
    seed({ total: 0 });
    const result = await finalizeOrder('tkt-abc');
    expect(result.ticketIds).toHaveLength(2);
    expect(verifyPaystackPayment).not.toHaveBeenCalled();
    expect(store.has('payments/tkt-abc')).toBe(false);
  });

  it('counts paid votes on the nominee', async () => {
    seed({ type: 'vote' });
    const result = await finalizeOrder('tkt-abc');
    expect(result.type).toBe('vote');
    expect(store.get('events/evt1')!.votingCategories[0].nominees[0].votes).toBe(2);
  });

  it('rejects unknown orders', async () => {
    seed();
    await expect(finalizeOrder('tkt-missing')).rejects.toMatchObject({ status: 404 });
  });

  it('submits a paid vendor listing for review and never charges twice', async () => {
    seed();
    store.set('marketplace/l1', { id: 'l1', ownerId: 'vendor1', status: 'draft', paid: false, title: 'Photos' });
    store.set('orders/lst-abc', {
      reference: 'lst-abc', type: 'listing', status: 'pending', eventId: '', listingId: 'l1', qty: 1,
      buyerName: 'Kofi Lens', buyerEmail: 'kofi@example.com', buyerPhone: '', userId: 'vendor1',
      unitPrice: 50, subtotal: 50, fee: 0, total: 50, currency: 'GHS', createdAt: 1,
    });
    verifyPaystackPayment.mockResolvedValue({ ...paid(5000), reference: 'lst-abc' });

    const result = await finalizeOrder('lst-abc');
    expect(result).toEqual({ type: 'listing', listingId: 'l1' });
    const listing = store.get('marketplace/l1')!;
    expect(listing).toMatchObject({ paid: true, status: 'pending_review', paymentReference: 'lst-abc' });

    await finalizeOrder('lst-abc');
    expect(verifyPaystackPayment).toHaveBeenCalledTimes(1);
  });

  it('flags a listing fee for refund if the listing was deleted before payment completed', async () => {
    seed();
    store.set('orders/lst-gone', {
      reference: 'lst-gone', type: 'listing', status: 'pending', eventId: '', listingId: 'missing', qty: 1,
      buyerName: '', buyerEmail: 'kofi@example.com', buyerPhone: '', userId: 'vendor1',
      unitPrice: 50, subtotal: 50, fee: 0, total: 50, currency: 'GHS', createdAt: 1,
    });
    verifyPaystackPayment.mockResolvedValue({ ...paid(5000), reference: 'lst-gone' });
    await expect(finalizeOrder('lst-gone')).rejects.toMatchObject({ status: 409 });
    expect(store.get('orders/lst-gone')!.status).toBe('needs_refund');
  });
});
