'use strict';

const fs = require('node:fs');
const path = require('node:path');

function writable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Where settings, profiles, logs and frame logs live. In order:
 *   --data-dir=<path>, STILLFRAME_DATA_DIR, <repo>/.data when run from source,
 *   <folder of Stillframe.exe>/data for a packaged (portable) build,
 *   and Electron's default user-data folder only if none of those is writable.
 */
function resolveDataDir({ argv, env, isPackaged, appPath, exePath, fallback }) {
  const arg = argv.find((a) => a.startsWith('--data-dir='));
  const candidates = [
    arg && arg.slice('--data-dir='.length),
    env.STILLFRAME_DATA_DIR,
    isPackaged ? path.join(path.dirname(exePath), 'data') : path.join(appPath, '.data'),
  ].filter(Boolean).map((p) => path.resolve(p));
  return candidates.find(writable) || fallback;
}

/** Bundled third-party tools (PresentMon). */
function vendorDir({ isPackaged, appPath, resourcesPath }) {
  return isPackaged ? path.join(resourcesPath, 'vendor') : path.join(appPath, 'vendor');
}

module.exports = { resolveDataDir, vendorDir };
