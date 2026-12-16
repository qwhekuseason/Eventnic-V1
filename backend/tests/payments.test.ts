import { describe, it, expect, jest } from '@jest/globals';

jest.mock('firebase-admin/auth', () => ({ getAuth: jest.fn() }));
jest.mock('firebase-admin/firestore', () => ({ getFirestore: jest.fn() }));

import { ghanaMomoProvider, assertPaymentCovers, VerifiedPayment } from '../src/modules/paystack';

const payment = (overrides: Partial<VerifiedPayment> = {}): VerifiedPayment => ({
  reference: 'ref-1',
  amount: 2400, // GH₵ 24.00 in pesewas
  currency: 'GHS',
  email: 'buyer@example.com',
  metadata: { event_id: 'evt1' },
  ...overrides,
});

describe('assertPaymentCovers', () => {
  it('accepts a payment that covers the subtotal', () => {
    expect(() => assertPaymentCovers(payment(), 'evt1', 20)).not.toThrow();
  });

  it('rejects an underpayment', () => {
    expect(() => assertPaymentCovers(payment({ amount: 1999 }), 'evt1', 20)).toThrow('less than the order total');
  });

  it('rejects a payment made for a different event', () => {
    expect(() => assertPaymentCovers(payment(), 'evt2', 20)).toThrow('does not belong to this event');
  });

  it('rejects a non-cedi payment', () => {
    expect(() => assertPaymentCovers(payment({ currency: 'NGN' }), 'evt1', 20)).toThrow('currency');
  });
});

describe('ghanaMomoProvider', () => {
  it.each([
    ['+233244123456', 'mtn', '0244123456'],
    ['0551234567', 'mtn', '0551234567'],
    ['233201234567', 'vod', '0201234567'],
    ['0271234567', 'atl', '0271234567'],
  ])('maps %s to %s', (phone, provider, local) => {
    expect(ghanaMomoProvider(phone)).toEqual({ provider, local });
  });

  it('returns null for unknown prefixes and malformed numbers', () => {
    expect(ghanaMomoProvider('0301234567')).toBeNull();
    expect(ghanaMomoProvider('12345')).toBeNull();
  });
});
