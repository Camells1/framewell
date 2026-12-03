'use strict';

// Runs the real game detector against five sample programs on this PC and prints what
// it decided for each. The samples are renamed copies of ffplay (they open a window and
// render with Direct3D like a small game would):
//
//   Steam title      inside a sample Steam library folder (given to the scanner as a library)
//   launcher         named EpicGamesLauncher.exe
//   browser          named chrome.exe
//   unknown exe      named sample-tool.exe, small window, no library
//   full-screen app  named sample-fullscreen.exe, full screen (covers your main display ~10 s)
//
//   node scripts/detect-samples.js --ffplay "C:\path\to\ffplay.exe"
//
// Nothing is applied: the detector only scores. Any real programs with a window are
// listed too (read-only) so you can see how your own apps score.

const fs = require('node:fs');
const path = require('node:path');
const { ROOT, sleep, children, start, killTree, keepDisplayOn } = require('./harness');
const { GameScanner } = require('../src/main/scanner');
const { normalizeSettings } = require('../src/main/settings');

const DATA = path.join(ROOT, '.detect-data');
const args = process.argv.slice(2);
const ffplay = args[args.indexOf('--ffplay') + 1];

const SAMPLES = [
  { label: 'Steam title', dir: 'SteamLibrary/steamapps/common/Frame Run', exe: 'framerun.exe', expect: 'likely' },
  { label: 'launcher', dir: 'apps', exe: 'EpicGamesLauncher.exe', expect: 'unlikely' },
  { label: 'browser', dir: 'apps', exe: 'chrome.exe', expect: 'unlikely' },
  { label: 'unknown exe', dir: 'apps', exe: 'sample-tool.exe', expect: 'unlikely' },
  { label: 'full-screen app', dir: 'apps', exe: 'sample-fullscreen.exe', expect: 'likely or possible', fullscreen: true },
];

async function main() {
  if (!ffplay || !fs.existsSync(ffplay)) throw new Error('Pass --ffplay <path to ffplay.exe>.');
  keepDisplayOn();
  fs.rmSync(DATA, { recursive: true, force: true });
  for (const s of SAMPLES) {
    s.path = path.join(DATA, s.dir, s.exe);
    fs.mkdirSync(path.dirname(s.path), { recursive: true });
    fs.copyFileSync(ffplay, s.path);
  }
  const libraryDir = path.join(DATA, 'SteamLibrary', 'steamapps', 'common', 'Frame Run');
  const scanner = new GameScanner({
    getSettings: () => normalizeSettings({}),
    getProfiles: () => [],
    extraLibraries: [{ store: 'Steam', id: '000000', name: 'Frame Run (sample)', installDir: libraryDir }],
  });
  try {
    for (const s of SAMPLES) {
      const size = s.fullscreen ? ['-fs'] : ['-x', '480', '-y', '270'];
      start(s.path, ['-hide_banner', '-loglevel', 'quiet', '-an', ...size, '-window_title', `Sample ${s.label}`, '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=60']);
    }
    await sleep(5000);
    const results = await scanner.scan({ withGpu: true });
    console.log('Sample             Result      Score  Why');
    for (const s of SAMPLES) {
      const r = results.find((x) => x.exePath.toLowerCase() === s.path.toLowerCase());
      const verdict = r ? r.verdict : 'not seen';
      console.log(`${s.label.padEnd(18)} ${verdict.padEnd(11)} ${String(r?.score ?? '-').padStart(5)}  ${r ? r.reasons.join('; ') : 'no visible window found'}  (expected ${s.expect})`);
    }
    const others = results.filter((r) => !SAMPLES.some((s) => s.path.toLowerCase() === r.exePath.toLowerCase()));
    console.log(`\nOther windowed programs on this PC (${others.length}), read-only:`);
    for (const r of others) console.log(`  ${r.exeName.padEnd(28)} ${r.verdict.padEnd(9)} ${String(r.score).padStart(3)}  ${r.reasons.join('; ')}`);
  } finally {
    for (const c of children) killTree(c.pid);
  }
}

main().catch((err) => {
  console.error(`ERROR: ${err.message}`);
  for (const c of children) killTree(c.pid);
  process.exitCode = 1;
});
