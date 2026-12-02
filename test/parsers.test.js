'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseVdf } = require('../src/main/system/vdf');
const { libraryFolders, gameFromManifest } = require('../src/main/system/steam');
const { summarize, parseNvidiaSmi, vendorFromPnp } = require('../src/main/system/hardware');
const { protectedNameReason, processTree } = require('../src/main/protection');
const { slug, stamp, uniqueName } = require('../src/main/names');

test('VDF: nested objects, escapes and comments', () => {
  const data = parseVdf(`// comment
"libraryfolders"
{
  "0" { "path" "C:\\\\Program Files (x86)\\\\Steam" "apps" { "730" "123" } }
  "1" { "path" "D:\\\\SteamLibrary" }
}`);
  assert.equal(data.libraryfolders['0'].path, 'C:\\Program Files (x86)\\Steam');
  assert.equal(data.libraryfolders['0'].apps['730'], '123');
  assert.throws(() => parseVdf('"a" { "b" "c"'), /missing }/);
});

test('Steam libraries and manifests', () => {
  const vdf = '"libraryfolders" { "0" { "path" "C:\\\\Steam" } "1" { "path" "D:\\\\SteamLibrary" } }';
  assert.deepEqual(libraryFolders('C:\\Steam', vdf), ['C:\\Steam', 'D:\\SteamLibrary']);
  const game = gameFromManifest('D:\\SteamLibrary', '"AppState" { "appid" "730" "name" "Counter-Strike 2" "installdir" "Counter-Strike Global Offensive" }');
  assert.deepEqual(game, { appId: '730', name: 'Counter-Strike 2', installDir: 'D:\\SteamLibrary\\steamapps\\common\\Counter-Strike Global Offensive' });
  assert.equal(gameFromManifest('D:\\L', '"AppState" { "appid" "228980" "name" "Steamworks Common Redistributables" "installdir" "Steamworks Shared" }'), null);
});

test('GPU vendor comes from the PCI vendor id, not the name', () => {
  assert.equal(vendorFromPnp('PCI\\VEN_10DE&DEV_2882&SUBSYS'), 'NVIDIA');
  assert.equal(vendorFromPnp('PCI\\VEN_1002&DEV_15D8'), 'AMD');
  assert.equal(vendorFromPnp('PCI\\VEN_8086&DEV_A780'), 'Intel');
  assert.equal(vendorFromPnp('ROOT\\BasicDisplay', 'Microsoft'), 'Microsoft');
  assert.equal(vendorFromPnp(null), 'Unknown');
});

test('WMI summary handles multiple GPUs and missing fields', () => {
  const s = summarize({
    cpu: [{ Name: ' AMD Ryzen 7 7800X3D ', NumberOfCores: 8, NumberOfLogicalProcessors: 16, MaxClockSpeed: 4200 }],
    gpu: [
      { Name: 'AMD Radeon(TM) Graphics', PNPDeviceID: 'PCI\\VEN_1002&DEV_164E&SUBSYS_1', DriverVersion: '31.0.1', AdapterRAM: 536870912 },
      { Name: 'Intel(R) Arc(TM) A770', PNPDeviceID: 'PCI\\VEN_8086&DEV_56A0&SUBSYS_1', DriverVersion: '32.0.101', AdapterRAM: 4293918720, CurrentHorizontalResolution: 1920, CurrentVerticalResolution: 1080, CurrentRefreshRate: 144 },
    ],
    vram: [{ MatchingDeviceId: 'pci\\ven_8086&dev_56a0', Bytes: 17163091968 }],
    system: { TotalPhysicalMemory: 34359738368 },
    memory: [{ Capacity: 1, Speed: 6000, ConfiguredClockSpeed: 6000 }, { Capacity: 1, Speed: 6000, ConfiguredClockSpeed: 5600 }],
    os: { Caption: 'Microsoft Windows 11 Pro', BuildNumber: '26100' },
  });
  assert.equal(s.cpus[0].model, 'AMD Ryzen 7 7800X3D');
  assert.equal(s.gpus[0].vendor, 'AMD');
  assert.equal(s.gpus[0].active, false);
  assert.equal(s.gpus[1].vramBytes, 17163091968, 'registry size beats the 4 GB WMI cap');
  assert.equal(s.gpus[1].resolution, '1920x1080');
  assert.equal(s.memory.speedMTs, 5600);
  assert.deepEqual(summarize({}).gpus, []);
});

test('nvidia-smi output with N/A fields', () => {
  const rows = parseNvidiaSmi('0, NVIDIA GeForce RTX 4060, 610.88, 8188, 1200, 55, 12, [N/A], 2520\r\n');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].driverVersion, '610.88');
  assert.equal(rows[0].tempC, 55);
  assert.equal(rows[0].powerW, null);
});

test('protected names', () => {
  assert.equal(protectedNameReason('Discord.exe'), null);
  assert.match(protectedNameReason('MsMpEng.exe'), /security/);
  assert.match(protectedNameReason('vgc.exe'), /anti-cheat/);
  assert.match(protectedNameReason('C:\\a.exe'), /file name/);
  assert.match(protectedNameReason('readme.txt'), /\.exe/);
});

test('process tree collects descendants and survives cycles', () => {
  const tree = processTree([{ pid: 1, ppid: 0 }, { pid: 2, ppid: 1 }, { pid: 3, ppid: 2 }, { pid: 4, ppid: 9 }, { pid: 5, ppid: 5 }], [1, 5]);
  assert.deepEqual([...tree].sort(), [1, 2, 3, 5]);
});

test('clip names', () => {
  const d = new Date(2026, 0, 5, 9, 3, 7);
  assert.equal(slug('Counter-Strike 2'), 'counter-strike-2');
  assert.equal(slug('Pokémon Legends: Z-A'), 'pokemon-legends-z-a');
  assert.equal(slug('eldenring.exe'), 'eldenring');
  assert.equal(slug('***'), 'game');
  assert.equal(stamp(d), '2026-01-05-090307');
  const taken = new Set(['cs2-2026-01-05-090307.mp4', 'cs2-2026-01-05-090307-2.mp4']);
  assert.equal(uniqueName('CS2', '.mp4', (n) => taken.has(n), d), 'cs2-2026-01-05-090307-3.mp4');
});
