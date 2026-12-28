// Generates src/server/DemoSong.php from the owner-authored demo TEF.
//
// The server seeds one demo song per new account at registration
// (AuthRoutes::register). The songs table stores the app-document
// JSON (document LONGTEXT), and PHP has no TEF decoder — so the
// document is decoded HERE (the TS core is the only decoder) and
// emitted as a PHP constant. Do not hand-edit DemoSong.php; after
// changing the TEF or this tool, regenerate:
//
//   npx vite-node tools/demo-song/generate-demo-song.mjs
//
// The sync pin (src/core/tef/demo-song-constant.test.ts) fails if the
// committed constant drifts from a fresh decode of the TEF.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseTef } from '../../src/core/tef/index';

const TEF_PATH = 'specs/fixtures/tef-samples/will_the_circle_demo.tef';
const OUT_PATH = 'src/server/DemoSong.php';
const SLUG = 'demo-will-the-circle';

const result = parseTef(new Uint8Array(readFileSync(TEF_PATH)));
const document = JSON.stringify(result.document);
const phpString = (value) =>
  "'" + value.replace('\\', '\\\\').replace("'", "\\'") + "'";

const php = `<?php
declare(strict_types=1);

namespace StringTab\\Server;

/**
 * The per-account demo song, seeded at registration (AuthRoutes).
 *
 * GENERATED FILE — do not edit by hand. Source of truth:
 * ${TEF_PATH}
 * Regenerate with: npx vite-node tools/demo-song/generate-demo-song.mjs
 * The sync pin src/core/tef/demo-song-constant.test.ts fails on drift.
 */
final class DemoSong
{
    public const TITLE = ${phpString(result.metadata.title)};
    public const ARTIST = ${phpString(result.metadata.author ?? '')};
    public const COPYRIGHT = ${phpString(result.metadata.copyright ?? '')};
    public const SLUG = ${phpString(SLUG)};
    public const DOCUMENT = ${phpString(document)};
}
`;

writeFileSync(OUT_PATH, php);
console.log(
  `wrote ${OUT_PATH}: title=${result.metadata.title} ` +
    `bytes=${php.length} tracks=${result.document.tracks.length} ` +
    `measures=${result.document.tracks[0].measures.length}`,
);