import { formatBytes } from '../utils/format.js';
import { messagePage } from '../views/pages.js';

export function notFoundHandler() {
  return function notFound(req, res) {
    res.status(404).type('html').send(messagePage({
      title: 'Not found',
      message: 'There is nothing at this address.',
    }));
  };
}

export function errorHandler(config) {
  return function handleError(err, req, res, next) {
    if (res.headersSent) {
      req.socket?.destroy();
      return;
    }
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).type('html').send(messagePage({
        title: 'File too large',
        message: `The upload limit is ${formatBytes(config.maxUploadBytes)}. Raise MAX_UPLOAD_BYTES to allow bigger files.`,
      }));
    }
    if (err?.code === 'LIMIT_UNEXPECTED_FILE' || err?.code === 'LIMIT_FILE_COUNT') {
      return res.status(400).type('html').send(messagePage({
        title: 'Upload rejected',
        message: 'Upload one file at a time, using the "file" field.',
      }));
    }
    // Never echo the request body: it can contain a link password.
    console.error('Unhandled error:', err?.stack || err);
    return res.status(500).type('html').send(messagePage({
      title: 'Server error',
      message: 'The server hit an error. Check the console output for details.',
    }));
  };
}
