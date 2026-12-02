'use strict';

// Thin bindings to the few Win32/NT calls Hitchhound needs. Everything here works
// without administrator rights for processes owned by the current user.

const koffi = require('koffi');

const kernel32 = koffi.load('kernel32.dll');
const ntdll = koffi.load('ntdll.dll');

const HANDLE = koffi.pointer('HANDLE', koffi.opaque());
const INVALID_HANDLE = 0xffffffffffffffffn;

const PROCESS_SUSPEND_RESUME = 0x0800;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const TH32CS_SNAPPROCESS = 0x00000002;

const PROCESSENTRY32W = koffi.struct('PROCESSENTRY32W', {
  dwSize: 'uint32_t',
  cntUsage: 'uint32_t',
  th32ProcessID: 'uint32_t',
  th32DefaultHeapID: 'uintptr_t',
  th32ModuleID: 'uint32_t',
  cntThreads: 'uint32_t',
  th32ParentProcessID: 'uint32_t',
  pcPriClassBase: 'int32_t',
  dwFlags: 'uint32_t',
  szExeFile: koffi.array('char16_t', 260, 'String'),
});

const CreateToolhelp32Snapshot = kernel32.func('__stdcall', 'CreateToolhelp32Snapshot', HANDLE, ['uint32_t', 'uint32_t']);
const Process32FirstW = kernel32.func('__stdcall', 'Process32FirstW', 'bool', [HANDLE, koffi.inout(koffi.pointer(PROCESSENTRY32W))]);
const Process32NextW = kernel32.func('__stdcall', 'Process32NextW', 'bool', [HANDLE, koffi.inout(koffi.pointer(PROCESSENTRY32W))]);
const OpenProcess = kernel32.func('__stdcall', 'OpenProcess', HANDLE, ['uint32_t', 'bool', 'uint32_t']);
const CloseHandle = kernel32.func('__stdcall', 'CloseHandle', 'bool', [HANDLE]);
const QueryFullProcessImageNameW = kernel32.func('__stdcall', 'QueryFullProcessImageNameW', 'bool',
  [HANDLE, 'uint32_t', koffi.out(koffi.pointer('char16_t')), koffi.inout(koffi.pointer('uint32_t'))]);
const GetProcessTimes = kernel32.func('__stdcall', 'GetProcessTimes', 'bool', [HANDLE,
  koffi.out(koffi.pointer('uint64_t')), koffi.out(koffi.pointer('uint64_t')),
  koffi.out(koffi.pointer('uint64_t')), koffi.out(koffi.pointer('uint64_t'))]);
const ProcessIdToSessionId = kernel32.func('__stdcall', 'ProcessIdToSessionId', 'bool', ['uint32_t', koffi.out(koffi.pointer('uint32_t'))]);
const NtSuspendProcess = ntdll.func('__stdcall', 'NtSuspendProcess', 'int32_t', [HANDLE]);
const NtResumeProcess = ntdll.func('__stdcall', 'NtResumeProcess', 'int32_t', [HANDLE]);

function withProcess(pid, access, fn) {
  const handle = OpenProcess(access, false, pid);
  if (!handle) return null;
  try {
    return fn(handle);
  } finally {
    CloseHandle(handle);
  }
}

/** All processes: [{ pid, ppid, name }]. Cheap enough to call every couple of seconds. */
function listProcesses() {
  const snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if (!snap || koffi.address(snap) === INVALID_HANDLE) throw new Error('CreateToolhelp32Snapshot failed');
  const out = [];
  try {
    const entry = { dwSize: koffi.sizeof(PROCESSENTRY32W) };
    let ok = Process32FirstW(snap, entry);
    while (ok) {
      out.push({ pid: entry.th32ProcessID, ppid: entry.th32ParentProcessID, name: entry.szExeFile });
      ok = Process32NextW(snap, entry);
    }
  } finally {
    CloseHandle(snap);
  }
  return out;
}

/** Full image path, or null when the process cannot be opened (other users, protected). */
function imagePath(pid) {
  return withProcess(pid, PROCESS_QUERY_LIMITED_INFORMATION, (handle) => {
    const buf = Buffer.alloc(32768 * 2);
    const size = [32768];
    if (!QueryFullProcessImageNameW(handle, 0, buf, size)) return null;
    return buf.toString('utf16le', 0, size[0] * 2);
  });
}

/** Creation time as a FILETIME string. Together with the pid it identifies a process instance. */
function startTime(pid) {
  return withProcess(pid, PROCESS_QUERY_LIMITED_INFORMATION, (handle) => {
    const created = [0n];
    if (!GetProcessTimes(handle, created, [0n], [0n], [0n])) return null;
    return String(created[0]);
  });
}

function sessionId(pid) {
  const out = [0];
  return ProcessIdToSessionId(pid, out) ? out[0] : null;
}

function ntCall(fn, pid) {
  const status = withProcess(pid, PROCESS_SUSPEND_RESUME, (handle) => fn(handle));
  if (status === null) throw new Error(`cannot open process ${pid}`);
  if (status !== 0) throw new Error(`NTSTATUS 0x${(status >>> 0).toString(16)} for process ${pid}`);
}

const suspend = (pid) => ntCall(NtSuspendProcess, pid);
const resume = (pid) => ntCall(NtResumeProcess, pid);

module.exports = { listProcesses, imagePath, startTime, sessionId, suspend, resume };
