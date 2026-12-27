/**
 * P3.4 multi-track decode evidence (FR-5/FR-8.4 — the corpus half).
 *
 * The Phase 3 exit criterion wants "a mixed-instrument song ...
 * imports from a corpus sample". The corpus's multi-track samples are
 * ALL polyphonic (tef-format-notes §18e — every measure carries more
 * note slots than the grid holds). The §18e posture (layoutTrack's
 * overfull guard fails loud on the position-free import) was
 * SUPERSEDED by the are_you_washed import fix: import keeps the
 * decoded wire positions as absolute onsets and the onset layout
 * absorbs the overlap (clamped spans — §20 of tef-format-notes), so
 * this file pins the DECODE half at the model level (what the import
 * produces, onsets included) AND the render half at the model level
 * (every corpus track lays out); the render/edit/re-export e2e still
 * runs on the grid-legal synthetic fixture (synthetic-multitrack-v3 —
 * the P3.3 chord-fixture precedent). Corpus pins change only as
 * deliberate acts (the corpus-sweep discipline) — these are
 * ADDITIONAL assertions on the same decodes, not replacements.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTef } from './index';
import { serializeTefV3 } from './serializer';
import { layoutTrack } from '../layout/layoutTrack';
import { hasCorpusFixture } from '../tef/testCorpus';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');

function load(relative: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, relative)));
}

describe('P3.4 multi-track corpus decode', () => {
  it.skipIf(!hasCorpusFixture('tab-dooley-17278-3949181452012.tef'))(
    'tab-dooley decodes its 4 mixed-instrument tracks (banjo + bass + guitar + mandolin)',
    () => {
    // ANALYSIS.md: "4 instruments: banjo (gDGBD) + bass + guitar +
    // mandolin" — the corpus's true mixed-instrument sample.
    const result = parseTef(load('tab-dooley-17278-3949181452012.tef'));
    const tracks = result.document.tracks;
    expect(tracks.map((t) => t.name)).toEqual([
      'Track 1',
      'bass',
      'guitar',
      'mandolin',
    ]);
    // FR-8.1.2: the registry keys on PITCH-STRINGS, not labels — the
    // "mandolin" track's GDAE 4-string tuning matches the banjo
    // gdae-4-string preset exactly and resolves to `banjo` WITH the
    // recorded name-mismatch warning (§15f "4-string GDAE ambiguity").
    expect(tracks.map((t) => t.instrument.instrumentId)).toEqual([
      'banjo',
      'bass',
      'guitar',
      'banjo',
    ]);
    expect(tracks[0].instrument.tuning.strings).toEqual([50, 55, 59, 62, 67]); // Open G
    expect(tracks[0].instrument.droneString).toBe(4);
    expect(tracks[1].instrument.tuning.strings).toHaveLength(4); // bass
    expect(tracks[2].instrument.tuning.strings).toHaveLength(6); // guitar
    expect(tracks[3].instrument.tuning.strings).toEqual([55, 62, 69, 76]); // GDAE 4-string
    // The name-vs-resolution diagnostic fires for the mandolin track.
    expect(
      result.warnings.some(
        (w) => w.includes('mandolin') && w.includes('banjo'),
      ),
    ).toBe(true);
    // Every track carries the full song-level measure list (the
    // corpus-sweep invariant, asserted here for the mixed set).
    for (const track of tracks) {
      expect(track.measures).toHaveLength(38);
    }
  });

  it.skipIf(!hasCorpusFixture('leaning_on_the_everlasting_arms.tef'))(
    'leaning decodes BOTH banjo tracks (the stringInMeasure split, notes §12)',
    () => {
    // The §12 multi-track location splitting (stringInMeasure spans
    // tracks by stringCount): strings 0 AND 9 — the splitStringAcrossTracks
    // path the position unit test pins.
    const result = parseTef(load('leaning_on_the_everlasting_arms.tef'));
    const tracks = result.document.tracks;
    expect(tracks).toHaveLength(2);
    expect(tracks.map((t) => t.name)).toEqual(['Banjo Open G', 'Banjo']);
    for (const track of tracks) {
      expect(track.instrument.instrumentId).toBe('banjo');
      expect(track.instrument.tuning.strings).toEqual([50, 55, 59, 62, 67]);
      expect(track.instrument.droneString).toBe(4);
    }
    // Both tracks carry notes (the split put them on BOTH tracks —
    // track 2 is not empty).
    const noteCounts = tracks.map((t) =>
      t.measures.reduce((sum, m) => sum + m.voices[0].notes.length, 0),
    );
    expect(noteCounts[0]).toBeGreaterThan(0);
    expect(noteCounts[1]).toBeGreaterThan(0);
  });

  it.skipIf(!hasCorpusFixture('WhenTheRoll.tef'))(
    'WhenTheRoll decodes its 4 tracks (polyphony renders as clamped onset spans)',
    () => {
    // WhenTheRoll: 4 tracks (Banjo/Mandolin Solo/Guitar Solo/Rhythm
    // Guitar). §18e recorded its voices as polyphonic and the P2.6
    // import's position-free posture made layoutTrack's overfull guard
    // fail LOUD on them — the recorded residual ("P3.4 must not paper
    // over it"). The are_you_washed import fix SUPERSEDES that
    // posture: import now keeps the decoded wire positions as absolute
    // onsets (document-builder), and the onset layout absorbs the
    // overlap — a note sustains until the next onset and an overlong
    // stored span clamps (layoutTrack.ts; deriveDurations' documented
    // "imported poison clamps" rule). The decode keeps every note (as
    // before, position-preserving) and every track now lays out; the
    // residual is the clamped rendering, not a crash. Recorded in
    // tef-format-notes §20.
    const result = parseTef(load('WhenTheRoll.tef'));
    expect(result.document.tracks).toHaveLength(4);
    const trackNames = result.document.tracks.map((t) => t.name);
    expect(trackNames).toContain('Mandolin Solo');
    expect(trackNames).toContain('Guitar Solo');
    // The polyphony stays visible in the MODEL (every note carries its
    // decoded onset — the position-preserving import), the sweep's
    // note count holds, and the render guard no longer fires.
    let noteCount = 0;
    for (const track of result.document.tracks) {
      for (const measure of track.measures) {
        for (const note of measure.voices[0].notes) {
          expect(note.onset).toBeDefined();
          noteCount++;
        }
      }
      expect(() =>
        layoutTrack(track, result.document.timeSignatures),
      ).not.toThrow();
    }
    expect(noteCount).toBe(1049);
  });

  it('the synthetic multi-track fixture decodes to the mixed-instrument song the e2e renders', () => {
    const result = parseTef(load('synthetic/synthetic-multitrack-v3.tef'));
    const tracks = result.document.tracks;
    expect(tracks.map((t) => t.name)).toEqual([
      'Guitar (Standard E)',
      'Mandolin (Standard GDAE)',
      'Banjo (Open G)',
    ]);
    expect(tracks.map((t) => t.instrument.instrumentId)).toEqual([
      'guitar',
      'mandolin',
      'banjo',
    ]);
    // The structural pins the e2e's per-track rendering depends on.
    expect(tracks[0].instrument.tuning.strings).toHaveLength(6);
    expect(tracks[0].instrument.courses).toBeUndefined();
    expect(tracks[1].instrument.tuning.strings).toEqual([
      55, 55, 62, 62, 69, 69, 76, 76,
    ]);
    expect(tracks[1].instrument.courses).toBe(4);
    expect(tracks[2].instrument.tuning.strings).toEqual([50, 55, 59, 62, 67]);
    expect(tracks[2].instrument.courses).toBe(2);
    expect(tracks[2].instrument.droneString).toBe(4);
    // Key G (the corpus-standard annotation) + grid-legal: every
    // track lays out (the e2e renders all three).
    expect(result.document.keySignatures).toEqual([
      { measureIndex: 0, key: 'G' },
    ]);
    for (const track of tracks) {
      expect(() =>
        layoutTrack(track, result.document.timeSignatures),
      ).not.toThrow();
      expect(track.measures).toHaveLength(8);
    }
  });

  it('the fixture survives export → re-import deep-equal (re-export stability)', () => {
    // The core-level half of "re-exports" (the UI chain half runs in
    // tests/e2e-sync/multitrack-import-export.spec.ts): serialize the
    // decoded fixture and re-parse — the document must come back
    // deep-equal (the serializer round-trip contract, multi-track).
    const result = parseTef(load('synthetic/synthetic-multitrack-v3.tef'));
    const exported = serializeTefV3({
      document: result.document,
      metadata: { title: result.metadata.title },
      extras: result.extras,
    });
    expect(exported.warnings).toEqual([]);
    const reimported = parseTef(exported.bytes);
    expect(reimported.document).toEqual(result.document);
  });
});
