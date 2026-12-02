'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { SnapshotJournal, applyProfile, restoreSnapshot } = require('../src/main/snapshot');
const { tempDir, fakeSystem, memoryLog, PLAN_BALANCED, PLAN_HIGH } = require('./helpers');

const GAME = { pid: 100, ppid: 50, name: 'game.exe', path: 'D:\\Games\\game.exe' };
const DISCORD = { pid: 200, ppid: 50, name: 'discord.exe', path: 'C:\\Users\\me\\AppData\\Local\\Discord\\discord.exe' };
const DISCORD2 = { pid: 201, ppid: 200, name: 'discord.exe', path: 'C:\\Users\\me\\AppData\\Local\\Discord\\discord.exe' };
const UPDATER = { pid: 300, ppid: 50, name: 'updater.exe', path: 'D:\\Tools\\updater.exe' };

function profile(overrides = {}) {
  return { id: 'p1', name: 'Game', powerPlan: PLAN_HIGH, pauseProcesses: ['discord.exe'], ...overrides };
}

function setup(processes = [GAME, DISCORD, DISCORD2, UPDATER]) {
  const dir = tempDir();
  return { dir, journal: new SnapshotJournal(path.join(dir, 'pending-snapshot.json')), system: fakeSystem({ processes }), log: memoryLog() };
}

test('apply switches the plan, pauses listed processes, and restore undoes all of it', async () => {
  const { journal, system, log } = setup();
  const result = await applyProfile({ profile: profile(), gamePids: [100], pausable: ['discord.exe'], system, journal, log });

  assert.equal(system.state.plan, PLAN_HIGH);
  assert.deepEqual(result.paused.map((p) => p.pid).sort(), [200, 201]);
  assert.deepEqual([...system.state.suspended.keys()].sort(), [200, 201]);
  assert.ok(journal.read(), 'journal exists while the profile is active');

  const restored = await restoreSnapshot({ system, journal, log, reason: 'test' });
  assert.equal(system.state.plan, PLAN_BALANCED);
  assert.equal(system.state.suspended.size, 0);
  assert.equal(restored.resumed.length, 2);
  assert.equal(journal.read(), null, 'journal removed after a full restore');
});

test('the journal is written before any change is made', async () => {
  const { journal, system, log } = setup();
  const seen = [];
  const origSet = system.setActivePlan;
  system.setActivePlan = async (g) => { seen.push(['plan', journal.read()?.powerPlan?.previous]); return origSet(g); };
  const origSuspend = system.suspend;
  system.suspend = (pid) => { seen.push(['suspend', journal.read().suspended.some((e) => e.pid === pid)]); return origSuspend(pid); };

  await applyProfile({ profile: profile(), gamePids: [100], pausable: ['discord.exe'], system, journal, log });
  assert.deepEqual(seen, [['plan', PLAN_BALANCED], ['suspend', true], ['suspend', true]]);
});

test('a crash after applying is undone by a fresh journal on next launch', async () => {
  const { dir, journal, system, log } = setup();
  await applyProfile({ profile: profile(), gamePids: [100], pausable: ['discord.exe'], system, journal, log });

  const afterRestart = new SnapshotJournal(path.join(dir, 'pending-snapshot.json'));
  await restoreSnapshot({ system, journal: afterRestart, log, reason: 'recovered' });
  assert.equal(system.state.plan, PLAN_BALANCED);
  assert.equal(system.state.suspended.size, 0);
  assert.equal(fs.existsSync(path.join(dir, 'pending-snapshot.json')), false);
});

test('only processes on the pausable list are paused', async () => {
  const { journal, system, log } = setup();
  const result = await applyProfile({
    profile: profile({ pauseProcesses: ['discord.exe', 'updater.exe'] }), gamePids: [100], pausable: ['discord.exe'], system, journal, log,
  });
  assert.ok(!system.state.suspended.has(300));
  assert.deepEqual(result.skipped.map((s) => s.name), ['updater.exe']);
});

