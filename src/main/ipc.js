'use strict';

// Every call the UI can make. The renderer is sandboxed and only reaches the system
// through these handlers; each one validates its input.

const { ipcMain, dialog, shell, screen } = require('electron');
const fs = require('node:fs');
const { validateProfile } = require('./profiles');
const { updateSettings, resetSettings } = require('./settings');
const { features } = require('./edition');
const { TEMPLATES, draftFromTemplate, describeChanges } = require('./templates');
const { buildExport, parseImport } = require('./transfer');
const { protectedNameReason, normalizeName } = require('./protection');
const { detectHardware, nvidiaTelemetry } = require('./system/hardware');
const powerplan = require('./system/powerplan');
const steam = require('./system/steam');
const { listClips, clipPath } = require('./clips/library');
const { audioDevices } = require('./clips/ffmpeg');
const { locatePresentMon } = require('./perf/presentmon');

function registerIpc(ctx) {
  const { app, store, log, sessionManager, perf, recorder, hotkeys, processes, scanner, dataDir, vendor, getWindow } = ctx;

  const handle = (channel, fn) => ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return { ok: true, value: await fn(...args) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  let hardwareCache = null;

  handle('app:info', async () => ({
    version: app.getVersion(),
    dataDir,
    presentMon: locatePresentMon({ configuredPath: store.settings.tools.presentMonPath, vendorDir: vendor }),
    clipEnv: await recorder.environment(),
    displays: screen.getAllDisplays().length,
    features: { maxFps: features.maxFps, qualities: features.qualities },
  }));

  handle('app:quit', () => { setImmediate(() => app.quit()); });

  handle('hardware:get', async (refresh) => {
    if (!hardwareCache || refresh) hardwareCache = detectHardware();
    try {
      return await hardwareCache;
    } catch (err) {
      hardwareCache = null;
      throw err;
    }
  });
  handle('hardware:telemetry', () => nvidiaTelemetry());
  handle('powerplans:list', () => powerplan.listPlans());

  // Profiles
  handle('profiles:list', () => store.profiles);
  handle('profiles:save', (input) => {
    const { profile, errors } = validateProfile(input || {}, { pausable: store.settings.pausableProcesses });
    if (errors.length) throw new Error(errors.join(' '));
    const existing = store.profiles.findIndex((p) => p.id === profile.id);
    const next = [...store.profiles];
    if (existing >= 0) next[existing] = { ...profile, createdAt: store.profiles[existing].createdAt };
    else next.push(profile);
    store.saveProfiles(next);
    return profile;
  });
  handle('profiles:delete', (id) => {
    if (sessionManager.active?.profile.id === id) throw new Error('This profile is active. Revert it first.');
    store.saveProfiles(store.profiles.filter((p) => p.id !== id));
  });
  handle('profiles:move', (id, delta) => {
    const list = [...store.profiles];
    const i = list.findIndex((p) => p.id === id);
    const j = i + Math.sign(delta);
    if (i < 0 || j < 0 || j >= list.length) return list;
    [list[i], list[j]] = [list[j], list[i]];
    store.saveProfiles(list);
    return list;
  });
  handle('profiles:pickExe', async () => {
    const res = await dialog.showOpenDialog(getWindow(), {
      title: 'Choose the game executable',
      filters: [{ name: 'Programs', extensions: ['exe'] }],
      properties: ['openFile'],
    });
    return res.canceled ? null : res.filePaths[0];
  });
  handle('apps:windowed', () => processes.windowedApps());
  handle('steam:games', () => steam.installedGames());

  // Session
  handle('session:status', () => sessionManager.status());
  handle('session:revert', () => sessionManager.revertNow());
  handle('session:apply', (id) => sessionManager.applyNow(id));
  handle('session:restorePending', () => sessionManager.restorePending('restored by user'));

  // Frame logs
  handle('perf:live', () => ({ ...perf.live(), available: perf.available() }));
  handle('perf:list', () => perf.list());
  handle('perf:get', (id) => perf.get(id));
  handle('perf:showCsv', (id) => {
    const p = perf.csvPath(id);
    if (p) shell.showItemInFolder(p);
  });
  handle('perf:delete', (id) => {
    perf.remove(id);
    return true;
  });

  // Clips
  handle('clips:list', (limit) => listClips(store.settings.clipFolder, Number.isInteger(limit) ? Math.min(limit, 500) : 100));
  handle('clips:status', () => recorder.status());
  handle('clips:toggleRecording', () => recorder.toggleRecording(sessionManager.captureContext()));
  handle('clips:startReplay', () => recorder.startReplay(sessionManager.captureContext()));
  handle('clips:stopReplay', () => recorder.stopReplay());
  handle('clips:saveReplay', () => recorder.saveReplay(sessionManager.captureContext()));
  handle('clips:play', async (name) => {
    const p = clipPath(store.settings.clipFolder, name);
    if (!p) throw new Error('Clip not found.');
    const err = await shell.openPath(p);
    if (err) throw new Error(err);
  });
  handle('clips:openFolder', async () => {
    if (!store.settings.clipFolder) throw new Error('No clip folder chosen yet.');
    const err = await shell.openPath(store.settings.clipFolder);
    if (err) throw new Error(err);
  });
  handle('clips:delete', async (name) => {
    const p = clipPath(store.settings.clipFolder, name);
    if (!p) throw new Error('Clip not found.');
    if (recorder.recording?.file === p) throw new Error('This clip is still recording.');
    await shell.trashItem(p);
    log.write({ action: 'clip.delete', detail: `Moved ${name} to the Recycle Bin` });
    return true;
  });
  handle('clips:audioDevices', async () => {
    const env = await recorder.environment();
    return env.ffmpeg ? audioDevices(env.ffmpeg) : [];
  });

  // Settings
  handle('settings:get', () => ({ settings: store.settings, hotkeys: store.hotkeyState }));
  handle('settings:update', (patch) => {
    if (!patch || typeof patch !== 'object') throw new Error('Nothing to update.');
    if ('pausableProcesses' in patch) {
      // Adding names goes through settings:addPausable so the user always sees the warning.
      const current = new Set(store.settings.pausableProcesses);
      if (patch.pausableProcesses.some((n) => !current.has(normalizeName(n)))) throw new Error('Use "Add" to allow a new process.');
    }
    const { settings, errors } = updateSettings(store.settings, patch);
    if (errors.length) throw new Error(errors.join(' '));
    store.saveSettings(settings);
    if (patch.hotkeys) store.hotkeyState = hotkeys.apply(settings.hotkeys);
    if (patch.tools?.ffmpegPath !== undefined) recorder.env = null;
    return { settings, hotkeys: store.hotkeyState };
  });
  handle('settings:addPausable', async (rawName) => {
    const name = normalizeName(rawName);
    const reason = protectedNameReason(name);
    if (reason) throw new Error(`${name} cannot be paused: ${reason}.`);
    if (store.settings.pausableProcesses.includes(name)) return store.settings;
    const { response } = await dialog.showMessageBox(getWindow(), {
      type: 'warning',
      buttons: ['Allow pausing', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: `Allow Framewell to pause ${name}?`,
      detail: 'While a profile that lists it is active, every running copy of this program is frozen (it uses no CPU and does not respond) and is resumed when the game closes.\n\nOnly add programs you are happy to freeze, such as launchers, updaters or chat apps you do not need in-game. If it holds a voice call or a download, that will stall.',
    });
    if (response !== 0) return store.settings;
    const { settings, errors } = updateSettings(store.settings, { pausableProcesses: [...store.settings.pausableProcesses, name] });
    if (errors.length) throw new Error(errors.join(' '));
    store.saveSettings(settings);
    log.write({ action: 'settings.pausable', detail: `${name} added to the pausable list` });
    return settings;
  });
  handle('settings:removePausable', (rawName) => {
    const name = normalizeName(rawName);
    const { settings } = updateSettings(store.settings, { pausableProcesses: store.settings.pausableProcesses.filter((n) => n !== name) });
    store.saveSettings(settings);
    log.write({ action: 'settings.pausable', detail: `${name} removed from the pausable list` });
    return settings;
  });
  handle('settings:pausableCandidates', () => processes.pausableCandidates());
  handle('settings:pickClipFolder', async () => {
    const res = await dialog.showOpenDialog(getWindow(), { title: 'Choose where clips are saved', properties: ['openDirectory', 'createDirectory'] });
    if (res.canceled) return store.settings;
    const { settings } = updateSettings(store.settings, { clipFolder: res.filePaths[0] });
    store.saveSettings(settings);
    return settings;
  });
  handle('settings:pickTool', async (kind) => {
    const names = { ffmpeg: 'ffmpeg.exe', presentMon: 'PresentMon.exe' };
    if (!names[kind]) throw new Error('Unknown tool.');
    const res = await dialog.showOpenDialog(getWindow(), {
      title: `Locate ${names[kind]}`, filters: [{ name: 'Programs', extensions: ['exe'] }], properties: ['openFile'],
    });
    if (res.canceled) return store.settings;
    const key = kind === 'ffmpeg' ? 'ffmpegPath' : 'presentMonPath';
    const { settings } = updateSettings(store.settings, { tools: { [key]: res.filePaths[0] } });
    store.saveSettings(settings);
    if (kind === 'ffmpeg') recorder.env = null;
    return settings;
  });
  handle('settings:openDataDir', () => shell.openPath(dataDir));
  handle('settings:reset', () => {
    const settings = resetSettings(store.settings);
    store.saveSettings(settings);
    store.hotkeyState = hotkeys.apply(settings.hotkeys);
    log.write({ action: 'settings.reset', detail: 'Settings reset to defaults (clip folder, tool paths and pausable list kept)' });
    return { settings, hotkeys: store.hotkeyState };
  });

  // Templates and previews
  handle('templates:list', () => TEMPLATES.map(({ id, name, blurb }) => ({ id, name, blurb })));
  handle('templates:draft', (id) => draftFromTemplate(id, { plans: powerplan.listPlans(), pausable: store.settings.pausableProcesses }));
  handle('profiles:preview', (input) => describeChanges({
    powerPlan: input?.powerPlan || null,
    pauseProcesses: Array.isArray(input?.pauseProcesses) ? input.pauseProcesses.map(normalizeName) : [],
    recordFrames: input?.recordFrames !== false,
  }, { plans: powerplan.listPlans(), running: processes.listProcesses(), pausable: store.settings.pausableProcesses }));

  // Export / import
  handle('transfer:export', async () => {
    const res = await dialog.showSaveDialog(getWindow(), {
      title: 'Export settings and profiles',
      defaultPath: `framewell-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'Framewell backup', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return null;
    fs.writeFileSync(res.filePath, JSON.stringify(buildExport(store.settings, store.profiles, app.getVersion()), null, 2));
    log.write({ action: 'transfer.export', detail: `Exported ${store.profiles.length} profiles and settings to ${res.filePath}` });
    return res.filePath;
  });
  handle('transfer:import', async () => {
    const res = await dialog.showOpenDialog(getWindow(), {
      title: 'Import settings and profiles', filters: [{ name: 'Framewell backup', extensions: ['json'] }], properties: ['openFile'],
    });
    if (res.canceled) return null;
    let text;
    try {
      text = fs.readFileSync(res.filePaths[0], 'utf8');
    } catch (err) {
      throw new Error(`Could not read the file: ${err.message}`);
    }
    const parsed = parseImport(text, store.settings);
    if (parsed.errors) throw new Error(`Nothing was imported. ${parsed.errors.slice(0, 6).join(' ')}${parsed.errors.length > 6 ? ` (+${parsed.errors.length - 6} more)` : ''}`);
    if (sessionManager.active) throw new Error('A profile is active. Close the game (or press Revert now) before importing.');

    let { settings, profiles } = parsed;
    if (parsed.newPausable.length) {
      const { response } = await dialog.showMessageBox(getWindow(), {
        type: 'warning', buttons: ['Allow pausing them', 'Import without them', 'Cancel'], defaultId: 1, cancelId: 2,
        message: `The file allows pausing ${parsed.newPausable.length} program(s) not approved on this PC`,
        detail: `${parsed.newPausable.join(', ')}\n\nPaused programs are frozen while a profile that lists them is active.`,
      });
      if (response === 2) return null;
      if (response === 1) {
        const keep = new Set(store.settings.pausableProcesses);
        settings = { ...settings, pausableProcesses: settings.pausableProcesses.filter((n) => keep.has(n)) };
        profiles = profiles.map((p) => ({ ...p, pauseProcesses: p.pauseProcesses.filter((n) => keep.has(n)) }));
      }
    }
    const { response } = await dialog.showMessageBox(getWindow(), {
      type: 'question', buttons: ['Replace', 'Cancel'], defaultId: 1, cancelId: 1,
      message: `Replace your settings and ${store.profiles.length} profile(s) with ${profiles.length} from the file?`,
      detail: 'Export first if you want to keep a copy of the current ones.',
    });
    if (response !== 0) return null;
    if (settings.clipFolder && !fs.existsSync(settings.clipFolder)) settings = { ...settings, clipFolder: null };
    store.saveSettings(settings);
    store.saveProfiles(profiles);
    store.hotkeyState = hotkeys.apply(settings.hotkeys);
    log.write({ action: 'transfer.import', detail: `Imported ${profiles.length} profiles and settings from ${res.filePaths[0]}` });
    return { settings, profiles, clipFolderDropped: parsed.settings.clipFolder && !settings.clipFolder };
  });

  // Game detection: suggestions only. Nothing is applied until the user saves a profile.
  handle('detect:scan', async () => ({ running: await scanner.scan(), library: await scanner.libraries(true) }));
  handle('detect:decide', (exePath, decision) => {
    if (typeof exePath !== 'string' || !/.exe$/i.test(exePath)) throw new Error('Not an .exe path.');
    if (!['game', 'not-game', null].includes(decision)) throw new Error('Unknown answer.');
    const decisions = { ...store.settings.detection.decisions };
    if (decision) decisions[exePath.toLowerCase()] = decision;
    else delete decisions[exePath.toLowerCase()];
    const { settings } = updateSettings(store.settings, { detection: { decisions } });
    store.saveSettings(settings);
    return settings;
  });

  handle('changes:recent', () => log.recent(300));
}

module.exports = { registerIpc };
