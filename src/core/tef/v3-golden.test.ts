/**
 * Family A (TEF v3) golden decode tests (P2.6).
 *
 * Ground truth: the four owner-authored gt fixtures (notes §10 — decoded
 * exactly as entered in TablEdit v3.05 a1) + the owner-verified
 * mountain_music facts (notes §13) + the multi-track corpus files.
 * Byte-level layout per specs/tef-format-notes.md §2/§10/§12.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTef } from './index';
import { layoutTrack } from '../layout/layoutTrack';
import { validateDocument } from '../model/validate';
import type { Note } from '../model/types';
import { gateLocalOnlySuite, hasCorpusFixture } from './testCorpus';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');

function load(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, file)));
}

function flattenNotes(track: {
  measures: readonly { voices: readonly { notes: readonly Note[] }[] }[];
}): Note[] {
  return track.measures.flatMap((measure) => measure.voices[0].notes);
}

describe('gt-guitar golden decode (notes §10)', () => {
  const result = parseTef(load('gt-guitar.tef'));
  const track = result.document.tracks[0];

  it('decodes the header fields', () => {
    expect(result.metadata.initialBpm).toBe(120);
    expect(result.document.timeSignatures).toEqual([
      { measureIndex: 0, numerator: 4, denominator: 4 },
    ]);
    expect(result.document.tempo).toEqual([{ measureIndex: 0, bpm: 120 }]);
    expect(track.measures).toHaveLength(2);
  });

  it('decodes the track: Guitar, 6 strings, standard E, no capo', () => {
    expect(track.name).toBe('Guitar');
    expect(track.instrument.instrumentId).toBe('guitar');
    expect(track.instrument.tuning.strings).toEqual([40, 45, 50, 55, 59, 64]);
    expect(track.instrument.capo).toBeUndefined();
    expect(track.id).toBe('tef-track-0');
    expect(track.connected).toBe(true);
  });

  it('decodes all 9 notes exactly as entered', () => {
    const notes = flattenNotes(track);
    expect(notes).toHaveLength(9);
    // m1: whole note, 6th string (internal 0), fret 0.
    expect(notes[0]).toMatchObject({
      string: 0,
      fret: 0,
      duration: { base: 'whole', dots: 0, triplet: false },
      dynamics: 2,
    });
    // m2: the string-crossing run (notes §10): Q str5 f1, Q str4 f2,
    // E str3 f3, E str3 f2, S str2 f1, S str2 f2, S str1 f3, S str1 f4
    // — TEF indices 4,3,2,2,1,1,0,0 map to internal 1,2,3,3,4,4,5,5.
    const expectedRun: [number, number, string, number][] = [
      [1, 1, 'quarter', 0],
      [2, 2, 'quarter', 0],
      [3, 3, 'eighth', 0],
      [3, 2, 'eighth', 0],
      [4, 1, 'sixteenth', 0],
      [4, 2, 'sixteenth', 0],
      [5, 3, 'sixteenth', 0],
      [5, 4, 'sixteenth', 0],
    ];
    for (let i = 0; i < expectedRun.length; i++) {
      const [string, fret, base, dots] = expectedRun[i];
      expect(notes[i + 1], `note ${i + 1}`).toMatchObject({
        string,
        fret,
        duration: { base, dots, triplet: false },
        dynamics: 2,
      });
    }
    // All notes live in measures 0 and 1 (the run starts at m2 = index 1).
    expect(track.measures[0].voices[0].notes).toHaveLength(1);
    expect(track.measures[1].voices[0].notes).toHaveLength(8);
  });
});

describe('gt-banjo golden decode (notes §8/§10 — drone pin)', () => {
  const result = parseTef(load('gt-banjo.tef'));
  const track = result.document.tracks[0];

  it('decodes Open G tuning with the drone last', () => {
    expect(track.instrument.instrumentId).toBe('banjo');
    expect(track.instrument.tuning.strings).toEqual([50, 55, 59, 62, 67]);
    expect(track.instrument.droneString).toBe(4);
    expect(track.instrument.courses).toBe(2);
  });

  it('decodes the drone whole note + the climbing quarter run', () => {
    const notes = flattenNotes(track);
    expect(notes).toHaveLength(5);
    // m1: whole note on the DRONE (TEF last index -> internal 4).
    expect(notes[0]).toMatchObject({
      string: 4,
      fret: 0,
      duration: { base: 'whole' },
      dynamics: 2,
    });
    // m2: quarters climbing TEF idx 3->0 (internal 0->3), frets 1->4.
    const run: [number, number][] = [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
    ];
    for (let i = 0; i < run.length; i++) {
      expect(notes[i + 1], `note ${i + 1}`).toMatchObject({
        string: run[i][0],
        fret: run[i][1],
        duration: { base: 'quarter' },
      });
    }
    expect(track.measures[0].voices[0].notes).toHaveLength(1);
    expect(track.measures[1].voices[0].notes).toHaveLength(4);
  });
});

describe('gt-stringmap golden decode (notes §10 — string-index pin + boundary case)', () => {
  const result = parseTef(load('gt-stringmap.tef'));
  const track = result.document.tracks[0];

  it('decodes the two disambiguating notes', () => {
    const notes = flattenNotes(track);
    expect(notes).toHaveLength(2);
    // rec0: location 40 -> measure 1, position 0, TEF string idx 5 = 6th
    // string = internal 0, fret 5, quarter.
    expect(notes[0]).toMatchObject({
      string: 0,
      fret: 5,
      duration: { base: 'quarter' },
    });
    // rec1: location 3072 = exactly one 4/4 measure -> measure index 1,
    // position 0 (boundary normalization, notes §10 edge case), TEF string
    // idx 0 = 1st string = internal 5, fret 5, quarter. The two records
    // differ ONLY in location — the string index lives inside it.
    expect(notes[1]).toMatchObject({
      string: 5,
      fret: 5,
      duration: { base: 'quarter' },
    });
    expect(track.measures[0].voices[0].notes).toHaveLength(1);
    expect(track.measures[1].voices[0].notes).toHaveLength(1);
  });
});

describe('gt-guitar-capo golden decode (notes §10/§11 — capo convention)', () => {
  const result = parseTef(load('gt-guitar-capo.tef'));
  const track = result.document.tracks[0];

  it('decodes capo 2 with identical notes to gt-guitar', () => {
    expect(track.instrument.capo).toBe(2);
    // Fret numbers stay as-written; the tuning bytes are capo-inflated,
    // so open = 96 - byte - capo recovers standard E.
    expect(track.instrument.tuning.strings).toEqual([40, 45, 50, 55, 59, 64]);
    const notes = flattenNotes(track);
    expect(notes).toHaveLength(9);
    expect(notes[0]).toMatchObject({ string: 0, fret: 0 });
  });
});

describe('mountain_music golden decode (notes §13 — owner-verified)', () => {
  // Local-only tier (testCorpus.ts): describe.skipIf still runs the body
  // during collection, so guard before any fixture load.
  if (gateLocalOnlySuite('mountain_music.tef')) return;
  const result = parseTef(load('mountain_music.tef'));
  const track = result.document.tracks[0];

  it('decodes the owner-confirmed header facts', () => {
    // Owner (TablEdit v3.05 a1): 24 measures of 4/4, tempo 110, track
    // "Banjo Open G", 5 strings.
    expect(track.name).toBe('Banjo Open G');
    expect(track.measures).toHaveLength(24);
    expect(result.metadata.initialBpm).toBe(110);
    expect(track.instrument.tuning.strings).toEqual([50, 55, 59, 62, 67]);
    expect(result.document.keySignatures).toEqual([
      { measureIndex: 0, key: 'G' },
    ]);
  });

  it('decodes 64 notes + 10 rest components', () => {
    const notes = flattenNotes(track);
    expect(notes).toHaveLength(74); // 64 notes + 10 rests (0x33 components)
    const rests = notes.filter((n) => n.fret === -1);
    expect(rests).toHaveLength(10);
    for (const rest of rests) {
      expect(['quarter', 'half']).toContain(rest.duration.base);
    }
  });

  it('finds the measure-4 pull-off (owner-confirmed) + dotted quarters', () => {
    // Owner: "measure 4 contains a pull-off" (1-based) = measure index 3.
    const m4 = track.measures[3].voices[0].notes;
    const pullOff = m4.find((n) => n.effect?.type === 'pull-off');
    expect(pullOff).toBeDefined();
    expect(pullOff).toMatchObject({ string: 1, fret: 2 });
    // Owner: "dotted quarters present in multiple places".
    let dottedQuarters = 0;
    for (const note of flattenNotes(track)) {
      if (note.duration.base === 'quarter' && note.duration.dots === 1) {
        dottedQuarters++;
      }
    }
    expect(dottedQuarters).toBe(8);
  });
});

describe('will_the_circle_demo golden decode (owner-authored demo fixture)', () => {
  // Owner-authored arrangement (the owner's own TablEdit work, added
  // 2026-12-28; the header carries the owner's author + copyright
  // lines). COMMITTED tier, not local-only: the .gitignore negation
  // publishes it, so CI exercises it ungated.
  const result = parseTef(load('will_the_circle_demo.tef'));
  const [banjo, guitar] = result.document.tracks;

  it('decodes the owner\'s header facts', () => {
    expect(result.metadata.title).toBe('Will The Circle Be Unbroken');
    expect(result.metadata.author).toBe('Arranged by John M. Brown');
    expect(result.metadata.initialBpm).toBe(140);
    expect(result.document.timeSignatures).toEqual([
      { measureIndex: 0, numerator: 4, denominator: 4 },
    ]);
    expect(result.document.keySignatures).toEqual([
      { measureIndex: 0, key: 'G' },
    ]);
  });

  it('decodes the two tracks (owner: banjo solo + guitar backing)', () => {
    expect(result.document.tracks.map((t) => t.name)).toEqual([
      'Banjo (Solo)',
      'Guitar (Backup)',
    ]);
    for (const track of result.document.tracks) {
      expect(track.measures).toHaveLength(17);
    }
    // Banjo in open G, guitar in standard E.
    expect(banjo.instrument.tuning.strings).toEqual([50, 55, 59, 62, 67]);
    expect(guitar.instrument.tuning.strings).toEqual([40, 45, 50, 55, 59, 64]);
  });

  it('decodes the note inventories (banjo gestures + guitar stacks)', () => {
    const banjoNotes = flattenNotes(banjo);
    const guitarNotes = flattenNotes(guitar);
    expect(banjoNotes).toHaveLength(121);
    expect(guitarNotes).toHaveLength(126);
    expect(
      [...new Set(banjoNotes.map((n) => n.effect?.type).filter(Boolean))].sort(),
    ).toEqual(['hammer-on', 'pull-off', 'slide']);
    // The backing is chord-heavy: most of its notes are stack members.
    expect(guitarNotes.filter((n) => n.chordMember).length).toBe(60);
  });

  it('lays out both tracks without overflow and validates clean', () => {
    expect(() =>
      layoutTrack(banjo, result.document.timeSignatures),
    ).not.toThrow();
    expect(() =>
      layoutTrack(guitar, result.document.timeSignatures),
    ).not.toThrow();
    expect(validateDocument(result.document)).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});

describe('WhenTheRoll golden decode (multi-track, notes §12 residual)', () => {
  // Local-only tier (testCorpus.ts): guard before any fixture load.
  if (gateLocalOnlySuite('WhenTheRoll.tef')) return;
  const result = parseTef(load('WhenTheRoll.tef'));

  it('decodes 4 tracks with per-track string splits', () => {
    const tracks = result.document.tracks;
    expect(tracks).toHaveLength(4);
    expect(tracks.map((t) => t.name)).toEqual([
      'Banjo',
      'Mandolin Solo',
      'Guitar Solo',
      'Rhythm Guitar',
    ]);
    expect(tracks.map((t) => t.instrument.tuning.strings.length)).toEqual([
      5, 4, 6, 6,
    ]);
    // The location space spans tracks (stringInMeasure split by
    // stringCount — notes §12); per-track note counts:
    const perTrack = tracks.map((t) => flattenNotes(t).length);
    expect(perTrack).toEqual([247, 258, 238, 306]);
    expect(result.document.tracks[0].measures).toHaveLength(39);
  });

  it('warns that the 4-string GDAE "Mandolin Solo" resolved to banjo', () => {
    // The tuning matches the banjo gdae-4-string preset exactly; the
    // registry keys on pitch-strings (FR-8.1.2), the name only warns.
    expect(result.document.tracks[1].instrument.instrumentId).toBe('banjo');
    expect(
      result.warnings.some((w) =>
        w.includes('name suggests "mandolin" but the tuning matched "banjo"'),
      ),
    ).toBe(true);
  });

  it('preserves the non-note component populations in extras', () => {
    const kinds = result.extras.map((e) => e.kind);
    expect(kinds.filter((k) => k === 'v3-drum-change')).toHaveLength(20);
    expect(kinds.filter((k) => k === 'v3-ending')).toHaveLength(3);
    expect(kinds.filter((k) => k === 'v3-line-break')).toHaveLength(1);
    expect(kinds.filter((k) => k === 'v3-note-unmodeled')).toHaveLength(213);
    // 0xf5 chord-position / special symbols (owner-verified 2026-12-27):
    // non-note — carried as v3-symbol, never as phantom notes.
    expect(kinds.filter((k) => k === 'v3-symbol')).toHaveLength(14);
  });
});

describe.skipIf(
  !hasCorpusFixture('There Is Power In The Blood Beginner Banjo.tef') ||
    !hasCorpusFixture('Glory To His Name - C Position .tef'),
)('debt-magic files (notes §12/§13)', () => {
  it('decodes "There Is Power" fully and extras-bags the 0x3e population', () => {
    const result = parseTef(
      load('There Is Power In The Blood Beginner Banjo.tef'),
    );
    expect(result.metadata.magic).toBe('debt');
    expect(result.metadata.initialBpm).toBe(200); // the odd tempo (§12) — faithful
    expect(result.document.tracks[0].measures).toHaveLength(33);
    expect(flattenNotes(result.document.tracks[0])).toHaveLength(250);

    // 215 unknown-type (0x3e) components — the legacy debt writer emits
    // a type the reference reader rejects outright (IR-1: preserve).
    const unknown = result.extras.filter(
      (e) => e.kind === 'v3-unknown-component',
    );
    expect(unknown).toHaveLength(215);
    for (const entry of unknown) {
      expect(entry.detail?.type).toBe('0x3e');
      expect(entry.byteLength).toBe(12);
    }
  });

  it('decodes "Glory To His Name" (the other debt file)', () => {
    const result = parseTef(load('Glory To His Name - C Position .tef'));
    expect(result.metadata.magic).toBe('debt');
    expect(result.document.tracks[0].measures).toHaveLength(34);
    expect(flattenNotes(result.document.tracks[0])).toHaveLength(227);
    expect(result.metadata.title).toBe('Glory To His Name - C Position ');
  });
});
