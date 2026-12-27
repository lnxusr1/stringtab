/**
 * P5.9 technique-vocabulary TEF carry (06 §P5.9: "lossless TEF
 * extras carry — decode maps known TEF tokens").
 *
 * The P5.9 vocabulary splits into three carry families, each pinned
 * here with an app-created document (serialize → parse → compare):
 *
 *  1. the techniques TablEdit's vocabulary ALREADY knows — every one
 *     rides a native effect slot, no extras needed:
 *       ghost-note  effect2=4 / effect3=9   (EFFECT2_MODEL_MAP)
 *       dead-note   effect1=15 / effect3=10
 *       let-ring    effect2=1 / effect3=8
 *       slap        effect2=2
 *       tap         effect1=9
 *       staccato    effect2=7
 *       tremolo     effect2=5 (TremUpOrDown) — the P5.9 ADDITION: the
 *         map gained the entry, so the token now decodes into the
 *         model instead of riding the extras bag (the corpus never
 *         exercised effect2=5 — no pin moved).
 *  2. RESTS — the v3 vocabulary has a native rest component (type
 *     0x33, decoded to fret -1; the serializer's restRecord re-emits
 *     it). v2 has NO rest construct (lower5=0 is an unattributed
 *     component there) — the finding is recorded in the lane report;
 *     v2 files simply carry no rests to lose.
 *  3. TIED notes — the v3 tie bits (b6 bit 5 flag + bit 1 stop
 *     direction, the provisional §15f mapping) round-trip the starts/
 *     stops flags.
 *
 * Values TablEdit's vocabulary LACKS would ride the extras channel
 * hex-exact (the §15/§18c pattern) — none of the P5.9 additions
 * needs that: every one found a native slot. The extras machinery is
 * unchanged.
 */

import { describe, expect, it } from 'vitest';
import type { NoteEffectType } from '../model/duration';
import type { Note, TabDocument } from '../model/types';
import { parseTef } from './index';
import { serializeTefV3 } from './serializer';
import { effect2CodeFor } from './reemit';
import { EFFECT2_MODEL_MAP } from './tables';

const EIGHTH = { base: 'eighth', dots: 0, triplet: false } as const;

function note(
  string: number,
  fret: number,
  effect?: NoteEffectType,
  tie?: Note['tie'],
): Note {
  return {
    string,
    fret,
    duration: EIGHTH,
    ...(effect !== undefined ? { effect: { type: effect } } : {}),
    ...(tie !== undefined ? { tie } : {}),
  };
}

function rest(): Note {
  return { string: 0, fret: -1, duration: EIGHTH };
}

/** One 4/4 measure of eighth-note carriers (the P5.9 census) + one
 *  measure carrying the tie pair + the explicit rest. */
function p59Document(): TabDocument {
  const techniqueCensus: NoteEffectType[] = [
    'tremolo',
    'ghost-note',
    'dead-note',
    'let-ring',
    'slap',
    'tap',
    'staccato',
    'vibrato',
  ];
  return {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    tracks: [
      {
        id: 'p59-guitar',
        name: 'P59 Carry',
        instrument: {
          kind: 'fretted',
          instrumentId: 'guitar',
          tuning: {
            strings: [40, 45, 50, 55, 59, 64],
            names: ['E', 'A', 'D', 'G', 'B', 'e'],
          },
        },
        connected: true,
        measures: [
          {
            clef: 'tab',
            voices: [
              {
                notes: techniqueCensus.map((type, i) => note(i % 6, 1, type)),
              },
            ],
          },
          {
            clef: 'tab',
            voices: [
              {
                notes: [
                  // The tie pair: same pitch, same string (the
                  // P5.9 tie definition) — flags ride the b6 bits.
                  note(2, 3, undefined, { starts: true, stops: false }),
                  note(2, 3, undefined, { starts: false, stops: true }),
                  // The explicit rest (v3 0x33) + a plain tail.
                  rest(),
                  note(0, 0),
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

function roundTrip(document: TabDocument): TabDocument {
  const result = serializeTefV3({
    document,
    metadata: { title: 'P59 vocabulary carry' },
  });
  const imported = parseTef(result.bytes);
  return imported.document;
}

function notesOf(document: TabDocument, measureIndex: number): readonly Note[] {
  return document.tracks[0].measures[measureIndex].voices[0].notes;
}

describe('P5.9 technique carry — known TEF tokens (v3 round-trip)', () => {
  it('every P5.9 effect survives serialize → parse with its type', () => {
    const imported = roundTrip(p59Document());
    const census = notesOf(imported, 0);
    expect(census.map((n) => n.effect?.type)).toEqual([
      'tremolo',
      'ghost-note',
      'dead-note',
      'let-ring',
      'slap',
      'tap',
      'staccato',
      'vibrato',
    ]);
  });

  it('tremolo maps to effect2 code 5 in BOTH directions', () => {
    // Decode: the v2/v3 effect2 nibble 5 (TremUpOrDown) is the model's
    // 'tremolo' (the P5.9 map addition — shared by both families'
    // decoders; the corpus never exercised the code, so no pin moved).
    expect(EFFECT2_MODEL_MAP[5]).toBe('tremolo');
    // Encode: the serializer's reverse map finds the same slot.
    expect(effect2CodeFor('tremolo')).toBe(5);
    // And the whammy stays distinct (effect1 code 11 — 'tremolo-bar').
    expect(effect2CodeFor('tremolo-bar')).toBeUndefined();
  });

  it('the tie pair round-trips starts/stops (v3 tie bits)', () => {
    const imported = roundTrip(p59Document());
    const pair = notesOf(imported, 1).slice(0, 2);
    expect(pair[0].tie).toEqual({ starts: true, stops: false });
    expect(pair[1].tie).toEqual({ starts: false, stops: true });
  });

  it('the explicit rest round-trips as fret -1 (v3 0x33 component)', () => {
    const imported = roundTrip(p59Document());
    const m2 = notesOf(imported, 1);
    const rests = m2.filter((n) => n.fret === -1);
    expect(rests).toHaveLength(1);
    expect(rests[0].duration.base).toBe('eighth');
  });
});

describe('P5.9 carry — the extras channel is untouched', () => {
  it('an app-created document exports with NO carried extras', () => {
    // None of the P5.9 additions needs the extras channel: every one
    // found a native slot (effect1/2/3, 0x33, the tie bits). The
    // serializer reports the carry honestly either way.
    const result = serializeTefV3({
      document: p59Document(),
      metadata: { title: 'P59 vocabulary carry' },
    });
    expect(result.carriedExtras).toHaveLength(0);
  });
});
