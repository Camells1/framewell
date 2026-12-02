'use strict';

const { spawn } = require('node:child_process');

/** One running ffmpeg capture. start() resolves once frames are flowing. */
class FfmpegProcess {
  constructor(ffmpeg, args) {
    this.ffmpeg = ffmpeg;
    this.args = args;
    this.output = '';
    this.child = null;
  }

  start({ timeoutMs = 8000 } = {}) {
    this.child = spawn(this.ffmpeg, this.args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    this.exited = new Promise((resolve) => {
      this.child.on('exit', (code) => resolve(code));
      this.child.on('error', (err) => { this.output += err.message; resolve(-1); });
    });
    return new Promise((resolve, reject) => {
      const fail = (msg) => { clearTimeout(timer); reject(new Error(msg)); };
      const timer = setTimeout(() => {
        this.child.kill();
        fail(`ffmpeg produced no frames within ${timeoutMs / 1000}s. ${this.lastError()}`);
      }, timeoutMs);
      this.child.stderr.on('data', (d) => {
        this.output = (this.output + d).slice(-8000);
        if (/frame=\s*[1-9]/.test(this.output)) { clearTimeout(timer); resolve(); }
      });
      this.exited.then((code) => fail(`ffmpeg exited (${code}). ${this.lastError()}`));
    });
  }

  lastError() {
    const lines = this.output.split(/[\r\n]+/).filter((l) => l.trim() && !/^frame=/.test(l.trim()));
    return lines.slice(-2).join(' ').slice(0, 300);
  }

  get running() {
    return Boolean(this.child) && this.child.exitCode === null;
  }

  /** Ask ffmpeg to finish ("q" on stdin) so the file is closed properly; force after a timeout. */
  async stop(timeoutMs = 10000) {
    if (!this.running) return this.exited;
    try {
      this.child.stdin.write('q');
      this.child.stdin.end();
    } catch {
      // stdin already closed; fall through to the timeout.
    }
    const timeout = new Promise((r) => setTimeout(r, timeoutMs, 'timeout'));
    if ((await Promise.race([this.exited, timeout])) === 'timeout') this.child.kill();
    return this.exited;
  }
}

module.exports = { FfmpegProcess };
