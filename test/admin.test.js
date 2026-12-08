import assert from 'node:assert/strict';
import test from 'node:test';
import { signIn, startServer, uploadVideo } from './support/harness.js';

const SAMPLE = Buffer.from('0123456789'.repeat(400));

test('the admin area is closed until you sign in', async (t) => {
  const server = await startServer();
  t.after(() => server.close());

  const response = await fetch(`${server.base}/admin`, { redirect: 'manual' });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/admin/login');

  const wrong = await fetch(`${server.base}/admin/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ password: 'nope' }),
    redirect: 'manual',
  });
  assert.equal(wrong.status, 401);

  const cookie = await signIn(server);
  const dashboard = await fetch(`${server.base}/admin`, { headers: { cookie } });
  assert.equal(dashboard.status, 200);
});

test('upload, create a link from the form, then revoke it', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const cookie = await signIn(server);
  const video = await uploadVideo(server, cookie, { name: 'draft v2.mp4', bytes: SAMPLE });

  const created = await fetch(`${server.base}/admin/links`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      video_id: video.id,
      label: 'client review',
      max_downloads: '3',
      password: 'open sesame',
      expires_at: '2030-01-01T12:00',
    }),
    redirect: 'manual',
  });
  assert.equal(created.status, 303);
  assert.match(created.headers.get('location'), /^\/admin\?ok=/);

  const [link] = server.ctx.links.list();
  assert.equal(link.label, 'client review');
  assert.equal(link.max_downloads, 3);
  assert.equal(link.expires_at, new Date('2030-01-01T12:00').toISOString());
  assert.ok(link.password_hash && !JSON.stringify(link).includes('open sesame'));

  const dashboard = await (await fetch(`${server.base}/admin`, { headers: { cookie } })).text();
  assert.match(dashboard, new RegExp(`/d/${link.token}`));
  assert.match(dashboard, new RegExp(video.sha256));

  const revoked = await fetch(`${server.base}/admin/links/${link.id}/revoke`, {
    method: 'POST',
    headers: { cookie },
    redirect: 'manual',
  });
  assert.equal(revoked.status, 303);
  assert.ok(server.ctx.links.byId(link.id).revoked_at);
});

test('rejects an expiry date in the past and a short password', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const cookie = await signIn(server);
  const video = await uploadVideo(server, cookie, { name: 'clip.mp4', bytes: SAMPLE });

  const past = await fetch(`${server.base}/admin/links`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ video_id: video.id, expires_at: '2020-01-01T00:00' }),
    redirect: 'manual',
  });
  assert.match(past.headers.get('location'), /error=/);
  assert.equal(server.ctx.links.list().length, 0);

  const shortPassword = await fetch(`${server.base}/admin/links`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ video_id: video.id, password: 'abc' }),
    redirect: 'manual',
  });
  assert.match(shortPassword.headers.get('location'), /error=/);
  assert.equal(server.ctx.links.list().length, 0);
});

test('the upload size cap is enforced', async (t) => {
  const server = await startServer({ maxUploadBytes: 1024 });
  t.after(() => server.close());
  const cookie = await signIn(server);

  const form = new FormData();
  form.append('file', new Blob([SAMPLE], { type: 'video/mp4' }), 'too-big.mp4');
  const response = await fetch(`${server.base}/admin/videos`, {
    method: 'POST',
    headers: { cookie },
    body: form,
    redirect: 'manual',
  });
  assert.equal(response.status, 413);
  assert.equal(server.ctx.videos.list().length, 0);
});

test('an uploaded name cannot escape the storage directory', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const cookie = await signIn(server);
  const video = await uploadVideo(server, cookie, { name: '../../etc/passwd.mp4', bytes: SAMPLE });

  assert.equal(video.original_name, 'passwd.mp4');
  assert.match(video.storage_key, /^[0-9a-f-]{36}\/[0-9a-f]{24}\.mp4$/);

  const link = server.ctx.links.create({ videoId: video.id });
  const response = await fetch(`${server.base}/d/${link.token}`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition'), /filename="passwd\.mp4"/);
});

test('signing out clears the session', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const cookie = await signIn(server);

  const response = await fetch(`${server.base}/admin/logout`, {
    method: 'POST',
    headers: { cookie },
    redirect: 'manual',
  });
  assert.equal(response.status, 303);
  assert.match(response.headers.getSetCookie().join(';'), /admin_session=;/);
});

test('repeated wrong passwords are rate limited', async (t) => {
  const server = await startServer({ rateLimits: { unlock: { windowMs: 60_000, max: 2 } } });
  t.after(() => server.close());
  const cookie = await signIn(server);
  const video = await uploadVideo(server, cookie, { name: 'clip.mp4', bytes: SAMPLE });
  const link = server.ctx.links.create({ videoId: video.id, password: 'correct horse' });

  const attempt = () => fetch(`${server.base}/d/${link.token}/unlock`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ password: 'guess' }),
    redirect: 'manual',
  });

  assert.equal((await attempt()).status, 401);
  assert.equal((await attempt()).status, 401);
  assert.equal((await attempt()).status, 429);
});
