'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = new Set(['session', 'perf', 'clips', 'change', 'notice', 'settings', 'profiles']);

async function call(channel, ...args) {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res.ok) throw new Error(res.error);
  return res.value;
}

contextBridge.exposeInMainWorld('hitchhound', {
  call,
  on(event, fn) {
    if (!EVENTS.has(event)) throw new Error(`Unknown event ${event}`);
    const listener = (_e, payload) => fn(payload);
    ipcRenderer.on(event, listener);
    return () => ipcRenderer.removeListener(event, listener);
  },
});
