'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PLAN_BALANCED = '381b4222-f694-41f0-9685-ff5bb260df2e';
const PLAN_HIGH = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hitchhound-test-'));
}

/** In-memory stand-in for the Windows calls snapshot.js makes. */
function fakeSystem({ plan = PLAN_BALANCED, processes = [] } = {}) {
  const state = { plan, suspended: new Map(), calls: [], procs: processes.map((p) => ({ sessionId: 1, startTime: `t${p.pid}`, ...p })) };
  const find = (pid) => state.procs.find((p) => p.pid === pid);
  return {
    state,
    selfPid: 1,
    sessionId: 1,
    systemRoot: 'C:\\Windows',
    async getActivePlan() { return { guid: state.plan, name: state.plan === PLAN_HIGH ? 'High performance' : 'Balanced' }; },
    async setActivePlan(guid) { state.calls.push(['plan', guid]); state.plan = guid; },
    listProcesses() { return state.procs.map(({ pid, ppid, name }) => ({ pid, ppid: ppid ?? 0, name })); },
    describe(pid) {
      const p = find(pid);
      return p ? { path: p.path ?? null, sessionId: p.sessionId, startTime: p.startTime } : null;
    },
    suspend(pid) {
      if (!find(pid)) throw new Error('gone');
      state.calls.push(['suspend', pid]);
      state.suspended.set(pid, (state.suspended.get(pid) || 0) + 1);
    },
    resume(pid) {
      if (!find(pid)) throw new Error('gone');
      state.calls.push(['resume', pid]);
      const n = (state.suspended.get(pid) || 0) - 1;
      if (n > 0) state.suspended.set(pid, n); else state.suspended.delete(pid);
    },
    exit(pid) { state.procs = state.procs.filter((p) => p.pid !== pid); state.suspended.delete(pid); },
  };
}

function memoryLog() {
  const entries = [];
  return { entries, write: (e) => { entries.push({ ok: true, ...e }); return e; } };
}

module.exports = { tempDir, fakeSystem, memoryLog, PLAN_BALANCED, PLAN_HIGH };
