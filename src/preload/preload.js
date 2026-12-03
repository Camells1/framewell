'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const EVENTS = new Set(['session', 'perf', 'clips', 'change', 'notice', 'settings', 'profiles', 'suggest']);

async function call(channel, ...args) {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res.ok) throw new Error(res.error);
  return res.value;
}

contextBridge.exposeInMainWorld('framewell', {
  call,
  /** Full path of a file dropped onto the window (for adding a game by drag and drop). */
  pathForFile: (file) => webUtils.getPathForFile(file),
  on(event, fn) {
    if (!EVENTS.has(event)) throw new Error(`Unknown event ${event}`);
    const listener = (_e, payload) => fn(payload);
    ipcRenderer.on(event, listener);
    return () => ipcRenderer.removeListener(event, listener);
  },
});
