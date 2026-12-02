'use strict';

// Rules for which processes may never be paused, whatever the user lists.
// Pausing any of these could hang Windows, break audio/input, disable security
// software, or get the player kicked by anti-cheat.

const path = require('node:path');

const PROTECTED_NAMES = new Set([
  // Windows core
  'system', 'registry', 'idle', 'smss.exe', 'csrss.exe', 'wininit.exe', 'winlogon.exe',
  'services.exe', 'lsass.exe', 'lsaiso.exe', 'svchost.exe', 'dwm.exe', 'explorer.exe',
  'fontdrvhost.exe', 'sihost.exe', 'ctfmon.exe', 'audiodg.exe', 'conhost.exe',
  'taskhostw.exe', 'runtimebroker.exe', 'searchhost.exe', 'startmenuexperiencehost.exe',
  'shellexperiencehost.exe', 'textinputhost.exe', 'dllhost.exe', 'spoolsv.exe',
  'wudfhost.exe', 'memory compression', 'secure system', 'taskmgr.exe', 'lockapp.exe',
  'logonui.exe', 'userinit.exe', 'smartscreen.exe', 'consent.exe', 'wermgr.exe',
  // Security
  'msmpeng.exe', 'nissrv.exe', 'mssense.exe', 'securityhealthservice.exe',
  'securityhealthsystray.exe', 'sgrmbroker.exe', 'mpdefendercoreservice.exe',
  // Anti-cheat
  'easyanticheat.exe', 'easyanticheat_eos.exe', 'beservice.exe', 'beservice_x64.exe',
  'vgc.exe', 'vgtray.exe', 'faceit.exe', 'faceitservice.exe', 'esportal.exe',
  'eaanticheat.gameservice.exe', 'gameguard.exe', 'xigncode.exe', 'atvi-randgrid_sr.exe',
  // GPU driver helpers
  'nvcontainer.exe', 'nvdisplay.container.exe', 'atiesrxx.exe', 'atieclxx.exe',
  'igfxem.exe', 'amdrsserv.exe',
]);

const PROTECTED_DIRS = ['windows', 'program files\\windows defender', 'programdata\\microsoft\\windows defender'];

const normalizeName = (name) => String(name || '').trim().toLowerCase();

/** Name-only check, used when the user edits the pausable list in Settings. */
function protectedNameReason(name) {
  const n = normalizeName(name);
  if (!n) return 'empty name';
  if (!n.endsWith('.exe')) return 'must be an .exe name';
  if (/[\\/:*?"<>|]/.test(n)) return 'must be a file name, not a path';
  if (PROTECTED_NAMES.has(n)) return 'system, security, driver or anti-cheat process';
  return null;
}

/**
 * Full check for a live process. Returns a reason string when it must not be
 * paused, or null when it is safe to pause.
 *
 * ctx: { systemRoot, sessionId, selfPids:Set, gamePids:Set }
 */
function protectedProcessReason(proc, ctx) {
  const byName = protectedNameReason(proc.name);
  if (byName) return byName;
  if (ctx.selfPids.has(proc.pid)) return 'part of Hitchhound';
  if (ctx.gamePids.has(proc.pid)) return 'part of the game';
  if (!proc.path) return 'path unavailable (owned by another user or protected)';
  if (proc.sessionId !== ctx.sessionId) return 'runs in another session (service)';
  const p = proc.path.toLowerCase();
  const drive = path.parse(p).root;
  const systemRoot = normalizeName(ctx.systemRoot || 'c:\\windows');
  if (p.startsWith(systemRoot + '\\')) return 'located in the Windows folder';
  for (const dir of PROTECTED_DIRS) {
    if (p.startsWith(drive + dir + '\\')) return 'located in a protected system folder';
  }
  return null;
}

/** All descendants of the given roots (inclusive), from a [{pid, ppid}] list. */
function processTree(processes, rootPids) {
  const children = new Map();
  for (const p of processes) {
    if (!children.has(p.ppid)) children.set(p.ppid, []);
    children.get(p.ppid).push(p.pid);
  }
  const out = new Set();
  const stack = [...rootPids];
  while (stack.length) {
    const pid = stack.pop();
    if (out.has(pid)) continue;
    out.add(pid);
    for (const c of children.get(pid) || []) if (c !== pid) stack.push(c);
  }
  return out;
}

module.exports = { normalizeName, protectedNameReason, protectedProcessReason, processTree, PROTECTED_NAMES };
