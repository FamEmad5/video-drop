import path from 'node:path';
import { loadConfig } from './config.js';
import { createApp } from './app.js';

const config = loadConfig();
const app = createApp(config);
const server = app.listen(config.port, config.host, () => {
  console.log(`video-drop listening on port ${config.port}`);
  console.log(`Admin: ${config.baseUrl}/admin`);
  if (config.generatedAdminPassword) {
    console.log(`Generated admin password for this run: ${config.adminPassword}`);
    console.log('Set ADMIN_PASSWORD in .env to keep a stable one.');
  }
  if (config.generatedSecret) {
    console.log(`Signing secret: ${path.join(config.dataDir, 'secret.key')} (set APP_SECRET to supply your own)`);
  }
});

function shutdown(signal) {
  console.log(`\n${signal} received, shutting down.`);
  server.close(() => {
    app.locals.close?.();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
