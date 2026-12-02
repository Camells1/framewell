'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSettings, updateSettings, resetSettings, HOME_PANELS } = require('../src/main/settings');
const { namingPatternError, applyPattern, uniqueName } = require('../src/main/names');
const { draftFromTemplate, describeChanges, PLANS } = require('../src/main/templates');
const { buildExport, parseImport } = require('../src/main/transfer');

const date = new Date(2026, 4, 9, 21, 5, 3);

test('appearance: theme and accent are validated', () => {
  const s = normalizeSettings({ appearance: { theme: 'neon', accent: 'red' } });
  assert.equal(s.appearance.theme, 'system');
  assert.equal(s.appearance.accent, '#ffb547');
  assert.equal(normalizeSettings({ appearance: { theme: 'light', accent: '#62B6FF' } }).appearance.accent, '#62b6ff');
  assert.match(updateSettings(s, { appearance: { accent: 'blue' } }).errors[0], /accent/);
  assert.equal(updateSettings(s, { appearance: { theme: 'dark' } }).settings.appearance.accent, '#ffb547', 'other appearance fields kept');
});

test('home panels keep the saved order, drop unknown ids and add missing ones', () => {
  const s = normalizeSettings({ home: { panels: [{ id: 'clips', visible: false }, { id: 'bogus' }, { id: 'rig' }, { id: 'clips' }] } });
  assert.deepEqual(s.home.panels.map((p) => p.id), ['clips', 'rig', ...HOME_PANELS.filter((id) => !['clips', 'rig'].includes(id))]);
  assert.equal(s.home.panels[0].visible, false);
  assert.equal(s.home.panels[1].visible, true);
});

test('frame-log display options', () => {
  const s = normalizeSettings({ frameLog: { enabled: false, units: 'ms', windowSeconds: 120 } });
  assert.deepEqual(s.frameLog, { enabled: false, units: 'ms', windowSeconds: 120 });
  assert.equal(normalizeSettings({ frameLog: { windowSeconds: 7 } }).frameLog.windowSeconds, 60);
});

test('reset keeps folder, tools, pausable list and setup state only', () => {
  const s = normalizeSettings({ setupDone: true, clipFolder: 'D:\\Clips', pausableProcesses: ['discord.exe'], appearance: { theme: 'light' }, clipNaming: '{date}', tools: { ffmpegPath: 'D:\\ff.exe' } });
  const r = resetSettings(s);
  assert.equal(r.appearance.theme, 'system');
  assert.equal(r.clipNaming, '{game}-{date}-{time}');
  assert.equal(r.clipFolder, 'D:\\Clips');
  assert.deepEqual(r.pausableProcesses, ['discord.exe']);
  assert.equal(r.tools.ffmpegPath, 'D:\\ff.exe');
  assert.equal(r.setupDone, true);
});

test('clip naming patterns', () => {
  assert.equal(namingPatternError('{game}-{date}-{time}'), null);
  assert.equal(namingPatternError('clip [{game}] {date}'), null);
  assert.match(namingPatternError('{fps}'), /unknown token/);
  assert.match(namingPatternError('clip'), /needs at least one/);
  assert.match(namingPatternError('{game}/x'), /only letters/);
  assert.match(namingPatternError(''), /empty/);
  assert.equal(applyPattern('{game} {date} at {time}', 'Elden Ring', date), 'elden-ring 2026-05-09 at 210503');
  assert.equal(uniqueName('CS2', '.mp4', (n) => n === 'cs2_210503.mp4', date, '{game}_{time}'), 'cs2_210503-2.mp4');
  assert.match(updateSettings(normalizeSettings({}), { clipNaming: '{nope}' }).errors[0], /clip naming/);
});

const plans = [
  { guid: PLANS.balanced, name: 'Balanced', active: true },
  { guid: PLANS.high, name: 'High performance', active: false },
  { guid: PLANS.saver, name: 'Power saver', active: false },
];

