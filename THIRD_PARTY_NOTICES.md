# Third-party software

Hitchhound's own code is MIT licensed (see `LICENSE`). It runs or links the following.
Full licence texts are in `licenses/`.

| Component | Used for | Licence | How it gets here |
|---|---|---|---|
| [Intel PresentMon](https://github.com/GameTechDev/PresentMon) 2.6.0 (console build) | Frame-time capture | MIT, © Intel Corporation (`licenses/PresentMon-LICENSE.txt`) | `npm run fetch:presentmon` downloads `PresentMon-2.6.0-x64.exe` from the official GitHub release, checks its SHA-256 and saves it as `vendor/presentmon/PresentMon.exe`. Run unmodified as a separate process. |
| [FFmpeg](https://ffmpeg.org) 6.1.1, gyan.dev "essentials" static build, via [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static) 5.3.0 | Clip recording | FFmpeg build: GPL v3 (`licenses/ffmpeg-LICENSE.txt`); ffmpeg-static wrapper: GPL-3.0-or-later | Downloaded by ffmpeg-static during `npm install`. Run unmodified as a separate process. Source for this build: https://github.com/FFmpeg/FFmpeg/commit/e38092ef93 |
| [Electron](https://www.electronjs.org) 44.4.5 | Application shell | MIT (`licenses/electron-LICENSE.txt`); Chromium components carry their own notices in `node_modules/electron/dist/LICENSES.chromium.html` | npm |
| [Koffi](https://koffi.dev) 3.3.8 | Calling Windows APIs (process list, suspend/resume, power plans) without a C++ toolchain | MIT (`licenses/koffi-LICENSE.txt`) | npm |

PresentMon and FFmpeg are separate programs that Hitchhound starts with command-line
arguments; they are not linked into Hitchhound. If you redistribute a build that
includes the FFmpeg binary, the GPL v3 applies to that binary: ship its licence and
point to its source as above.
