import { describe, expect, it } from 'vitest';
import { midiToNoteName } from './pitch';
import { frettedNoteMidi, isRest, REST_FRET } from './notes';
import type { Note, Tuning } from './types';

const GUITAR_STANDARD: Tuning = { strings: [40, 45, 50, 55, 59, 64] };

function note(partial: Partial<Note> & Pick<Note, 'string' | 'fret'>): Note {
  return {
    duration: { base: 'quarter', dots: 0, triplet: false },
    ...partial,
  };
}

describe('isRest (03 §Notes on fidelity)', () => {
  it('treats fret -1 as a rest', () => {
    expect(isRest(note({ string: 0, fret: REST_FRET }))).toBe(true);
  });

  it('treats any non-negative fret as a fretted note', () => {
    expect(isRest(note({ string: 0, fret: 0 }))).toBe(false);
    expect(isRest(note({ string: 3, fret: 12 }))).toBe(false);
  });
});

describe('frettedNoteMidi', () => {
  it('computes open-string pitch plus fret', () => {
    expect(frettedNoteMidi(GUITAR_STANDARD, note({ string: 0, fret: 0 }))).toBe(
      40,
    );
    expect(
      frettedNoteMidi(GUITAR_STANDARD, note({ string: 5, fret: 12 })),
    ).toBe(76);
    expect(frettedNoteMidi(GUITAR_STANDARD, note({ string: 2, fret: 2 }))).toBe(
      52,
    );
  });

  it('returns undefined for rests (string ignored, no pitch)', () => {
    expect(
      frettedNoteMidi(GUITAR_STANDARD, note({ string: 0, fret: -1 })),
    ).toBeUndefined();
  });

  it('returns undefined for out-of-range string indices', () => {
    expect(
      frettedNoteMidi(GUITAR_STANDARD, note({ string: 6, fret: 0 })),
    ).toBeUndefined();
    expect(
      frettedNoteMidi(GUITAR_STANDARD, note({ string: -1, fret: 0 })),
    ).toBeUndefined();
  });
});

describe('midiToNoteName', () => {
  it('renders scientific pitch names around the pinned registry pitches', () => {
    expect(midiToNoteName(40)).toBe('E2'); // guitar low E
    expect(midiToNoteName(64)).toBe('E4'); // guitar high E
    expect(midiToNoteName(67)).toBe('G4'); // banjo drone g4
    expect(midiToNoteName(62)).toBe('D4');
    expect(midiToNoteName(55)).toBe('G3'); // mandolin G course
    expect(midiToNoteName(76)).toBe('E5'); // mandolin E course
    expect(midiToNoteName(28)).toBe('E1'); // bass low E
    expect(midiToNoteName(23)).toBe('B0'); // 5-string bass low B
  });

  it('renders middle C as C4', () => {
    expect(midiToNoteName(60)).toBe('C4');
  });

  it('throws for non-integer or out-of-range MIDI values', () => {
    expect(() => midiToNoteName(-1)).toThrow(RangeError);
    expect(() => midiToNoteName(128)).toThrow(RangeError);
    expect(() => midiToNoteName(40.5)).toThrow(RangeError);
  });
});
