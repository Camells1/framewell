'use strict';

// Measures Framewell's memory on this PC in four states and prints a table:
//   idle      window minimised, nothing running
//   tray      window closed; Framewell keeps running in the tray
//   hardware  Home page open with live GPU telemetry
//   profile   a profiled (fake) game running, frame log off
//   framelog  a profiled game running with PresentMon, Performance page live
//
//   node scripts/measure-memory.js --ffplay "C:\path\to\ffplay.exe" [--out file.json]
//
// "Private working set" is what Task Manager shows as Memory. "Private bytes" is committed
// memory no other process shares. "Working set incl. shared" counts shared Chromium pages once
// per process, so it overstates the total and swings with system RAM pressure.
// All are summed over the Electron process tree; PresentMon is listed separately.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const powerplan = require('../src/main/system/powerplan');
const { ROOT, sleep, children, start, killTree, waitFor, Cdp, launchApp, keepDisplayOn } = require('./harness');

const DATA = path.join(ROOT, '.measure-data');
const BIN = path.join(DATA, 'bin');
const PORT = 9334;
const GAME_EXE = 'fw-measure-game.exe';
const args = process.argv.slice(2);
const ffplay = args[args.indexOf('--ffplay') + 1];
const outFile = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
// --app-dir measures another checkout (for example an older commit) with the same steps.
const appDir = args.includes('--app-dir') ? path.resolve(args[args.indexOf('--app-dir') + 1]) : ROOT;

function processTable() {
  const script = '$pw = @{}; Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | ForEach-Object { $pw[[int]$_.IDProcess] = $_.WorkingSetPrivate }; '
    + 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,PrivatePageCount,CommandLine,@{n="PrivateWS";e={$pw[[int]$_.ProcessId]}} | ConvertTo-Json -Compress';
  const json = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { maxBuffer: 64 * 1024 * 1024 }).toString();
  return JSON.parse(json);
}

/** { app: {ws, priv, byType}, tools: {ws, priv} } in MB for the tree under rootPid. */
function sample(rootPid) {
  const all = processTable();
  const tree = new Set([rootPid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of all) if (!tree.has(p.ProcessId) && tree.has(p.ParentProcessId)) { tree.add(p.ProcessId); grew = true; }
  }
  const mb = (b) => b / 1024 / 1024;
  const out = { app: { ws: 0, pws: 0, priv: 0, byType: {} }, tools: { ws: 0, priv: 0 } };
  for (const p of all.filter((x) => tree.has(x.ProcessId))) {
    if (/electron/i.test(p.Name)) {
      const type = (/--type=([\w-]+)/.exec(p.CommandLine || '') || [, 'main'])[1];
      out.app.ws += mb(p.WorkingSetSize);
      out.app.pws += mb(p.PrivateWS || 0);
      out.app.priv += mb(p.PrivatePageCount);
      out.app.byType[type] = (out.app.byType[type] || 0) + mb(p.PrivateWS || 0);
    } else {
      out.tools.ws += mb(p.WorkingSetSize);
      out.tools.priv += mb(p.PrivatePageCount);
    }
  }
  return out;
}

async function settle(rootPid, label, seconds = 20) {
  await sleep(seconds * 1000);
  const samples = [];
  for (let i = 0; i < 6; i++) {
    samples.push(sample(rootPid));
    await sleep(1500);
  }
  const med = (f) => samples.map(f).sort((a, b) => a - b)[3];
  const types = Object.keys(samples[0].app.byType);
  const row = {
    state: label,
    appWorkingSetMB: Math.round(med((s) => s.app.ws)),
    appPrivateWorkingSetMB: Math.round(med((s) => s.app.pws)),
    appPrivateMB: Math.round(med((s) => s.app.priv)),
    toolsWorkingSetMB: Math.round(med((s) => s.tools.ws)),
    byType: Object.fromEntries(types.map((t) => [t, Math.round(med((s) => s.app.byType[t] || 0))])),
  };
  console.log(`${label.padEnd(9)} private working set ${String(row.appPrivateWorkingSetMB).padStart(4)} MB | private bytes ${String(row.appPrivateMB).padStart(4)} MB | working set incl. shared ${String(row.appWorkingSetMB).padStart(5)} MB | PresentMon ${row.toolsWorkingSetMB} MB | ${JSON.stringify(row.byType)}`);
  return row;
}

