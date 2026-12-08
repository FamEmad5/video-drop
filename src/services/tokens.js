import crypto from 'node:crypto';

export function hmac(secret, payload) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

export function safeEqualStrings(a, b) {
  const left = Buffer.from(String(a ?? ''));
  const right = Buffer.from(String(b ?? ''));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/**
 * Signed, expiring value of the form `subject.expiresAt.signature`.
 * Used for both the admin session cookie and the per-link password cookie.
 */
export function signValue(secret, scope, subject, ttlMs, now = Date.now()) {
  const expiresAt = now + ttlMs;
  const signature = hmac(secret, `${scope}|${subject}|${expiresAt}`);
  return `${subject}.${expiresAt}.${signature}`;
}

/** Returns the subject when the value is authentic and unexpired, else null. */
export function verifyValue(secret, scope, value, now = Date.now()) {
  if (typeof value !== 'string') return null;
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  const [subject, rawExpiresAt, signature] = parts;
  if (!safeEqualStrings(signature, hmac(secret, `${scope}|${subject}|${rawExpiresAt}`))) return null;
  const expiresAt = Number(rawExpiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return null;
  return subject;
}

export function newToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}
