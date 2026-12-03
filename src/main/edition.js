'use strict';
const path = require('node:path');

// 'free' stamps the Framewell logo on recorded clips. 'plus' does not.
// This is a build-time setting. The source is MIT-licensed, so anyone who
// builds it can change this; the watermark is a visible mark, not a lock.
const EDITION = 'free';

const WATERMARK_PATH = path.join(__dirname, '..', '..', 'assets', 'watermark.png');

/** Logo file to stamp on clips for this edition, or null when none applies. */
function clipWatermark() {
  return EDITION === 'plus' ? null : WATERMARK_PATH;
}

module.exports = { EDITION, clipWatermark };
