/**
 * RT-2 property suite (P2.7; 04 "random small documents → export →
 * re-import → deep-equal to the original document model").
 *
 * Harness: hand-rolled seeded generators (mulberry32) — zero deps, per
 * the task's preference (04 names fast-check; the divergence is flagged
 * in the P2.7 report — house rules prefer zero deps when a hand-rolled
 * generator covers the surface). Deterministic seeds: every failure is
 * reproducible from its seed.
 *
 * Two properties:
 * 1. RANDOM DOCUMENTS — random tunings within registry presets,
 *    durations from the model table, effects from the FR-4.x
 *    vocabulary, ties, rests, multi-track, capos, tempo/key/signature
 *    events → serialize → import → document equality + determinism +
 *    idempotency.
 * 2. CORPUS MUTATIONS — edit a real imported document, re-serialize,
 *    and verify the extras-span integrity under splice: spliced spans
 *    stay hex-exact, merged entries are never lost (re-imported or
 *    carried), track blocks survive byte-exact, and the edit itself
 *    lands in the re-imported document.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listInstrumentDefinitions } from '../instruments/registry';
import { computeSlotGrid } from '../layout/grid';
import type {
  FrettedInstrumentDefinition,
  TuningPreset,
} from '../instruments/types';
import {
  NOTE_EFFECT_TYPES,
  type NoteDuration,
  type NoteEffectType,
} from '../model/duration';
import type {
  FrettedInstrumentRef,
  KeySignature,
  Measure,
  Note,
  TabDocument,
  TimeSignature,
  Track,
} from '../model/types';
import { parseTef } from './index';
import { serializeTefV3 } from './serializer';
import { availableCorpus, hasCorpusFixture } from './testCorpus';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');

/** Mutable view of a model note (the model is readonly; the mutation
 *  property tests work on structuredClone copies — type-level cast). */
interface MutableNote {
  string: number;
  fret: number;
  duration: NoteDuration;
  dynamics?: Note['dynamics'];
  effect?: Note['effect'];
  tie?: Note['tie'];
}

function load(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, file)));
}

// ---------------------------------------------------------------------------
// Seeded PRNG (mulberry32 — deterministic, zero deps)
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Rng {
  next(): number;
  int(maxExclusive: number): number;
  pick<T>(items: readonly T[]): T;
  chance(probability: number): boolean;
}

function makeRng(seed: number): Rng {
  const next = mulberry32(seed);
  return {
    next,
    int: (max) => Math.floor(next() * max),
    pick: (items) => items[Math.floor(next() * items.length)],
    chance: (probability) => next() < probability,
  };
}

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

/** Durations the TEF class enum can represent (the model table, §10). */
const REPRESENTABLE_DURATIONS: readonly NoteDuration[] = [
  { base: 'whole', dots: 0, triplet: false },
  { base: 'half', dots: 1, triplet: false },
  { base: 'whole', dots: 0, triplet: true },
  { base: 'half', dots: 0, triplet: false },
  { base: 'quarter', dots: 1, triplet: false },
  { base: 'half', dots: 0, triplet: true },
  { base: 'quarter', dots: 0, triplet: false },
  { base: 'eighth', dots: 1, triplet: false },
  { base: 'quarter', dots: 0, triplet: true },
  { base: 'eighth', dots: 0, triplet: false },
  { base: 'sixteenth', dots: 1, triplet: false },
  { base: 'eighth', dots: 0, triplet: true },
  { base: 'sixteenth', dots: 0, triplet: false },
  { base: 'thirty-second', dots: 1, triplet: false },
  { base: 'sixteenth', dots: 0, triplet: true },
  { base: 'thirty-second', dots: 0, triplet: false },
  { base: 'sixty-fourth', dots: 0, triplet: false },
  { base: 'half', dots: 2, triplet: false },
  { base: 'quarter', dots: 2, triplet: false },
  { base: 'eighth', dots: 2, triplet: false },
  { base: 'sixteenth', dots: 2, triplet: false },
  { base: 'whole', dots: 1, triplet: false },
];

