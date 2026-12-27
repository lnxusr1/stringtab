/**
 * End-to-end import proof for the 0xb7 repeat derivation
 * (repeat-derive.ts). Gated on the local-only fixtures:
 * alices_waltz.tef is the owner's copyrighted reference material —
 * it and its screenshot never enter git (.gitignore). The pure-rule
 * unit pins live in repeat-derive.test.ts (CI-safe).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseTef } from './index';
import { serializeTefV3 } from './serializer';
import { corpusPath, hasCorpusFixture } from './testCorpus';

const ALICES = 'alices_waltz.tef';
const WHEN_THEROLL = 'WhenTheRoll.tef';

function load(name: string): Uint8Array {
  return new Uint8Array(readFileSync(corpusPath(name)));
}

describe.skipIf(!hasCorpusFixture(ALICES))(
  'alices_waltz import: repeats derived from the 0xb7 pair',
  () => {
    it('derives the owner-verified region (measures 1-16, default count 2)', () => {
      const result = parseTef(load(ALICES));
      expect(result.document.repeats).toEqual([
        { measureIndex: 0, kind: 'start' },
        { measureIndex: 15, kind: 'end' },
      ]);
    });

    it('keeps all five 0xb7 components in the lossless bag', () => {
      const result = parseTef(load(ALICES));
      expect(
        result.extras.filter((entry) => entry.kind === 'v3-ending'),
      ).toHaveLength(5);
    });

    it('round-trips: export carries the components, re-import re-derives', () => {
      const first = parseTef(load(ALICES));
      const exported = serializeTefV3({
        document: first.document,
        metadata: { title: first.metadata.title },
        extras: first.extras,
      });
      const second = parseTef(exported.bytes);
      expect(second.document.repeats).toEqual(first.document.repeats);
    });
  },
);

describe.skipIf(!hasCorpusFixture(WHEN_THEROLL))(
  'WhenTheRoll guard: singleton 0xb7 components derive nothing',
  () => {
    it('leaves repeats unattributed (extras-only, as before the fix)', () => {
      const result = parseTef(load(WHEN_THEROLL));
      expect(result.document.repeats ?? []).toHaveLength(0);
    });
  },
);