const CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

const randomString = (length = 8): string => {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => CHARSET[byte % CHARSET.length]).join('');
};

/** Random id for client-side keys (draft tiers, categories, anonymous voter ids). */
export const secureId = (): string =>
  typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : randomString(16);
