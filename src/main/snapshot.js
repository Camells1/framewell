'use strict';

// Apply a profile and undo it again.
//
// Before touching anything, the previous state is written to a journal file on disk.
// Each change is recorded in the journal *before* it is made, so if Hitchhound crashes
// (or the PC loses power) mid-session, the next launch can still undo everything.
// Undoing something that never happened is harmless: resuming a process that is not
// suspended does nothing, and the power plan is only restored if we were the ones
// who set it.

const { readJson, writeJson } = require('./store');
const { protectedProcessReason, processTree, normalizeName } = require('./protection');
const fs = require('node:fs');

class SnapshotJournal {
  constructor(file) {
    this.file = file;
  }

  read() {
    return readJson(this.file, null);
  }

  begin({ profileId, profileName, gamePids }) {
    if (this.read()) throw new Error('A snapshot is already pending; restore it first.');
    const snap = {
      version: 1,
      startedAt: new Date().toISOString(),
      profileId,
      profileName,
      gamePids,
      powerPlan: null,
      suspended: [],
    };
    writeJson(this.file, snap);
    return snap;
  }

  update(mutator) {
    const snap = this.read();
    if (!snap) throw new Error('No pending snapshot.');
    mutator(snap);
    writeJson(this.file, snap);
    return snap;
  }

  clear() {
    fs.rmSync(this.file, { force: true });
  }
}

/**
 * system: {
 *   getActivePlan(): Promise<{guid, name}>, setActivePlan(guid): Promise,
 *   listProcesses(): [{pid, ppid, name}], describe(pid): {path, sessionId, startTime} | null,
 *   suspend(pid), resume(pid), selfPid, sessionId, systemRoot
 * }
 */
async function applyProfile({ profile, gamePids, pausable, system, journal, log }) {
  journal.begin({ profileId: profile.id, profileName: profile.name, gamePids });
  log.write({ action: 'snapshot.saved', detail: `Saved current state before applying "${profile.name}"` });
  const result = { powerPlan: null, paused: [], skipped: [] };

  if (profile.powerPlan) {
    const current = await system.getActivePlan();
    if (current.guid !== profile.powerPlan) {
      journal.update((s) => { s.powerPlan = { previous: current.guid, previousName: current.name, applied: profile.powerPlan }; });
      try {
        await system.setActivePlan(profile.powerPlan);
        const now = await system.getActivePlan();
        result.powerPlan = { from: current.guid, to: profile.powerPlan, fromName: current.name, toName: now.name };
        log.write({ action: 'powerplan.set', detail: `Power plan ${current.name} -> ${now.name}`, from: current.guid, to: profile.powerPlan });
      } catch (err) {
        journal.update((s) => { s.powerPlan = null; });
        log.write({ action: 'powerplan.set', ok: false, error: err.message });
      }
    }
  }

  const allowed = new Set(pausable);
  const wanted = new Set(profile.pauseProcesses.filter((n) => allowed.has(n)));
  for (const n of profile.pauseProcesses) {
    if (!allowed.has(n)) {
      result.skipped.push({ name: n, reason: 'no longer on the pausable list' });
      log.write({ action: 'process.skip', ok: false, detail: `${n} not paused: no longer on the pausable list` });
    }
  }
  if (wanted.size) {
    const processes = system.listProcesses();
    const ctx = {
      systemRoot: system.systemRoot,
      sessionId: system.sessionId,
      selfPids: processTree(processes, [system.selfPid]),
      gamePids: processTree(processes, gamePids),
    };
    for (const p of processes) {
      const name = normalizeName(p.name);
      if (!wanted.has(name)) continue;
      const info = system.describe(p.pid);
      const reason = protectedProcessReason({ pid: p.pid, name, path: info?.path, sessionId: info?.sessionId }, ctx);
      if (reason || !info?.startTime) {
        const why = reason || 'process exited';
        result.skipped.push({ name, pid: p.pid, reason: why });
        log.write({ action: 'process.skip', ok: false, detail: `${name} (${p.pid}) not paused: ${why}` });
        continue;
      }
      const entry = { pid: p.pid, name, startTime: info.startTime };
      journal.update((s) => { s.suspended.push(entry); });
      try {
        system.suspend(p.pid);
        result.paused.push(entry);
        log.write({ action: 'process.pause', detail: `Paused ${name} (${p.pid})`, pid: p.pid, name });
      } catch (err) {
        journal.update((s) => { s.suspended = s.suspended.filter((e) => e.pid !== p.pid); });
        log.write({ action: 'process.pause', ok: false, detail: `${name} (${p.pid})`, error: err.message });
      }
    }
  }
  return result;
}

/**
 * Undo whatever the pending snapshot recorded. Safe to call when nothing is pending.
 * Items that could not be undone but may still need it stay in the journal for a retry.
 */
async function restoreSnapshot({ system, journal, log, reason }) {
  const snap = journal.read();
  if (!snap) return null;
  const result = { resumed: [], gone: [], failed: [], powerPlan: null };

  for (const entry of [...snap.suspended].reverse()) {
    const info = system.describe(entry.pid);
    if (!info || info.startTime !== entry.startTime) {
      result.gone.push(entry);
      log.write({ action: 'process.resume', detail: `${entry.name} (${entry.pid}) already exited; nothing to resume` });
      continue;
    }
    try {
      system.resume(entry.pid);
      result.resumed.push(entry);
      log.write({ action: 'process.resume', detail: `Resumed ${entry.name} (${entry.pid})`, pid: entry.pid, name: entry.name });
    } catch (err) {
      result.failed.push(entry);
      log.write({ action: 'process.resume', ok: false, detail: `${entry.name} (${entry.pid})`, error: err.message });
    }
  }

  let planFailed = false;
  if (snap.powerPlan) {
    try {
      const current = await system.getActivePlan();
      if (current.guid === snap.powerPlan.applied) {
        await system.setActivePlan(snap.powerPlan.previous);
        result.powerPlan = { from: current.guid, to: snap.powerPlan.previous };
        log.write({ action: 'powerplan.restore', detail: `Power plan restored to ${snap.powerPlan.previousName}`, from: current.guid, to: snap.powerPlan.previous });
      } else {
        result.powerPlan = { leftAs: current.guid };
        log.write({ action: 'powerplan.restore', detail: `Power plan was changed outside Hitchhound (now ${current.name}); left as is` });
      }
    } catch (err) {
      planFailed = true;
      log.write({ action: 'powerplan.restore', ok: false, error: err.message });
    }
  }

  if (result.failed.length || planFailed) {
    journal.update((s) => {
      s.suspended = result.failed;
      if (!planFailed) s.powerPlan = null;
    });
    log.write({ action: 'snapshot.restore', ok: false, detail: `Partly restored (${reason}); will retry` });
  } else {
    journal.clear();
    log.write({ action: 'snapshot.restore', detail: `Restored state from "${snap.profileName}" (${reason})` });
  }
  return result;
}

module.exports = { SnapshotJournal, applyProfile, restoreSnapshot };