test('protected, system-folder, other-session, game and self processes are never paused', async () => {
  const procs = [
    GAME,
    { pid: 101, ppid: 100, name: 'helper.exe', path: 'D:\\Games\\helper.exe' },
    { pid: 400, ppid: 4, name: 'svchost.exe', path: 'C:\\Windows\\System32\\svchost.exe' },
    { pid: 401, ppid: 4, name: 'tool.exe', path: 'C:\\Windows\\tool.exe' },
    { pid: 402, ppid: 4, name: 'svc.exe', path: 'D:\\svc.exe', sessionId: 0 },
    { pid: 403, ppid: 4, name: 'hidden.exe', path: null },
    { pid: 2, ppid: 1, name: 'ui.exe', path: 'D:\\Stillframe\\ui.exe' },
  ];
  const { journal, system, log } = setup(procs);
  const names = ['helper.exe', 'svchost.exe', 'tool.exe', 'svc.exe', 'hidden.exe', 'ui.exe'];
  const result = await applyProfile({ profile: profile({ powerPlan: null, pauseProcesses: names }), gamePids: [100], pausable: names, system, journal, log });

  assert.equal(system.state.suspended.size, 0);
  assert.deepEqual(result.paused, []);
  const reasons = Object.fromEntries(result.skipped.map((s) => [s.name, s.reason]));
  assert.match(reasons['helper.exe'], /game/);
  assert.match(reasons['svchost.exe'], /system/);
  assert.match(reasons['tool.exe'], /Windows folder/);
  assert.match(reasons['svc.exe'], /session/);
  assert.match(reasons['hidden.exe'], /path unavailable/);
  assert.match(reasons['ui.exe'], /Stillframe/);
});

test('a process that exited, or whose pid was reused, is not resumed', async () => {
  const { journal, system, log } = setup();
  await applyProfile({ profile: profile(), gamePids: [100], pausable: ['discord.exe'], system, journal, log });
  system.exit(200);
  system.state.procs.push({ pid: 200, ppid: 0, name: 'other.exe', sessionId: 1, startTime: 'new' });

  const res = await restoreSnapshot({ system, journal, log, reason: 'test' });
  assert.deepEqual(res.gone.map((g) => g.pid), [200]);
  assert.deepEqual(res.resumed.map((g) => g.pid), [201]);
  assert.ok(!system.state.calls.some(([op, pid]) => op === 'resume' && pid === 200));
});

test('a power plan changed by the user during the session is left alone', async () => {
  const { journal, system, log } = setup();
  await applyProfile({ profile: profile({ pauseProcesses: [] }), gamePids: [100], pausable: [], system, journal, log });
  system.state.plan = 'a1841308-3541-4fab-bc81-f71556f20b4a';
  const res = await restoreSnapshot({ system, journal, log, reason: 'test' });
  assert.equal(system.state.plan, 'a1841308-3541-4fab-bc81-f71556f20b4a');
  assert.ok(res.powerPlan.leftAs);
});

test('nothing is recorded for a plan that is already active', async () => {
  const { journal, system, log } = setup();
  system.state.plan = PLAN_HIGH;
  await applyProfile({ profile: profile({ pauseProcesses: [] }), gamePids: [100], pausable: [], system, journal, log });
  assert.equal(journal.read().powerPlan, null);
  assert.deepEqual(system.state.calls, []);
});

test('a failed resume stays in the journal for a retry', async () => {
  const { journal, system, log } = setup();
  await applyProfile({ profile: profile(), gamePids: [100], pausable: ['discord.exe'], system, journal, log });
  const resume = system.resume;
  system.resume = (pid) => { if (pid === 201) throw new Error('access denied'); return resume(pid); };

  await restoreSnapshot({ system, journal, log, reason: 'test' });
  assert.deepEqual(journal.read().suspended.map((e) => e.pid), [201]);
  assert.equal(journal.read().powerPlan, null, 'plan restored, so not retried');

  system.resume = resume;
  await restoreSnapshot({ system, journal, log, reason: 'retry' });
  assert.equal(journal.read(), null);
  assert.equal(system.state.suspended.size, 0);
});

test('a second apply is refused while a snapshot is pending', async () => {
  const { journal, system, log } = setup();
  await applyProfile({ profile: profile(), gamePids: [100], pausable: ['discord.exe'], system, journal, log });
  await assert.rejects(() => applyProfile({ profile: profile(), gamePids: [100], pausable: ['discord.exe'], system, journal, log }), /already pending/);
});

test('restore with nothing pending is a no-op', async () => {
  const { journal, system, log } = setup();
  assert.equal(await restoreSnapshot({ system, journal, log, reason: 'test' }), null);
  assert.deepEqual(system.state.calls, []);
});

test('every change and undo is logged', async () => {
  const { journal, system, log } = setup();
  await applyProfile({ profile: profile(), gamePids: [100], pausable: ['discord.exe'], system, journal, log });
  await restoreSnapshot({ system, journal, log, reason: 'test' });
  const actions = log.entries.map((e) => e.action);
  assert.deepEqual(actions, ['snapshot.saved', 'powerplan.set', 'process.pause', 'process.pause', 'process.resume', 'process.resume', 'powerplan.restore', 'snapshot.restore']);
});

test('a corrupt journal is set aside rather than crashing', () => {
  const dir = tempDir();
  const file = path.join(dir, 'pending-snapshot.json');
  fs.writeFileSync(file, '{"version":1,"suspended":[{"pid":');
  const journal = new SnapshotJournal(file);
  assert.equal(journal.read(), null);
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('pending-snapshot.json.corrupt-')));
});
