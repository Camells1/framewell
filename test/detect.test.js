'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { scoreProgram, detectRunning, libraryMatch, graphicsApis, parseGpuCounters } = require('../src/main/detect');
const { epicGame, parseRegQuery, gogGames, blizzardGames, xboxGame } = require('../src/main/system/libraries');
const { normalizeSettings } = require('../src/main/settings');

const STEAM_LIB = [{ store: 'Steam', id: '730', name: 'Counter-Strike 2', installDir: 'D:\\SteamLibrary\\steamapps\\common\\Counter-Strike Global Offensive' }];

// The five sample programs from the brief, as the detector sees them.
const SAMPLES = {
  steamTitle: { name: 'cs2.exe', path: 'D:\\SteamLibrary\\steamapps\\common\\Counter-Strike Global Offensive\\game\\bin\\win64\\cs2.exe', fullscreen: true, apis: ['Vulkan', 'Direct3D 11'], gpuPct: 71 },
  launcher: { name: 'EpicGamesLauncher.exe', path: 'C:\\Program Files (x86)\\Epic Games\\Launcher\\Portal\\Binaries\\Win64\\EpicGamesLauncher.exe', fullscreen: false, apis: ['Direct3D 11'], gpuPct: 3 },
  browser: { name: 'msedge.exe', path: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', fullscreen: true, apis: ['Direct3D 11'], gpuPct: 30 },
  unknown: { name: 'tool.exe', path: 'D:\\Tools\\tool.exe', fullscreen: false, apis: [], gpuPct: 0 },
  fullscreenApp: { name: 'indiegame.exe', path: 'D:\\Games\\Indie\\indiegame.exe', fullscreen: true, apis: ['Direct3D 11'], gpuPct: 40 },
};

const score = (s) => scoreProgram({ ...s, library: libraryMatch(s.path, STEAM_LIB) });

test('sample set: Steam title, launcher, browser, unknown exe, full-screen app', () => {
  const r = Object.fromEntries(Object.entries(SAMPLES).map(([k, s]) => [k, score(s)]));
  assert.equal(r.steamTitle.verdict, 'likely');
  assert.equal(r.steamTitle.score, 100);
  assert.match(r.steamTitle.reasons[0], /installed by Steam/);
  assert.equal(r.launcher.verdict, 'unlikely', 'Epic launcher lives in an "Epic Games" folder but is a known launcher');
  assert.equal(r.browser.verdict, 'unlikely', 'a full-screen browser video is not a game');
  assert.equal(r.unknown.verdict, 'unlikely');
  assert.equal(r.unknown.score, 0);
  assert.equal(r.fullscreenApp.verdict, 'likely', 'full screen + Direct3D + GPU load without any library');
});

test('known miss: a light game in a window with no library entry is only "possible" or lower', () => {
  const r = scoreProgram({ name: 'cozy.exe', path: 'D:\\Games\\cozy.exe', fullscreen: false, apis: ['Direct3D 11'], gpuPct: 9, library: null });
  assert.notEqual(r.verdict, 'likely');
});

test('without GPU readings the background watcher still finds library and full-screen games', () => {
  assert.equal(score({ ...SAMPLES.steamTitle, gpuPct: null }).verdict, 'likely');
  assert.equal(scoreProgram({ ...SAMPLES.fullscreenApp, gpuPct: null, library: null }).verdict, 'possible');
});

test('library match needs the exe inside the install folder, not a sibling with the same prefix', () => {
  assert.ok(libraryMatch(SAMPLES.steamTitle.path, STEAM_LIB));
  assert.equal(libraryMatch('D:\\SteamLibrary\\steamapps\\common\\Counter-Strike Global Offensive 2\\x.exe', STEAM_LIB), null);
  assert.equal(libraryMatch(null, STEAM_LIB), null);
});

test('detectRunning merges windows per exe and carries the user decision', () => {
  const out = detectRunning({
    windows: [{ pid: 10, fullscreen: false }, { pid: 11, fullscreen: true }, { pid: 20, fullscreen: false }],
    processes: [
      { pid: 10, name: 'cs2.exe', path: SAMPLES.steamTitle.path },
      { pid: 11, name: 'cs2.exe', path: SAMPLES.steamTitle.path },
      { pid: 20, name: 'tool.exe', path: 'D:\\Tools\\tool.exe' },
    ],
    modules: (pid) => (pid === 11 ? ['vulkan-1.dll', 'kernel32.dll'] : ['kernel32.dll']),
    gpu: { 11: 60 },
    libraries: STEAM_LIB,
    decisions: { 'd:\\tools\\tool.exe': 'not-game' },
    profiled: new Set(['cs2.exe']),
  });
  assert.equal(out.length, 2);
  assert.equal(out[0].exeName, 'cs2.exe');
  assert.equal(out[0].score, 100);
  assert.equal(out[0].hasProfile, true);
  assert.equal(out[1].decision, 'not-game');
});

test('graphics APIs and GPU counter parsing', () => {
  assert.deepEqual(graphicsApis(['d3d12.dll', 'dxgi.dll', 'opengl32.dll']), ['Direct3D 12', 'OpenGL']);
  assert.deepEqual(parseGpuCounters([
    'pid_1608_luid_0x00000000_0x000137ed_phys_0_eng_0_engtype_3d 4.0',
    'pid_1608_luid_0x00000000_0x000137ed_phys_0_eng_4_engtype_3d 2.5',
    'pid_99_luid_0x0_0x1_phys_0_eng_1_engtype_videodecode 50',
  ]), { 1608: 6.5 });
});

test('Epic, GOG, Battle.net and Xbox records', () => {
  assert.deepEqual(epicGame({ DisplayName: 'Fortnite', InstallLocation: 'D:\\Epic\\Fortnite', LaunchExecutable: 'FortniteGame/Binaries/Win64/FortniteLauncher.exe', AppName: 'Fortnite', AppCategories: ['public', 'games'] }),
    { store: 'Epic', id: 'Fortnite', name: 'Fortnite', installDir: 'D:\\Epic\\Fortnite', exe: 'fortnitelauncher.exe' });
  assert.equal(epicGame({ DisplayName: 'Unreal Engine', InstallLocation: 'C:\\UE', AppCategories: ['engines'] }), null);

  const reg = [
    'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\GOG.com\\Games\\1207658924',
    '    gameName    REG_SZ    The Witcher 3',
    '    path    REG_SZ    D:\\GOG Games\\The Witcher 3',
    '    exe    REG_SZ    D:\\GOG Games\\The Witcher 3\\bin\\x64\\witcher3.exe',
    '',
    'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Overwatch',
    '    DisplayName    REG_SZ    Overwatch',
    '    Publisher    REG_SZ    Blizzard Entertainment',
    '    InstallLocation    REG_SZ    "C:\\Program Files (x86)\\Overwatch"',
    'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Battle.net',
    '    DisplayName    REG_SZ    Battle.net',
    '    Publisher    REG_SZ    Blizzard Entertainment',
    '    InstallLocation    REG_SZ    C:\\Program Files (x86)\\Battle.net',
  ].join('\r\n');
  assert.equal(Object.keys(parseRegQuery(reg)).length, 3);
  assert.deepEqual(gogGames(reg).map((g) => [g.name, g.exe]), [['The Witcher 3', 'witcher3.exe']]);
  assert.deepEqual(blizzardGames(reg).map((g) => [g.name, g.installDir]), [['Overwatch', 'C:\\Program Files (x86)\\Overwatch']]);

  const x = xboxGame('E:\\XboxGames\\Forza\\Content', '<Game><ShellVisuals DefaultDisplayName="Forza Horizon 5"/><ExecutableList><Executable Name="ForzaHorizon5.exe" Id="Game"/></ExecutableList></Game>');
  assert.deepEqual([x.name, x.exe], ['Forza Horizon 5', 'forzahorizon5.exe']);
});

test('game / not-game answers are remembered per executable and validated', () => {
  const s = normalizeSettings({ detection: { decisions: { 'D:\\Games\\X.exe': 'game', 'D:\\a.exe': 'maybe', 'notes.txt': 'game' } } });
  assert.deepEqual(s.detection.decisions, { 'd:\\games\\x.exe': 'game' });
  assert.equal(s.detection.suggest, true);
});
