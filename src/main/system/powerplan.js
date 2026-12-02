'use strict';

// Windows power plans via powrprof.dll. Switching the active plan does not need
// administrator rights. Names come back as proper Unicode (powercfg.exe mangles them).

const koffi = require('koffi');

const powrprof = koffi.load('powrprof.dll');
const kernel32 = koffi.load('kernel32.dll');

const ACCESS_SCHEME = 16;
const ERROR_NO_MORE_ITEMS = 259;

const PowerEnumerate = powrprof.func('__stdcall', 'PowerEnumerate', 'uint32_t',
  ['void *', 'void *', 'void *', 'uint32_t', 'uint32_t', 'uint8_t *', koffi.inout(koffi.pointer('uint32_t'))]);
const PowerReadFriendlyName = powrprof.func('__stdcall', 'PowerReadFriendlyName', 'uint32_t',
  ['void *', 'uint8_t *', 'void *', 'void *', 'uint8_t *', koffi.inout(koffi.pointer('uint32_t'))]);
const PowerGetActiveScheme = powrprof.func('__stdcall', 'PowerGetActiveScheme', 'uint32_t',
  ['void *', koffi.out(koffi.pointer('void *'))]);
const PowerSetActiveScheme = powrprof.func('__stdcall', 'PowerSetActiveScheme', 'uint32_t', ['void *', 'uint8_t *']);
const LocalFree = kernel32.func('__stdcall', 'LocalFree', 'void *', ['void *']);

function guidToString(buf) {
  const hex = (b) => Buffer.from(b).toString('hex');
  return [
    buf.readUInt32LE(0).toString(16).padStart(8, '0'),
    buf.readUInt16LE(4).toString(16).padStart(4, '0'),
    buf.readUInt16LE(6).toString(16).padStart(4, '0'),
    hex(buf.subarray(8, 10)),
    hex(buf.subarray(10, 16)),
  ].join('-');
}

function guidFromString(str) {
  const m = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})$/i.exec(str);
  if (!m) throw new Error(`Invalid GUID: ${str}`);
  const buf = Buffer.alloc(16);
  buf.writeUInt32LE(parseInt(m[1], 16), 0);
  buf.writeUInt16LE(parseInt(m[2], 16), 4);
  buf.writeUInt16LE(parseInt(m[3], 16), 6);
  Buffer.from(m[4] + m[5], 'hex').copy(buf, 8);
  return buf;
}

function friendlyName(guidBuf) {
  const size = [0];
  if (PowerReadFriendlyName(null, guidBuf, null, null, null, size) !== 0 || !size[0]) return null;
  const buf = Buffer.alloc(size[0]);
  if (PowerReadFriendlyName(null, guidBuf, null, null, buf, size) !== 0) return null;
  return buf.toString('utf16le').replace(/\0+$/, '');
}

function activeGuid() {
  const out = [null];
  const err = PowerGetActiveScheme(null, out);
  if (err !== 0) throw new Error(`PowerGetActiveScheme failed (${err})`);
  try {
    return guidToString(Buffer.from(koffi.decode(out[0], koffi.array('uint8_t', 16))));
  } finally {
    LocalFree(out[0]);
  }
}

/** [{ guid, name, active }] */
function listPlans() {
  const active = activeGuid();
  const plans = [];
  for (let i = 0; ; i++) {
    const buf = Buffer.alloc(16);
    const size = [16];
    const err = PowerEnumerate(null, null, null, ACCESS_SCHEME, i, buf, size);
    if (err === ERROR_NO_MORE_ITEMS) break;
    if (err !== 0) throw new Error(`PowerEnumerate failed (${err})`);
    const guid = guidToString(buf);
    plans.push({ guid, name: friendlyName(buf) || guid, active: guid === active });
  }
  return plans;
}

async function getActivePlan() {
  const guid = activeGuid();
  return { guid, name: friendlyName(guidFromString(guid)) || guid };
}

async function setActivePlan(guid) {
  const err = PowerSetActiveScheme(null, guidFromString(guid));
  if (err !== 0) throw new Error(`PowerSetActiveScheme failed (Windows error ${err})`);
  if (activeGuid() !== guid.toLowerCase()) throw new Error('Power plan did not change');
}

module.exports = { listPlans, getActivePlan, setActivePlan, guidToString, guidFromString };
