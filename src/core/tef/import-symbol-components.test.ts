/**
 * End-to-end proof for the 0xf5 symbol fix: the component type carries
 * a chord-position / special-symbol id in its fret field (owner-
 * verified 2026-12-27, TablEdit screenshot), so it must never decode
 * as a note — while staying losslessly in the extras bag. Gated on the
 * local-only Glory fixtures (third-party transcriptions, never
 * published — .gitignore corpus policy). The CI-safe data pin lives in
 * component-types.test.ts.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseTef } from './index';
import { serializeTefV3 } from './serializer';
import { corpusPath, hasCorpusFixture } from './testCorpus';
import type { TabDocument } from '../model/types';

const GLORY = 'Glory To His Name .tef';
const GLORY_C = 'Glory To His Name - C Position .tef';

function load(name: string): Uint8Array {
  return new Uint8Array(readFileSync(corpusPath(name)));
}

function maxFret(document: TabDocument): number {
  let max = -1;
  for (const track of document.tracks) {
    for (const measure of track.measures) {
      for (const voice of measure.voices) {
        for (const note of voice.notes) {
          max = Math.max(max, note.fret);
        }
      }
    }
  }
  return max;
}

function symbolExtras(result: { extras: readonly { kind: string; detail?: Readonly<Record<string, string | number | boolean>> }[] }): number {
  return result.extras.filter(
    (entry) => entry.kind === 'v3-symbol' && entry.detail?.type === '0xf5',
  ).length;
}

describe.skipIf(!hasCorpusFixture(GLORY))(
  'Glory To His Name .tef: 0xf5 symbols are not notes',
  () => {
    it('decodes no phantom fret-20 notes (the owner report)', () => {
      const result = parseTef(load(GLORY));
      expect(maxFret(result.document)).toBeLessThan(12);
    });

    it('carries every 0xf5 component losslessly as v3-symbol extras', () => {
      const result = parseTef(load(GLORY));
      expect(symbolExtras(result)).toBe(17);
    });

    it('round-trips: the re-import keeps the symbols out of the model', () => {
      const first = parseTef(load(GLORY));
      const exported = serializeTefV3({
        document: first.document,
        metadata: { title: first.metadata.title },
        extras: first.extras,
      });
      const second = parseTef(exported.bytes);
      expect(second.document).toEqual(first.document);
      expect(maxFret(second.document)).toBeLessThan(12);
      expect(symbolExtras(second)).toBe(17);
    });
  },
);

describe.skipIf(!hasCorpusFixture(GLORY_C))(
  'Glory To His Name - C Position .tef: the same posture',
  () => {
    it('decodes no phantom notes and carries all 18 symbols', () => {
      const result = parseTef(load(GLORY_C));
      expect(maxFret(result.document)).toBeLessThan(12);
      expect(symbolExtras(result)).toBe(18);
    });
  },
);