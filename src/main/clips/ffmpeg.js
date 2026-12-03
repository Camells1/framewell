'use strict';

// Locating ffmpeg, probing what this PC can encode with, and building capture
// command lines. buildCaptureArgs is pure so it can be unit-tested.

const path = require('node:path');
const { run, findExecutable } = require('../system/exec');
const { clipWatermark } = require('../edition');

function bundledFfmpeg() {
  try {
    // ffmpeg-static resolves to its binary; inside a packaged app it lives in app.asar.unpacked.
    return require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');
  } catch {
    return null;
  }
}

/** Settings path first, then the bundled build, then PATH. */
function locateFfmpeg(configuredPath) {
  return findExecutable('ffmpeg.exe', [configuredPath, bundledFfmpeg()]);
}

// Hardware encoders are tried first; whichever actually works on this PC wins.
// Nothing is assumed from the GPU vendor.
const ENCODERS = ['h264_nvenc', 'h264_amf', 'h264_qsv', 'libx264'];

const QUALITY = {
  h264_nvenc: { small: 30, balanced: 25, high: 20 },
  h264_amf: { small: 30, balanced: 25, high: 20 },
  h264_qsv: { small: 30, balanced: 25, high: 20 },
  libx264: { small: 28, balanced: 23, high: 19 },
};

function encoderArgs(encoder, quality) {
  const q = QUALITY[encoder][quality] ?? QUALITY[encoder].balanced;
  switch (encoder) {
    case 'h264_nvenc': return ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', String(q), '-b:v', '0'];
    case 'h264_amf': return ['-c:v', 'h264_amf', '-quality', 'balanced', '-rc', 'cqp', '-qp_i', String(q), '-qp_p', String(q)];
    case 'h264_qsv': return ['-c:v', 'h264_qsv', '-preset', 'medium', '-global_quality', String(q)];
    case 'libx264': return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(q)];
    default: throw new Error(`Unknown encoder ${encoder}`);
  }
}

const probeCache = new Map();

/** Encoders that really work here (a 5-frame test encode each). Cached per ffmpeg binary. */
async function workingEncoders(ffmpeg) {
  if (probeCache.has(ffmpeg)) return probeCache.get(ffmpeg);
  const ok = [];
  for (const enc of ENCODERS) {
    const res = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=320x240:r=30',
      '-frames:v', '5', ...encoderArgs(enc, 'balanced'), '-pix_fmt', 'yuv420p', '-f', 'null', '-'], { timeout: 20000 });
    if (res.code === 0) ok.push(enc);
  }
  probeCache.set(ffmpeg, ok);
  return ok;
}

async function hasFilter(ffmpeg, name) {
  const res = await run(ffmpeg, ['-hide_banner', '-filters'], { timeout: 10000 });
  return new RegExp(`\\s${name}\\s`).test(res.stdout);
}

/** DirectShow audio capture devices, e.g. "Stereo Mix (Realtek Audio)". */
async function audioDevices(ffmpeg) {
  const res = await run(ffmpeg, ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'], { timeout: 10000 });
  return parseDshowAudio(res.stderr);
}

function parseDshowAudio(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /\]\s+"(.+)"\s+\(audio\)/.exec(line);
    if (m && !out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

/**
 * Build ffmpeg arguments for a capture.
 * opts: {
 *   source: { kind: 'desktop', monitor, ddagrab } | { kind: 'window', title },
 *   fps, encoder, quality, audioDevice,
 *   output: { kind: 'file', path } | { kind: 'segments', dir, segmentSeconds, wrap, listSize }
 * }
 */
function buildCaptureArgs(opts) {
  const { source, fps, encoder, quality, audioDevice, output } = opts;
  const watermark = 'watermark' in opts ? opts.watermark : clipWatermark();
  const args = ['-hide_banner', '-loglevel', 'error', '-stats', '-y'];

  if (source.kind === 'window') {
    args.push('-f', 'gdigrab', '-framerate', String(fps), '-draw_mouse', '1', '-i', `title=${source.title}`);
  } else if (source.ddagrab) {
    args.push('-f', 'lavfi', '-i', `ddagrab=output_idx=${source.monitor}:framerate=${fps}:draw_mouse=1,hwdownload,format=bgra`);
  } else {
    args.push('-f', 'gdigrab', '-framerate', String(fps), '-draw_mouse', '1', '-i', 'desktop');
  }
  if (audioDevice) args.push('-f', 'dshow', '-i', `audio=${audioDevice}`);
  const logoIndex = audioDevice ? 2 : 1;
  if (watermark) args.push('-loop', '1', '-i', watermark);

  // Even dimensions are required by yuv420p encoders; window sizes are often odd.
  const scaleEven = 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
  if (watermark) {
    // Logo sits bottom-right, 96 px wide, 24 px from the edges. overlay repeats its single frame.
    args.push('-filter_complex',
      `[0:v]${scaleEven},format=yuv420p[base];` +
      `[${logoIndex}:v]format=rgba,scale=60:-1[logo];` +
      '[base][logo]overlay=W-w-24:H-h-24:eof_action=repeat[out]',
      '-map', '[out]');
    if (audioDevice) args.push('-map', '1:a');
  } else {
    args.push('-vf', scaleEven, '-pix_fmt', 'yuv420p');
  }
  args.push(...encoderArgs(encoder, quality));
  const gop = output.kind === 'segments' ? output.segmentSeconds * fps : fps * 2;
  args.push('-g', String(gop));
  if (audioDevice) args.push('-c:a', 'aac', '-b:a', '160k');

  if (output.kind === 'file') {
    // Fragmented MP4: still playable if Framewell or the PC dies mid-recording.
    args.push('-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', output.path);
  } else {
    args.push('-force_key_frames', `expr:gte(t,n_forced*${output.segmentSeconds})`,
      '-f', 'segment', '-segment_time', String(output.segmentSeconds), '-segment_wrap', String(output.wrap),
      '-segment_format', 'mpegts', '-reset_timestamps', '1',
      '-segment_list', path.join(output.dir, 'segments.csv'), '-segment_list_type', 'csv',
      '-segment_list_size', String(output.listSize), path.join(output.dir, 'seg%03d.ts'));
  }
  return args;
}

module.exports = { locateFfmpeg, workingEncoders, hasFilter, audioDevices, parseDshowAudio, buildCaptureArgs, encoderArgs, ENCODERS };
