'use strict';

const path = require('node:path');
const win32 = require('./win32');
const powerplan = require('./powerplan');
const { powershellJson } = require('./exec');
const { protectedNameReason } = require('../protection');

/** Path, session and start time for one process, or null if it is gone or cannot be opened. */
function describe(pid) {
  const startTime = win32.startTime(pid);
  if (!startTime) return null;
  return { path: win32.imagePath(pid), sessionId: win32.sessionId(pid), startTime };
}

/** Process list with image paths. Paths cost one OpenProcess each, so only ask when needed. */
function listProcesses({ withPaths = false } = {}) {
  const list = win32.listProcesses();
  if (withPaths) for (const p of list) p.path = win32.imagePath(p.pid);
  return list;
}

/** Processes with a visible top-level window: the "pick a running game" list. */
async function windowedApps() {
  const rows = await powershellJson(
    "@(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | Select-Object Id,ProcessName,Path,MainWindowTitle) | ConvertTo-Json -Compress",
  );
  const sysRoot = (process.env.SystemRoot || 'C:\\Windows').toLowerCase();
  return (Array.isArray(rows) ? rows : rows ? [rows] : [])
    .filter((r) => r.Path && !r.Path.toLowerCase().startsWith(sysRoot + '\\') && r.Id !== process.pid)
    .map((r) => ({ pid: r.Id, name: path.win32.basename(r.Path).toLowerCase(), path: r.Path, title: r.MainWindowTitle }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

/** Title of the main window of any of the given processes, for window capture. */
async function mainWindowTitle(pids) {
  if (!pids.length) return null;
  const list = pids.map(Number).filter(Number.isInteger).join(',');
  const title = await powershellJson(
    `$p = Get-Process -Id ${list} -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | Select-Object -First 1; ConvertTo-Json -Compress -InputObject ([string]$p.MainWindowTitle)`,
  );
  return title || null;
}

/** Distinct names of running processes that could be put on the pausable list. */
function pausableCandidates() {
  const sessionId = win32.sessionId(process.pid);
  const sysRoot = (process.env.SystemRoot || 'C:\\Windows').toLowerCase() + '\\';
  const names = new Map();
  for (const p of win32.listProcesses()) {
    const name = p.name.toLowerCase();
    if (names.has(name) || protectedNameReason(name)) continue;
    if (win32.sessionId(p.pid) !== sessionId) continue;
    const full = win32.imagePath(p.pid);
    if (!full || full.toLowerCase().startsWith(sysRoot)) continue;
    names.set(name, full);
  }
  return [...names].map(([name, full]) => ({ name, path: full })).sort((a, b) => a.name.localeCompare(b.name));
}

/** The real-system adapter used by snapshot.applyProfile / restoreSnapshot. */
function systemAdapter() {
  return {
    getActivePlan: powerplan.getActivePlan,
    setActivePlan: powerplan.setActivePlan,
    listProcesses: () => win32.listProcesses(),
    describe,
    suspend: win32.suspend,
    resume: win32.resume,
    selfPid: process.pid,
    sessionId: win32.sessionId(process.pid),
    systemRoot: process.env.SystemRoot || 'C:\\Windows',
  };
}

module.exports = { describe, listProcesses, windowedApps, mainWindowTitle, pausableCandidates, systemAdapter };
