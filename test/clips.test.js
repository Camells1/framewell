'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildCaptureArgs, parseDshowAudio } = require('../src/main/clips/ffmpeg');
const { segmentsForReplay } = require('../src/main/clips/recorder');
const { listClips, clipPath } = require('../src/main/clips/library');
const { tempDir } = require('./helpers');

const after = (args, flag) => args[args.indexOf(flag) + 1];

test('desktop capture with Desktop Duplication to a crash-safe MP4', () => {
  const args = buildCaptureArgs({
    source: { kind: 'desktop', monitor: 1, ddagrab: true }, fps: 60, encoder: 'h264_nvenc', quality: 'balanced',
    audioDevice: null, output: { kind: 'file', path: 'D:\\Clips\\a.mp4' },
  });
  assert.match(after(args, '-i'), /^ddagrab=output_idx=1:framerate=60/);
  assert.equal(after(args, '-c:v'), 'h264_nvenc');
  assert.match(after(args, '-movflags'), /frag_keyframe/);
  assert.equal(args[args.length - 1], 'D:\\Clips\\a.mp4');
  assert.ok(!args.includes('dshow'));
});

test('window capture with audio and software encoding', () => {
  const args = buildCaptureArgs({
    source: { kind: 'window', title: 'My Game' }, fps: 30, encoder: 'libx264', quality: 'high',
    audioDevice: 'Stereo Mix (Realtek)', output: { kind: 'file', path: 'x.mp4' },
  });
  assert.ok(args.includes('title=My Game'));
  assert.ok(args.includes('audio=Stereo Mix (Realtek)'));
  assert.equal(after(args, '-crf'), '19');
  assert.equal(after(args, '-c:a'), 'aac');
});

test('replay buffer writes a ring of short segments with keyframes at each boundary', () => {
  const args = buildCaptureArgs({
    source: { kind: 'desktop', monitor: 0, ddagrab: false }, fps: 60, encoder: 'libx264', quality: 'small', audioDevice: null,
    output: { kind: 'segments', dir: 'D:\\buf', segmentSeconds: 2, wrap: 38, listSize: 32 },
  });
  assert.equal(after(args, '-i'), 'desktop');
  assert.equal(after(args, '-f', 'segment'), 'gdigrab');
  assert.equal(after(args, '-segment_wrap'), '38');
  assert.equal(after(args, '-g'), '120');
  assert.equal(after(args, '-force_key_frames'), 'expr:gte(t,n_forced*2)');
  assert.equal(args[args.length - 1], path.join('D:\\buf', 'seg%03d.ts'));
});

test('replay save takes the newest finished segments covering the length', () => {
  const csv = ['seg010.ts,0.0,2.0', 'seg011.ts,2.0,4.0', 'seg012.ts,4.0,6.1', 'seg000.ts,6.1,8.0', ''].join('\n');
  assert.deepEqual(segmentsForReplay(csv, 4), { files: ['seg012.ts', 'seg000.ts'], seconds: 4 });
  assert.equal(segmentsForReplay(csv, 100).files.length, 4);
  assert.deepEqual(segmentsForReplay('', 60).files, []);
});

test('DirectShow audio device listing', () => {
  const text = [
    '[dshow @ 0000] "HD Webcam" (video)',
    '[dshow @ 0000]   Alternative name "@device_pnp_..."',
    '[dshow @ 0000] "Microphone (USB Audio)" (audio)',
    '[dshow @ 0000] "Stereo Mix (Realtek(R) Audio)" (audio)',
  ].join('\r\n');
  assert.deepEqual(parseDshowAudio(text), ['Microphone (USB Audio)', 'Stereo Mix (Realtek(R) Audio)']);
});

test('clip library lists videos only and refuses paths outside the folder', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'a.mp4'), 'x');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'x');
  fs.writeFileSync(path.join(dir, 'c.mkv'), 'xx');
  assert.deepEqual(listClips(dir).clips.map((c) => c.name).sort(), ['a.mp4', 'c.mkv']);
  assert.deepEqual(listClips(dir, 1), { clips: [listClips(dir).clips[0]], total: 2 });
  assert.equal(clipPath(dir, 'a.mp4'), path.join(dir, 'a.mp4'));
  assert.equal(clipPath(dir, '..\\a.mp4'), null);
  assert.equal(clipPath(dir, 'b.txt'), null);
  assert.equal(clipPath(dir, 'missing.mp4'), null);
  assert.deepEqual(listClips(null), { clips: [], total: 0 });
});
