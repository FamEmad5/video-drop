# video-drop

A small self-hosted site for handing out download links to your own video files.
You upload a file once, create a link for it, and send that link to whoever needs
the footage. The file is stored exactly as it arrived and served back byte for
byte: no transcoding, no re-muxing, no compression, no metadata rewriting.

Every link can carry its own rules: an expiry date, a password, a maximum number
of downloads, or all three. Each link has a live download counter, and you can
revoke it at any moment.

It is a single Node process plus SQLite and a folder on disk. No paid services,
no accounts, no signup page.

## What it does not do

It does not download videos from other platforms, and it never will. It only
serves files you uploaded through the admin area.

## Requirements

- Node.js 22 or newer (LTS is fine)
- About 2 minutes of setup

On Windows, `npm install` fetches a prebuilt SQLite binary. If it ever has to
compile instead, install the "Desktop development with C++" workload from
Visual Studio Build Tools first.

## Run it locally

```bash
npm install
npm start
```

Then open <http://localhost:3000/admin>.

The first run generates an admin password and prints it in the console:

```
video-drop listening on port 3000
Admin: http://localhost:3000/admin
Generated admin password for this run: 7fK2pQ9xR4tA
Set ADMIN_PASSWORD in .env to keep a stable one.
```

To keep a stable password, copy `.env.example` to `.env`, set `ADMIN_PASSWORD`,
and run `npm start` again (the start script loads `.env` when it exists).

`npm run dev` does the same with a restart on file changes.

## Using it

1. Upload a file in the admin area. The page shows its SHA-256 once stored.
2. Create a link: pick the file, optionally add a label, an expiry date, a
   password (6 characters or more) and a maximum number of downloads.
3. Copy the link from the Links table and send it.
4. Watch the counter, or hit **Revoke** to kill it immediately.

Expiry dates are typed in the server's local time zone and stored in UTC.

## How link rules work

| Rule | Behaviour |
| --- | --- |
| Expiry | The link stops working the moment the date passes and answers `410 Gone`. |
| Password | The link shows a password form instead of the file. A correct password sets a signed cookie scoped to that one link, valid for 30 minutes. Attempts are rate limited. |
| Max downloads | Enforced in the same SQL statement that increments the counter, so two simultaneous requests can never both slip past the cap. |
| Counter | Incremented when a download starts: a `GET` with no `Range` header, or a `Range` that begins at byte 0. |
| Resume | A `Range` that starts past byte 0 is a continuation. It is served without spending another credit while the signed download-session cookie (2 hours) is present. A range request with no session counts as a new download. |
| `HEAD` | Reports headers and spends nothing. |
| Revoke | Takes effect on the next request. Existing sessions cannot revive it. |

So a 4 GB download that drops at 90% can be resumed with `curl -C -` without
burning a second download, but someone who simply re-downloads the file from
scratch does spend one.

## Quality: the bytes you sent are the bytes they get

- The upload is written to disk as received, then moved into the store. Nothing
  reads it with a codec, so no frame is re-encoded and no container is rewritten.
- Downloads are `fs.createReadStream` piped to the response with an exact
  `Content-Length`. There is no compression middleware in the app, so a client
  asking for `gzip` still gets identity bytes.
- `Accept-Ranges: bytes` is set and single ranges are honoured with `206 Partial
  Content`, so download managers and browsers can resume and seek.
- The original filename comes back through `Content-Disposition`, with an RFC
  5987 UTF-8 form so non-Latin names survive.
- A SHA-256 is computed from the stored file at upload and returned on every
  download as `X-Content-SHA256`, shown in the admin area, and exposed as JSON.

Verify a download on your side:

```bash
# macOS
shasum -a 256 downloaded.mp4

# Linux
sha256sum downloaded.mp4

# Windows, cmd
certutil -hashfile downloaded.mp4 SHA256

# Windows, PowerShell
Get-FileHash .\downloaded.mp4 -Algorithm SHA256
```

Compare that with the hash shown in the admin area, in the link's info page, or:

```bash
curl -s https://files.example.com/d/<token>/sha256
```

```json
{
  "filename": "interview-master.mp4",
  "size_bytes": 4823011221,
  "mime_type": "video/mp4",
  "sha256": "58aec6c4edb56a5d3cbd47fd177e72eb2d4144b97c625aa8df10a08ab34880f5",
  "download_url": "https://files.example.com/d/<token>"
}
```

The hash is of the file as uploaded. If the sender's own master differs from it,
the difference happened before the upload, not in transit: compare with
`sha256sum` on the original.

## Configuration

All optional. The app reads the environment, and `.env` is loaded by the npm
scripts when the file exists.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Listen port. |
| `HOST` | `0.0.0.0` | Listen address. Use `127.0.0.1` behind a reverse proxy. |
| `BASE_URL` | `http://localhost:$PORT` | Used when printing download links. Set your real domain in production. |
| `ADMIN_PASSWORD` | generated per run | Admin password. Set it to keep sessions across restarts. |
| `APP_SECRET` | generated once into `data/secret.key` | Signs the admin session, password cookies and download sessions. Changing it logs everyone out. |
| `DATA_DIR` | `./data` | Database, uploaded files, temp uploads. |
| `MAX_UPLOAD_BYTES` | `16GB` | Upload cap. Accepts `b`, `kb`, `mb`, `gb`, `tb`. |
| `TRUST_PROXY` | `0` | Set to `1` behind nginx/Caddy so rate limiting sees the real client IP. |
| `COOKIE_SECURE` | `0` | Set to `1` on HTTPS so cookies are marked `Secure`. |

Rate limits live in `src/config.js` under `rateLimits`: link resolution, password
attempts and admin logins each have their own window and cap.

## Data layout

