'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { SessionManager } = require('../src/main/session');
const { SnapshotJournal, applyProfile } = require('../src/main/snapshot');
const { normalizeSettings } = require('../src/main/settings');
const { tempDir, fakeSystem, memoryLog, PLAN_BALANCED, PLAN_HIGH } = require('./helpers');

function harness({ settings = {}, profiles } = {}) {
  const system = fakeSystem({ processes: [{ pid: 200, ppid: 0, name: 'discord.exe', path: 'D:\\Discord\\discord.exe' }] });
  const journal = new SnapshotJournal(path.join(tempDir(), 'pending-snapshot.json'));
  const log = memoryLog();
  const perfCalls = [];
  const perf = { start: (a) => perfCalls.push(['start', a]), stop: async () => { perfCalls.push(['stop']); return null; } };
  const recorder = { status: () => ({ replay: null }), startReplay: async () => {}, stopReplay: async () => {} };
  const s = normalizeSettings({ pausableProcesses: ['discord.exe'], ...settings });
  const list = profiles || [{ id: 'p1', name: 'Game', target: { type: 'exe', exeName: 'game.exe' }, powerPlan: PLAN_HIGH, pauseProcesses: ['discord.exe'], recordFrames: true }];
  const processes = { listProcesses: () => system.state.procs.map((p) => ({ ...p })) };
  const manager = new SessionManager({ getProfiles: () => list, getSettings: () => s, journal, log, system, processes, perf, recorder });
  const launch = (pid = 100) => system.state.procs.push({ pid, ppid: 0, name: 'game.exe', sessionId: 1, startTime: `t${pid}`, path: 'D:\\g\\game.exe' });
  return { system, journal, log, perfCalls, manager, launch };
}

test('a game start applies its profile and its exit restores everything', async (t) => {
  const h = harness();
  t.after(() => clearInterval(h.manager.timer));
  await h.manager.start();
  assert.equal(h.manager.status().active, null);

  h.launch();
  await h.manager.enqueue(() => h.manager.tick());
  assert.equal(h.manager.status().active.profileName, 'Game');
  assert.equal(h.system.state.plan, PLAN_HIGH);
  assert.ok(h.system.state.suspended.has(200));
  assert.deepEqual(h.perfCalls[0], ['start', { gameName: 'Game', processNames: ['game.exe'] }]);

  h.system.exit(100);
  await h.manager.enqueue(() => h.manager.tick());
  assert.equal(h.manager.status().active, null);
  assert.equal(h.system.state.plan, PLAN_BALANCED);
  assert.equal(h.system.state.suspended.size, 0);
  assert.deepEqual(h.perfCalls[1], ['stop']);
  assert.equal(h.journal.read(), null);
});

test('closing the app restores the snapshot while the game keeps running', async () => {
  const h = harness();
  await h.manager.start();
  h.launch();
  await h.manager.enqueue(() => h.manager.tick());
  await h.manager.shutdown();
  assert.equal(h.system.state.plan, PLAN_BALANCED);
  assert.equal(h.system.state.suspended.size, 0);
  assert.equal(h.journal.read(), null);
});

test('a snapshot left by a crash is restored on start', async (t) => {
  const h = harness();
  t.after(() => clearInterval(h.manager.timer));
  h.launch();
  await applyProfile({ profile: { id: 'p1', name: 'Game', powerPlan: PLAN_HIGH, pauseProcesses: ['discord.exe'] }, gamePids: [100], pausable: ['discord.exe'], system: h.system, journal: h.journal, log: h.log });
  h.system.exit(100);
  assert.ok(h.journal.read());

  await h.manager.start();
  assert.equal(h.journal.read(), null);
  assert.equal(h.system.state.plan, PLAN_BALANCED);
  assert.equal(h.system.state.suspended.size, 0);
  assert.ok(h.log.entries.some((e) => e.action === 'snapshot.recover'));
});

test('"Revert now" does not re-apply until the game is restarted', async (t) => {
  const h = harness();
  t.after(() => clearInterval(h.manager.timer));
  await h.manager.start();
  h.launch(100);
  await h.manager.enqueue(() => h.manager.tick());
  await h.manager.revertNow();
  await h.manager.enqueue(() => h.manager.tick());
  assert.equal(h.manager.status().active, null);
  assert.equal(h.system.state.plan, PLAN_BALANCED);

  h.system.exit(100);
  await h.manager.enqueue(() => h.manager.tick());
  h.launch(101);
  await h.manager.enqueue(() => h.manager.tick());
  assert.equal(h.manager.status().active.gamePids[0], 101);
});

test('nothing is applied while watching is turned off', async (t) => {
  const h = harness({ settings: { watchForGames: false } });
  t.after(() => clearInterval(h.manager.timer));
  await h.manager.start();
  h.launch();
  await h.manager.enqueue(() => h.manager.tick());
  assert.equal(h.manager.status().active, null);
  assert.deepEqual(h.system.state.calls, []);
});

test('frame logging follows the global and per-profile switches', async (t) => {
  const h = harness({ settings: { frameLog: { enabled: false } } });
  t.after(() => clearInterval(h.manager.timer));
  await h.manager.start();
  h.launch();
  await h.manager.enqueue(() => h.manager.tick());
  assert.equal(h.perfCalls.filter((c) => c[0] === 'start').length, 0);
});
