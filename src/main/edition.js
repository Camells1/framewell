'use strict';
const path = require('node:path');

// 'free' stamps the Framewell logo on recorded clips and caps quality.
// 'plus' removes the logo and unlocks the features in FEATURES.
// This is a build-time setting. The source is MIT-licensed, so anyone who
// builds it can change this; the watermark is a visible mark, not a lock.
const EDITION = 'free';

const WATERMARK_PATH = path.join(__dirname, '..', '..', 'assets', 'watermark.png');

const FEATURES = {
  free: { watermark: true, maxFps: 30, qualities: ['small', 'balanced'] },
  plus: { watermark: false, maxFps: 60, qualities: ['small', 'balanced', 'high'] },
};
const features = FEATURES[EDITION];

/** Logo file to stamp on clips for this edition, or null when none applies. */
function clipWatermark() {
  return features.watermark ? WATERMARK_PATH : null;
}

/** Capture settings clamped to what an edition allows. Stored settings are left alone. */
function clampCapture(policy, capture) {
  return {
    fps: Math.min(capture.fps, policy.maxFps),
    quality: policy.qualities.includes(capture.quality) ? capture.quality : 'balanced',
  };
}

const effectiveCapture = (capture) => clampCapture(features, capture);

module.exports = { EDITION, features, FEATURES, clipWatermark, clampCapture, effectiveCapture };
