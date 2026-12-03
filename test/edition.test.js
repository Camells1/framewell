'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { FEATURES, clampCapture } = require('../src/main/edition');

test('free edition is capped at 30 fps and Smaller/Balanced quality', () => {
  const free = FEATURES.free;
  assert.deepEqual(clampCapture(free, { fps: 60, quality: 'high' }), { fps: 30, quality: 'balanced' });
  assert.deepEqual(clampCapture(free, { fps: 30, quality: 'small' }), { fps: 30, quality: 'small' });
  assert.equal(free.watermark, true);
});

test('plus edition allows 60 fps and high quality with no watermark', () => {
  const plus = FEATURES.plus;
  assert.deepEqual(clampCapture(plus, { fps: 60, quality: 'high' }), { fps: 60, quality: 'high' });
  assert.equal(plus.watermark, false);
});
