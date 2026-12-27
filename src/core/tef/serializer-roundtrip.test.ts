/**
 * RT-1 round-trip suite (P2.7; 04 "Golden-file suite ... import →
 * export → compare normalized must be stable (idempotent after first
 * pass)").
 *
 * Contract per dialect family (the "normalized" comparison, pinned
 * here and in tef-format-notes.md §16):
 *
 * FAMILY A → v3 (unedited document):
 * - document equality (track ids excepted — the file carries none),
 * - metadata equality,
 * - extras equivalence: per-kind multisets of (bytes, detail) —
 *   order-insensitive within a kind (the bag preserves constructs, not
 *   stream order); the regenerated section table is exempt; merged
 *   record kinds exempt their model-derived location bytes;
 *   v3-track-fields masks the model-normalized name region;
 * - BYTE idempotency: export(import(export(import(x)))) is
 *   byte-identical after the first pass.
 *
 * FAMILY B → v3 (the §6 pin: Family B inputs export as v3):
 * - document equality MINUS the documented migration drops (v2
 *   type-bit-5 notes with frets above the v3 type-byte cap — §15c;
 *   the §15c AMENDMENT removed the fret offset, so that population is
 *   now empty and the normalization is a no-op — kept as a guard),
 * - metadata equality (lyrics: v2 has no field, v3 emits ''),
 * - no v2-encoded bytes survive in the file (they are carried or
 *   migrated — never re-spliced into a v3 stream),
 * - every carry-strategy span is reported in carriedExtras,
 * - magic is `tbed` (export target pinned),
 * - byte idempotency after the first pass.
 *
 * House-rule note: 04 names the golden location `tests/core/tef/
 * fixtures/`; this repo's convention is co-located vitest files +
 * `specs/fixtures/tef-samples/` (the numbered spec is not editable
 * from this branch — the divergence is flagged in the P2.7 report).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Note, TabDocument, TimeSignature } from '../model/types';
import { computeSlotGrid } from '../layout/grid';
import { parseTef, type TefImportResult } from './index';
import { dropOrphanedChordMembers, serializeTefV3 } from './serializer';
import { availableCorpus, hasCorpusFixture } from './testCorpus';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');

function load(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, file)));
}

/** 04 RT-1 required samples: ≥1 per dialect family + gt + synthetic. */
const FAMILY_A_REQUIRED = [
  'WhenTheRoll.tef', // 06 names this one for Family A
  'gt-guitar.tef',
  'gt-banjo.tef',
  'gt-stringmap.tef',
  'gt-guitar-capo.tef',
  'mountain_music.tef',
  'There Is Power In The Blood Beginner Banjo.tef', // debt magic
  'Glory To His Name - C Position .tef', // debt magic
  'synthetic/synthetic-techniques-v3.tef',
];

const FAMILY_A_EXTENDED = [
  'Blackberry Blossom-1.tef', // text events + reading list
  'leaning_on_the_everlasting_arms.tef', // 2 tracks + key G
  'unclouded_day.tef', // 3 tracks
  'Desperado.tef', // empty track name (fallback)
];

const FAMILY_B_FILES = [
  'tab-dooley-17278-3949181452012.tef', // 06 names this one for Family B
  'Nobody Knows You.tef', // percussion + chords + high-bit population
  'Out Of Nowhere.tef',
  'The World Is Waiting.tef',
  'wildwoodflower.tef', // type-bit-5 flag population (101 notes — drops retired by the §15c amendment)
  'Man-NoPowerInTheWater.tef',
  'Arkansas Traveler.tef',
  'Are You Washed In The Blood Beginner Banjo.tef',
  'Ban-AmazingGrace.tef', // the 9/8 signature
  'Ban-AngelineBaker-Bas.tef',
  'Ban-BattleHymnRepublic-Mel.tef',
  'Ban-LeaningEverlastingArmsBU.tef',
  'synthetic/synthetic-techniques-v2.tef',
];

// ---------------------------------------------------------------------------
// Contract helpers
// ---------------------------------------------------------------------------

