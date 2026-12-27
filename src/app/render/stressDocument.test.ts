/**
 * P3.8 pins for the multi-track stress fixture (NFR-2 re-check doc).
 *
 * The fixture is dev-harness material, but it carries real logic —
 * per-track string-count cycling and phase offsets — and the P1
 * retrospective's lesson is that authoring-time assertions beat
 * review-time discovery: a drifted pattern (a string index out of
 * range, an overfull measure grid) would poison the measurement
 * silently. The layoutTrack pin is the §18e overfull guard's other
 * side: the stress doc must be grid-legal on ALL THREE instrument
 * shapes, or the gate measures a crash instead of a render.
 */

import { describe, expect, it } from 'vitest';
import { layoutTrack } from '../../core/layout/layoutTrack';
import {
  buildMultiTrackStressDocument,
  buildStressDocument,
  STRESS_MEASURE_COUNT,
} from './stressDocument';

describe('buildMultiTrackStressDocument (P3.8 NFR-2 re-check doc)', () => {
  const document = buildMultiTrackStressDocument();

  it('is deterministic (same JSON every build)', () => {
    expect(JSON.stringify(buildMultiTrackStressDocument())).toBe(
      JSON.stringify(document),
    );
  });

  it('carries the P3.4 mixed-instrument trio at the NFR-2 measure count', () => {
    expect(
      document.tracks.map((track) => track.instrument.instrumentId),
    ).toEqual(['guitar', 'mandolin', 'banjo']);
    for (const track of document.tracks) {
      expect(track.measures).toHaveLength(STRESS_MEASURE_COUNT);
    }
  });

  it("keeps every note inside its own track's string range", () => {
    for (const track of document.tracks) {
      const stringCount = track.instrument.tuning.strings.length;
      for (const measure of track.measures) {
        for (const note of measure.voices[0].notes) {
          expect(note.string).toBeLessThan(stringCount);
        }
      }
    }
  });

  it('lays out every track without throwing (the §18e overfull guard)', () => {
    for (const track of document.tracks) {
      const layout = layoutTrack(track, document.timeSignatures);
      expect(layout.systems.length).toBeGreaterThan(0);
    }
  });
});

describe('buildStressDocument (P1.9 gate doc — untouched by P3.8)', () => {
  it('still lays out its 200 measures without throwing', () => {
    const document = buildStressDocument();
    const layout = layoutTrack(document.tracks[0], document.timeSignatures);
    expect(layout.systems.length).toBeGreaterThan(0);
  });
});
