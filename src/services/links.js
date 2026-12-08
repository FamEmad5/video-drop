import crypto from 'node:crypto';
import { hashPassword } from './passwords.js';

/** 32 random bytes, base64url encoded: 43 characters, no punctuation. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;

export const LINK_STATE = {
  ACTIVE: 'active',
  REVOKED: 'revoked',
  EXPIRED: 'expired',
  EXHAUSTED: 'exhausted',
  NOT_FOUND: 'not_found',
};

/** Pure decision about whether a link may serve a download right now. */
export function evaluateLink(link, now = new Date()) {
  if (!link) return { ok: false, state: LINK_STATE.NOT_FOUND };
  if (link.revoked_at) return { ok: false, state: LINK_STATE.REVOKED };
  if (link.expires_at && Date.parse(link.expires_at) <= now.getTime()) {
    return { ok: false, state: LINK_STATE.EXPIRED };
  }
  if (link.max_downloads !== null && link.max_downloads !== undefined
    && link.download_count >= link.max_downloads) {
    return { ok: false, state: LINK_STATE.EXHAUSTED };
  }
  return { ok: true, state: LINK_STATE.ACTIVE };
}

export function createLinkStore(db) {
  const statements = {
    insert: db.prepare(`
      INSERT INTO links (id, video_id, token, label, password_hash, password_salt,
                         expires_at, max_downloads, created_at)
      VALUES (@id, @video_id, @token, @label, @password_hash, @password_salt,
              @expires_at, @max_downloads, @created_at)
    `),
    byId: db.prepare('SELECT * FROM links WHERE id = ?'),
    byToken: db.prepare('SELECT * FROM links WHERE token = ?'),
    list: db.prepare(`
      SELECT l.*, v.original_name, v.size_bytes, v.sha256
      FROM links l
      JOIN videos v ON v.id = l.video_id
      ORDER BY l.created_at DESC, l.rowid DESC
    `),
    revoke: db.prepare('UPDATE links SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL'),
    claim: db.prepare(`
      UPDATE links
      SET download_count = download_count + 1, last_download_at = @now
      WHERE id = @id
        AND revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at > @now)
        AND (max_downloads IS NULL OR download_count < max_downloads)
    `),
  };

  return {
    create({ videoId, label = '', password = null, expiresAt = null, maxDownloads = null }) {
      const id = crypto.randomUUID();
      const token = crypto.randomBytes(32).toString('base64url');
      const secret = password ? hashPassword(password) : { hash: null, salt: null };
      statements.insert.run({
        id,
        video_id: videoId,
        token,
        label,
        password_hash: secret.hash,
        password_salt: secret.salt,
        expires_at: expiresAt,
        max_downloads: maxDownloads,
        created_at: new Date().toISOString(),
      });
      return statements.byId.get(id);
    },
    byId(id) {
      return statements.byId.get(String(id));
    },
    findByToken(token) {
      return statements.byToken.get(String(token));
    },
    list() {
      return statements.list.all();
    },
    revoke(id, now = new Date()) {
      return statements.revoke.run(now.toISOString(), String(id)).changes > 0;
    },
    /**
     * Atomically count a download and enforce the cap in the same statement, so
     * two simultaneous requests can never both slip past max_downloads.
     */
    claim(id, now = new Date()) {
      return statements.claim.run({ id: String(id), now: now.toISOString() }).changes > 0;
    },
  };
}
