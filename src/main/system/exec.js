'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/** Run a program and collect its output. Never throws for a non-zero exit; check `code`. */
function run(file, args, { timeout = 15000, encoding = 'utf8' } = {}) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, windowsHide: true, encoding, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        code: err ? (typeof err.code === 'number' ? err.code : -1) : 0,
        stdout: stdout || '',
        stderr: stderr || '',
        error: err && typeof err.code !== 'number' ? err.message : null,
      });
    });
  });
}

/** Run a PowerShell script and parse its JSON output. The script must print exactly one JSON value. */
async function powershellJson(script, { timeout = 20000 } = {}) {
  const full = `$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.Encoding]::UTF8;${script}`;
  const encoded = Buffer.from(full, 'utf16le').toString('base64');
  const res = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { timeout });
  if (res.code !== 0) throw new Error(`PowerShell failed: ${(res.stderr || res.error || '').trim().slice(0, 300)}`);
  const text = res.stdout.trim();
  return text ? JSON.parse(text) : null;
}

/** First existing file among candidates, then a PATH search. Returns an absolute path or null. */
function findExecutable(name, candidates = []) {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const full = path.join(dir.replace(/^"|"$/g, ''), name);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

module.exports = { run, powershellJson, findExecutable };
