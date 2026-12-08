import express from 'express';
import { rateLimit } from '../middleware/rateLimit.js';
import { TOKEN_PATTERN, evaluateLink } from '../services/links.js';
import { verifyPassword } from '../services/passwords.js';
import { signValue, verifyValue } from '../services/tokens.js';
import { readCookie, serializeCookie } from '../utils/cookies.js';
import { contentDisposition, isDownloadStart, parseRangeHeader } from '../utils/http.js';
import { linkInfoPage, messagePage, passwordPage } from '../views/pages.js';

const STATE_RESPONSE = {
  not_found: { status: 404, title: 'Link not found', message: 'This download link does not exist.' },
  revoked: { status: 410, title: 'Link revoked', message: 'The sender has turned this link off.' },
  expired: { status: 410, title: 'Link expired', message: 'This download link is past its expiry date.' },
  exhausted: { status: 410, title: 'Download limit reached', message: 'This link has used up its allowed downloads.' },
};

function unlockCookieName(linkId) {
  return `dl_${linkId.replace(/-/g, '')}`;
}

function unlockScope(linkId) {
  return `unlock|${linkId}`;
}

/**
 * A download session lets an interrupted transfer resume (a Range that starts
 * past byte 0) without spending a second credit. It is signed, bound to one
 * link and short lived, so the download cap still means something.
 */
function sessionCookieName(linkId) {
  return `dls_${linkId.replace(/-/g, '')}`;
}

function sessionScope(linkId) {
  return `download|${linkId}`;
}

function hasDownloadSession(req, link, config) {
  const raw = readCookie(req, sessionCookieName(link.id));
  return verifyValue(config.appSecret, sessionScope(link.id), raw) === link.id;
}

function grantDownloadSession(res, link, config, token) {
  const value = signValue(config.appSecret, sessionScope(link.id), link.id, config.downloadSessionTtlMs);
  res.setHeader('Set-Cookie', serializeCookie(sessionCookieName(link.id), value, {
    maxAgeMs: config.downloadSessionTtlMs,
    path: `/d/${token}`,
    secure: config.cookieSecure,
  }));
}

function hasUnlock(req, link, config) {
  if (!link.password_hash) return true;
  const raw = readCookie(req, unlockCookieName(link.id));
  return verifyValue(config.appSecret, unlockScope(link.id), raw) === link.id;
}

function sendState(res, state) {
  const response = STATE_RESPONSE[state] ?? STATE_RESPONSE.not_found;
  return res.status(response.status).type('html').send(messagePage({
    title: response.title,
    message: response.message,
  }));
}

function streamVideo(req, res, video, storage, range) {
  const size = video.size_bytes;
  res.setHeader('Content-Type', video.mime_type);
  res.setHeader('Content-Disposition', contentDisposition(video.original_name));
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Integrity: the hash of the exact bytes stored at upload time.
  res.setHeader('X-Content-SHA256', video.sha256);
  res.setHeader('X-Content-Length', String(size));

  if (range.type === 'invalid') {
    res.status(416);
    res.setHeader('Content-Range', `bytes */${size}`);
    return res.end();
  }

  const partial = range.type === 'partial';
  if (partial) {
    res.status(206);
    res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
    res.setHeader('Content-Length', String(range.end - range.start + 1));
  } else {
    res.setHeader('Content-Length', String(size));
  }

  if (req.method === 'HEAD') return res.end();

  const stream = partial
    ? storage.createReadStream(video.storage_key, { start: range.start, end: range.end })
    : storage.createReadStream(video.storage_key);

  stream.on('error', (err) => {
    console.error(`Read failed for video ${video.id}:`, err?.message || err);
    if (!res.headersSent) {
      res.status(500).type('text').send('The stored file could not be read.');
      return;
    }
    res.destroy();
  });
  res.on('close', () => stream.destroy());
  stream.pipe(res);
  return undefined;
}

const HARD_STATES = new Set(['not_found', 'revoked', 'expired']);