const TIME_SIGNATURES: readonly [number, number][] = [
  [4, 4],
  [3, 4],
  [2, 4],
  [6, 8],
];

const KEY_NAMES: readonly string[] = [
  'G',
  'D',
  'A',
  'E',
  'B',
  'F#',
  'C#', // +1..+7
  'F',
  'Bb',
  'Eb',
  'Ab',
  'Db',
  'Gb',
  'Cb', // -1..-7
];

function positionsPerMeasureFor(
  numerator: number,
  denominator: number,
): number {
  return Math.max(1, Math.trunc((16 * numerator) / denominator));
}

function allPresets(): {
  definition: FrettedInstrumentDefinition;
  preset: TuningPreset;
}[] {
  const out: {
    definition: FrettedInstrumentDefinition;
    preset: TuningPreset;
  }[] = [];
  for (const definition of listInstrumentDefinitions()) {
    for (const preset of definition.presets) {
      out.push({ definition, preset });
    }
  }
  return out;
}

function generateDocument(rng: Rng): TabDocument {
  const presets = allPresets();
  const trackCount = 1 + rng.int(3);
  const measureCount = 1 + rng.int(8);
  const [numerator, denominator] = rng.pick(TIME_SIGNATURES);
  const positionsPerMeasure = positionsPerMeasureFor(numerator, denominator);

  const tracks: Track[] = [];
  for (let t = 0; t < trackCount; t++) {
    const { definition, preset } = rng.pick(presets);
    const capo = rng.chance(0.3) ? 1 + rng.int(3) : 0;
    const stringCount = preset.tuning.strings.length;
    const measures: Measure[] = [];
    for (let m = 0; m < measureCount; m++) {
      const notes: Note[] = [];
      // Fill the measure with duration-driven notes (the generator may
      // overshoot the grid — the serializer clamps, order is preserved).
      let cumulativeWhole = 0;
      const capacityWhole = positionsPerMeasure / 16;
      while (cumulativeWhole < capacityWhole) {
        const duration = rng.pick(REPRESENTABLE_DURATIONS);
        const isRest = rng.chance(0.1);
        // Rests carry NO dynamics: the TEF rest-component decode
        // (P2.6 parser contract) does not read them into the model —
        // a rest with dynamics cannot round-trip (documented in
        // tef-format-notes.md §16). Notes always carry dynamics (the
        // writer's absent-dynamics default is pinned separately).
        const note: Note = isRest
          ? { string: 0, fret: -1, duration }
          : {
              string: rng.int(stringCount),
              fret: rng.int(25),
              duration,
              dynamics: rng.int(8) as Note['dynamics'],
              ...(rng.chance(0.3)
                ? {
                    effect: {
                      type: rng.pick(NOTE_EFFECT_TYPES) as NoteEffectType,
                    },
                  }
                : {}),
              ...(rng.chance(0.15)
                ? {
                    tie: rng.chance(0.5)
                      ? { starts: true, stops: false }
                      : { starts: false, stops: true },
                  }
                : {}),
            };
        notes.push(note);
        const wholeFraction = durationToWhole(duration);
        cumulativeWhole += wholeFraction;
        // Guard: never start past the grid (the serializer clamps, but
        // keep the generator's measures sane).
        if (cumulativeWhole >= capacityWhole) {
          break;
        }
      }
      measures.push({ clef: 'tab', voices: [{ notes }] });
    }
    const ref: FrettedInstrumentRef = {
      kind: 'fretted',
      instrumentId: definition.id,
      tuning: preset.tuning,
      ...(capo > 0 ? { capo } : {}),
      ...(preset.courses !== undefined
        ? { courses: preset.courses.length }
        : {}),
      ...(preset.droneStringIndex !== undefined
        ? { droneString: preset.droneStringIndex }
        : {}),
    };
    tracks.push({
      id: `gen-track-${t}`,
      name: `Gen Track ${t + 1}`,
      instrument: ref,
      connected: true,
      measures,
    });
  }

  const timeSignatures: TimeSignature[] = [
    { measureIndex: 0, numerator, denominator },
  ];
  if (measureCount > 2 && rng.chance(0.3)) {
    const [num2, den2] = rng.pick(TIME_SIGNATURES);
    timeSignatures.push({
      measureIndex: 1 + rng.int(measureCount - 1),
      numerator: num2,
      denominator: den2,
    });
  }

  const document: TabDocument = {
    tempo: [
      { measureIndex: 0, bpm: 40 + rng.int(161) },
      ...(measureCount > 1 && rng.chance(0.3)
        ? [
            {
              measureIndex: 1 + rng.int(measureCount - 1),
              bpm: 40 + rng.int(161),
            },
          ]
        : []),
    ],
    timeSignatures,
    ...(rng.chance(0.5)
      ? {
          keySignatures: [
            {
              measureIndex: 0,
              key: rng.pick(KEY_NAMES),
            } as KeySignature,
          ],
        }
      : {}),
    tracks,
  };
  return document;
}

