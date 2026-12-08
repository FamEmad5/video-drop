export function createVideoStore(db) {
  const statements = {
    insert: db.prepare(`
      INSERT INTO videos (id, original_name, mime_type, size_bytes, sha256, storage_key, created_at)
      VALUES (@id, @original_name, @mime_type, @size_bytes, @sha256, @storage_key, @created_at)
    `),
    byId: db.prepare('SELECT * FROM videos WHERE id = ?'),
    list: db.prepare(`
      SELECT v.*,
        (SELECT COUNT(*) FROM links l WHERE l.video_id = v.id AND l.revoked_at IS NULL) AS active_links
      FROM videos v
      ORDER BY v.created_at DESC, v.rowid DESC
    `),
    remove: db.prepare('DELETE FROM videos WHERE id = ?'),
  };

  return {
    create(video) {
      statements.insert.run(video);
      return statements.byId.get(video.id);
    },
    byId(id) {
      return statements.byId.get(String(id));
    },
    list() {
      return statements.list.all();
    },
    remove(id) {
      return statements.remove.run(String(id)).changes > 0;
    },
  };
}
