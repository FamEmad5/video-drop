import path from 'node:path';
import express from 'express';
import { openDatabase } from './db.js';
import { createLocalStorage } from './storage/index.js';
import { createVideoStore } from './services/videos.js';
import { createLinkStore } from './services/links.js';
import { downloadRouter } from './routes/download.js';
import { adminRouter } from './routes/admin.js';
import { originCheck, requestLogger, securityHeaders } from './middleware/security.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';

export function createApp(config) {
  const db = openDatabase(path.join(config.dataDir, 'app.db'));
  const storage = createLocalStorage(config.dataDir);
  const ctx = {
    config,
    db,
    storage,
    videos: createVideoStore(db),
    links: createLinkStore(db),
  };

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.use(securityHeaders());
  app.use(requestLogger(config));
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));
  app.use(originCheck());

  app.get('/healthz', (req, res) => res.json({ ok: true }));
  app.get('/', (req, res) => res.redirect(303, '/admin'));
  app.use(downloadRouter(ctx));
  app.use('/admin', adminRouter(ctx));
  app.use(notFoundHandler());
  app.use(errorHandler(config));

  app.locals.ctx = ctx;
  app.locals.close = () => db.close();
  return app;
}
