import assert from 'node:assert/strict';
import test from 'node:test';
import { signIn, startServer, uploadVideo } from './support/harness.js';

const SAMPLE = Buffer.from(Array.from({ length: 4096 }, (_, index) => index % 251));

async function setup(t) {
  const server = await startServer();
  t.after(() => server.close());
  const cookie = await signIn(server);
  const video = await uploadVideo(server, cookie, { name: 'long-take.mp4', bytes: SAMPLE });
  const link = server.ctx.links.create({ videoId: video.id });
  return { server, video, link };
}

test('serves a byte range with 206 and the right Content-Range', async (t) => {
  const { server, link } = await setup(t);
  const response = await fetch(`${server.base}/d/${link.token}`, { headers: { range: 'bytes=0-1023' } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 0-1023/4096');
  assert.equal(response.headers.get('content-length'), '1024');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), SAMPLE.subarray(0, 1024));
});

test('serves an open-ended range and a suffix range', async (t) => {
  const { server, link } = await setup(t);

  const tail = await fetch(`${server.base}/d/${link.token}`, { headers: { range: 'bytes=4000-' } });
  assert.equal(tail.status, 206);
  assert.equal(tail.headers.get('content-range'), 'bytes 4000-4095/4096');
  assert.deepEqual(Buffer.from(await tail.arrayBuffer()), SAMPLE.subarray(4000));

  const suffix = await fetch(`${server.base}/d/${link.token}`, { headers: { range: 'bytes=-100' } });
  assert.equal(suffix.status, 206);
  assert.equal(suffix.headers.get('content-range'), 'bytes 3996-4095/4096');
  assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), SAMPLE.subarray(3996));
});

test('clamps a range that runs past the end of the file', async (t) => {
  const { server, link } = await setup(t);
  const response = await fetch(`${server.base}/d/${link.token}`, { headers: { range: 'bytes=4000-99999' } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 4000-4095/4096');
});

test('returns 416 for an unsatisfiable range', async (t) => {
  const { server, link } = await setup(t);
  const response = await fetch(`${server.base}/d/${link.token}`, { headers: { range: 'bytes=5000-' } });
  assert.equal(response.status, 416);
  assert.equal(response.headers.get('content-range'), 'bytes */4096');
});

test('ignores a multi-range request and sends the whole file', async (t) => {
  const { server, link } = await setup(t);
  const response = await fetch(`${server.base}/d/${link.token}`, { headers: { range: 'bytes=0-1,5-6' } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-length'), String(SAMPLE.length));
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), SAMPLE);
});
