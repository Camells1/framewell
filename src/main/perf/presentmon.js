'use strict';

// Runs Intel PresentMon (MIT, bundled in vendor/presentmon) against the game and reads
// its CSV from stdout as it streams (PresentMon keeps its own output file locked, so
// that cannot be read live). The same text is written unchanged to the session CSV.
// Stillframe never elevates PresentMon: capture works when the user is an administrator
// running elevated, or a member of "Performance Log Users".

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { run, findExecutable } = require('../system/exec');
const { FrameCollector } = require('./frames');

const SESSION_NAME = 'StillframeCapture';
const UPDATE_MS = 1000;

function locatePresentMon({ configuredPath, vendorDir }) {
  return findExecutable('PresentMon.exe', [configuredPath, path.join(vendorDir, 'presentmon', 'PresentMon.exe')]);
}

function explainFailure(text) {
  if (/access|denied|privilege|elevat/i.test(text)) {
    return 'Windows refused the frame-time trace. Frame capture needs your account in the "Performance Log Users" group, or Stillframe started as administrator. See the README for how to add the group yourself.';
  }
  return `PresentMon stopped: ${text.trim().split(/\r?\n/).slice(-2).join(' ').slice(0, 240) || 'no output'}`;
}

class PresentMonCapture {
  /**
   * exe: PresentMon path; processNames: exe names to capture; csvPath: session CSV to write.
   * onUpdate(collector) is called at most once a second while frames arrive.
   */
  constructor({ exe, processNames, csvPath, onUpdate, onExit }) {
    Object.assign(this, { exe, processNames, csvPath, onUpdate, onExit });
    this.collector = new FrameCollector();
    this.stderr = '';
    this.error = null;
    this.stopping = false;
    this.lastUpdate = 0;
  }

  start() {
    fs.mkdirSync(path.dirname(this.csvPath), { recursive: true });
    this.csv = fs.createWriteStream(this.csvPath);
    const args = [
      ...this.processNames.flatMap((n) => ['--process_name', n]),
      '--output_stdout',
      '--no_console_stats',
      '--terminate_on_proc_exit',
      '--session_name', SESSION_NAME,
      '--stop_existing_session',
    ];
    this.child = spawn(this.exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (text) => this.receive(text));
    this.child.stderr.on('data', (d) => { this.stderr = (this.stderr + d).slice(-4000); });
    this.child.on('error', (err) => { this.error = err.message; });
    this.exited = new Promise((resolve) => this.child.on('close', (code) => {
      if (code !== 0 && !this.stopping && !this.error) this.error = explainFailure(this.stderr);
      this.csv.end(() => {
        resolve(code);
        this.onExit?.(this);
      });
    }));
  }

  receive(text) {
    this.csv.write(text);
    try {
      this.collector.push(text);
    } catch (err) {
      this.error = err.message;
      this.child.kill();
      return;
    }
    const now = Date.now();
    if (now - this.lastUpdate >= UPDATE_MS) {
      this.lastUpdate = now;
      this.onUpdate?.(this.collector);
    }
  }

  /** Stop the trace gracefully (PresentMon then flushes and exits), force it if that fails. */
  async stop() {
    if (!this.child) return null;
    if (this.child.exitCode === null) {
      this.stopping = true;
      await run(this.exe, ['--terminate_existing_session', '--session_name', SESSION_NAME], { timeout: 5000 });
      const timeout = new Promise((r) => setTimeout(r, 4000, 'timeout'));
      if ((await Promise.race([this.exited, timeout])) === 'timeout') this.child.kill();
    }
    return this.exited;
  }
}

module.exports = { PresentMonCapture, locatePresentMon, explainFailure };