function resolveLink(ctx, req) {
  const token = String(req.params.token ?? '');
  if (!TOKEN_PATTERN.test(token)) return { token, link: null, video: null, state: 'not_found' };
  const link = ctx.links.findByToken(token);
  const { state } = evaluateLink(link, new Date());
  if (HARD_STATES.has(state)) return { token, link, video: null, state };
  const video = ctx.videos.byId(link.video_id);
  if (!video) return { token, link, video: null, state: 'not_found' };
  // 'active', or 'exhausted', which a resuming transfer may still pass.
  return { token, link, video, state };
}

export function downloadRouter(ctx) {
  const router = express.Router();
  const { config } = ctx;
  const resolveLimiter = rateLimit({
    ...config.rateLimits.resolve,
    key: (req) => `resolve:${req.ip}`,
  });
  const unlockLimiter = rateLimit({
    ...config.rateLimits.unlock,
    key: (req) => `unlock:${req.ip}:${req.params.token}`,
    message: 'Too many password attempts. Wait a few minutes and try again.',
  });

  router.get('/d/:token', resolveLimiter, (req, res) => {
    const { link, video, state } = resolveLink(ctx, req);
    if (HARD_STATES.has(state)) return sendState(res, state);
    if (!hasUnlock(req, link, config)) {
      return res.status(200).type('html').send(passwordPage({ token: req.params.token, video }));
    }

    const range = parseRangeHeader(req.headers.range, video.size_bytes);
    const continuation = range.type === 'partial'
      && range.start > 0
      && hasDownloadSession(req, link, config);
    if (!continuation && state !== 'active') return sendState(res, 'exhausted');

    const countsAsDownload = req.method === 'GET'
      && !continuation
      && range.type !== 'invalid'
      && isDownloadStart(req.headers.range);
    if (countsAsDownload) {
      if (!ctx.links.claim(link.id)) return sendState(res, 'exhausted');
      grantDownloadSession(res, link, config, req.params.token);
    }
    return streamVideo(req, res, video, ctx.storage, range);
  });

  router.post('/d/:token/unlock', unlockLimiter, (req, res) => {
    const { link, video, state } = resolveLink(ctx, req);
    if (state !== 'active') return sendState(res, state);
    if (!link.password_hash) return res.redirect(303, `/d/${req.params.token}`);

    const submitted = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!verifyPassword(submitted, { hash: link.password_hash, salt: link.password_salt })) {
      return res.status(401).type('html').send(passwordPage({
        token: req.params.token,
        video,
        error: 'Wrong password.',
      }));
    }

    const value = signValue(config.appSecret, unlockScope(link.id), link.id, config.unlockTtlMs);
    res.setHeader('Set-Cookie', serializeCookie(unlockCookieName(link.id), value, {
      maxAgeMs: config.unlockTtlMs,
      path: `/d/${req.params.token}`,
      secure: config.cookieSecure,
    }));
    return res.redirect(303, `/d/${req.params.token}`);
  });

  router.get('/d/:token/info', resolveLimiter, (req, res) => {
    const { link, video, state } = resolveLink(ctx, req);
    if (state !== 'active') return sendState(res, state);
    if (!hasUnlock(req, link, config)) {
      return res.status(200).type('html').send(passwordPage({ token: req.params.token, video }));
    }
    return res.type('html').send(linkInfoPage({
      token: req.params.token,
      link,
      video,
      baseUrl: config.baseUrl,
    }));
  });

  router.get('/d/:token/sha256', resolveLimiter, (req, res) => {
    const { link, video, state } = resolveLink(ctx, req);
    if (state !== 'active') return sendState(res, state);
    if (!hasUnlock(req, link, config)) return sendState(res, 'not_found');
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({
      filename: video.original_name,
      size_bytes: video.size_bytes,
      mime_type: video.mime_type,
      sha256: video.sha256,
      download_url: `${config.baseUrl}/d/${req.params.token}`,
    });
  });

  return router;
}
