'use strict';

// Manual clip recording and the instant-replay buffer.
//
// The replay buffer is ffmpeg writing short MPEG-TS segments in a ring
// (segment_wrap). ffmpeg lists each *finished* segment in segments.csv, so saving
// only ever touches complete files: they are copied out, then joined without
// re-encoding into one MP4.

const fs = require('node:fs');
const path = require('node:path');
const { FfmpegProcess } = require('./capture');
const { buildCaptureArgs, workingEncoders, hasFilter, locateFfmpeg } = require('./ffmpeg');
const { effectiveCapture } = require('../edition');
const { uniqueName } = require('../names');
const { run } = require('../system/exec');

const SEGMENT_SECONDS = 2;

/** Pick the newest finished segments covering at least `seconds`. Pure; tested. */
function segmentsForReplay(csvText, seconds) {
  const rows = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [file, start, end] = l.split(',');
    return { file, duration: Number(end) - Number(start) };
  }).filter((r) => r.file && r.duration > 0);
  const picked = [];
  let total = 0;
  for (let i = rows.length - 1; i >= 0 && total < seconds; i--) {
    picked.unshift(rows[i]);
    total += rows[i].duration;
  }
  return { files: picked.map((r) => r.file), seconds: total };
}

class ClipRecorder {
  /**
   * getSettings(): current settings; bufferDir: replay ring folder (in the data dir);
   * windowTitle(pids): main window title of the game; log: ChangeLog.
   */
  constructor({ getSettings, bufferDir, windowTitle, log }) {
    Object.assign(this, { getSettings, bufferDir, windowTitle, log });
    this.recording = null;
    this.replay = null;
    this.listeners = new Set();
  }

  onChange(fn) {
    this.listeners.add(fn);
  }

  emit() {
    const s = this.status();
    for (const fn of this.listeners) fn(s);
  }

  status() {
    return {
      recording: this.recording ? { file: this.recording.file, startedAt: this.recording.startedAt, source: this.recording.sourceLabel } : null,
      replay: this.replay ? { startedAt: this.replay.startedAt, seconds: this.replay.seconds, source: this.replay.sourceLabel } : null,
      lastError: this.lastError || null,
    };
  }

  /** What this PC can do: ffmpeg location, encoders, Desktop Duplication support. */
  async environment() {
    const settings = this.getSettings();
    const ffmpeg = locateFfmpeg(settings.tools.ffmpegPath);
    if (!ffmpeg) return { ffmpeg: null, encoders: [], ddagrab: false };
    if (this.env?.ffmpeg !== ffmpeg) {
      this.env = { ffmpeg, encoders: await workingEncoders(ffmpeg), ddagrab: await hasFilter(ffmpeg, 'ddagrab') };
    }
    return this.env;
  }

  async captureOptions(gamePids) {
    const settings = this.getSettings();
    const env = await this.environment();
    if (!env.ffmpeg) throw new Error('ffmpeg not found. Install it or set its path in Settings.');
    const wanted = settings.capture.encoder;
    const encoder = wanted === 'auto' ? env.encoders[0] : env.encoders.includes(wanted) ? wanted : null;
    if (!encoder) throw new Error(wanted === 'auto' ? 'No working video encoder found.' : `Encoder ${wanted} does not work on this PC.`);

    let source = { kind: 'desktop', monitor: settings.capture.monitor, ddagrab: env.ddagrab };
    let sourceLabel = `Display ${settings.capture.monitor + 1}`;
    if (settings.capture.source === 'window' && gamePids?.length) {
      const title = await this.windowTitle(gamePids);
      if (title) {
        source = { kind: 'window', title };
        sourceLabel = `Window "${title}"`;
      } else {
        sourceLabel += ' (game window not found)';
      }
    }
    return { env, encoder, source, sourceLabel, settings };
  }

