import { describe, it, expect } from '@jest/globals';

import { ghanaMomoProvider } from '../src/modules/paystack';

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
