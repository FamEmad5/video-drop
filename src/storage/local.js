import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const KEY_PATTERN = /^[A-Za-z0-9-]+\/[A-Za-z0-9][A-Za-z0-9.-]*$/;

export function createLocalStorage(dataDir) {
  const root = path.join(dataDir, 'files');
  fs.mkdirSync(root, { recursive: true });

  function resolveKey(key) {
    if (typeof key !== 'string' || !KEY_PATTERN.test(key)) {
      throw new Error(`Invalid storage key: ${String(key)}`);
    }
    const full = path.resolve(root, key);
    if (full !== root && !full.startsWith(root + path.sep)) {
      throw new Error('Storage key escapes the data directory.');
    }
    return full;
  }

  return {
    root,
    async put(tempPath, key) {
      const target = resolveKey(key);
      await fsp.mkdir(path.dirname(target), { recursive: true });
      try {
        await fsp.rename(tempPath, target);
      } catch (err) {
        if (err.code !== 'EXDEV') throw err;
        await fsp.copyFile(tempPath, target);
        await fsp.unlink(tempPath);
      }
      return key;
    },
    async stat(key) {
      const stats = await fsp.stat(resolveKey(key));
      return { size: stats.size };
    },
    createReadStream(key, options = {}) {
      return fs.createReadStream(resolveKey(key), options);
    },
    async remove(key) {
      try {
        await fsp.unlink(resolveKey(key));
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    },
  };
}
