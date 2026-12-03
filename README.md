# Framewell

A small Windows tool for PC gamers that keeps an eye on every frame. When a game you have a
profile for starts, Framewell switches your power plan, pauses the background programs
you chose, logs every frame time, and lets you clip the moment with a hotkey. When the
game closes, everything is put back exactly as it was.

- **Game profiles** for an `.exe` or an installed Steam game: power plan, programs to
  pause, frame logging, notes. Start from a template, see exactly what will change
  before you save.
- **Finds your games** from Steam, Epic, GOG, Battle.net and Xbox app install records,
  and suggests running programs that look like games, with a confidence score. It only
  suggests: nothing is changed for a program until you save a profile for it. Any `.exe`
  can be added by hand, with a file picker or by dropping it on the Profiles page.
- **Undo you can trust.** The previous state is written to disk before anything changes.
  Closing the game, quitting the app, signing out of Windows or a crash (on next launch)
  all restore it. Every change and undo is listed on the Activity page.
- **Light on memory.** Closing the window leaves Framewell in the tray with the UI
  unloaded; frame logs use constant memory however long you play (see "Memory").
- **Frame-time log** with Intel PresentMon: average FPS, 1% and 0.1% lows, a graph with
  hitches marked, and a CSV per session.
- **Clips** with ffmpeg: start/stop on a hotkey, or keep an instant-replay buffer and save
  the last 30 s to 2 min. Display or game-window capture, hardware encoder when one works.
- **Your hardware at a glance**: CPU, GPU (any vendor), driver, RAM, display, power plan.
  Live GPU load and temperature where a vendor tool exists (nvidia-smi today); otherwise
  it says "not available" instead of guessing.
- **Local only.** No telemetry, no accounts, no update checks, no network calls.

Status: v0.1.0, tested on one PC (see the support matrix). Not packaged as an installer yet.

## Install and run (from source)

