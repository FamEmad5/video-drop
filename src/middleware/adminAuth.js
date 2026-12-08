import { hmac, safeEqualStrings, verifyValue } from '../services/tokens.js';
import { readCookie, serializeCookie } from '../utils/cookies.js';

export const SESSION_COOKIE = 'admin_session';
const SESSION_SCOPE = 'admin-session';
const SESSION_SUBJECT = 'admin';

export function createSessionValue(config, now = Date.now()) {
  const expiresAt = now + config.sessionTtlMs;
  const signature = hmac(config.appSecret, `${SESSION_SCOPE}|${SESSION_SUBJECT}|${expiresAt}`);
  return `${SESSION_SUBJECT}.${expiresAt}.${signature}`;
}

export function isValidSession(req, config) {
  return verifyValue(config.appSecret, SESSION_SCOPE, readCookie(req, SESSION_COOKIE)) === SESSION_SUBJECT;
}

export function requireAdmin(config) {
  return function requireAdminMiddleware(req, res, next) {
    if (!isValidSession(req, config)) return res.redirect(303, '/admin/login');
    return next();
  };
}

export function checkAdminPassword(config, candidate) {
  return safeEqualStrings(candidate ?? '', config.adminPassword);
}

export function sessionCookie(config) {
  return serializeCookie(SESSION_COOKIE, createSessionValue(config), {
    maxAgeMs: config.sessionTtlMs,
    secure: config.cookieSecure,
  });
}

export function clearedSessionCookie(config) {
  return serializeCookie(SESSION_COOKIE, '', { maxAgeMs: 0, secure: config.cookieSecure });
}
