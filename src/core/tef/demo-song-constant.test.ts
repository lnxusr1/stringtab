/**
 * Sync pin: src/server/DemoSong.php vs the owner-authored demo TEF.
 *
 * The server seeds the demo song from a GENERATED PHP constant
 * (tools/demo-song/generate-demo-song.mjs decodes the TEF with the TS
 * core and emits the constant — PHP has no TEF decoder). This pin fails
 * if the committed constant drifts from a fresh decode, so the seeded
 * song can never silently diverge from the fixture the golden pins
 * describe.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseTef } from './index';

const PHP = readFileSync('src/server/DemoSong.php', 'utf8');
const TEF = new Uint8Array(
  readFileSync('specs/fixtures/tef-samples/will_the_circle_demo.tef'),
);

/** Reverse the generator's escaping (backslash first, then quote). */
function phpString(raw: string): string {
  return raw.replace(/\\(.)/g, (_m, esc: string) =>
    esc === '\\' ? '\\' : esc === "'" ? "'" : `\\${esc}`,
  );
}

function constant(name: string): string {
  const match = PHP.match(
    new RegExp(`public const ${name} = '([\\s\\S]*?)';\\n`),
  );
  expect(match, `DemoSong.php carries a ${name} constant`).not.toBeNull();
  return phpString(match![1]);
}

describe('DemoSong.php constant sync (generated file)', () => {
  it('DOCUMENT equals a fresh decode of the owner TEF', () => {
    const fresh = JSON.stringify(parseTef(TEF).document);
    expect(constant('DOCUMENT')).toBe(fresh);
  });

  it('TITLE / ARTIST / COPYRIGHT mirror the TEF metadata', () => {
    const metadata = parseTef(TEF).metadata;
    expect(constant('TITLE')).toBe(metadata.title);
    expect(constant('ARTIST')).toBe(metadata.author);
    expect(constant('COPYRIGHT')).toBe(metadata.copyright);
  });

  it('the seeded document is the 2-track, 17-measure demo', () => {
    const doc = JSON.parse(constant('DOCUMENT')) as {
      tracks: { measures: unknown[] }[];
    };
    expect(doc.tracks).toHaveLength(2);
    expect(doc.tracks[0].measures).toHaveLength(17);
  });
});