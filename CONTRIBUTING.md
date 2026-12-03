# Contributing to Framewell

Thanks for helping. Framewell changes real settings on people's PCs, so the bar for
safety is higher than for most hobby tools. Please read the safety rules below before
opening a pull request.

## Setup

See "Install and run" in the README. Then:

```powershell
npm test                                         # unit tests, about 2 s, no Windows changes
npm run verify -- --ffplay C:\path\to\ffplay.exe # end-to-end on your PC (see README)
```

`npm run verify` switches your power plan for a few seconds and records your screen for
short test clips (kept in `.verify-data/`). It always puts the original plan back. Only
run it on your own machine.

## Layout

```
src/main/          Electron main process
  main.js          start-up, data folder, window, shutdown and crash restore
  ipc.js           every call the UI can make (input validated here)
  session.js       watches for games; applies and reverts profiles
  snapshot.js      the journal, applyProfile and restoreSnapshot
  protection.js    which processes may never be paused
  settings.js      the settings schema, validation and reset
  profiles.js      profile validation and game matching
  templates.js     starter profiles and the "what will change" preview
  detect.js        game-detection scoring (pure)
  scanner.js       runs detection against the live system; background suggestions
  transfer.js      export / import
  perf/            PresentMon runner, CSV parser, constant-memory statistics, saved sessions
  clips/           ffmpeg discovery, capture, replay ring, clip list
  system/          Win32 bindings (Koffi), windows and loaded DLLs, power plans, hardware,
                   launcher libraries (Steam, Epic, GOG, Battle.net, Xbox)
src/preload/       the only bridge between UI and main process
src/renderer/      the UI: plain ES modules, no framework, no build step
test/              node:test unit tests
scripts/           fetch-presentmon, verify-on-this-pc, measure-memory, detect-samples,
                   make-icon, harness (shared by the on-PC scripts)
```

Pure logic (validation, statistics, parsing, the snapshot state machine) takes its
system access as parameters so it can be tested with fakes; see `test/helpers.js`.

## Safety rules (non-negotiable)

- The only system changes allowed are the active power plan and suspending processes on
  the user's own pausable list. Anything else needs an issue and a discussion first.
- Every change must be recorded in the snapshot journal **before** it is made, must be
  undoable, and must be written to the change log.
- Nothing may require administrator rights silently. Anything that does needs an
  explicit, clearly labelled prompt the user starts.
- No network calls. No telemetry. An update check, if ever added, must be off by
  default and documented.
- The hotkey code must only ever register specific combinations. No keyboard hooks.
- Never extend the pausable list automatically; never pause anything matched by
  `protection.js`.

## Code style

- Plain JavaScript (CommonJS in main, ES modules in the renderer), two-space indent,
  single quotes, semicolons.
- Small modules with one job. Comments explain why, not what.
- The UI builds DOM with `h()` and `textContent`; never use `innerHTML`.
- Colours, type and spacing come from the CSS variables at the top of `styles.css`, in
  both themes. The interface uses no icons: labels, type, spacing and colour carry the
  hierarchy. The "F." mark in `logo.js` is the only graphic.
- Keep memory flat: no unbounded arrays of per-frame data (use `perf/series.js`), cap
  lists read from disk, and stop timers while the window is hidden. Check with
  `npm run measure -- --ffplay <path>` before and after a change.
- Detection only suggests. Never apply anything to a program the user has not saved a
  profile for.
- If a feature cannot be verified on real hardware, mark it untested in the README
  support matrix instead of claiming support.

## Pull requests

- One change per pull request, with tests for logic changes.
- Say what you tested and on which hardware.
- Update the README (support matrix, customisation table or roadmap) when behaviour changes.