function stripTrackIds(document: TabDocument): TabDocument {
  return {
    ...document,
    tracks: document.tracks.map((track) => ({ ...track, id: 'x' })),
  };
}

/** Drop the onset field from every note. The import mints absolute
 *  onsets from the wire positions (are_you_washed import fix); the
 *  v2 fine-grid fallback can leave a measure legacy (no onsets) on the
 *  first pass while its cumulative re-export lands slot-aligned (the
 *  re-import then mints them) — an import-shape artifact of the grid
 *  rescale, not a document change. RT-1 compares the position-free
 *  projections; {@link expectOnsetsWellFormed} pins the minted onsets
 *  (integer, in-grid, non-decreasing — the layout contract). */
function stripOnsets(document: TabDocument): TabDocument {
  return {
    ...document,
    tracks: document.tracks.map((track) => ({
      ...track,
      measures: track.measures.map((measure) => ({
        ...measure,
        voices: measure.voices.map((voice) => ({
          notes: voice.notes.map(({ onset: _onset, ...note }) => note),
        })),
      })),
    })),
  };
}

function expectOnsetsWellFormed(document: TabDocument): void {
  for (const track of document.tracks) {
    for (const [measureIndex, measure] of track.measures.entries()) {
      let signature: TimeSignature = {
        measureIndex: 0,
        numerator: 4,
        denominator: 4,
      };
      for (const event of document.timeSignatures) {
        if (event.measureIndex <= measureIndex) {
          signature = event;
        }
      }
      const slots = computeSlotGrid(signature).slotsPerMeasure;
      let previous = -1;
      for (const note of measure.voices[0].notes) {
        if (note.onset === undefined) {
          continue; // legacy fine-grid measure
        }
        expect(Number.isInteger(note.onset)).toBe(true);
        expect(note.onset).toBeGreaterThanOrEqual(0);
        expect(note.onset).toBeLessThan(slots);
        expect(note.onset).toBeGreaterThanOrEqual(previous);
        previous = note.onset;
      }
    }
  }
}

/** Drop the v2 notes v3 cannot encode (documented loss posture, §15c)
 *  AND apply the serializer's migration orphan rule (a chord member
 *  whose leader was dropped carries a plain onset — the exact
 *  serializer rule, reused so the test models the migration 1:1).
 *  Since the §15c amendment (2026-12-24) the v2 type-bit-5 population
 *  no longer exceeds the fret cap — the filter is a no-op on the
 *  corpus; it stays as the representability guard. */
function withoutUnencodableNotes(document: TabDocument): TabDocument {
  const copy = structuredClone(document) as unknown as {
    tracks: { measures: { voices: { notes: Note[] }[] }[] }[];
  };
  for (const track of copy.tracks) {
    for (const measure of track.measures) {
      for (const voice of measure.voices) {
        voice.notes = dropOrphanedChordMembers(
          voice.notes.filter((note) => note.fret === -1 || note.fret <= 24),
        );
      }
    }
  }
  return copy as unknown as TabDocument;
}

function metadataForExport(metadata: TefImportResult['metadata']): {
  title: string;
  author?: string;
  comments?: string;
  notes?: string;
  url?: string;
  copyright?: string;
  lyrics?: string;
} {
  return {
    title: metadata.title,
    ...(metadata.author !== undefined ? { author: metadata.author } : {}),
    ...(metadata.comments !== undefined ? { comments: metadata.comments } : {}),
    ...(metadata.notes !== undefined ? { notes: metadata.notes } : {}),
    ...(metadata.url !== undefined ? { url: metadata.url } : {}),
    ...(metadata.copyright !== undefined
      ? { copyright: metadata.copyright }
      : {}),
    ...(metadata.lyrics !== undefined ? { lyrics: metadata.lyrics } : {}),
  };
}

/** Metadata comparison across families (v2 has no lyrics field). */
function metadataEqual(
  first: TefImportResult['metadata'],
  second: TefImportResult['metadata'],
): boolean {
  return (
    first.title === second.title &&
    first.author === second.author &&
    first.comments === second.comments &&
    first.notes === second.notes &&
    first.initialBpm === second.initialBpm &&
    (second.lyrics ?? '') === '' &&
    first.url === second.url &&
    first.copyright === second.copyright
  );
}

