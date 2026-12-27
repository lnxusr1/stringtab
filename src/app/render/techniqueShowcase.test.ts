/**
 * P3.2 technique showcase fixtures (P3.2 verification material).
 *
 * Two pins:
 *  1. the JSON mirror (what the capture script injects) stays
 *     deep-equal to the TS builder — drift protection between the
 *     dev-demo/golden-test source and the capture fixture;
 *  2. the document validates (03 model rules) and carries exactly the
 *     FR-4.x glyph families the showcase claims.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateDocument } from '../../core/model/validate';
import type { NoteEffectType } from '../../core/model/duration';
import {
  TECHNIQUE_SHOWCASE_RECORD,
  buildTechniqueShowcaseDocument,
} from './techniqueShowcase';

const FIXTURE = join(
  process.cwd(),
  'specs/fixtures/demos/p3/techniques/showcase-document.json',
);

describe('technique showcase fixtures', () => {
  it('the JSON mirror matches the TS builder (no drift)', () => {
    const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
    expect(fixture).toEqual(TECHNIQUE_SHOWCASE_RECORD);
  });

  it('validates against the 03 model rules', () => {
    expect(validateDocument(buildTechniqueShowcaseDocument())).toEqual([]);
  });

  it('carries every FR-4.x glyph family the showcase claims', () => {
    const document = buildTechniqueShowcaseDocument();
    const effects = document.tracks
      .flatMap((track) =>
        track.measures.flatMap((measure) =>
          measure.voices.flatMap((voice) => voice.notes),
        ),
      )
      .map((note) => note.effect?.type)
      .filter((type): type is NoteEffectType => type !== undefined);
    expect(effects.sort()).toEqual(
      [
        'bend',
        'bend',
        'bend-release',
        'hammer-on',
        'natural-harmonic',
        'palm-mute',
        'pull-off',
        'slide',
        'slide',
        'tremolo-bar',
        'vibrato',
      ].sort(),
    );
  });

  it('the bend magnitudes are §11 vocabulary values', () => {
    const document = buildTechniqueShowcaseDocument();
    const notes = document.tracks[0].measures.flatMap(
      (measure) => measure.voices[0].notes,
    );
    const bends = notes.filter(
      (note) =>
        note.effect?.type === 'bend' || note.effect?.type === 'bend-release',
    );
    expect(bends.map((note) => note.effect?.value)).toEqual([0.5, 0.25, 1]);
  });
});