  async startRecording({ gameName, gamePids }) {
    if (this.recording) throw new Error('Already recording.');
    const settings = this.getSettings();
    const folder = settings.clipFolder;
    if (!folder) throw new Error('Choose a clip folder in Settings first.');
    fs.mkdirSync(folder, { recursive: true });
    const { env, encoder, source, sourceLabel } = await this.captureOptions(gamePids);
    const file = path.join(folder, uniqueName(gameName || 'desktop', '.mp4', (n) => fs.existsSync(path.join(folder, n)), new Date(), settings.clipNaming));
    const args = buildCaptureArgs({
      source, encoder, ...effectiveCapture(settings.capture),
      audioDevice: settings.capture.audioDevice, output: { kind: 'file', path: file },
    });
    const proc = new FfmpegProcess(env.ffmpeg, args);
    this.recording = { proc, file, startedAt: new Date().toISOString(), sourceLabel };
    try {
      await proc.start();
    } catch (err) {
      this.recording = null;
      await proc.stop(2000);
      try {
        fs.rmSync(file, { force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // An empty stub file is left behind; the error below is what matters.
      }
      this.lastError = err.message;
      this.emit();
      throw err;
    }
    proc.exited.then(() => {
      if (this.recording?.proc === proc) {
        this.lastError = `Recording stopped unexpectedly. ${proc.lastError()}`;
        this.recording = null;
        this.emit();
      }
    });
    this.lastError = null;
    this.log.write({ action: 'clip.start', detail: `Recording ${path.basename(file)} (${sourceLabel}, ${encoder})` });
    this.emit();
    return file;
  }

  async stopRecording() {
    const rec = this.recording;
    if (!rec) return null;
    this.recording = null;
    await rec.proc.stop();
    this.log.write({ action: 'clip.stop', detail: `Saved ${path.basename(rec.file)}` });
    this.emit();
    return rec.file;
  }

  async toggleRecording(ctx) {
    return this.recording ? this.stopRecording() : this.startRecording(ctx);
  }

  async startReplay({ gamePids } = {}) {
    if (this.replay) return;
    const { env, encoder, source, sourceLabel, settings } = await this.captureOptions(gamePids);
    fs.rmSync(this.bufferDir, { recursive: true, force: true });
    fs.mkdirSync(this.bufferDir, { recursive: true });
    const seconds = settings.replay.seconds;
    const listSize = Math.ceil(seconds / SEGMENT_SECONDS) + 2;
    const args = buildCaptureArgs({
      source, encoder, ...effectiveCapture(settings.capture),
      audioDevice: settings.capture.audioDevice,
      output: { kind: 'segments', dir: this.bufferDir, segmentSeconds: SEGMENT_SECONDS, wrap: listSize + 6, listSize },
    });
    const proc = new FfmpegProcess(env.ffmpeg, args);
    this.replay = { proc, seconds, startedAt: new Date().toISOString(), sourceLabel, audio: Boolean(settings.capture.audioDevice), ffmpeg: env.ffmpeg };
    try {
      await proc.start();
    } catch (err) {
      this.replay = null;
      this.lastError = err.message;
      this.emit();
      throw err;
    }
    proc.exited.then(() => {
      if (this.replay?.proc === proc) {
        this.lastError = `Replay buffer stopped unexpectedly. ${proc.lastError()}`;
        this.replay = null;
        this.emit();
      }
    });
    this.log.write({ action: 'replay.start', detail: `Replay buffer on (${seconds}s, ${sourceLabel}, ${encoder})` });
    this.emit();
  }

  async stopReplay() {
    const rep = this.replay;
    if (!rep) return;
    this.replay = null;
    await rep.proc.stop();
    fs.rmSync(this.bufferDir, { recursive: true, force: true });
    this.log.write({ action: 'replay.stop', detail: 'Replay buffer off' });
    this.emit();
  }

  /** Write the last N seconds from the ring to the clip folder. */
  async saveReplay({ gameName }) {
    const rep = this.replay;
    if (!rep) throw new Error('The replay buffer is not running.');
    const folder = this.getSettings().clipFolder;
    if (!folder) throw new Error('Choose a clip folder in Settings first.');
    let listText = '';
    try {
      listText = fs.readFileSync(path.join(this.bufferDir, 'segments.csv'), 'utf8');
    } catch {
      throw new Error('Nothing buffered yet; try again in a few seconds.');
    }
    const { files, seconds } = segmentsForReplay(listText, rep.seconds);
    if (!files.length) throw new Error('Nothing buffered yet; try again in a few seconds.');

    const work = fs.mkdtempSync(path.join(this.bufferDir, 'save-'));
    try {
      const copies = files.map((f, i) => {
        const dest = path.join(work, `${String(i).padStart(3, '0')}.ts`);
        fs.copyFileSync(path.join(this.bufferDir, f), dest);
        return dest;
      });
      const listFile = path.join(work, 'concat.txt');
      fs.writeFileSync(listFile, copies.map((c) => `file '${c.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
      fs.mkdirSync(folder, { recursive: true });
      const out = path.join(folder, uniqueName(gameName || 'desktop', '.mp4', (n) => fs.existsSync(path.join(folder, n)), new Date(), this.getSettings().clipNaming));
      const res = await run(rep.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listFile,
        '-c', 'copy', ...(rep.audio ? ['-bsf:a', 'aac_adtstoasc'] : []), '-movflags', '+faststart', out], { timeout: 60000 });
      if (res.code !== 0) {
        fs.rmSync(out, { force: true });
        throw new Error(`Saving the replay failed: ${res.stderr.trim().slice(0, 200)}`);
      }
      this.log.write({ action: 'replay.save', detail: `Saved last ${Math.round(seconds)}s to ${path.basename(out)}` });
      return out;
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  }

  async shutdown() {
    await Promise.all([this.stopRecording(), this.stopReplay()]);
  }
}

module.exports = { ClipRecorder, segmentsForReplay };
