import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { signIn, startServer, uploadVideo } from './support/harness.js';

const SAMPLE = Buffer.from(Array.from({ length: 4096 }, (_, index) => index % 251));
const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

async function setup(t, { name = 'Family clip 4K.mp4' } = {}) {
  const server = await startServer();
  t.after(() => server.close());
  const cookie = await signIn(server);
  const video = await uploadVideo(server, cookie, { name, bytes: SAMPLE });
  return { server, cookie, video };
}

test('serves the stored bytes untouched, with the original name, type and hash', async (t) => {
  const { server, video } = await setup(t);
  const link = server.ctx.links.create({ videoId: video.id });

  const response = await fetch(`${server.base}/d/${link.token}`);
  assert.equal(response.status, 200);

  const body = Buffer.from(await response.arrayBuffer());
  assert.deepEqual(body, SAMPLE, 'downloaded bytes must equal uploaded bytes');
  assert.equal(sha256(body), video.sha256);
  assert.equal(response.headers.get('content-type'), 'video/mp4');
  assert.equal(response.headers.get('content-length'), String(SAMPLE.length));
  assert.equal(response.headers.get('accept-ranges'), 'bytes');
  assert.equal(response.headers.get('content-encoding'), null, 'response must not be compressed');
  assert.equal(response.headers.get('x-content-sha256'), sha256(SAMPLE));
  assert.match(response.headers.get('content-disposition'), /^attachment; filename="Family clip 4K\.mp4"/);
  assert.match(response.headers.get('content-disposition'), /filename\*=UTF-8''Family%20clip%204K\.mp4/);
});

test('shows the hash on the info page and through the JSON endpoint', async (t) => {
  const { server, video } = await setup(t);
  const link = server.ctx.links.create({ videoId: video.id });

  const page = await fetch(`${server.base}/d/${link.token}/info`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), new RegExp(video.sha256));

  const json = await (await fetch(`${server.base}/d/${link.token}/sha256`)).json();
  assert.equal(json.sha256, video.sha256);
  assert.equal(json.size_bytes, SAMPLE.length);
  assert.equal(json.filename, 'Family clip 4K.mp4');
});

test('an expired link returns 410 and serves nothing', async (t) => {
  const { server, video } = await setup(t);
  const link = server.ctx.links.create({
    videoId: video.id,
    expiresAt: new Date(Date.now() - 60_000).toISOString(),
  });

  const response = await fetch(`${server.base}/d/${link.token}`);
  assert.equal(response.status, 410);
  assert.match(await response.text(), /expired/i);
});

test('a revoked link returns 410 immediately', async (t) => {
  const { server, video } = await setup(t);
  const link = server.ctx.links.create({ videoId: video.id });
  assert.equal((await fetch(`${server.base}/d/${link.token}`)).status, 200);

  assert.equal(server.ctx.links.revoke(link.id), true);
  const response = await fetch(`${server.base}/d/${link.token}`);
  assert.equal(response.status, 410);
  assert.match(await response.text(), /revoked/i);
});

test('max downloads is enforced and the counter tracks real downloads', async (t) => {
  const { server, video } = await setup(t);
  const link = server.ctx.links.create({ videoId: video.id, maxDownloads: 2 });

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const response = await fetch(`${server.base}/d/${link.token}`);
    assert.equal(response.status, 200, `download ${attempt} should succeed`);
    await response.arrayBuffer();
    assert.equal(server.ctx.links.byId(link.id).download_count, attempt);
  }

  const blocked = await fetch(`${server.base}/d/${link.token}`);
  assert.equal(blocked.status, 410);
  assert.match(await blocked.text(), /limit/i);
  assert.equal(server.ctx.links.byId(link.id).download_count, 2, 'the blocked attempt is not counted');
});

test('a resumed range download does not spend another download credit', async (t) => {
  const { server, video } = await setup(t);
  const link = server.ctx.links.create({ videoId: video.id, maxDownloads: 1 });

  const first = await fetch(`${server.base}/d/${link.token}`, { headers: { range: 'bytes=0-1023' } });
  assert.equal(first.status, 206);
  await first.arrayBuffer();
  assert.equal(server.ctx.links.byId(link.id).download_count, 1);

  const session = first.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
  assert.match(session, /^dls_[0-9a-f]+=/, 'a download session cookie is issued');

  const resumed = await fetch(`${server.base}/d/${link.token}`, {
    headers: { range: 'bytes=1024-', cookie: session },
  });
  assert.equal(resumed.status, 206, 'a continuation is still served after the credit is spent');
  assert.equal(resumed.headers.get('content-range'), 'bytes 1024-4095/4096');
  await resumed.arrayBuffer();
  assert.equal(server.ctx.links.byId(link.id).download_count, 1, 'continuation is not counted again');

  const withoutSession = await fetch(`${server.base}/d/${link.token}`, { headers: { range: 'bytes=1024-' } });
  assert.equal(withoutSession.status, 410, 'a range request without the session counts as a new download');
});

test('HEAD requests report headers without spending a download', async (t) => {
  const { server, video } = await setup(t);
  const link = server.ctx.links.create({ videoId: video.id, maxDownloads: 1 });

  const head = await fetch(`${server.base}/d/${link.token}`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(SAMPLE.length));
  assert.equal(server.ctx.links.byId(link.id).download_count, 0);
});

test('a password link asks for the password, rejects a wrong one and accepts the right one', async (t) => {
  const { server, video } = await setup(t);
  const link = server.ctx.links.create({ videoId: video.id, password: 'correct horse' });

  const gated = await fetch(`${server.base}/d/${link.token}`);
  assert.equal(gated.status, 200);
  const gatedBody = await gated.text();
  assert.match(gatedBody, /password protected/i);
  assert.ok(!gatedBody.includes(SAMPLE.toString('latin1')), 'the file must not leak before unlock');
  assert.equal(server.ctx.links.byId(link.id).download_count, 0);

  const wrong = await fetch(`${server.base}/d/${link.token}/unlock`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ password: 'wrong horse' }),
    redirect: 'manual',
  });
  assert.equal(wrong.status, 401);

  const right = await fetch(`${server.base}/d/${link.token}/unlock`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ password: 'correct horse' }),
    redirect: 'manual',
  });
  assert.equal(right.status, 303);
  const cookie = right.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
  assert.match(cookie, /^dl_[0-9a-f]+=/);

  const download = await fetch(`${server.base}/d/${link.token}`, { headers: { cookie } });
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), SAMPLE);
});

test('the password is stored as a hash, never in plain text', async (t) => {
  const { server, video } = await setup(t);
  const link = server.ctx.links.create({ videoId: video.id, password: 'correct horse' });
  const row = server.ctx.links.byId(link.id);
  assert.ok(row.password_hash && row.password_salt);
  assert.ok(!JSON.stringify(row).includes('correct horse'));
});

test('unknown and malformed tokens return 404', async (t) => {
  const { server } = await setup(t);
  const unknown = 'A'.repeat(43);
  assert.equal((await fetch(`${server.base}/d/${unknown}`)).status, 404);
  assert.equal((await fetch(`${server.base}/d/short`)).status, 404);
  assert.equal((await fetch(`${server.base}/d/${encodeURIComponent('../etc/passwd')}`)).status, 404);
});

test('tokens are long, random and unique per link', async (t) => {
  const { server, video } = await setup(t);
  const tokens = new Set();
  for (let index = 0; index < 25; index += 1) {
    const link = server.ctx.links.create({ videoId: video.id });
    assert.match(link.token, /^[A-Za-z0-9_-]{43}$/);
    tokens.add(link.token);
  }
  assert.equal(tokens.size, 25);
});
