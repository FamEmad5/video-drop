import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { rateLimit } from '../middleware/rateLimit.js';
import {
  checkAdminPassword,
  clearedSessionCookie,
  isValidSession,
  requireAdmin,
  sessionCookie,
} from '../middleware/adminAuth.js';
import { asyncHandler } from '../utils/http.js';
import { formatBytes } from '../utils/format.js';
import { hashFile } from '../utils/hash.js';
import { dashboardPage, loginPage } from '../views/pages.js';

const MIME_BY_EXTENSION = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/x-m4v',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg',
  '.ts': 'video/mp2t',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.zip': 'application/zip',
};

/** Keeps only a plain file name: no directories, no control characters. */
export function sanitizeFilename(name) {
  const base = path.basename(String(name ?? '').replace(/\\/g, '/'))
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/^\.+/, '')
    .trim();
  return (base === '' ? 'video' : base).slice(0, 200);
}

export function detectMimeType(filename, provided) {
  const byExtension = MIME_BY_EXTENSION[path.extname(filename).toLowerCase()];
  if (byExtension) return byExtension;
  if (typeof provided === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(provided)) return provided;
  return 'application/octet-stream';
}

async function saveUpload(ctx, file) {
  const originalName = sanitizeFilename(file.originalname);
  const [sha256, stats] = await Promise.all([hashFile(file.path), fsp.stat(file.path)]);
  const id = crypto.randomUUID();
  const extension = path.extname(originalName).toLowerCase().slice(0, 12);
  const storageKey = `${id}/${crypto.randomBytes(12).toString('hex')}${extension}`;
  await ctx.storage.put(file.path, storageKey);
  return ctx.videos.create({
    id,
    original_name: originalName,
    mime_type: detectMimeType(originalName, file.mimetype),
    size_bytes: stats.size,
    sha256,
    storage_key: storageKey,
    created_at: new Date().toISOString(),
  });
}

function redirectWith(res, kind, message) {
  return res.redirect(303, `/admin?${kind}=${encodeURIComponent(message)}`);
}

function readFlash(req) {
  if (typeof req.query.ok === 'string') return { kind: 'ok', message: req.query.ok };
  if (typeof req.query.error === 'string') return { kind: 'error', message: req.query.error };
  return null;
}

export function adminRouter(ctx) {
  const router = express.Router();
  const { config } = ctx;
  const loginLimiter = rateLimit({
    ...config.rateLimits.login,
    key: (req) => `login:${req.ip}`,
    message: 'Too many sign-in attempts. Wait a few minutes and try again.',
  });
  const upload = multer({
    storage: multer.diskStorage({
      destination: config.tmpDir,
      filename: (req, file, callback) => callback(null, `${crypto.randomUUID()}.part`),
    }),
    limits: { fileSize: config.maxUploadBytes, files: 1 },
  });

  router.get('/login', (req, res) => {
    if (isValidSession(req, config)) return res.redirect(303, '/admin');
    return res.type('html').send(loginPage());
  });

  router.post('/login', loginLimiter, (req, res) => {
    if (!checkAdminPassword(config, req.body?.password)) {
      return res.status(401).type('html').send(loginPage({ error: 'Wrong password.' }));
    }
    res.setHeader('Set-Cookie', sessionCookie(config));
    return res.redirect(303, '/admin');
  });

  router.use(requireAdmin(config));

  router.post('/logout', (req, res) => {
    res.setHeader('Set-Cookie', clearedSessionCookie(config));
    return res.redirect(303, '/admin/login');
  });

  router.get('/', (req, res) => {
    res.type('html').send(dashboardPage({
      videos: ctx.videos.list(),
      links: ctx.links.list(),
      baseUrl: config.baseUrl,
      flash: readFlash(req),
    }));
  });

  router.post('/videos', upload.single('file'), asyncHandler(async (req, res) => {
    if (!req.file) return redirectWith(res, 'error', 'Choose a file to upload.');
    let video;
    try {
      video = await saveUpload(ctx, req.file);
    } catch (err) {
      await fsp.unlink(req.file.path).catch(() => {});
      throw err;
    }
    return redirectWith(
      res,
      'ok',
      `Uploaded ${video.original_name} (${formatBytes(video.size_bytes)}), sha256 ${video.sha256.slice(0, 12)}...`,
    );
  }));

  router.post('/videos/:id/delete', asyncHandler(async (req, res) => {
    const video = ctx.videos.byId(req.params.id);
    if (!video) return redirectWith(res, 'error', 'That file no longer exists.');
    await ctx.storage.remove(video.storage_key);
    ctx.videos.remove(video.id);
    return redirectWith(res, 'ok', `Deleted ${video.original_name} and its links.`);
  }));

  router.post('/links', (req, res) => {
    const body = req.body ?? {};
    const video = ctx.videos.byId(String(body.video_id ?? ''));
    if (!video) return redirectWith(res, 'error', 'Pick a file for the link.');

    const label = String(body.label ?? '').trim().slice(0, 120);

    const password = typeof body.password === 'string' && body.password !== '' ? body.password : null;
    if (password !== null && password.length < 6) {
      return redirectWith(res, 'error', 'A link password needs at least 6 characters.');
    }

    let expiresAt = null;
    const rawExpiry = String(body.expires_at ?? '').trim();
    if (rawExpiry !== '') {
      const parsed = new Date(rawExpiry);
      if (Number.isNaN(parsed.getTime())) return redirectWith(res, 'error', 'That expiry date is not valid.');
      if (parsed.getTime() <= Date.now()) return redirectWith(res, 'error', 'The expiry date must be in the future.');
      expiresAt = parsed.toISOString();
    }

    let maxDownloads = null;
    const rawMax = String(body.max_downloads ?? '').trim();
    if (rawMax !== '') {
      const parsed = Number(rawMax);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1_000_000) {
        return redirectWith(res, 'error', 'Max downloads must be a whole number, 1 or more.');
      }
      maxDownloads = parsed;
    }

    ctx.links.create({ videoId: video.id, label, password, expiresAt, maxDownloads });
    return redirectWith(res, 'ok', `Link created for ${video.original_name}. It is at the top of the list.`);
  });

  router.post('/links/:id/revoke', (req, res) => {
    const revoked = ctx.links.revoke(req.params.id);
    return revoked
      ? redirectWith(res, 'ok', 'Link revoked. It stops working immediately.')
      : redirectWith(res, 'error', 'That link was already revoked or does not exist.');
  });

  return router;
}