function durationToWhole(duration: NoteDuration): number {
  const baseDenominator: Record<NoteDuration['base'], number> = {
    whole: 1,
    half: 2,
    quarter: 4,
    eighth: 8,
    sixteenth: 16,
    'thirty-second': 32,
    'sixty-fourth': 64,
  };
  // Dots: ×(2^(d+1) − 1)/2^d; triplets: ×2/3 (exact rational semantics,
  // matching model/duration.ts).
  let value =
    (Math.pow(2, duration.dots + 1) - 1) /
    Math.pow(2, duration.dots) /
    baseDenominator[duration.base];
  if (duration.triplet) {
    value *= 2 / 3;
  }
  return value;
}

function stripTrackIds(document: TabDocument): TabDocument {
  return {
    ...document,
    tracks: document.tracks.map((track) => ({ ...track, id: 'x' })),
  };
}

/** Drop the fields the import MINTS from the wire: absolute onsets and
 *  chord-stack attribution. The import is position-based (the wire
 *  carries positioned components), so the re-import of a generated
 *  (legacy, onset-free) document differs in placement metadata only:
 *  - onsets: minted for every slot-aligned measure (the fine-grid
 *    fallback leaves a measure legacy — no onsets);
 *  - chordMember: the serializer's cumulative floor can place two
 *    sequential notes at ONE wire position (fractional cumulative vs
 *    the integer grid — §16e re-derivation); the builder reads such a
 *    pile as a stack per the strum rules. Stack attribution is pinned
 *    where it is INTENDED (chord-stacks.test.ts, the are_you_washed
 *    fixture pins); RT-2 compares the content projection. */
function stripImportMintedPlacement(document: TabDocument): TabDocument {
  return {
    ...document,
    tracks: document.tracks.map((track) => ({
      ...track,
      measures: track.measures.map((measure) => ({
        ...measure,
        voices: measure.voices.map((voice) => ({
          notes: voice.notes.map(
            ({ onset: _onset, chordMember: _member, ...note }) => note,
          ),
        })),
      })),
    })),
  };
}

/** The layout contract for minted onsets: integer, in-grid, and
 *  non-decreasing within a measure (chord members share their
 *  leader's onset). Measures the import left legacy (sub-slot wire
 *  positions — the fine-grid fallback) carry NO onsets and are
 *  skipped. */
