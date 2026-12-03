'use strict';

const { app, BrowserWindow, Menu, Notification, Tray, nativeTheme, session: electronSession } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { resolveDataDir, vendorDir } = require('./paths');

// Decide the data folder before Electron touches the default one on C:.
const dataDir = resolveDataDir({
  argv: process.argv,
  env: process.env,
  isPackaged: app.isPackaged,
  appPath: app.getAppPath(),
  exePath: process.execPath,
  fallback: app.getPath('userData'),
});
app.setPath('userData', dataDir);
app.setPath('sessionData', path.join(dataDir, 'chromium'));
app.setPath('crashDumps', path.join(dataDir, 'crashes'));
app.setAppLogsPath(path.join(dataDir, 'logs'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

function start() {
  const { readJson, writeJson } = require('./store');
  const { ChangeLog } = require('./changelog');
  const { normalizeSettings } = require('./settings');
  const { SnapshotJournal, restoreSnapshot } = require('./snapshot');
  const { SessionManager } = require('./session');
  const { PerfLog } = require('./perf/perflog');
  const { locatePresentMon } = require('./perf/presentmon');
  const { ClipRecorder } = require('./clips/recorder');
  const { Hotkeys } = require('./hotkeys');
  const processes = require('./system/processes');
  const { registerIpc } = require('./ipc');
  const { GameScanner } = require('./scanner');

  const files = {
    settings: path.join(dataDir, 'settings.json'),
    profiles: path.join(dataDir, 'profiles.json'),
    snapshot: path.join(dataDir, 'pending-snapshot.json'),
    changes: path.join(dataDir, 'logs', 'changes.jsonl'),
    errors: path.join(dataDir, 'logs', 'errors.log'),
  };
  const vendor = vendorDir({ isPackaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath });

  const logError = (where, err) => {
    fs.mkdirSync(path.dirname(files.errors), { recursive: true });
    fs.appendFileSync(files.errors, `${new Date().toISOString()} ${where}: ${err?.stack || err}\n`);
  };

  let win = null;
  const windowShown = () => win && !win.isDestroyed() && win.isVisible() && !win.isMinimized();
  // Live frame data is only worth sending to a window someone can see.
  const send = (channel, payload) => {
    if (!win || win.isDestroyed()) return;
    if (channel === 'perf' && !windowShown()) return;
    win.webContents.send(channel, payload);
  };

  const state = {
    settings: normalizeSettings(readJson(files.settings, {})),
    profiles: readJson(files.profiles, { profiles: [] }).profiles || [],
  };
  const store = {
    get settings() { return state.settings; },
    get profiles() { return state.profiles; },
    saveSettings(next) {
      state.settings = next;
      writeJson(files.settings, next);
      nativeTheme.themeSource = next.appearance.theme;
      send('settings', next);
    },
    saveProfiles(next) {
      state.profiles = next;
      writeJson(files.profiles, { version: 1, profiles: next });
      send('profiles', next);
    },
  };
  nativeTheme.themeSource = state.settings.appearance.theme;
  if (!fs.existsSync(files.settings)) store.saveSettings(state.settings);
  // Drawing the UI in software keeps VRAM and GPU time for the game and saves the
  // GPU process's memory. Changing it takes effect after a restart.
  if (!state.settings.gpuInterface) app.disableHardwareAcceleration();

  const log = new ChangeLog(files.changes);
  const journal = new SnapshotJournal(files.snapshot);
  const system = processes.systemAdapter();
  const perf = new PerfLog({
    dir: path.join(dataDir, 'frame-logs'),
    locate: () => locatePresentMon({ configuredPath: store.settings.tools.presentMonPath, vendorDir: vendor }),
    windowSeconds: () => store.settings.frameLog.windowSeconds,
    log,
  });
  const recorder = new ClipRecorder({
    getSettings: () => store.settings,
    bufferDir: path.join(dataDir, 'replay-buffer'),
    windowTitle: processes.mainWindowTitle,
    log,
  });
  const sessionManager = new SessionManager({
    getProfiles: () => store.profiles,
    getSettings: () => store.settings,
    journal, log, system, processes, perf, recorder,
  });

  const scanner = new GameScanner({ getSettings: () => store.settings, getProfiles: () => store.profiles });

  const notify = (title, body) => {
    send('notice', { title, body });
    if (Notification.isSupported() && !(windowShown() && win.isFocused())) new Notification({ title, body, silent: true }).show();
  };

  const hotkeys = new Hotkeys({
    toggleRecording: () => recorder.toggleRecording(sessionManager.captureContext())
      .then((file) => notify(recorder.status().recording ? 'Recording started' : 'Clip saved', path.basename(file || '')))
      .catch((err) => notify('Recording failed', err.message)),
    saveReplay: () => recorder.saveReplay(sessionManager.captureContext())
      .then((file) => notify('Replay saved', path.basename(file)))
      .catch((err) => notify('Replay not saved', err.message)),
  });

  log.onWrite((entry) => send('change', entry));
  sessionManager.on('change', (s) => send('session', s));
  perf.onChange((p) => send('perf', p));
  recorder.onChange((s) => send('clips', s));
  scanner.on('suggest', (r) => {
    send('suggest', r);
    notify(`Looks like a game: ${r.title}`, 'Open Framewell to make a profile for it, or mark it as not a game.');
  });
  scanner.on('error', (err) => logError('game scanner', err));

  // Last line of defence: an unexpected error must not leave processes paused.
  let emergencyRestoreStarted = false;
  process.on('uncaughtException', (err) => {
    logError('uncaughtException', err);
    if (emergencyRestoreStarted) return;
    emergencyRestoreStarted = true;
    restoreSnapshot({ system, journal, log, reason: 'Framewell hit an error' })
      .catch((e) => logError('emergency restore', e))
      .finally(() => app.exit(1));
  });
  process.on('unhandledRejection', (err) => logError('unhandledRejection', err));

  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    hotkeys.dispose();
    Promise.allSettled([recorder.shutdown(), sessionManager.shutdown()])
      .then((results) => results.filter((r) => r.status === 'rejected').forEach((r) => logError('shutdown', r.reason)))
      .finally(() => app.exit(0));
  });
  // With "close to tray" the window is destroyed (freeing its renderer) while profiles,
  // hotkeys and recording keep running in the main process.
  app.on('window-all-closed', () => {
    if (!store.settings.closeToTray) app.quit();
  });
  app.on('second-instance', () => openWindow());

  let tray = null;
  let trayHintShown = false;
  function createTray() {
    tray = new Tray(path.join(__dirname, '..', '..', 'assets', 'icon.png'));
    tray.setToolTip('Framewell');
    tray.on('click', () => openWindow());
    const menu = () => Menu.buildFromTemplate([
      { label: 'Open Framewell', click: () => openWindow() },
      { label: recorder.status().recording ? 'Stop recording' : 'Start recording', click: () => hotkeys.actions.toggleRecording() },
      { type: 'separator' },
      { label: 'Quit (undo any active profile)', click: () => app.quit() },
    ]);
    tray.on('right-click', () => tray.popUpContextMenu(menu()));
  }

  function openWindow() {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      return;
    }
    win = new BrowserWindow({
      width: 1240,
      height: 820,
      minWidth: 960,
      minHeight: 600,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#141113' : '#f3eee5',
      title: 'Framewell',
      icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'preload.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    });
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Windows logoff/shutdown: undo changes while we still can.
    win.on('session-end', () => {
      sessionManager.shutdown('Windows is signing out').catch((err) => logError('session-end', err));
    });
    win.on('closed', () => {
      win = null;
      if (store.settings.closeToTray && !quitting && !trayHintShown) {
        trayHintShown = true;
        notify('Still running in the tray', 'Profiles, hotkeys and recording keep working. Right-click the tray icon to quit.');
      }
    });
    win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  }

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    // No permission (camera, mic, notifications from the page, etc.) is ever granted to the UI.
    electronSession.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));

    registerIpc({ app, store, log, journal, sessionManager, perf, recorder, hotkeys, processes, scanner, dataDir, vendor, getWindow: () => win });
    store.hotkeyState = hotkeys.apply(store.settings.hotkeys);

    createTray();
    openWindow();

    scanner.startWatching();
    try {
      await sessionManager.start();
    } catch (err) {
      logError('session start', err);
      sessionManager.fail(err);
    }
  });
}
