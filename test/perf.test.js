'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { frameStats, graphPoints } = require('../src/main/perf/stats');
const { FrameCollector } = require('../src/main/perf/frames');
const { explainFailure } = require('../src/main/perf/presentmon');

test('average FPS and lows', () => {
  const frames = [...Array(990).fill(10), ...Array(10).fill(50)];
  const s = frameStats(frames);
  assert.equal(s.frames, 1000);
  assert.equal(s.durationS, 10.4);
  assert.equal(s.avgFps, 96.2);
  assert.equal(s.low1Fps, 100, '99th percentile frame is the last 10 ms frame');
  assert.equal(s.low01Fps, 20);
  assert.equal(s.maxFrameTimeMs, 50);
});

test('empty and invalid frame times', () => {
  assert.equal(frameStats([]).avgFps, null);
  assert.equal(frameStats([NaN, -1, 0]).frames, 0);
});

test('graph points are bounded and keep spikes', () => {
  const frames = Array.from({ length: 10000 }, (_, i) => (i === 5000 ? 200 : 16.7));
  const pts = graphPoints(frames, 100);
  assert.ok(pts.length <= 100);
  assert.equal(Math.max(...pts.map((p) => p.max)), 200);
  assert.ok(pts[pts.length - 1].t > 160 && pts[pts.length - 1].t < 170);
});

const HEADER = '﻿Application,ProcessID,SwapChainAddress,PresentRuntime,TimeInMs,MsBetweenPresents,MsCPUBusy\r\n';

test('PresentMon CSV in arbitrary chunks, BOM, CRLF', () => {
  const c = new FrameCollector();
  const text = HEADER + 'game.exe,10,0xA,DXGI,1.0,16.6,3\r\ngame.exe,10,0xA,DXGI,17.0,16.8,3\r\n';
  for (let i = 0; i < text.length; i += 7) c.push(text.slice(i, i + 7));
  assert.deepEqual(c.primary().frames, [16.6, 16.8]);
  assert.equal(c.primary().app, 'game.exe');
});

test('the busiest swap chain is the primary one', () => {
  const c = new FrameCollector();
  c.push(HEADER + 'game.exe,10,0xA,DXGI,1,33,1\ngame.exe,10,0xB,DXGI,1,7,1\ngame.exe,10,0xB,DXGI,1,7,1\ngame.exe,10,0xB,NA,1,NA,1\n');
  assert.deepEqual(c.primary().frames, [7, 7]);
});

test('PresentMon 2.x FrameTime column is understood', () => {
  const c = new FrameCollector();
  c.push('Application,ProcessID,SwapChainAddress,FrameTime\nx.exe,1,0x1,8.3\n');
  assert.deepEqual(c.primary().frames, [8.3]);
});

test('output without a frame-time column is rejected', () => {
  const c = new FrameCollector();
  assert.throws(() => c.push('a,b,c\n'), /frame-time column/);
});

test('access errors explain how to fix them', () => {
  assert.match(explainFailure('error: failed to start trace session (access denied).'), /Performance Log Users/);
  assert.match(explainFailure('something else\n'), /something else/);
});
