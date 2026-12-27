// P0.1 bundle measurement: raw + gzipped bytes of the emitted JS for each app.
import { readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const out = {};
for (const fw of ['preact', 'svelte']) {
  const dir = join(fw, 'dist', 'assets');
  const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
  let raw = 0,
    gz = 0;
  for (const f of files) {
    const buf = readFileSync(join(dir, f));
    raw += buf.length;
    gz += gzipSync(buf, { level: 9 }).length;
  }
  out[fw] = { files, rawBytes: raw, gzippedBytes: gz };
}
const deltaPct =
  ((out.svelte.gzippedBytes - out.preact.gzippedBytes) /
    out.preact.gzippedBytes) *
  100;
out.deltaPct = Math.round(deltaPct * 100) / 100;
console.log(JSON.stringify(out, null, 2));
