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
    await waitFor(() => cdp.eval('typeof window.stillframe === "object" && !!document.querySelector("nav button.active")'), 15000, 'the UI');
    return cdp;
  }

  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve) => this.pending.set(id, resolve));
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description || 'evaluation failed');
    return res.result?.result?.value;
  }

  call(channel, ...a) {
    return this.eval(`window.stillframe.call(${JSON.stringify(channel)}, ...${JSON.stringify(a)})`);
  }

  async screenshot(view, name) {
    await this.eval(`document.querySelector('nav button[data-view="${view}"]').click()`);
    await sleep(2500);
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCREENS, `${name}.png`), Buffer.from(res.result.data, 'base64'));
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
  '-window_title', 'Stillframe Fake Game', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=60']);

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

  fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ clipFolder: CLIPS, pausableProcesses: [WORKER_EXE] }));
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
    await cdp.screenshot('home', '1-home');

    const hk = await cdp.call('settings:get');
    check('hotkeys registered', Object.values(hk.hotkeys).every((h) => h.registered), JSON.stringify(Object.fromEntries(Object.entries(hk.hotkeys).map(([k, v]) => [k, v.registered]))));

    // 1. Game starts: profile applies.
    let game = launchGame();
    const active = await waitFor(async () => (await cdp.call('session:status')).active, 15000, 'profile to apply');
    check('profile applied when the game started', active.profileName === 'Fake Game', `pids ${active.gamePids}`);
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
    check('game-window clip recorded', /Window "Stillframe Fake Game"/.test(windowStatus.recording?.source) && wd > 2, `${windowStatus.recording?.source}, ${wd}s`);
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

    // 6. Optional: replay buffer.
    if (withReplay) {
      await cdp.call('clips:startReplay');
      console.log('Replay buffer running; waiting 70 s...');
      await sleep(70000);
      const replayFile = await cdp.call('clips:saveReplay');
      const rd = ffmpegDuration(replayFile);
      check('replay buffer saved about 60 s', rd >= 58 && rd <= 64, `${path.basename(replayFile)}, ${rd}s`);
      await cdp.call('clips:stopReplay');
    }

    // 7. Closing the app while a profile is active restores the snapshot.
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