function expectOnsetsWellFormed(document: TabDocument): void {
  const signatures = document.timeSignatures;
  for (const track of document.tracks) {
    for (const [measureIndex, measure] of track.measures.entries()) {
      let signature: TimeSignature = {
        measureIndex: 0,
        numerator: 4,
        denominator: 4,
      };
      for (const event of signatures) {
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

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

// ---------------------------------------------------------------------------
// Property 1: random documents
// ---------------------------------------------------------------------------

describe('RT-2 property: random documents round-trip', () => {
  const SEED_COUNT = 40;

  for (let seed = 1; seed <= SEED_COUNT; seed++) {
    it(`seed ${seed}: generate → serialize → import equals the document`, () => {
      const rng = makeRng(seed);
      const document = generateDocument(rng);

      const exported = serializeTefV3({
        document,
        metadata: { title: `property-song-${seed}` },
      });
      // App-created documents carry no extras: the export must be
      // clean (no carries, no migration warnings).
      expect(exported.carriedExtras).toEqual([]);

      const reimported = parseTef(exported.bytes);
      // The import mints placement metadata from the wire positions —
      // compare the content projections and pin the minted onsets'
      // shape.
      expect(
        stripTrackIds(stripImportMintedPlacement(reimported.document)),
      ).toEqual(stripTrackIds(document));
      expectOnsetsWellFormed(reimported.document);
      expect(reimported.metadata.title).toBe(`property-song-${seed}`);

      // Determinism (ER-2): same input → same bytes.
      const again = serializeTefV3({
        document,
        metadata: { title: `property-song-${seed}` },
      });
      expect(bytesEqual(again.bytes, exported.bytes)).toBe(true);

      // Idempotency after the first pass (RT-1).
      const secondExport = serializeTefV3({
        document: reimported.document,
        metadata: { title: reimported.metadata.title },
        extras: reimported.extras,
      });
      expect(bytesEqual(secondExport.bytes, exported.bytes)).toBe(true);
    });
  }
});

// ---------------------------------------------------------------------------
// Property 2: corpus mutations — extras-span integrity under splice
// ---------------------------------------------------------------------------

interface SpansByKind {
  [kind: string]: string[];
}

function spansByKind(
  extras: readonly { kind: string; bytes: string }[],
): SpansByKind {
  const out: SpansByKind = {};
  for (const entry of extras) {
    (out[entry.kind] ??= []).push(entry.bytes);
  }
  for (const list of Object.values(out)) {
    list.sort();
  }
  return out;
}

const SPLICE_INTEGRITY_KINDS = [
  'v3-print-footer',
  'v3-page-header-1',
  'v3-page-header-2',
  'v3-reading-list-entry',
  // §22: 'v3-text-event-body' LEFT OUT — when the model owns the text
  // section the bodies REGENERATE from document.texts (canonical
  // order, one body per anchor), so the re-imported body list is not
  // the source span multiset; its integrity is pinned in
  // text-sections.test.ts (body count == model length + anchor
  // restoration).
  'v3-chord-definitions',
  'v3-unknown-component',
  'v3-chord',
  'v3-line-break',
  'v3-ending',
  'v3-drum-change',
  'v3-beam-break',
];

describe('RT-2 property: corpus mutations keep spliced spans hex-exact', () => {
  const MUTATION_FILES = [
    'mountain_music.tef', // rests + merge entries
    'WhenTheRoll.tef', // multi-track + overlap clamping
    'There Is Power In The Blood Beginner Banjo.tef', // debt + 0x3e + effects
    'Blackberry Blossom-1.tef', // text events + reading list
  ];

  for (const file of availableCorpus(MUTATION_FILES)) {
    it(`${file}: edited notes land, spliced spans survive, merges never vanish`, () => {
      const original = parseTef(load(file));

      // Edit: mutate the first notes of the first track (fret,
      // duration, dynamics, effect, tie) — positions shift, so some
      // merge entries will fall through to carry. Nothing may vanish.
      // structuredClone gives a real mutable copy; the casts are
      // type-level only (the model is readonly by design).
      const edited = structuredClone(original.document);
      const track = edited.tracks[0] as unknown as {
        measures: { voices: { notes: MutableNote[] }[] }[];
      };
      let editedNotes = 0;
      outer: for (const measure of track.measures) {
        for (const note of measure.voices[0].notes) {
          if (note.fret === -1) {
            continue;
          }
          note.fret = (note.fret + 3) % 25;
          note.duration = { base: 'eighth', dots: 0, triplet: false };
          note.dynamics = 5;
          note.effect = { type: 'vibrato' };
          note.tie = { starts: true, stops: false };
          editedNotes++;
          if (editedNotes >= 5) {
            break outer;
          }
        }
      }
      expect(editedNotes).toBe(5);

      const exported = serializeTefV3({
        document: edited,
        metadata: {
          title: original.metadata.title,
          author: original.metadata.author,
          comments: original.metadata.comments,
          notes: original.metadata.notes,
          lyrics: original.metadata.lyrics,
        },
        extras: original.extras,
      });
      const reimported = parseTef(exported.bytes);

      // (a) The edit landed in the re-imported document.
      const editedFirst = track.measures
        .flatMap((measure) => measure.voices[0].notes)
        .filter((note) => note.fret !== -1)
        .slice(0, 5);
      const reimportedFirst = reimported.document.tracks[0].measures
        .flatMap((measure) => measure.voices[0].notes)
        .filter((note) => note.fret !== -1)
        .slice(0, 5);
      expect(reimportedFirst).toEqual(editedFirst);

      // (b) Spliced spans: hex-exact against the original import.
      const originalSpans = spansByKind(original.extras);
      for (const kind of SPLICE_INTEGRITY_KINDS) {
        if ((originalSpans[kind] ?? []).length === 0) {
          continue;
        }
        expect(
          (reimported.extras.filter((e) => e.kind === kind) ?? [])
            .map((e) => e.bytes)
            .sort(),
          kind,
        ).toEqual([...originalSpans[kind]].sort());
      }

      // (c) Merged entries never vanish: re-imported + carried ==
      // original count (per merged kind).
      for (const kind of ['v3-note-unmodeled', 'v3-rest-unmodeled']) {
        const originalCount = (originalSpans[kind] ?? []).length;
        const carriedCount = exported.carriedExtras.filter(
          (entry) => entry.kind === kind,
        ).length;
        const reimportedCount = reimported.extras.filter(
          (entry) => entry.kind === kind,
        ).length;
        expect(carriedCount + reimportedCount).toBe(originalCount);
      }

      // (d) Track blocks survive byte-exact (no name/tuning/capo edits:
      //     the merge must reproduce the source block).
      function trackSection(bytes: Uint8Array): Uint8Array {
        const offset =
          (bytes[96] |
            (bytes[97] << 8) |
            (bytes[98] << 16) |
            (bytes[99] << 24)) >>>
          0;
        const maxSize = bytes[offset] | (bytes[offset + 1] << 8);
        const count = bytes[offset + 2] | (bytes[offset + 3] << 8);
        return bytes.slice(offset, offset + 4 + maxSize * count);
      }
      expect(
        bytesEqual(trackSection(exported.bytes), trackSection(load(file))),
      ).toBe(true);

      // (e) The preamble residual survives (tempo untouched): bytes
      //     0..56 identical to the source.
      expect(
        bytesEqual(exported.bytes.slice(0, 56), load(file).slice(0, 56)),
      ).toBe(true);
    });
  }

  it.skipIf(!hasCorpusFixture('mountain_music.tef'))(
    'deleting a note keeps the file valid and the splices intact',
    () => {
    const original = parseTef(load('mountain_music.tef'));
    const edited = structuredClone(original.document);
    // Delete the 3rd note of measure 2 (whatever it is).
    const measureNotes = edited.tracks[0].measures[1].voices[0]
      .notes as MutableNote[];
    expect(measureNotes.length).toBeGreaterThan(2);
    measureNotes.splice(2, 1);

    const exported = serializeTefV3({
      document: edited,
      metadata: {
        title: original.metadata.title,
        author: original.metadata.author,
        comments: original.metadata.comments,
        notes: original.metadata.notes,
        lyrics: original.metadata.lyrics,
      },
      extras: original.extras,
    });
    const reimported = parseTef(exported.bytes);
    // One fewer note, everything else equal.
    const originalFlat = original.document.tracks[0].measures.flatMap(
      (measure) => measure.voices[0].notes,
    );
    const editedFlat = reimported.document.tracks[0].measures.flatMap(
      (measure) => measure.voices[0].notes,
    );
    expect(editedFlat.length).toBe(originalFlat.length - 1);
    // Spliced spans intact.
    const originalSpans = spansByKind(original.extras);
    for (const kind of ['v3-print-footer', 'v3-page-header-1']) {
      expect(
        reimported.extras
          .filter((e) => e.kind === kind)
          .map((e) => e.bytes)
          .sort(),
      ).toEqual(originalSpans[kind]);
    }
  });
});