```
data/
  app.db            SQLite: videos, links
  secret.key        signing secret, created on first run
  files/<video>/…   the uploaded bytes, one random name per file
  tmp/              in-flight uploads
```

Back up the whole `data/` directory. That is the entire state.

Storage sits behind a four-method interface in `src/storage/index.js`
(`put`, `stat`, `createReadStream`, `remove`). Local disk is the only driver
today; an S3 or R2 driver drops in without touching the routes, as long as
`createReadStream` honours a byte range.

## HTTP surface

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` | Redirects to `/admin`. |
| `GET` | `/admin/login`, `POST` `/admin/login`, `POST` `/admin/logout` | Session cookie sign-in. |
| `GET` | `/admin` | Upload form, files, links, counters. |
| `POST` | `/admin/videos` | Multipart upload, field name `file`. |
| `POST` | `/admin/videos/:id/delete` | Deletes the file and its links. |
| `POST` | `/admin/links` | Creates a link: `video_id`, `label`, `expires_at`, `max_downloads`, `password`. |
| `POST` | `/admin/links/:id/revoke` | Revokes a link. |
| `GET` | `/d/:token` | The download itself. `200` full file, `206` range, `410` dead link. |
| `POST` | `/d/:token/unlock` | Password form target. |
| `GET` | `/d/:token/info` | Human page: size, hash, expiry, downloads left. |
| `GET` | `/d/:token/sha256` | The same facts as JSON. |
| `GET` | `/healthz` | `{"ok":true}`. |

## Security notes

- Link tokens are 32 random bytes from `crypto.randomBytes`, base64url encoded
  (43 characters). They are never derived from the file name or an ID.
- Link passwords are hashed with scrypt and a per-link salt. Plain text is never
  stored or logged.
- Admin session, password unlock and download session cookies are HMAC-signed
  and expiring; the session cookie is `HttpOnly` and `SameSite=Strict`.
- Unsafe requests carrying a foreign `Origin` are rejected.
- Uploaded names are reduced to a base name, and storage keys are generated by
  the app, so a crafted filename cannot escape the data directory.
- The admin pages contain no JavaScript; the Content-Security-Policy is
  `default-src 'none'` with inline styles only.
- Request logs never contain a full token, a query string or a password.

Known limits, stated plainly:

- Rate limiting is in-process memory. Restarting clears it, and it does not span
  several app processes.
- The admin area is a single password from the environment, not multi-user.
- There is no virus scanning and no content-type sniffing of uploads; you are the
  only person who uploads.
- A revoked or expired link stops new requests, but a transfer already in flight
  finishes.
- SQLite and local disk mean one server. Fine for a personal delivery site, not
  a CDN.

## Tests

```bash
npm test
```

23 tests on Node's built-in runner, each against a real server on a random port
with its own temporary data directory. They cover:

- expiry, revocation, max downloads and the counter (including that a blocked
  attempt is not counted)
- password gate: no access before unlock, wrong password rejected, right
  password works, hash stored instead of plain text
- byte-for-byte equality of the download, the SHA-256 header, no compression
  even when the client asks for gzip
- range handling: `206` slices, suffix and open-ended ranges, clamping, `416`,
  multi-range fallback to the full file
- resume without spending a second credit, and a range request without a session
  still counting
- unknown and malformed tokens, token length and uniqueness
- admin auth, upload cap, filename traversal, form validation, sign-out and
  password-attempt rate limiting

## Deploying to a VPS later

A EUR 5 VPS with 4 vCPU and 8 GB is more than enough for one person's delivery
site; the disk is what fills up, not the CPU.

1. Install Node 22 and copy the project to `/srv/video-drop`, then
   `npm ci --omit=dev`.
2. Create a service user and give it `data/`:
   `useradd -r -s /usr/sbin/nologin videodrop && mkdir -p /srv/video-drop/data && chown -R videodrop: /srv/video-drop/data`
3. Put `ADMIN_PASSWORD` and `APP_SECRET` in `/etc/video-drop.env`
   (`chmod 600`, owned by root).
4. Install `deploy/video-drop.service` into `/etc/systemd/system/`, adjust the
   paths and domain, then `systemctl enable --now video-drop`.
5. Point nginx at it with `deploy/nginx.conf`, get a certificate
   (`certbot --nginx -d files.example.com`), and set `BASE_URL` to the https
   domain with `COOKIE_SECURE=1` and `TRUST_PROXY=1`.
6. Keep `client_max_body_size` in nginx at least as large as
   `MAX_UPLOAD_BYTES`, or nginx rejects big uploads before the app sees them.

Watch disk space: a 4 GB upload is 4 GB of disk. `df -h` and a periodic
`du -sh data/files` are enough.

## Push it to GitHub

```bash
git init
git add .
git commit -m "video-drop: full-quality download links for my own uploads"
git branch -M main
git remote add origin git@github.com:<you>/video-drop.git
git push -u origin main
```

Keep the repository private: `.gitignore` already excludes `data/` and `.env`,
which hold your files and secrets.

## Layout

```
src/
  index.js          entry point, signal handling
  app.js            express wiring
  config.js         env parsing and defaults
  db.js             sqlite schema
  routes/
    admin.js        upload, link creation, revoke
    download.js     link resolution, password gate, range streaming
  services/
    links.js        link rules and the atomic download claim
    videos.js       video rows
    passwords.js    scrypt hash and verify
    tokens.js       HMAC signing, random tokens
  storage/          storage interface plus the local disk driver
  middleware/       auth, rate limiting, security headers, errors
  views/            server-rendered HTML, no client-side JS
  utils/            range parsing, content-disposition, hashing, formatting
test/               node:test suites and a boot helper
deploy/             systemd unit and nginx example
```

## License

Yours. No license file is included; add the one you want.
