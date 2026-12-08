const CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

export function securityHeaders() {
  return function securityHeadersMiddleware(req, res, next) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', CSP);
    next();
  };
}

/**
 * Cookie-authenticated admin forms are SameSite=Strict already; this blocks a
 * cross-site POST that still manages to carry the cookie.
 */
export function originCheck() {
  return function originCheckMiddleware(req, res, next) {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    const origin = req.headers.origin;
    if (!origin) return next();
    let host;
    try {
      host = new URL(origin).host;
    } catch {
      return res.status(403).type('text').send('Cross-origin request blocked.');
    }
    if (host !== req.headers.host) {
      return res.status(403).type('text').send('Cross-origin request blocked.');
    }
    return next();
  };
}

export function requestLogger(config) {
  return function requestLoggerMiddleware(req, res, next) {
    if (config.logRequests === false) return next();
    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
      const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      console.log(`${req.method} ${redactUrl(req.originalUrl)} ${res.statusCode} ${elapsedMs.toFixed(1)}ms`);
    });
    next();
  };
}

/**
 * Logs never contain a full download token or a query string, so a pasted log
 * cannot be used to fetch someone's file.
 */
export function redactUrl(url) {
  const pathOnly = String(url ?? '').split('?')[0];
  return pathOnly.replace(/(\/d\/)([A-Za-z0-9_-]{4,64})/g, (_match, prefix, token) => `${prefix}${token.slice(0, 4)}...`);
}
