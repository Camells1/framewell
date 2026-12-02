'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULTS, normalizeSettings, updateSettings, hotkeyError } = require('../src/main/settings');

test('missing or garbage settings become the defaults', () => {
  for (const raw of [undefined, null, 42, 'x', {}, { hotkeys: 'nope', capture: [] }]) {
    const s = normalizeSettings(raw);
    assert.deepEqual(s.hotkeys, DEFAULTS.hotkeys);
    assert.equal(s.clipFolder, null);
    assert.deepEqual(s.pausableProcesses, []);
    assert.equal(s.capture.fps, 60);
  }
});

test('invalid values fall back per field, valid ones are kept', () => {
  const s = normalizeSettings({
    clipFolder: 'D:\\Clips',
    capture: { fps: 144, quality: 'high', monitor: -1, source: 'window' },
    replay: { seconds: 5, autoStart: true },
    hotkeys: { toggleRecording: 'F9', saveReplay: 'Alt+Shift+S' },
  });
  assert.equal(s.clipFolder, 'D:\\Clips');
  assert.equal(s.capture.fps, 60);
  assert.equal(s.capture.quality, 'high');
  assert.equal(s.capture.monitor, 0);
  assert.equal(s.capture.source, 'window');
  assert.equal(s.replay.seconds, 60);
  assert.equal(s.replay.autoStart, true);
  assert.equal(s.hotkeys.toggleRecording, DEFAULTS.hotkeys.toggleRecording, 'bare F9 is rejected');
  assert.equal(s.hotkeys.saveReplay, 'Alt+Shift+S');
});

test('a disabled hotkey (null) stays disabled', () => {
  assert.equal(normalizeSettings({ hotkeys: { saveReplay: null } }).hotkeys.saveReplay, null);
});

test('protected and malformed names are dropped from the pausable list on load', () => {
  const s = normalizeSettings({ pausableProcesses: ['Discord.exe', 'lsass.exe', 'svchost.exe', 'C:\\x\\a.exe', 'notes.txt', 'discord.exe', 'EasyAntiCheat.exe'] });
  assert.deepEqual(s.pausableProcesses, ['discord.exe']);
});

test('hotkey validation', () => {
  assert.equal(hotkeyError('Control+Alt+F9'), null);
  assert.equal(hotkeyError('Shift+num5'), null);
  assert.equal(hotkeyError('F13'), null);
  assert.match(hotkeyError('F9'), /modifier/);
  assert.match(hotkeyError('A'), /modifier/);
  assert.match(hotkeyError('Control+Control+A'), /repeated/);
  assert.match(hotkeyError('Hyper+A'), /modifier/);
  assert.match(hotkeyError('Control+Enter'), /unsupported key/);
  assert.equal(hotkeyError(''), 'empty');
});

test('updates are validated, not silently fixed', () => {
  const base = normalizeSettings({});
  let r = updateSettings(base, { hotkeys: { toggleRecording: 'F9' } });
  assert.equal(r.errors.length, 1);
  assert.equal(r.settings, base);

  r = updateSettings(base, { hotkeys: { saveReplay: base.hotkeys.toggleRecording } });
  assert.match(r.errors[0], /same hotkey/);

  r = updateSettings(base, { pausableProcesses: ['winlogon.exe'] });
  assert.match(r.errors[0], /winlogon/);

  r = updateSettings(base, { hotkeys: { launchMissiles: 'Alt+M' } });
  assert.match(r.errors[0], /unknown hotkey/);
});

test('partial nested updates keep the other fields', () => {
  const base = normalizeSettings({ capture: { quality: 'high', fps: 30 } });
  const { settings, errors } = updateSettings(base, { capture: { fps: 60 }, clipFolder: 'D:\\Clips' });
  assert.deepEqual(errors, []);
  assert.equal(settings.capture.quality, 'high');
  assert.equal(settings.capture.fps, 60);
  assert.equal(settings.clipFolder, 'D:\\Clips');
  assert.equal(settings.hotkeys.toggleRecording, base.hotkeys.toggleRecording);
});
