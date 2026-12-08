/**
 * Small fixed-window limiter held in process memory. One instance per bucket,
 * so link resolution, password attempts and admin logins are counted apart.
 */
export function rateLimit({ windowMs, max, key, message = 'Too many requests. Try again shortly.' }) {
  const buckets = new Map();

  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [id, entry] of buckets) {
      if (entry.resetAt <= now) buckets.delete(id);
    }
  }, Math.min(windowMs, 60_000));
  sweeper.unref?.();

  return function rateLimitMiddleware(req, res, next) {
    const id = key ? key(req) : req.ip;
    const now = Date.now();
    let entry = buckets.get(id);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(id, entry);
    }
    entry.count += 1;
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - entry.count)));
    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).type('text').send(message);
    }
    return next();
  };
}
