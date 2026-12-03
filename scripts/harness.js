'use strict';

// Shared pieces for the on-PC scripts (verify-on-this-pc, measure-memory): start and
// stop helper processes, drive the app over Chrome DevTools Protocol, keep the display on.

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const children = new Set();

function start(file, argv, opts = {}) {
  const child = spawn(file, argv, { stdio: 'ignore', windowsHide: false, ...opts });
  children.add(child);
  child.on('exit', () => children.delete(child));
  return child;
}

const killTree = (pid) => { try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ } };

async function waitFor(fn, ms, label) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(300);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

class Cdp {
  static async connect(port, screensDir) {
    const targets = await waitFor(async () => {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      return list.find((t) => t.type === 'page' && t.url.includes('index.html')) && list;
    }, 20000, 'the app window');
    const target = targets.find((t) => t.type === 'page' && t.url.includes('index.html'));
    const cdp = new Cdp();
    cdp.screensDir = screensDir;
    cdp.ws = new WebSocket(target.webSocketDebuggerUrl);
    cdp.id = 0;
    cdp.pending = new Map();
    cdp.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && cdp.pending.has(msg.id)) {
        cdp.pending.get(msg.id)(msg);
        cdp.pending.delete(msg.id);
      }
    };
    await new Promise((r, j) => { cdp.ws.onopen = r; cdp.ws.onerror = j; });
    // The preload bridge is the window property with call() and on(); finding it this way
    // also works for older checkouts measured with --app-dir.
    cdp.api = await waitFor(() => cdp.eval('document.querySelector("nav button.active") && Object.keys(window).find((k) => typeof window[k]?.call === "function" && typeof window[k]?.on === "function")'), 15000, 'the UI');
    return cdp;
  }

  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP ${method} timed out`)); }, 20000);
      this.pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description || 'evaluation failed');
    return res.result?.result?.value;
  }

  call(channel, ...a) {
    return this.eval(`window[${JSON.stringify(this.api)}].call(${JSON.stringify(channel)}, ...${JSON.stringify(a)})`);
  }

  async screenshot(view, name) {
    await this.eval(`document.querySelector('nav button[data-view="${view}"]').click()`);
    await sleep(2500);
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(this.screensDir, `${name}.png`), Buffer.from(res.result.data, 'base64'));
  }

  async shot(name) {
    await sleep(700);
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(this.screensDir, `${name}.png`), Buffer.from(res.result.data, 'base64'));
  }

  /** A real key press through Chromium's input pipeline (modifiers: 2 = Ctrl, 8 = Shift). */
  async key(key, code, modifiers = 0) {
    for (const type of ['keyDown', 'keyUp']) await this.send('Input.dispatchKeyEvent', { type, key, code, modifiers, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
    await sleep(500);
  }

  close() {
    this.ws.close();
  }
}

function launchApp(dataDir, port, appDir = ROOT) {
  const electron = require('electron');
  return start(electron, [appDir, `--data-dir=${dataDir}`, `--remote-debugging-port=${port}`], { cwd: appDir });
}

function ffmpegDuration(file) {
  const ffmpeg = require('ffmpeg-static');
  try {
    execFileSync(ffmpeg, ['-hide_banner', '-i', file], { stdio: 'pipe' });
  } catch (err) {
    const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(String(err.stderr));
    if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  return null;
}

// With the monitor asleep, Windows composes nothing: no presents for PresentMon and no
// new frames for desktop capture. Keep the display on for the duration of the run.
function keepDisplayOn() {
  const koffi = require('koffi');
  const setState = koffi.load('kernel32.dll').func('__stdcall', 'SetThreadExecutionState', 'uint32_t', ['uint32_t']);
  const ES_CONTINUOUS = 0x80000000;
  const ES_SYSTEM_REQUIRED = 0x1;
  const ES_DISPLAY_REQUIRED = 0x2;
  setState((ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED) >>> 0);
}

module.exports = { ROOT, sleep, children, start, killTree, waitFor, Cdp, launchApp, ffmpegDuration, keepDisplayOn };
