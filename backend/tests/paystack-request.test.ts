import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('firebase-admin/auth', () => ({ getAuth: jest.fn() }));
jest.mock('firebase-admin/firestore', () => ({ getFirestore: jest.fn() }));

import { paystackRequest, backoffDelay } from '../src/modules/paystack';

const realFetch = global.fetch;
const response = (status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ status: status < 400 }), { status, headers });

describe('backoffDelay', () => {
  it('uses full jitter within an exponential cap', () => {
    expect(backoffDelay(0, null, () => 0.999)).toBeLessThan(300);
    expect(backoffDelay(3, null, () => 0.999)).toBeLessThan(2400);
    expect(backoffDelay(10, null, () => 0.999)).toBeLessThanOrEqual(3000);
    expect(backoffDelay(5, null, () => 0)).toBe(0);
  });
  it('honours Retry-After (capped)', () => {
    expect(backoffDelay(0, '2')).toBe(2000);
    expect(backoffDelay(0, '60')).toBe(3000);
  });
});

describe('paystackRequest', () => {
  const fetchMock = jest.fn<typeof fetch>();
  beforeEach(() => {
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_dummy';
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.spyOn(Math, 'random').mockReturnValue(0); // no real waiting between retries
  });
  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  it('retries transient 5xx responses for idempotent calls, then succeeds', async () => {
    fetchMock.mockResolvedValueOnce(response(503)).mockResolvedValueOnce(response(200));
    const res = await paystackRequest('/transaction/verify/x', { method: 'GET' }, 2);
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries network failures and gives up with a 503', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(paystackRequest('/transaction/verify/x', { method: 'GET' }, 2)).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('never retries when retries = 0 (charges)', async () => {
    fetchMock.mockResolvedValue(response(502));
    await expect(paystackRequest('/charge', { method: 'POST' }, 0)).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry client errors', async () => {
    fetchMock.mockResolvedValue(response(400));
    const res = await paystackRequest('/transaction/verify/x', { method: 'GET' }, 2);
    expect(res.status).toBe(400);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends a timeout signal with every request', async () => {
    fetchMock.mockResolvedValue(response(200));
    await paystackRequest('/transaction/verify/x', { method: 'GET' });
    expect(fetchMock.mock.calls[0][1]?.signal).toBeDefined();
  });
});
