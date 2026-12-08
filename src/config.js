import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULTS = {
  port: 3000,
  host: '0.0.0.0',
  maxUploadBytes: 16 * 1024 * 1024 * 1024,
  sessionTtlMs: 8 * 60 * 60 * 1000,
  unlockTtlMs: 30 * 60 * 1000,
  downloadSessionTtlMs: 2 * 60 * 60 * 1000,
  trustProxy: false,
  cookieSecure: false,
  logRequests: true,
  rateLimits: {
    resolve: { windowMs: 60_000, max: 120 },
    unlock: { windowMs: 10 * 60_000, max: 10 },
    login: { windowMs: 10 * 60_000, max: 10 },
  },
};

/**
 * Build a complete config object. Tests call this directly; the server calls it
 * through loadConfig(), which reads the environment first.
 */
export function buildConfig(overrides = {}) {
  const config = {
    ...DEFAULTS,
    ...overrides,
    rateLimits: { ...DEFAULTS.rateLimits, ...(overrides.rateLimits ?? {}) },
  };
  config.dataDir = path.resolve(config.dataDir ?? './data');
  config.tmpDir = path.join(config.dataDir, 'tmp');
  config.baseUrl = (config.baseUrl ?? `http://localhost:${config.port}`).replace(/\/+$/, '');
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.tmpDir, { recursive: true });
  return config;
}

export function parseBytes(input) {
  const match = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb|tb)?$/i.exec(String(input).trim());
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = (match[2] ?? 'b').toLowerCase();
  const multiplier = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 }[unit];
  const bytes = Math.floor(amount * multiplier);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : null;
}

export function loadConfig(env = process.env) {
  const dataDir = path.resolve(env.DATA_DIR || './data');
  fs.mkdirSync(dataDir, { recursive: true });

  let appSecret = (env.APP_SECRET || '').trim();
  const generatedSecret = appSecret === '';
  if (!appSecret) appSecret = readOrCreateSecret(dataDir);

  const generatedAdminPassword = !env.ADMIN_PASSWORD;
  const adminPassword = env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');

  let maxUploadBytes = DEFAULTS.maxUploadBytes;
  if (env.MAX_UPLOAD_BYTES) {
    const parsed = parseBytes(env.MAX_UPLOAD_BYTES);
    if (!parsed) throw new Error(`MAX_UPLOAD_BYTES is not a valid size: ${env.MAX_UPLOAD_BYTES}`);
    maxUploadBytes = parsed;
  }

  const config = buildConfig({
    port: env.PORT ? Number(env.PORT) : DEFAULTS.port,
    host: env.HOST || DEFAULTS.host,
    baseUrl: env.BASE_URL || undefined,
    dataDir,
    appSecret,
    adminPassword,
    maxUploadBytes,
    trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true',
    cookieSecure: env.COOKIE_SECURE === '1' || env.COOKIE_SECURE === 'true',
  });
  config.generatedAdminPassword = generatedAdminPassword;
  config.generatedSecret = generatedSecret;
  return config;
}

function readOrCreateSecret(dataDir) {
  const file = path.join(dataDir, 'secret.key');
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, `${secret}\n`, { mode: 0o600 });
  return secret;
}