Requirements: Windows 10 or 11 (x64), [Node.js](https://nodejs.org) 20 or newer, Git.

```powershell
git clone <this repository> framewell
cd framewell
npm install
npm approve-scripts electron ffmpeg-static   # npm 11+ only: lets these two download their binaries
npm install                                  # run again after approving, if binaries were skipped
npm run fetch:presentmon                     # downloads PresentMon 2.6.0 from Intel's GitHub release, SHA-256 checked
npm start
```

`npm install` downloads Electron and the ffmpeg binary (from their GitHub releases).
To keep those caches off a full system drive, set `ELECTRON_CACHE` and `npm_config_cache`
to a folder on another drive first.

### Where data is stored

Settings, profiles, frame logs, the change log and the instant-replay ring live in one
data folder:

1. `--data-dir=<path>` on the command line, else
2. the `FRAMEWELL_DATA_DIR` environment variable, else
3. `.data/` inside the project folder when run from source.

Settings > Data and privacy shows the folder in use. Clips go to the folder you choose.

### Frame logging permissions

PresentMon reads Windows' graphics events. That works without administrator rights only
if your account is in the **Performance Log Users** group. Framewell never elevates
itself; if Windows refuses, the Performance page says so. To add yourself (one time, in
an administrator terminal, then sign out and back in):

```powershell
net localgroup "Performance Log Users" $env:USERNAME /add
```

## Customisation

Everything is stored in `settings.json` in the data folder, and Settings has a
"Reset to defaults" button (it keeps your clip folder, tool paths, pausable list and profiles).

| Option | Where |
|---|---|
| Theme: system, dark, light | Settings > Appearance, first-run setup |
| Accent colour: six presets or any custom colour | Settings > Appearance, first-run setup |
| Home layout: show/hide and reorder the six panels | Settings > Home layout |
| Global hotkeys for record and save-replay | Settings > Hotkeys |
| Rename, reorder (priority), duplicate profiles | Profiles |
| Clip file names, e.g. `{game}-{date}-{time}` | Settings > Clips |
| Capture source, display, frame rate, quality, encoder, audio input, replay length | Settings > Clips |
| Frame-log units (FPS or ms) and live graph window (30 s to 5 min) | Performance header, Settings > Frame log |
| Game detection on/off, frame logging on/off, "looks like a game" suggestions on/off | Settings |
| Close to tray instead of quitting | Settings > General |
| Draw the interface with the GPU (off by default, applies after restart) | Settings > General |
| "Game" / "not a game" answer per executable | Profiles > Find games |
| Programs that profiles may pause | Settings > Programs profiles may pause |
| Tool paths (your own ffmpeg / PresentMon) | Settings > Tools |
| Export / import settings and profiles as one JSON file | Settings > Backup and move |

In-app keyboard shortcuts: `Ctrl 1`–`Ctrl 6` pages, `Ctrl N` new profile,
`Ctrl Shift R` record, `Ctrl ,` settings, `?` the list.

## Game detection (heuristic)

No method recognises every game, so Framewell works in layers and always asks you:

1. **Install records** from Steam (`libraryfolders.vdf`, `appmanifest_*.acf`), Epic
   (`ProgramData\Epic\EpicGamesLauncher\Data\Manifests\*.item`), GOG Galaxy (registry),
   Battle.net (Blizzard uninstall entries) and the Xbox app (`XboxGames\*\Content\MicrosoftGame.config`).
   A program inside one of those install folders scores high.
2. **Running programs with a window**: full screen without a title bar, a Direct3D 9/11/12,
   Vulkan or OpenGL runtime loaded, and GPU load from Windows' per-process GPU counters
   add to a 0–100 score (60+ likely, 35–59 possible). Browsers, launchers, chat, streaming
   and similar apps are capped low by name.
3. **By hand**: any `.exe` through the file picker or by dropping it on the Profiles page.
4. **Your answer is remembered** per executable path ("game" or "not a game"), so each
   program is only suggested once.

Detection never changes anything: power plans and pausing only happen for a profile you
saved. Known misses: games outside those launchers that run in a window with little GPU
load (score "possible" or lower); games whose processes cannot be inspected (some
anti-cheat protected games hide their loaded DLLs); launchers and apps not in the
built-in list may score as games when they are full screen; EA app, Ubisoft Connect,
Riot, itch.io and Amazon libraries are not read yet (their games are still found by the
running-program signals).

## Safety model

- Only two kinds of system change exist: the active **power plan** (no admin needed) and
  **suspending processes you listed**. No registry edits, drivers, services, BIOS or
  startup changes. Nothing needs administrator rights.
- A program can only be paused if you added it to the pausable list yourself, which asks
  for confirmation each time. Windows, security, driver and anti-cheat processes are
  refused by name, as is anything in the Windows folder, in another session (services)
  or that cannot be opened. The game and Framewell itself are never paused.
- The snapshot journal (`pending-snapshot.json`) is written before each change. A process
  is only resumed if it is the same process instance (pid and start time), and the power
  plan is only restored if nobody changed it meanwhile.
- Global hotkeys use Windows `RegisterHotKey`: Framewell is told only when one of the
  configured combinations is pressed. It does not see or record other keys.
- Imports are validated in full and either apply completely or change nothing. Pausable
  programs from an imported file need your confirmation again.
- Game detection only reads (window positions, loaded DLL names, GPU counters, launcher
  records). It never applies anything; only profiles you saved do.
- If Windows signs out while the window is closed to the tray, any active profile is
  undone the next time Framewell starts (paused programs end with the sign-out anyway).

## Support matrix

Only hardware that has actually been tested is listed.

| Area | Tested on | Result |
|---|---|---|
| OS | Windows 11 Home, build 26300 | works |
| CPU detection | AMD Ryzen 5 3400G | works |
| GPU detection + nvidia-smi telemetry | NVIDIA GeForce RTX 4060, driver 610.88 | works |
| Power plan switch / restore | HP Recommended (OEM plan) to High performance and back | works |
| Process pause / resume | test process owned by the same user | works |
| Frame logging | PresentMon 2.6.0, user in Performance Log Users, D3D test window | works |
| Clips | ffmpeg 6.1.1, Desktop Duplication + NVENC (h264_nvenc), GDI window capture | works |
| Instant replay | 60 s buffer, saved clip measured at 60 s | works |

Not tested: AMD or Intel GPUs (detection should work through WMI, live telemetry will show
"not available"), AMF/QSV/x264 encoders on real hardware (they are probed and only used if
a test encode succeeds), Windows 10, multi-monitor capture, audio capture, real games with
anti-cheat, exclusive-fullscreen games, Steam-profile matching against a running Steam game.

## How it was verified

- `npm test`: 76 unit tests for settings, customisation, profiles and templates,
  snapshot/apply/restore (including crash recovery and pid reuse), the session
  state machine, import/export validation, frame statistics (exact and constant-memory)
  and the PresentMon parser, ffmpeg command lines and the replay ring, game detection
  scoring and the Steam/Epic/GOG/Battle.net/Xbox/WMI/nvidia-smi parsers.
- `npm run verify -- --ffplay <path to ffplay.exe>` drives the real app on a real PC
  through the Chrome DevTools Protocol, using a renamed `ffplay` as a stand-in game and a
  renamed `node` as the program to pause, so nothing you run is touched. It checks apply
  and revert, pause/resume, power plan restore, PresentMon frames, desktop and window
  clips, crash recovery, restore on close, first-run setup, shortcuts, theme/accent,
  units, home layout, clip naming, reset, and close-to-tray. Add `--replay` for the
  70-second instant replay check. Screenshots land in `.verify-data/screens`.
- `npm run detect-samples -- --ffplay <path>` runs the real detector against five sample
  programs (a title in a Steam library folder, a launcher, a browser, an unknown exe and a
  full-screen app) and prints each result.
- `npm run measure -- --ffplay <path> [--app-dir <older checkout>]` records memory idle,
  in the tray, on the hardware page, during a profile and during a frame log.
- Not driven end-to-end (they open native Windows dialogs): choosing folders and .exe files,
  export/import (their validation is unit-tested), clip delete to the Recycle Bin, adding a
  program to the pausable list (its confirmation dialog).

## Memory

Measured on the test PC with `npm run measure`, old build and new build run back to back.
"Private" is the Task Manager memory column summed over all Framewell processes; "private
bytes" is committed memory. PresentMon adds about 21 MB while a frame log runs.

| State | Private MB before | Private MB now | Private bytes before | Private bytes now |
|---|---|---|---|---|
| Idle, window open | 81 | 66 | 169 | 98 |
| Window closed (tray) | n/a | 45 | n/a | 69 |
| Hardware page | 85 | 74 | 173 | 108 |
| Profile active | 87 | 75 | 178 | 111 |
| Frame log running | 102 | 59 | 233 | 146 |

What changed: one renderer, the UI unloads when closed to the tray, no polling while hidden
or minimised, GPU acceleration off for the UI by default (Settings > General), frame logs in
constant memory (histogram plus capped ring), lists and logs loaded in pages or from the file
tail, and screens loaded on first use.

## Why this stack

Electron with plain JavaScript: a desktop UI that is easy for contributors to change, with
no build step. Windows APIs are called through Koffi (process list, suspend/resume, power
plans via `powrprof.dll`), so there is no native module to compile and power-plan names
keep their Unicode. Hardware facts come from WMI through PowerShell, vendor telemetry
from vendor CLIs. Frame times come from PresentMon (the reference tool, MIT) and video
from ffmpeg, both as separate processes.

## Roadmap

Not in v0.1 because they could not be built and verified here:

- System audio (WASAPI loopback) in clips. ffmpeg has no loopback input on Windows; today
  audio needs a DirectShow device such as Stereo Mix.
- Live telemetry for AMD and Intel GPUs (needs their vendor libraries, untested here).
- Packaged installer / portable build and code signing.
- Optional, off-by-default update check (there is no network code at all today).
- Elevated frame capture for users outside Performance Log Users, behind a labelled prompt.
- Start with Windows.
- Per-monitor selection by name (today: display index as Windows' Desktop Duplication orders them).

## Licence

MIT, see `LICENSE`. Bundled and downloaded tools keep their own licences, see
`THIRD_PARTY_NOTICES.md`.
