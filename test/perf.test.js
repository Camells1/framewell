'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { frameStats, graphPoints } = require('../src/main/perf/stats');
const { FrameCollector } = require('../src/main/perf/frames');
const { explainFailure } = require('../src/main/perf/presentmon');
const { FrameSeries } = require('../src/main/perf/series');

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
  assert.deepEqual(c.primary().series.recent(1e9), [16.6, 16.8]);
  assert.equal(c.primary().app, 'game.exe');
});

test('the busiest swap chain is the primary one', () => {
  const c = new FrameCollector();
  c.push(HEADER + 'game.exe,10,0xA,DXGI,1,33,1\ngame.exe,10,0xB,DXGI,1,7,1\ngame.exe,10,0xB,DXGI,1,7,1\ngame.exe,10,0xB,NA,1,NA,1\n');
  assert.deepEqual(c.primary().series.recent(1e9), [7, 7]);
});

test('PresentMon 2.x FrameTime column is understood', () => {
  const c = new FrameCollector();
  c.push('Application,ProcessID,SwapChainAddress,FrameTime\nx.exe,1,0x1,8.3\n');
  assert.deepEqual(c.primary().series.recent(1e9), [8.3]);
});

test('output without a frame-time column is rejected', () => {
  const c = new FrameCollector();
  assert.throws(() => c.push('a,b,c\n'), /frame-time column/);
});

test('access errors explain how to fix them', () => {
  assert.match(explainFailure('error: failed to start trace session (access denied).'), /Performance Log Users/);
  assert.match(explainFailure('something else\n'), /something else/);
});

test('the constant-memory series matches the exact statistics', () => {
  const frames = Array.from({ length: 20000 }, (_, i) => (i % 97 === 0 ? 33.3 + (i % 7) : 6.9 + (i % 13) / 10));
  frames.push(450);
  const s = new FrameSeries();
  for (const f of frames) s.add(f);
  const exact = frameStats(frames);
  const approx = s.stats();
  assert.equal(approx.frames, exact.frames);
  assert.equal(approx.avgFps, exact.avgFps);
  assert.ok(Math.abs(approx.low1Fps - exact.low1Fps) < 0.5);
  assert.ok(Math.abs(approx.low01Fps - exact.low01Fps) < 0.5);
  assert.equal(approx.maxFrameTimeMs, 450);
  assert.ok(s.points(100).length <= 100);
  assert.equal(Math.max(...s.points(100).map((p) => p.max)), 450);
  const recent = s.recent(1);
  assert.ok(recent.reduce((a, b) => a + b, 0) >= 1000 && recent.length < 200);
});

test('the series memory does not grow with session length', () => {
  const s = new FrameSeries();
  for (let i = 0; i < 300000; i++) s.add(4.2);
  assert.equal(s.recent(1e9).length, 65536, 'live ring is capped');
  assert.equal(s.slices.length, 5040, 'graph buckets follow play time (21 min), not frame count');
});
