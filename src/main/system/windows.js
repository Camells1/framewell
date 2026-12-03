'use strict';

// Read-only facts about running programs for game detection: visible top-level windows
// (and whether they cover a whole monitor) and which graphics APIs a process has loaded.

const koffi = require('koffi');

const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');
const dwmapi = koffi.load('dwmapi.dll');

const HANDLE = koffi.pointer('DETECT_HANDLE', koffi.opaque());
const RECT = koffi.struct('DETECT_RECT', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' });
const MONITORINFO = koffi.struct('DETECT_MONITORINFO', { cbSize: 'uint32_t', rcMonitor: RECT, rcWork: RECT, dwFlags: 'uint32_t' });
const EnumWindowsProc = koffi.proto('__stdcall', 'DetectEnumWindowsProc', 'bool', ['intptr_t', 'intptr_t']);

const EnumWindows = user32.func('__stdcall', 'EnumWindows', 'bool', [koffi.pointer(EnumWindowsProc), 'intptr_t']);
const IsWindowVisible = user32.func('__stdcall', 'IsWindowVisible', 'bool', ['intptr_t']);
const GetWindowLongPtrW = user32.func('__stdcall', 'GetWindowLongPtrW', 'intptr_t', ['intptr_t', 'int']);
const IsIconic = user32.func('__stdcall', 'IsIconic', 'bool', ['intptr_t']);
const GetWindow = user32.func('__stdcall', 'GetWindow', 'intptr_t', ['intptr_t', 'uint32_t']);
const GetWindowTextLengthW = user32.func('__stdcall', 'GetWindowTextLengthW', 'int', ['intptr_t']);
const GetWindowThreadProcessId = user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32_t', ['intptr_t', koffi.out(koffi.pointer('uint32_t'))]);
const GetWindowRect = user32.func('__stdcall', 'GetWindowRect', 'bool', ['intptr_t', koffi.out(koffi.pointer(RECT))]);
const MonitorFromWindow = user32.func('__stdcall', 'MonitorFromWindow', 'intptr_t', ['intptr_t', 'uint32_t']);
const GetMonitorInfoW = user32.func('__stdcall', 'GetMonitorInfoW', 'bool', ['intptr_t', koffi.inout(koffi.pointer(MONITORINFO))]);

const DwmGetWindowAttribute = dwmapi.func('__stdcall', 'DwmGetWindowAttribute', 'int32_t', ['intptr_t', 'uint32_t', koffi.out(koffi.pointer('uint32_t')), 'uint32_t']);
const OpenProcess = kernel32.func('__stdcall', 'OpenProcess', HANDLE, ['uint32_t', 'bool', 'uint32_t']);
const CloseHandle = kernel32.func('__stdcall', 'CloseHandle', 'bool', [HANDLE]);
const EnumProcessModulesEx = kernel32.func('__stdcall', 'K32EnumProcessModulesEx', 'bool',
  [HANDLE, 'uint8_t *', 'uint32_t', koffi.out(koffi.pointer('uint32_t')), 'uint32_t']);
const GetModuleBaseNameW = kernel32.func('__stdcall', 'K32GetModuleBaseNameW', 'uint32_t', [HANDLE, 'uintptr_t', 'uint8_t *', 'uint32_t']);

const GW_OWNER = 4;
const DWMWA_CLOAKED = 14;
const GWL_STYLE = -16;
const WS_CAPTION = 0x00c00000;
const MONITOR_DEFAULTTONEAREST = 2;
const PROCESS_QUERY_INFORMATION = 0x0400;
const PROCESS_VM_READ = 0x0010;
const LIST_MODULES_ALL = 3;

/** Visible, unowned, titled top-level windows: [{ pid, fullscreen }]. One entry per window. */
function topLevelWindows() {
  const out = [];
  const cb = koffi.register((hwnd) => {
    if (!IsWindowVisible(hwnd) || IsIconic(hwnd) || GetWindow(hwnd, GW_OWNER) || GetWindowTextLengthW(hwnd) === 0) return true;
    const cloaked = [0];
    if (DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, cloaked, 4) === 0 && cloaked[0]) return true;
    const pid = [0];
    GetWindowThreadProcessId(hwnd, pid);
    const rect = {};
    const info = { cbSize: koffi.sizeof(MONITORINFO) };
    let fullscreen = false;
    if (GetWindowRect(hwnd, rect) && GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), info)) {
      const m = info.rcMonitor;
      // A window counts as full screen when it covers its whole monitor without a title bar;
      // maximised windows keep their caption and are not counted.
      const captioned = (Number(GetWindowLongPtrW(hwnd, GWL_STYLE)) & WS_CAPTION) === WS_CAPTION;
      fullscreen = !captioned && rect.left <= m.left && rect.top <= m.top && rect.right >= m.right && rect.bottom >= m.bottom;
    }
    out.push({ pid: pid[0], fullscreen });
    return true;
  }, koffi.pointer(EnumWindowsProc));
  try {
    EnumWindows(cb, 0);
  } finally {
    koffi.unregister(cb);
  }
  return out;
}

/** Lower-case names of the DLLs loaded in a process, or null if it cannot be read. */
function loadedModules(pid) {
  const h = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, false, pid);
  if (!h) return null;
  try {
    const buf = Buffer.alloc(8 * 2048);
    const needed = [0];
    if (!EnumProcessModulesEx(h, buf, buf.length, needed, LIST_MODULES_ALL)) return null;
    const count = Math.min(needed[0], buf.length) / 8;
    const name = Buffer.alloc(520);
    const names = [];
    for (let i = 0; i < count; i++) {
      const mod = buf.readBigUInt64LE(i * 8);
      const len = GetModuleBaseNameW(h, mod, name, 260);
      if (len) names.push(name.toString('utf16le', 0, len * 2).toLowerCase());
    }
    return names;
  } finally {
    CloseHandle(h);
  }
}

module.exports = { topLevelWindows, loadedModules };
