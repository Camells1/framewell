'use strict';

// Downloads the pinned Intel PresentMon console build from its official GitHub
// release and checks its SHA-256 before putting it in vendor/presentmon/.
// Run once after cloning: npm run fetch:presentmon

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const VERSION = '2.6.0';
const URL = `https://github.com/GameTechDev/PresentMon/releases/download/v${VERSION}/PresentMon-${VERSION}-x64.exe`;
const SHA256 = 'b2a706bc6ad475749e3b7e3409263aa1e6906d45bdcf993f6dbc0f660188f1af';
const DEST = path.join(__dirname, '..', 'vendor', 'presentmon', 'PresentMon.exe');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function main() {
  if (fs.existsSync(DEST) && sha256(fs.readFileSync(DEST)) === SHA256) {
    console.log(`PresentMon ${VERSION} already present.`);
    return;
  }
  console.log(`Downloading PresentMon ${VERSION} from ${URL}`);
  const res = await fetch(URL, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const hash = sha256(buf);
  if (hash !== SHA256) throw new Error(`Checksum mismatch: expected ${SHA256}, got ${hash}. Not installed.`);
  fs.mkdirSync(path.dirname(DEST), { recursive: true });
  fs.writeFileSync(DEST, buf);
  console.log(`Saved ${path.relative(process.cwd(), DEST)} (${buf.length} bytes, checksum OK).`);
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
