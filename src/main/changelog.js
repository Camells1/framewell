'use strict';

// Append-only record of every system change Hitchhound makes (and every revert),
// one JSON object per line. Shown on the Activity page.

const fs = require('node:fs');
const path = require('node:path');

const MAX_BYTES = 2 * 1024 * 1024;

class ChangeLog {
  constructor(file) {
    this.file = file;
    this.listeners = new Set();
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  /** entry: { action, detail?, ok?, error? } */
  write(entry) {
    const record = { time: new Date().toISOString(), ok: true, ...entry };
    this.rotateIfLarge();
    fs.appendFileSync(this.file, JSON.stringify(record) + '\n');
    for (const fn of this.listeners) fn(record);
    return record;
  }

  rotateIfLarge() {
    try {
      if (fs.statSync(this.file).size > MAX_BYTES) fs.renameSync(this.file, this.file + '.1');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }

  recent(limit = 200) {
    let text = '';
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    const lines = text.split('\n').filter(Boolean).slice(-limit);
    const out = [];
    for (const line of lines) {
      try {
        out.push(JSON.parse(line));
      } catch {
        // A torn last line after a power cut; skip it.
      }
    }
    return out.reverse();
  }

  onWrite(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

module.exports = { ChangeLog };