test('templates only use plans this PC has', () => {
  const perf = draftFromTemplate('performance', { plans, pausable: ['discord.exe'] });
  assert.equal(perf.powerPlan, PLANS.high, 'falls back from Ultimate to High performance');
  assert.deepEqual(perf.pauseProcesses, ['discord.exe']);
  assert.equal(draftFromTemplate('balanced', { plans, pausable: ['discord.exe'] }).pauseProcesses.length, 0);
  assert.equal(draftFromTemplate('quiet', { plans: [plans[0]], pausable: [] }).powerPlan, PLANS.balanced);
  assert.equal(draftFromTemplate('performance', { plans: [], pausable: [] }).powerPlan, null);
  assert.throws(() => draftFromTemplate('turbo', { plans, pausable: [] }), /Unknown template/);
});

test('the preview says exactly what will change', () => {
  const items = describeChanges(
    { powerPlan: PLANS.high, pauseProcesses: ['discord.exe', 'gone.exe', 'removed.exe'], recordFrames: true },
    { plans, running: [{ name: 'Discord.exe' }, { name: 'discord.exe' }], pausable: ['discord.exe', 'gone.exe'] },
  );
  const text = items.map((i) => i.text).join('\n');
  assert.match(text, /from Balanced to High performance/);
  assert.match(text, /Pause discord.exe \(2 running now\)/);
  assert.match(text, /gone.exe if it is running/);
  assert.match(text, /removed.exe will not be paused/);
  assert.match(text, /Nothing else changes/);
  assert.match(describeChanges({ powerPlan: PLANS.balanced, pauseProcesses: [] }, { plans, running: [], pausable: [] })[0].text, /already Balanced/);
});

test('export then import round-trips settings and profiles', () => {
  const settings = normalizeSettings({ clipFolder: 'D:\\Clips', pausableProcesses: ['discord.exe'], appearance: { accent: '#5fd3a0' }, tools: { ffmpegPath: 'X:\\ff.exe' } });
  const profiles = [{ id: 'a', name: 'CS2', target: { type: 'exe', exeName: 'cs2.exe' }, powerPlan: PLANS.high, pauseProcesses: ['discord.exe'], recordFrames: true, notes: '' }];
  const file = JSON.stringify(buildExport(settings, profiles, '0.2.0'));
  assert.ok(!file.includes('ff.exe'), 'machine-specific tool paths are not exported');

  const here = normalizeSettings({ tools: { presentMonPath: 'Y:\\pm.exe' } });
  const res = parseImport(file, here);
  assert.equal(res.errors, undefined);
  assert.equal(res.settings.appearance.accent, '#5fd3a0');
  assert.equal(res.settings.tools.presentMonPath, 'Y:\\pm.exe');
  assert.equal(res.profiles[0].name, 'CS2');
  assert.deepEqual(res.newPausable, ['discord.exe'], 'names never confirmed on this PC are reported');
});

test('bad import files are rejected with a clear reason', () => {
  const here = normalizeSettings({});
  assert.match(parseImport('{not json', here).errors[0], /not valid JSON/);
  assert.match(parseImport('{"hello":1}', here).errors[0], /not a Hitchhound export/);
  assert.match(parseImport('{"format":"hitchhound-backup","version":9}', here).errors[0], /version 9/);
  assert.match(parseImport('{"format":"hitchhound-backup","version":1,"settings":{},"profiles":{}}', here).errors[0], /profiles/);
  const bad = parseImport(JSON.stringify({
    format: 'hitchhound-backup', version: 1,
    settings: { pausableProcesses: ['lsass.exe'] },
    profiles: [{ name: 'X', target: { type: 'exe', exeName: 'x.exe' }, pauseProcesses: ['chrome.exe'] }, { name: '' }],
  }), here);
  assert.equal(bad.errors.length, 3);
  assert.match(bad.errors[0], /lsass.exe is not allowed/);
  assert.match(bad.errors[1], /Profile 1 \("X"\).*chrome.exe/);
  assert.match(bad.errors[2], /Profile 2/);
});