/** Minimise or restore the app window the way a user would (ShowWindow on its main window). */
function setWindowState(pid, state) {
  const hwnd = Number(execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).MainWindowHandle`]).toString().trim());
  const koffi = require('koffi');
  const showWindow = koffi.load('user32.dll').func('__stdcall', 'ShowWindow', 'bool', ['intptr_t', 'int']);
  showWindow(hwnd, state === 'minimized' ? 6 : 9);
}

async function main() {
  if (!ffplay || !fs.existsSync(ffplay)) throw new Error('Pass --ffplay <path to ffplay.exe> (used as a stand-in game).');
  keepDisplayOn();
  fs.rmSync(DATA, { recursive: true, force: true });
  fs.mkdirSync(BIN, { recursive: true });
  fs.copyFileSync(ffplay, path.join(BIN, GAME_EXE));
  const original = await powerplan.getActivePlan();
  const target = powerplan.listPlans().find((p) => p.guid !== original.guid && /high|ultimate/i.test(p.name)) || powerplan.listPlans().find((p) => p.guid !== original.guid);
  fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ setupDone: true, frameLog: { enabled: false }, detection: { suggest: false } }));
  fs.writeFileSync(path.join(DATA, 'profiles.json'), JSON.stringify({ version: 1, profiles: [{ id: 'm', name: 'Measure Game',
    target: { type: 'exe', exeName: GAME_EXE }, powerPlan: target.guid, pauseProcesses: [], recordFrames: true, notes: '', createdAt: new Date().toISOString() }] }));
  const launchGame = () => start(path.join(BIN, GAME_EXE), ['-hide_banner', '-loglevel', 'quiet', '-an', '-x', '640', '-y', '360',
    '-window_title', 'Framewell Measure Game', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=60']);

  const rows = [];
  try {
    let app = launchApp(DATA, PORT, appDir);
    let cdp = await Cdp.connect(PORT, null);
    const go = (view) => cdp.eval(`document.querySelector('nav button[data-view="${view}"]').click()`);

    setWindowState(app.pid, 'minimized');
    rows.push(await settle(app.pid, 'idle'));
    await cdp.eval('window.close()').catch(() => {});
    cdp.close();
    await sleep(2000);
    if (app.exitCode !== null) {
      console.log('tray      (this version quits when its window closes)');
      app = launchApp(DATA, PORT, appDir);
    } else {
      rows.push(await settle(app.pid, 'tray'));
      launchApp(DATA, PORT, appDir);
    }
    cdp = await Cdp.connect(PORT, null);
    await go('home');
    rows.push(await settle(app.pid, 'hardware'));

    let game = launchGame();
    await waitFor(async () => (await cdp.call('session:status')).active, 15000, 'profile to apply');
    rows.push(await settle(app.pid, 'profile'));
    killTree(game.pid);
    await waitFor(async () => !(await cdp.call('session:status')).active, 15000, 'profile to revert');

    await cdp.call('settings:update', { frameLog: { enabled: true } });
    game = launchGame();
    await waitFor(async () => (await cdp.call('session:status')).active, 15000, 'profile to apply');
    await go('performance');
    rows.push(await settle(app.pid, 'framelog', 45));
    killTree(game.pid);
    await waitFor(async () => !(await cdp.call('session:status')).active, 15000, 'profile to revert');
    cdp.close();
    killTree(app.pid);
  } finally {
    for (const c of children) killTree(c.pid);
    if ((await powerplan.getActivePlan()).guid !== original.guid) await powerplan.setActivePlan(original.guid);
  }
  if (outFile) fs.writeFileSync(outFile, JSON.stringify({ when: new Date().toISOString(), rows }, null, 2));
}

main().catch((err) => {
  console.error(`ERROR: ${err.message}`);
  for (const c of children) killTree(c.pid);
  process.exitCode = 1;
});
