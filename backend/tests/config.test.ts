import { describe, it, expect, jest, afterEach } from '@jest/globals';

const original = { ...process.env };
afterEach(() => {
  process.env = { ...original };
  jest.resetModules();
});

const load = () => {
  let mod: typeof import('../src/config/index') | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('../src/config/index');
  });
  return mod!;
};

describe('config', () => {
  it('refuses to start in production without a Paystack key', () => {
    process.env.NODE_ENV = 'production';
    process.env.PAYSTACK_SECRET_KEY = ''; // empty, so dotenv can't refill it from a local .env
    expect(load).toThrow(/PAYSTACK_SECRET_KEY/);
  });

  it('rejects a malformed PORT', () => {
    process.env.PORT = 'eighty';
    expect(load).toThrow(/PORT/);
  });

  it('reads CORS_ORIGIN as a comma-separated list', () => {
    process.env.CORS_ORIGIN = 'https://a.example, https://b.example';
    const { config, isAllowedOrigin } = load();
    expect(config.corsOrigins).toEqual(['https://a.example', 'https://b.example']);
    expect(isAllowedOrigin('https://b.example')).toBe(true);
    expect(isAllowedOrigin('https://c.example')).toBe(false);
  });
});
