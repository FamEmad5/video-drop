import path from 'node:path';

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

export function asyncHandler(fn) {
  return function asyncRoute(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/**
 * Parse a single-range Range header.
 * Returns { type: 'full' } when the whole file should be sent,
 * { type: 'partial', start, end } (inclusive) or { type: 'invalid' } for a
 * syntactically valid but unsatisfiable range. Multi-range and unknown units
 * are ignored, which the spec allows: the full representation is sent.
 */
export function parseRangeHeader(header, size) {
  if (!header) return { type: 'full' };
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!match) return { type: 'full' };
  if (size <= 0) return { type: 'invalid' };

  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return { type: 'full' };

  if (rawStart === '') {
    const suffixLength = Number(rawEnd);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return { type: 'invalid' };
    return { type: 'partial', start: Math.max(size - suffixLength, 0), end: size - 1 };
  }

  const start = Number(rawStart);
  let end = rawEnd === '' ? size - 1 : Number(rawEnd);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return { type: 'invalid' };
  if (start > end || start >= size) return { type: 'invalid' };
  if (end >= size) end = size - 1;
  return { type: 'partial', start, end };
}

/** True when a request continues an in-flight download rather than starting one. */
export function isDownloadStart(header) {
  if (!header) return true;
  const match = /^bytes=(\d*)-/.exec(String(header).trim());
  if (!match) return true;
  return match[1] === '' || Number(match[1]) === 0;
}

/**
 * RFC 6266 / 5987 Content-Disposition with an ASCII fallback plus the UTF-8
 * filename, so non-Latin names survive the download intact.
 */
export function contentDisposition(filename) {
  const base = path.basename(String(filename || '').replace(/\\/g, '/'))
    .replace(/[\r\n"]/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();
  const safe = base === '' || base === '.' || base === '..' ? 'video' : base;
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_').replace(/\\/g, '_');
  const encoded = encodeURIComponent(safe).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
