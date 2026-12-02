'use strict';

// End-to-end check on a real Windows PC. It launches the real app (with its own data
// folder) and drives it through Chrome DevTools Protocol, with a stand-in "game" and a
// stand-in background program, so nothing the user runs is touched:
//
//   node scripts/verify-on-this-pc.js --ffplay "C:\path\to\ffplay.exe" [--replay]
//
// The fake game is a renamed copy of ffplay showing a test pattern (it presents frames
// like a game does); the background program is a renamed copy of node.exe that counts.
// Checks: profile applies and reverts on game exit, process pause/resume, power plan
// switch/restore, frame log written, clip start/stop, crash recovery on next launch,
// restore on app close, and optionally the 60 s replay buffer. Screenshots of every page
// go to .verify-data/screens. The original power plan is restored at the end regardless.

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const powerplan = require('../src/main/system/powerplan');

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, '.verify-data');
const BIN = path.join(DATA, 'bin');
const SCREENS = path.join(DATA, 'screens');
const CLIPS = path.join(DATA, 'clips');
const COUNTER = path.join(BIN, 'counter.txt');
const PORT = 9333;
const GAME_EXE = 'sf-fake-game.exe';
const WORKER_EXE = 'sf-test-worker.exe';

const args = process.argv.slice(2);
const ffplay = args[args.indexOf('--ffplay') + 1];
const withReplay = args.includes('--replay');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const children = new Set();

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

function start(file, argv, opts = {}) {
  const child = spawn(file, argv, { stdio: 'ignore', windowsHide: false, ...opts });
  children.add(child);
  child.on('exit', () => children.delete(child));
  return child;
}

const killTree = (pid) => { try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ } };

async function waitFor(fn, ms, label) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(300);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

const counter = () => Number(fs.readFileSync(COUNTER, 'utf8') || 0);
async function counting() {
  const a = counter();
  await sleep(800);
  return counter() > a;
}

