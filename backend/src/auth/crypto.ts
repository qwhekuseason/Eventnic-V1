/**
 * Small, dependency-free crypto helpers for sign-in: random tokens, keyed hashes, sealed
 * (encrypted) values, signed short-lived cookies, and RFC 6238 TOTP.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from 'crypto';

/** 32 random bytes, URL-safe. Used for session tokens and email links. */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

/** 6-digit numeric code for SMS. */
export const randomDigits = (length = 6) => Array.from({ length }, () => randomInt(0, 10)).join('');

/** Session tokens are high-entropy, so a plain SHA-256 is enough to make a stolen table useless. */
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Derives an independent key per purpose from AUTH_SECRET, so one leak doesn't expose the others. */
const subkey = (secret: string, purpose: string) =>
  Buffer.from(hkdfSync('sha256', secret, 'eventnic-auth', purpose, 32));

/**
 * Keyed hash for one-time codes. A 6-digit code has only a million values, so an unkeyed hash
 * could be reversed instantly from a database dump; with the key it cannot.
 */
export const codeHash = (secret: string, purpose: string, target: string, code: string) =>
  createHmac('sha256', subkey(secret, 'codes')).update(`${purpose}\n${target}\n${code}`).digest('hex');

/** AES-256-GCM. Output: base64url(iv | tag | ciphertext). */
export const seal = (secret: string, plaintext: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', subkey(secret, 'seal'), iv);
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
};

export const unseal = (secret: string, sealed: string) => {
  const raw = Buffer.from(sealed, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', subkey(secret, 'seal'), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
};

/** Signed, expiring JSON payload for short-lived cookies (the Google sign-in state). */
export const signPayload = (secret: string, payload: object, ttlSeconds: number) => {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds })).toString('base64url');
  const mac = createHmac('sha256', subkey(secret, 'cookie')).update(body).digest('base64url');
  return `${body}.${mac}`;
};

export const verifyPayload = <T>(secret: string, value: string | undefined): T | null => {
  if (!value) return null;
  const [body, mac] = value.split('.');
  if (!body || !mac) return null;
  const expected = createHmac('sha256', subkey(secret, 'cookie')).update(body).digest('base64url');
  if (!safeEqual(mac, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T & { exp: number };
    return data.exp > Math.floor(Date.now() / 1000) ? data : null;
  } catch {
    return null;
  }
};

// ---------------------------------------------------------------------------
// TOTP (RFC 6238, SHA-1, 6 digits, 30 s) — what Google Authenticator and Authy use.
// ---------------------------------------------------------------------------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const base32Encode = (buf: Buffer) => {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
};

export const base32Decode = (input: string) => {
  const clean = input.replace(/=+$/, '').replace(/\s+/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx === -1) throw new Error('Invalid base32');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
};

export const newTotpSecret = () => base32Encode(randomBytes(20));

/** HOTP value for a counter (RFC 4226). */
export const hotp = (secret: Buffer, counter: number, digits = 6) => {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', secret).update(msg).digest();
  const offset = mac[mac.length - 1] & 0xf;
  const bin = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
};

export const totpAt = (base32Secret: string, timeMs: number, step = 30) =>
  hotp(base32Decode(base32Secret), Math.floor(timeMs / 1000 / step));

/**
 * Accepts the current code or one step either side (clock drift). Returns the matched time
 * step so callers can reject a code that was already used.
 */
export const verifyTotp = (base32Secret: string, code: string, nowMs = Date.now()): number | null => {
  if (!/^\d{6}$/.test(code)) return null;
  const key = base32Decode(base32Secret);
  const current = Math.floor(nowMs / 1000 / 30);
  for (const step of [current, current - 1, current + 1]) {
    if (safeEqual(hotp(key, step), code)) return step;
  }
  return null;
};

export const otpauthUri = (base32Secret: string, account: string, issuer = 'Eventnic') =>
  `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${base32Secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
