'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateProfile, processMatches, findRunningProfile, needsPaths } = require('../src/main/profiles');
const { PLAN_HIGH } = require('./helpers');

const opts = { pausable: ['discord.exe', 'steamwebhelper.exe'], now: () => '2026-01-01T00:00:00.000Z' };

test('an exe profile from a file path', () => {
  const { profile, errors } = validateProfile({
    name: '  Elden Ring ', target: { type: 'exe', exePath: 'D:\\Games\\ELDEN RING\\Game\\eldenring.exe' },
    powerPlan: PLAN_HIGH.toUpperCase(), pauseProcesses: ['Discord.exe', 'discord.exe'], notes: 'max settings',
  }, opts);
  assert.deepEqual(errors, []);
  assert.equal(profile.name, 'Elden Ring');
  assert.equal(profile.target.exeName, 'eldenring.exe');
  assert.equal(profile.powerPlan, PLAN_HIGH);
  assert.deepEqual(profile.pauseProcesses, ['discord.exe']);
  assert.equal(profile.recordFrames, true);
  assert.ok(profile.id);
});

test('a Steam profile needs a numeric app id and an absolute install folder', () => {
  const good = validateProfile({ name: 'CS2', target: { type: 'steam', appId: '730', appName: 'Counter-Strike 2', installDir: 'D:\\SteamLibrary\\steamapps\\common\\cs' } }, opts);
  assert.deepEqual(good.errors, []);
  assert.equal(validateProfile({ name: 'x', target: { type: 'steam', appId: 'abc', installDir: 'D:\\x' } }, opts).errors.length, 1);
  assert.equal(validateProfile({ name: 'x', target: { type: 'steam', appId: '1', installDir: 'relative' } }, opts).errors.length, 1);
});

test('invalid input is reported', () => {
  const { errors } = validateProfile({ name: '', target: { type: 'exe', exeName: 'notes.txt' }, powerPlan: 'turbo', pauseProcesses: ['chrome.exe'] }, opts);
  assert.equal(errors.length, 4);
  assert.equal(validateProfile({ name: 'x' }, opts).errors.length, 1);
});

test('a profile cannot pause its own game', () => {
  const { errors } = validateProfile({ name: 'x', target: { type: 'exe', exeName: 'discord.exe' }, pauseProcesses: ['discord.exe'] }, opts);
  assert.match(errors[0], /own game/);
});

test('editing keeps id and createdAt', () => {
  const { profile } = validateProfile({ id: 'abc', createdAt: '2025-01-01', name: 'x', target: { type: 'exe', exeName: 'x.exe' } }, opts);
  assert.equal(profile.id, 'abc');
  assert.equal(profile.createdAt, '2025-01-01');
  assert.equal(profile.updatedAt, '2026-01-01T00:00:00.000Z');
});

test('exe matching is case-insensitive on the file name', () => {
  const p = { target: { type: 'exe', exeName: 'game.exe' } };
  assert.ok(processMatches(p, { name: 'Game.EXE' }));
  assert.ok(!processMatches(p, { name: 'game2.exe' }));
});

test('steam matching uses the install folder and skips crash handlers', () => {
  const p = { target: { type: 'steam', installDir: 'D:\\Lib\\common\\Game' } };
  assert.ok(processMatches(p, { name: 'Game.exe', path: 'D:\\Lib\\common\\Game\\bin\\Game.exe' }));
  assert.ok(!processMatches(p, { name: 'UnityCrashHandler64.exe', path: 'D:\\Lib\\common\\Game\\UnityCrashHandler64.exe' }));
  assert.ok(!processMatches(p, { name: 'Game.exe', path: 'D:\\Lib\\common\\Game2\\Game.exe' }), 'sibling folder with same prefix');
  assert.ok(!processMatches(p, { name: 'Game.exe', path: null }));
});

test('the first matching profile wins and returns every matching process', () => {
  const profiles = [
    { id: 'a', target: { type: 'exe', exeName: 'a.exe' } },
    { id: 'b', target: { type: 'exe', exeName: 'b.exe' } },
  ];
  const procs = [{ pid: 1, name: 'b.exe' }, { pid: 2, name: 'a.exe' }, { pid: 3, name: 'a.exe' }];
  const match = findRunningProfile(profiles, procs);
  assert.equal(match.profile.id, 'a');
  assert.deepEqual(match.processes.map((p) => p.pid), [2, 3]);
  assert.equal(findRunningProfile(profiles, [{ pid: 9, name: 'c.exe' }]), null);
});

test('paths are only needed for Steam profiles', () => {
  assert.equal(needsPaths([{ target: { type: 'exe' } }]), false);
  assert.equal(needsPaths([{ target: { type: 'steam' } }]), true);
});