class Cdp {
  static async connect() {
    const targets = await waitFor(async () => {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      return list.find((t) => t.type === 'page' && t.url.includes('index.html')) && list;
    }, 20000, 'the app window');
    const target = targets.find((t) => t.type === 'page' && t.url.includes('index.html'));
    const cdp = new Cdp();
    cdp.ws = new WebSocket(target.webSocketDebuggerUrl);
    cdp.id = 0;
    cdp.pending = new Map();
    cdp.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && cdp.pending.has(msg.id)) {
        cdp.pending.get(msg.id)(msg);
        cdp.pending.delete(msg.id);
      }
    };
    await new Promise((r, j) => { cdp.ws.onopen = r; cdp.ws.onerror = j; });
    await waitFor(() => cdp.eval('typeof window.hitchhound === "object" && !!document.querySelector("nav button.active")'), 15000, 'the UI');
    return cdp;
  }

  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP ${method} timed out`)); }, 20000);
      this.pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description || 'evaluation failed');
    return res.result?.result?.value;
  }

  call(channel, ...a) {
    return this.eval(`window.hitchhound.call(${JSON.stringify(channel)}, ...${JSON.stringify(a)})`);
  }

  async screenshot(view, name) {
    await this.eval(`document.querySelector('nav button[data-view="${view}"]').click()`);
    await sleep(2500);
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCREENS, `${name}.png`), Buffer.from(res.result.data, 'base64'));
  }

  async shot(name) {
    await sleep(700);
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCREENS, `${name}.png`), Buffer.from(res.result.data, 'base64'));
  }

  /** A real key press through Chromium's input pipeline (modifiers: 2 = Ctrl, 8 = Shift). */
  async key(key, code, modifiers = 0) {
    for (const type of ['keyDown', 'keyUp']) await this.send('Input.dispatchKeyEvent', { type, key, code, modifiers, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
    await sleep(500);
  }

  close() {
    this.ws.close();
  }
}

function launchApp() {
  const electron = require('electron');
  return start(electron, ['.', `--data-dir=${DATA}`, `--remote-debugging-port=${PORT}`], { cwd: ROOT });
}

const launchGame = () => start(path.join(BIN, GAME_EXE), ['-hide_banner', '-loglevel', 'quiet', '-an', '-x', '640', '-y', '360',
  '-window_title', 'Hitchhound Fake Game', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=60']);

function ffmpegDuration(file) {
  const ffmpeg = require('ffmpeg-static');
  try {
    execFileSync(ffmpeg, ['-hide_banner', '-i', file], { stdio: 'pipe' });
  } catch (err) {
    const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(String(err.stderr));
    if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  return null;
}

const activePage = (cdp) => cdp.eval('document.querySelector("nav button.active")?.dataset.view');

async function customisation(cdp) {
  await cdp.key('3', 'Digit3', 2);
  check('Ctrl+3 opens Performance', (await activePage(cdp)) === 'performance');
  await cdp.key('n', 'KeyN', 2);
  await sleep(500);
  check('Ctrl+N opens the template chooser', await cdp.eval('!!document.querySelector(".modal .templates")'));
  await cdp.shot('8-new-profile-templates');
  await cdp.eval('[...document.querySelectorAll(".template")].find((b) => b.textContent.startsWith("Max performance")).click()');
  await sleep(1500);
  const preview = await cdp.eval('document.querySelector(".preview")?.innerText || ""');
  check('template draft shows a preview of its changes', /Switch power plan/.test(preview) && /Nothing else changes/.test(preview), preview.split('\n').slice(1, 3).join(' | '));
  await cdp.shot('9-profile-editor');

  await cdp.call('settings:update', { clipNaming: 'clip_{game}_{time}' });
  await cdp.call('clips:toggleRecording');
  await sleep(2500);
  const named = await cdp.call('clips:toggleRecording');
  check('clip naming pattern applied', /^clip_desktop_\d{6}\.mp4$/.test(path.basename(named)), path.basename(named));

  await cdp.call('settings:update', { appearance: { theme: 'light', accent: '#62b6ff' }, frameLog: { units: 'ms', windowSeconds: 120 } });
  await sleep(400);
  const look = await cdp.eval('({ theme: document.documentElement.dataset.theme, accent: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() })');
  check('light theme and custom accent applied', look.theme === 'light' && look.accent === '#62b6ff', JSON.stringify(look));
  await cdp.screenshot('performance', '10-performance-light-ms');
  check('frame log shown in ms', await cdp.eval('[...document.querySelectorAll("th")].some((t) => /Avg ms/.test(t.textContent))'));

  const panels = (await cdp.call('settings:get')).settings.home.panels;
  const reordered = [panels.find((p) => p.id === 'lastSession'), ...panels.filter((p) => p.id !== 'lastSession')].map((p) => ({ ...p, visible: p.id !== 'tools' }));
  await cdp.call('settings:update', { home: { panels: reordered } });
  await cdp.screenshot('home', '11-home-light-custom');
  const homeTitles = await cdp.eval('[...document.querySelectorAll(".view .grid-2 > div h2")].map((x) => x.textContent)');
  check('home layout follows the saved order and hides panels', /Last session/.test(homeTitles[0]) && !homeTitles.some((t) => /Tools/.test(t)), homeTitles.join(', '));

  const before = (await cdp.call('settings:get')).settings;
  await cdp.call('settings:reset');
  const after = (await cdp.call('settings:get')).settings;
  check('reset restores defaults but keeps folder and pausable list',
    after.appearance.theme === 'system' && after.clipNaming === '{game}-{date}-{time}' && after.frameLog.units === 'fps'
    && after.clipFolder === before.clipFolder && after.pausableProcesses.join() === before.pausableProcesses.join());
}

// With the monitor asleep, Windows composes nothing: no presents for PresentMon and no
// new frames for desktop capture. Keep the display on for the duration of the run.
function keepDisplayOn() {
  const koffi = require('koffi');
  const setState = koffi.load('kernel32.dll').func('__stdcall', 'SetThreadExecutionState', 'uint32_t', ['uint32_t']);
  const ES_CONTINUOUS = 0x80000000;
  const ES_SYSTEM_REQUIRED = 0x1;
  const ES_DISPLAY_REQUIRED = 0x2;
  setState((ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED) >>> 0);
}

async function main() {
  if (!ffplay || !fs.existsSync(ffplay)) throw new Error('Pass --ffplay <path to ffplay.exe> (used as a stand-in game).');
  keepDisplayOn();
  fs.rmSync(DATA, { recursive: true, force: true });
  for (const d of [BIN, SCREENS, CLIPS]) fs.mkdirSync(d, { recursive: true });
  fs.copyFileSync(ffplay, path.join(BIN, GAME_EXE));
  fs.copyFileSync(process.execPath, path.join(BIN, WORKER_EXE));
  fs.writeFileSync(path.join(BIN, 'count.js'), `const fs=require('fs');let n=0;setInterval(()=>fs.writeFileSync(${JSON.stringify(COUNTER)},String(++n)),50);`);

  const original = await powerplan.getActivePlan();
  const plans = powerplan.listPlans();
  const target = plans.find((p) => p.guid !== original.guid && /high|ultimate/i.test(p.name)) || plans.find((p) => p.guid !== original.guid);
  console.log(`Power plan now: ${original.name}; profile will switch to: ${target.name}`);

  fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ clipFolder: CLIPS, pausableProcesses: [WORKER_EXE], setupDone: false }));
  fs.writeFileSync(path.join(DATA, 'profiles.json'), JSON.stringify({
    version: 1,
    profiles: [{ id: 'verify', name: 'Fake Game', target: { type: 'exe', exeName: GAME_EXE, exePath: path.join(BIN, GAME_EXE) },
      powerPlan: target.guid, pauseProcesses: [WORKER_EXE], recordFrames: true, notes: 'created by verify-on-this-pc', createdAt: new Date().toISOString() }],
  }));

  start(path.join(BIN, WORKER_EXE), [path.join(BIN, 'count.js')]);
  await waitFor(() => Promise.resolve(fs.existsSync(COUNTER)), 5000, 'worker');

  try {
    let app = launchApp();
    let cdp = await Cdp.connect();
    await sleep(6000);
    check('first-run setup shows on a fresh install', await cdp.eval('!!document.querySelector(".modal .steps")'));
    await cdp.shot('0-first-run');
    await cdp.eval('[...document.querySelectorAll(".modal button")].find((b) => b.textContent === "Next").click()');
    await sleep(300);
    await cdp.eval('[...document.querySelectorAll(".modal button")].find((b) => b.textContent === "Done").click()');
    await waitFor(async () => (await cdp.call('settings:get')).settings.setupDone, 5000, 'setup to finish');
    await cdp.screenshot('home', '1-home');

    const hk = await cdp.call('settings:get');
    check('hotkeys registered', Object.values(hk.hotkeys).every((h) => h.registered), JSON.stringify(Object.fromEntries(Object.entries(hk.hotkeys).map(([k, v]) => [k, v.registered]))));

    // 1. Game starts: profile applies.
    let game = launchGame();
    const active = await waitFor(async () => (await cdp.call('session:status')).active, 15000, 'profile to apply');
    check('profile applied when the game started', active.profileName === 'Fake Game', `pids ${active.gamePids}`);
    check('"profile applied" banner shown', await cdp.eval('!!document.querySelector(".banner")'));
    await cdp.shot('1b-profile-applied');
    check('power plan switched', (await powerplan.getActivePlan()).guid === target.guid);
    check('listed background program paused', !(await counting()));
    check('snapshot journal on disk', fs.existsSync(path.join(DATA, 'pending-snapshot.json')));

    // 2. Frame log.
    const live = await waitFor(async () => {
      const p = await cdp.call('perf:live');
      return p.totalFrames > 120 && p;
    }, 20000, 'frames from PresentMon').catch((err) => ({ error: err.message }));
    check('PresentMon frames arriving', live.totalFrames > 120, live.error || `${live.totalFrames} frames, recent avg ${live.recentStats?.avgFps} fps`);
    await cdp.screenshot('performance', '2-performance-live');

    // 3. Clip start/stop.
    const file = await cdp.call('clips:toggleRecording');
    await sleep(5000);
    await cdp.screenshot('clips', '3-clips-recording');
    const saved = await cdp.call('clips:toggleRecording');
    const dur = ffmpegDuration(saved);
    check('clip recorded and finalised', saved === file && fs.statSync(saved).size > 10000 && dur > 3, `${path.basename(saved)}, ${dur}s, ${fs.statSync(saved).size} bytes`);

    await cdp.call('settings:update', { capture: { source: 'window' } });
    await cdp.call('clips:toggleRecording');
    const windowStatus = await cdp.call('clips:status');
    await sleep(3000);
    const windowClip = await cdp.call('clips:toggleRecording');
    const wd = ffmpegDuration(windowClip);
    check('game-window clip recorded', /Window "Hitchhound Fake Game"/.test(windowStatus.recording?.source) && wd > 2, `${windowStatus.recording?.source}, ${wd}s`);
    await cdp.call('settings:update', { capture: { source: 'desktop' } });

    // 4. Game exits: everything reverts, frame log saved.
    killTree(game.pid);
    await waitFor(async () => !(await cdp.call('session:status')).active, 15000, 'profile to revert');
    check('power plan restored after the game closed', (await powerplan.getActivePlan()).guid === original.guid);
    check('background program resumed', await counting());
    check('snapshot journal removed', !fs.existsSync(path.join(DATA, 'pending-snapshot.json')));
    const logs = await waitFor(async () => (await cdp.call('perf:list')).length && cdp.call('perf:list'), 10000, 'frame log').catch(() => []);
    const csv = logs[0] && path.join(DATA, 'frame-logs', logs[0].csv);
    check('frame log CSV + summary written', logs.length === 1 && fs.existsSync(csv) && fs.statSync(csv).size > 1000,
      logs[0] ? `${logs[0].csv}: ${logs[0].stats.frames} frames, avg ${logs[0].stats.avgFps}, 1% low ${logs[0].stats.low1Fps}` : 'none');
    if (logs[0]) {
      await cdp.eval('document.querySelector(\'nav button[data-view="performance"]\').click()');
      await sleep(1500);
      await cdp.eval('document.querySelector("tr.clickable")?.click()');
      await sleep(1500);
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(SCREENS, '4-performance-session.png'), Buffer.from(shot.result.data, 'base64'));
    }

    // 5. Crash: kill the app while a profile is active, game closes, relaunch restores.
    game = launchGame();
    await waitFor(async () => (await cdp.call('session:status')).active, 15000, 'profile to apply again');
    cdp.close();
    killTree(app.pid);
    await sleep(1500);
    check('after a crash the change is still recorded on disk', fs.existsSync(path.join(DATA, 'pending-snapshot.json')) && (await powerplan.getActivePlan()).guid === target.guid && !(await counting()));
    killTree(game.pid);
    await sleep(1000);
    app = launchApp();
    cdp = await Cdp.connect();
    await waitFor(() => Promise.resolve(!fs.existsSync(path.join(DATA, 'pending-snapshot.json'))), 15000, 'crash recovery');
    check('crash recovery restored the power plan', (await powerplan.getActivePlan()).guid === original.guid);
    check('crash recovery resumed the background program', await counting());
    const changes = fs.readFileSync(path.join(DATA, 'logs', 'changes.jsonl'), 'utf8');
    check('recovery logged', changes.includes('snapshot.recover'));

    // 6. Customisation and keyboard shortcuts.
    await customisation(cdp);

    // 7. Optional: replay buffer.
    if (withReplay) {
      await cdp.call('clips:startReplay');
      console.log('Replay buffer running; waiting 70 s...');
      await sleep(70000);
      const replayFile = await cdp.call('clips:saveReplay');
      const rd = ffmpegDuration(replayFile);
      check('replay buffer saved about 60 s', rd >= 58 && rd <= 64, `${path.basename(replayFile)}, ${rd}s`);
      await cdp.call('clips:stopReplay');
    }

    // 8. Closing the app while a profile is active restores the snapshot.
    game = launchGame();
    await waitFor(async () => (await cdp.call('session:status')).active, 15000, 'profile to apply a third time');
    await cdp.screenshot('profiles', '5-profiles');
    await cdp.screenshot('activity', '6-activity');
    await cdp.screenshot('settings', '7-settings');
    await cdp.eval('window.close()').catch(() => {});
    cdp.close();
    await waitFor(() => Promise.resolve(app.exitCode !== null), 20000, 'the app to exit');
    check('closing the app restored the power plan', (await powerplan.getActivePlan()).guid === original.guid);
    check('closing the app resumed the background program', await counting());
    check('closing the app left no pending snapshot', !fs.existsSync(path.join(DATA, 'pending-snapshot.json')));
    killTree(game.pid);
  } finally {
    for (const c of children) killTree(c.pid);
    const now = await powerplan.getActivePlan();
    if (now.guid !== original.guid) {
      await powerplan.setActivePlan(original.guid);
      console.log(`Safety net: power plan put back to ${original.name}`);
    }
  }
  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync(path.join(DATA, 'verify-result.json'), JSON.stringify({ when: new Date().toISOString(), results }, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${SCREENS}`);
  process.exitCode = failed.length ? 1 : 0;
}

main().catch(async (err) => {
  console.error(`ERROR: ${err.message}`);
  for (const c of children) killTree(c.pid);
  process.exitCode = 1;
});