/**
 * Extras equivalence per the contract above: per-kind multisets of
 * normalized (bytes, detail). Merged-kind locations and the
 * model-normalized track-name region are masked; the regenerated
 * section table is exempt.
 */
function normalizeExtras(
  extras: TefImportResult['extras'],
  modelOwnsTexts: boolean,
): [string, string[]][] {
  const byKind = new Map<string, string[]>();
  for (const entry of extras) {
    if (entry.kind === 'v3-section-table') {
      continue; // regenerated by the writer
    }
    if (
      modelOwnsTexts &&
      (entry.kind === 'v3-text-event-body' || entry.kind === 'v3-text-event')
    ) {
      // §22: when the model owns the text section the bodies AND the
      // 0x39 reference stream regenerate from document.texts (canonical
      // order + the recovered anchors) — the source spans are consumed.
      // Their integrity is pinned in text-sections.test.ts (body count
      // == model length, anchor restoration, byte-stability).
      continue;
    }
    let bytes = entry.bytes;
    let detail = entry.detail;
    if (
      entry.kind === 'v3-note-unmodeled' ||
      entry.kind === 'v3-rest-unmodeled' ||
      entry.kind === 'v3-tempo-change-extra'
    ) {
      bytes = bytes.slice(8); // location is model-derived
    }
    if (entry.kind === 'v3-track-fields') {
      // The name is model-normalized (empty-source fallback) — mask it
      // out of the comparison (detail + the block's name region).
      const restDetail: Record<string, string | number | boolean> = {};
      for (const [key, value] of Object.entries(detail ?? {})) {
        if (key !== 'name') {
          restDetail[key] = value;
        }
      }
      detail = restDetail;
      const block = Buffer.from(bytes, 'hex');
      block.fill(0, 32); // name + post-name region
      bytes = block.toString('hex');
    }
    const list = byKind.get(entry.kind) ?? [];
    list.push(JSON.stringify({ bytes, detail }));
    byKind.set(entry.kind, list);
  }
  for (const list of byKind.values()) {
    list.sort(); // order-insensitive within a kind
  }
  return [...byKind.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

// ---------------------------------------------------------------------------
// Family A round-trips
// ---------------------------------------------------------------------------

describe('RT-1 Family A: import → serialize (v3 tbed) → import', () => {
  for (const file of availableCorpus([
    ...FAMILY_A_REQUIRED,
    ...FAMILY_A_EXTENDED,
  ])) {
    it(`${file} round-trips to an equal document + equivalent extras`, () => {
      const first = parseTef(load(file));
      const exported = serializeTefV3({
        document: first.document,
        metadata: metadataForExport(first.metadata),
        extras: first.extras,
      });
      const second = parseTef(exported.bytes);

      expect(stripTrackIds(stripOnsets(second.document))).toEqual(
        stripTrackIds(stripOnsets(first.document)),
      );
      expectOnsetsWellFormed(first.document);
      expect(metadataEqual(first.metadata, second.metadata)).toBe(true);
      expect(
        normalizeExtras(second.extras, first.document.texts !== undefined),
      ).toEqual(
        normalizeExtras(first.extras, first.document.texts !== undefined),
      );
      // Idempotent after the first pass (RT-1).
      const secondExport = serializeTefV3({
        document: second.document,
        metadata: metadataForExport(second.metadata),
        extras: second.extras,
      });
      expect(bytesEqual(secondExport.bytes, exported.bytes)).toBe(true);
    });
  }
});

describe('RT-1 Family A byte-identity pins (owner-authored fixtures)', () => {
  // The gt fixtures were authored in TablEdit v3.05 a1 — the serializer
  // reproduces them byte-for-byte when the source was duration-
  // consistent (no overlaps/gaps). This is the strongest ER-1 signal
  // available without the owner's TablEdit.
  for (const file of ['gt-guitar.tef', 'gt-guitar-capo.tef']) {
    it(`${file} re-exports byte-identically`, () => {
      const source = load(file);
      const imported = parseTef(source);
      const exported = serializeTefV3({
        document: imported.document,
        metadata: metadataForExport(imported.metadata),
        extras: imported.extras,
      });
      expect(bytesEqual(exported.bytes, source)).toBe(true);
    });
  }
});

// ---------------------------------------------------------------------------
// Family B round-trips (v2→v3 migration)
// ---------------------------------------------------------------------------

describe('RT-1 Family B: import → serialize (v3 tbed) → import', () => {
  for (const file of availableCorpus(FAMILY_B_FILES)) {
    it(`${file} migrates to v3 with an equal document + carried report`, () => {
      const first = parseTef(load(file));
      expect(first.metadata.family).toBe('B');
      const exported = serializeTefV3({
        document: first.document,
        metadata: metadataForExport(first.metadata),
        extras: first.extras,
      });
      const second = parseTef(exported.bytes);

      // Document equality minus the documented type-bit-5 drops (§15c)
      // and the onset projection (see stripOnsets — the v2 fine-grid
      // rescale can shift WHEN onsets get minted, never WHAT the
      // document carries).
      expect(stripTrackIds(stripOnsets(second.document))).toEqual(
        stripTrackIds(stripOnsets(withoutUnencodableNotes(first.document))),
      );
      expectOnsetsWellFormed(first.document);
      expect(metadataEqual(first.metadata, second.metadata)).toBe(true);
      // No v2-encoded bytes survive in the v3 file.
      expect(second.extras.some((entry) => entry.kind.startsWith('v2-'))).toBe(
        false,
      );
      // The export target is the §6 pin.
      expect(second.metadata.magic).toBe('tbed');
      expect(second.metadata.family).toBe('A');
      // Idempotent after the first pass.
      const secondExport = serializeTefV3({
        document: second.document,
        metadata: metadataForExport(second.metadata),
        extras: second.extras,
      });
      expect(bytesEqual(secondExport.bytes, exported.bytes)).toBe(true);
    });
  }
});

describe('v2→v3 migration decisions (pinned carry counts)', () => {
  it.skipIf(
    !hasCorpusFixture('tab-dooley-17278-3949181452012.tef'),
  )('tab-dooley carries its v2-only constructs with per-kind counts', () => {
    const first = parseTef(load('tab-dooley-17278-3949181452012.tef'));
    const exported = serializeTefV3({
      document: first.document,
      metadata: metadataForExport(first.metadata),
      extras: first.extras,
    });
    const carriedByKind = new Map<string, number>();
    for (const entry of exported.carriedExtras) {
      carriedByKind.set(entry.kind, (carriedByKind.get(entry.kind) ?? 0) + 1);
    }
    // The census (2026-12-21, §22-AMENDED, §23-AMENDED): 9 repeats,
    // 88 text-position references (the 0x1d population — consumed by
    // the regenerated anchor set, NOT carried), 2 unknown components,
    // 276 note-flag entries (the §23 retirement stands for data[5] +
    // the non-gesture data[4] values: 272× 0x0f dead-note-candidate +
    // 1× 0x04 + 2× 0x0c + 1× data[5]-only — the §23 amendment's 29
    // gesture attributions (h3/p12/s14) left the carry for the model),
    // 4 track-fields.
    expect(carriedByKind.get('v2-repeat')).toBe(9);
    expect(carriedByKind.get('v2-text-position')).toBeUndefined();
    expect(carriedByKind.get('v2-scale-special-syncopation')).toBeUndefined();
    expect(carriedByKind.get('v2-unknown-component')).toBe(2);
    expect(carriedByKind.get('v2-note-flags')).toBe(276);
    expect(carriedByKind.get('v2-track-fields')).toBe(4);
    // The migrated texts land in the file as v3 text-event bodies —
    // §22: one body per model entry (the anchored reference stream),
    // not one per source body.
    const second = parseTef(exported.bytes);
    expect(
      second.extras.filter((e) => e.kind === 'v3-text-event-body'),
    ).toHaveLength(first.document.texts?.length ?? 0);
    // Warnings name every carried kind (the migration report).
    for (const kind of carriedByKind.keys()) {
      expect(exported.warnings.some((warning) => warning.includes(kind))).toBe(
        true,
      );
    }
  });

  it.skipIf(!hasCorpusFixture('Nobody Knows You.tef'))(
    'Nobody Knows You carries its percussion tracks out of the file',
    () => {
    const first = parseTef(load('Nobody Knows You.tef'));
    const exported = serializeTefV3({
      document: first.document,
      metadata: metadataForExport(first.metadata),
      extras: first.extras,
    });
    const carriedKinds = new Set(
      exported.carriedExtras.map((entry) => entry.kind),
    );
    expect(carriedKinds.has('v2-percussion-track')).toBe(true);
    expect(carriedKinds.has('v2-percussion-note')).toBe(true);
    // P3.3 (tef-format-notes §18c): the chord DEFINITIONS migrate — the
    // catalog regenerates a v3 chord-defs section, so the v2 record
    // spans are consumed, not carried. The chord COMPONENTS still
    // carry: NKY's whole population references UNNAMED defs (no model
    // event can exist without inventing symbols).
    expect(carriedKinds.has('v2-chord')).toBe(true);
    expect(carriedKinds.has('v2-chord-definition')).toBe(false);
    const carriedChords = exported.carriedExtras.filter(
      (entry) => entry.kind === 'v2-chord',
    );
    expect(carriedChords).toHaveLength(87);
    expect(carriedKinds.has('v2-note-flags')).toBe(true);
    // The high-bit population (1840 notes) is carried, never attributed.
    const noteFlags = exported.carriedExtras.filter(
      (entry) => entry.kind === 'v2-note-flags',
    );
    expect(noteFlags.length).toBeGreaterThanOrEqual(1840);
  });

  it.skipIf(!hasCorpusFixture('Nobody Knows You.tef'))(
    'the v2 notes blob migrates into the v3 notes string',
    () => {
    const first = parseTef(load('Nobody Knows You.tef'));
    const exported = serializeTefV3({
      document: first.document,
      metadata: metadataForExport(first.metadata),
      extras: first.extras,
    });
    const second = parseTef(exported.bytes);
    // The blob text (NUL-truncated per the parser fix) survives as the
    // v3 notes metadata string.
    expect(second.metadata.notes).toBe(first.metadata.notes);
    expect(second.metadata.notes.length).toBeGreaterThan(100);
  });

  it.skipIf(!hasCorpusFixture('wildwoodflower.tef'))(
    'wildwoodflower keeps all 101 type-bit-5 notes after the §15c amendment (no migration drops)',
    () => {
    const first = parseTef(load('wildwoodflower.tef'));
    const exported = serializeTefV3({
      document: first.document,
      metadata: metadataForExport(first.metadata),
      extras: first.extras,
    });
    // Pre-amendment the decode added data[5] (198-210 on this file) to
    // the fret, pushing 101 notes past the v3 type-byte cap — they
    // dropped on export with a report. The §15c amendment (owner
    // TablEdit reading of Ban-AngelineBaker-Bas, 2026-12-24) removed
    // the offset: every v2 fret is lower5-1 ≤ 24, the drop population
    // is empty and NOT one note is lost in the migration.
    expect(
      exported.warnings.some((warning) =>
        warning.includes('with frets outside'),
      ),
    ).toBe(false);
    // The flag itself stays unattributed: the raw bytes still ride the
    // carried v2-note-flags extras — exactly the 101 flagged notes.
    const noteFlags = exported.carriedExtras.filter(
      (entry) => entry.kind === 'v2-note-flags',
    );
    expect(
      noteFlags.filter((entry) => entry.detail?.typeBit5 === true),
    ).toHaveLength(101);
    // Note-count parity through the migration: 700 notes in, 700 out.
    const second = parseTef(exported.bytes);
    const countNotes = (doc: TabDocument): number =>
      doc.tracks.reduce(
        (trackSum, track) =>
          trackSum +
          track.measures.reduce(
            (measureSum, measure) =>
              measureSum + measure.voices[0].notes.length,
            0,
          ),
        0,
      );
    expect(countNotes(second.document)).toBe(countNotes(first.document));
    expect(countNotes(second.document)).toBe(700);
  });
});
