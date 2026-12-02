'use strict';

// Watches for profiled games. When one starts: snapshot, apply the profile, start the
// frame log (and the replay buffer if asked). When it exits, or the app closes: stop
// both and restore the snapshot. All transitions run one at a time through a queue.

const { EventEmitter } = require('node:events');
const { findRunningProfile, needsPaths } = require('./profiles');
const { applyProfile, restoreSnapshot } = require('./snapshot');

const POLL_MS = 2000;

class SessionManager extends EventEmitter {
  /**
   * deps: { getProfiles, getSettings, journal, log, system, processes, perf, recorder }
   * system: snapshot adapter; processes.listProcesses({withPaths}) for matching.
   */
  constructor(deps) {
    super();
    Object.assign(this, deps);
    this.active = null;
    this.queue = Promise.resolve();
    this.timer = null;
    this.ignoredPids = new Set();
    this.lastError = null;
  }

  enqueue(fn) {
    const next = this.queue.then(fn);
    this.queue = next.catch(() => {});
    return next;
  }

  /** Restore anything left over from a crash, then start watching. */
  async start() {
    const leftover = this.journal.read();
    if (leftover) {
      const started = new Date(leftover.startedAt).toLocaleString();
      this.log.write({ action: 'snapshot.recover', detail: `Found unfinished session "${leftover.profileName}" from ${started}; restoring` });
      await this.enqueue(() => restoreSnapshot({ system: this.system, journal: this.journal, log: this.log, reason: 'recovered after an unclean exit' }));
    }
    this.timer = setInterval(() => this.enqueue(() => this.tick()).catch((err) => this.fail(err)), POLL_MS);
    await this.enqueue(() => this.tick());
  }

  fail(err) {
    this.lastError = err.message;
    this.emit('change', this.status());
  }

  async tick() {
    const profiles = this.getProfiles();
    const processes = this.processes.listProcesses({ withPaths: !this.active && needsPaths(profiles) });
    const alive = new Set(processes.map((p) => p.pid));
    for (const pid of this.ignoredPids) if (!alive.has(pid)) this.ignoredPids.delete(pid);

    if (this.active) {
      if (!this.active.gamePids.some((pid) => alive.has(pid))) await this.end('game exited');
      return;
    }
    if (!this.getSettings().watchForGames) return;
    const match = findRunningProfile(profiles, processes.filter((p) => !this.ignoredPids.has(p.pid)));
    if (match) await this.begin(match.profile, match.processes);
  }

  async begin(profile, gameProcs) {
    const gamePids = gameProcs.map((p) => p.pid);
    const settings = this.getSettings();
    const result = await applyProfile({ profile, gamePids, pausable: settings.pausableProcesses, system: this.system, journal: this.journal, log: this.log });
    this.active = { profile, gamePids, startedAt: new Date().toISOString(), result, replayStarted: false };
    this.lastError = null;
    this.log.write({ action: 'session.start', detail: `"${profile.name}" detected (pid ${gamePids.join(', ')}); profile applied` });

    if (settings.frameLog.enabled && profile.recordFrames) {
      const names = [...new Set(gameProcs.map((p) => p.name.toLowerCase()))];
      this.perf.start({ gameName: profile.name, processNames: names });
    }
    if (settings.replay.autoStart && !this.recorder.status().replay) {
      try {
        await this.recorder.startReplay({ gamePids });
        this.active.replayStarted = true;
      } catch (err) {
        this.log.write({ action: 'replay.start', ok: false, error: err.message });
      }
    }
    this.emit('change', this.status());
  }

  async end(reason) {
    const active = this.active;
    if (!active) return null;
    const summary = await this.perf.stop().catch((err) => {
      this.log.write({ action: 'perf.saved', ok: false, error: err.message });
      return null;
    });
    if (active.replayStarted) await this.recorder.stopReplay().catch(() => {});
    await restoreSnapshot({ system: this.system, journal: this.journal, log: this.log, reason });
    this.active = null;
    this.log.write({ action: 'session.end', detail: `"${active.profile.name}" ended (${reason})` });
    this.emit('change', this.status());
    return summary;
  }

  /** User pressed "Revert now": undo, and leave this game instance alone until it exits. */
  revertNow() {
    return this.enqueue(async () => {
      if (this.active) for (const pid of this.active.gamePids) this.ignoredPids.add(pid);
      await this.end('reverted by user');
    });
  }

  /** User pressed "Apply now" for a profile whose game is running but was skipped. */
  applyNow(profileId) {
    return this.enqueue(async () => {
      if (this.active) throw new Error('A profile is already active.');
      const profile = this.getProfiles().find((p) => p.id === profileId);
      if (!profile) throw new Error('Profile not found.');
      const processes = this.processes.listProcesses({ withPaths: needsPaths([profile]) });
      const match = findRunningProfile([profile], processes);
      if (!match) throw new Error(`${profile.name} is not running.`);
      for (const p of match.processes) this.ignoredPids.delete(p.pid);
      await this.begin(profile, match.processes);
    });
  }

  /** Restore the snapshot without touching any running game (used by "Restore now" for leftovers). */
  restorePending(reason) {
    return this.enqueue(() => (this.active ? this.end(reason) : restoreSnapshot({ system: this.system, journal: this.journal, log: this.log, reason })));
  }

  async shutdown(reason = 'Hitchhound closed') {
    clearInterval(this.timer);
    this.timer = null;
    await this.enqueue(() => this.end(reason));
    await this.enqueue(() => restoreSnapshot({ system: this.system, journal: this.journal, log: this.log, reason }));
  }

  status() {
    const a = this.active;
    return {
      active: a ? {
        profileId: a.profile.id,
        profileName: a.profile.name,
        gamePids: a.gamePids,
        startedAt: a.startedAt,
        powerPlan: a.result.powerPlan,
        paused: a.result.paused.map((p) => `${p.name} (${p.pid})`),
        skipped: a.result.skipped,
      } : null,
      pendingSnapshot: !a && Boolean(this.journal.read()),
      lastError: this.lastError,
    };
  }

  /** Name + pids for clips: the active game, or the desktop. */
  captureContext() {
    return this.active ? { gameName: this.active.profile.name, gamePids: this.active.gamePids } : { gameName: 'desktop', gamePids: [] };
  }
}

module.exports = { SessionManager };
