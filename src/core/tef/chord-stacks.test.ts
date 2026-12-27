/**
 * Chord stacks (owner directive: the mockup stacks two fret numbers on
 * one stem — simultaneous strings are a core requirement).
 *
 * The wire is positioned in BOTH TEF families, so a stack is several
 * components sharing one position; the model carries it as a run
 * (an onset note plus consecutive `chordMember` followers). These pins
 * cover the three joints: placement (export positions), the document
 * builder (import grouping + the floor-collision ambiguity guard) and
 * the full serialize → parse round trip.
 */

import { describe, expect, it } from 'vitest';
import type { Note, TabDocument } from '../model/types';
import { placeMeasureNotes } from './placement';
import { buildDocument, type DecodedTrack } from './document-builder';
import { serializeTefV3 } from './serializer';
import { parseTef } from './family';

const QUARTER = { base: 'quarter', dots: 0, triplet: false } as const;
const SIXTY_FOURTH = { base: 'sixty-fourth', dots: 0, triplet: false } as const;

function note(string: number, fret: number, duration = QUARTER): Note {
  return { string, fret, duration };
}

function chordDocument(): TabDocument {
  return {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    tracks: [
      {
        id: 't1',
        name: 'Guitar',
        instrument: {
          kind: 'fretted',
          instrumentId: 'guitar',
          tuning: { strings: [40, 45, 50, 55, 59, 64] },
        },
        connected: true,
        measures: [
          {
            clef: 'tab',
            voices: [
              {
                notes: [
                  note(5, 0),
                  { ...note(4, 0), chordMember: true },
                  { ...note(3, 2), chordMember: true },
                  note(0, 2),
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

describe('placement: chord members reuse the run leader position', () => {
  it('members sit on the leader position; the cursor advances once', () => {
    const notes: readonly Note[] = [
      note(5, 0), // onset quarter: position 0
      { ...note(4, 0), chordMember: true }, // member: position 0
      { ...note(3, 2), chordMember: true }, // member: position 0
      note(0, 2), // next onset: position 4
    ];
    const result = placeMeasureNotes({
      notes,
      measureIndex: 0,
      trackIndex: 0,
      positionsPerMeasureValue: 16,
      slotsPerMeasureValue: 16,
      measureWholeStart: 0,
      totalStringCount: 6,
      stringGlobalOf: (index) => index,
    });
    expect(result.placed.map((p) => p.position)).toEqual([0, 0, 0, 4]);
    expect(result.clampedNoteCount).toBe(0);
  });
});

describe('document builder: stack grouping + ambiguity guard', () => {
  function buildWith(positions: [number, number][], notes: Note[]) {
    const decoded: DecodedTrack = {
      id: 't1',
      name: 'Guitar',
      instrument: {
        kind: 'fretted',
        instrumentId: 'guitar',
        tuning: { strings: [40, 45, 50, 55, 59, 64] },
      },
      measureCount: 1,
      notes: positions.map(([position, fileOrder], index) => ({
        measure: 0,
        position,
        fileOrder,
        note: notes[index],
      })),
    };
    return buildDocument({
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      tracks: [decoded],
    }).document;
  }

  it('groups same-position same-duration notes into a chord run', () => {
    const document = buildWith(
      [
        [0, 0],
        [0, 1],
        [4, 2],
      ],
      [note(5, 0), note(4, 2), note(0, 2)],
    );
    const notes = document.tracks[0].measures[0].voices[0].notes;
    expect(notes.map((n) => n.chordMember ?? false)).toEqual([
      false,
      true,
      false,
    ]);
  });

  it('leaves a floor collision (sub-16th follower) sequential', () => {
    // Quarter at 0 + sixty-fourth at 0.25 BOTH floor to position 0 —
    // sequential notes, not a stack (the follower is sub-16th AND the
    // durations differ).
    const document = buildWith(
      [
        [0, 0],
        [0, 1],
      ],
      [note(5, 0), { ...note(4, 0), duration: SIXTY_FOURTH }],
    );
    const notes = document.tracks[0].measures[0].voices[0].notes;
    expect(notes.map((n) => n.chordMember ?? false)).toEqual([false, false]);
  });

  it('leaves sub-16th leaders (floor collisions) sequential', () => {
    // Two sixty-fourths at positions 0 and 0 (both floor to 0): the
    // leader is sub-16th wide — never a stack.
    const document = buildWith(
      [
        [0, 0],
        [0, 1],
      ],
      [
        { ...note(5, 0), duration: SIXTY_FOURTH },
        { ...note(4, 1), duration: SIXTY_FOURTH },
      ],
    );
    const notes = document.tracks[0].measures[0].voices[0].notes;
    expect(notes.map((n) => n.chordMember ?? false)).toEqual([false, false]);
  });
});

describe('chord stacks round-trip through TEF v3', () => {
  it('serialize → parse preserves the run (positions + chordMember)', () => {
    const document = chordDocument();
    const exported = serializeTefV3({
      document,
      metadata: { title: 'Chord stacks' },
    });
    const reimported = parseTef(exported.bytes).document;
    // The serializer's documented default: absent dynamics export as
    // writer default 2 (§16e) — the re-import carries it. AND the
    // import mints absolute onsets from the wire positions: the run
    // sits at slot 0 (members share their leader's onset), the next
    // onset at slot 4 (the are_you_washed import-fix posture).
    const expected = document.tracks[0].measures[0].voices[0].notes.map(
      (note, index) => ({
        ...note,
        dynamics: note.dynamics ?? 2,
        onset: index <= 2 ? 0 : 4,
      }),
    );
    expect(reimported.tracks[0].measures[0].voices[0].notes).toEqual(expected);
  });
});
