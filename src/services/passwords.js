import crypto from 'node:crypto';

const KEY_LENGTH = 64;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** scrypt with a per-link random salt. Only the hash and salt are stored. */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('base64url');
  const hash = crypto
    .scryptSync(password.normalize('NFKC'), salt, KEY_LENGTH, SCRYPT_OPTIONS)
    .toString('base64url');
  return { hash, salt };
}

export function verifyPassword(password, stored) {
  if (!stored?.hash || !stored?.salt) return false;
  const expected = Buffer.from(stored.hash, 'base64url');
  const candidate = crypto.scryptSync(
    String(password ?? '').normalize('NFKC'),
    stored.salt,
    expected.length,
    SCRYPT_OPTIONS,
  );
  return expected.length === candidate.length && crypto.timingSafeEqual(candidate, expected);
}
