import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../../src/app.js';
import { buildConfig } from '../../src/config.js';

/** Boot the real app on a random port with its own throwaway data directory. */
export async function startServer(overrides = {}) {
  const dataDir = overrides.dataDir ?? (await mkdtemp(path.join(os.tmpdir(), 'video-drop-test-')));
  const config = buildConfig({
    dataDir,
    appSecret: 'test-secret-0123456789abcdef0123456789abcdef',
    adminPassword: 'admin-test-password',
    logRequests: false,
    ...overrides,
  });
  const app = createApp(config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    app,
    config,
    base,
    dataDir,
    ctx: app.locals.ctx,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      app.locals.close?.();
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

export async function signIn(server, password = 'admin-test-password') {
  const response = await fetch(`${server.base}/admin/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ password }),
    redirect: 'manual',
  });
  const cookies = response.headers.getSetCookie();
  if (response.status !== 303 || cookies.length === 0) {
    throw new Error(`Sign-in failed with status ${response.status}`);
  }
  return cookies.map((cookie) => cookie.split(';')[0]).join('; ');
}

export async function uploadVideo(server, cookie, { name = 'clip.mp4', bytes, type = 'video/mp4' } = {}) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type }), name);
  const response = await fetch(`${server.base}/admin/videos`, {
    method: 'POST',
    headers: { cookie },
    body: form,
    redirect: 'manual',
  });
  if (response.status !== 303) {
    throw new Error(`Upload failed with status ${response.status}: ${await response.text()}`);
  }
  return server.ctx.videos.list()[0];
}
