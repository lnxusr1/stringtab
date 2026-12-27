/**
 * Technique glyph placement tests (P3.2; FR-4.x + FR-12.6).
 *
 * Per-technique unit tests (the task's "unit + golden tests per
 * technique") + a golden snapshot of the full glyph plan for a
 * measure covering the whole FR-4.x vocabulary. Geometry anchors:
 * the technique band is [staffTopY − TECHNIQUE_ZONE_TOP_PX,
 * staffTopY] (metrics.ts); every band glyph's ink must stay inside.
 */

import { describe, expect, it } from 'vitest';
import {
  computeTechniqueGlyphs,
  fretLabelDecoration,
  fretLabelOverride,
} from './techniques';
import { TECHNIQUE_ZONE_TOP_PX } from './metrics';
import type { Note } from '../model/types';
import type { LaidOutNote } from './types';

const STAFF_TOP_Y = 40; // arbitrary; the plans are staff-top-relative
const BAND_TOP = STAFF_TOP_Y - TECHNIQUE_ZONE_TOP_PX;
// A 5-line staff at the test's 20px line spacing (the laidOut helper):
// the bottom string line anchors the single-note brush's full-neck
// span (FR-12.6.8 span rule).
const STAFF_BOTTOM_Y = STAFF_TOP_Y + 4 * 20;

const QUARTER = { base: 'quarter', dots: 0, triplet: false } as const;

/** Build a laid-out note on string line `line` at slot `slot`. */
function laidOut(
  line: number,
  slot: number,
  note: Note,
  widthPx = 56,
): LaidOutNote {
  const x = slot * 56;
  return {
    note,
    isRest: note.fret === -1,
    measureIndex: 0,
    stringLineIndex: note.fret === -1 ? null : line,
    x,
    width: widthPx,
    centerX: x + widthPx / 2,
    y: STAFF_TOP_Y + line * 20,
    startSlot: slot,
    widthInSlots: 2,
  };
}

function withEffect(note: Note, effect: Note['effect']): Note {
  return { ...note, ...(effect !== undefined ? { effect } : {}) };
}

function plainNote(fret: number): Note {
  return { string: 0, fret, duration: QUARTER };
}

/** Ink extremes of every band glyph in a plan (y values + text). */
function bandInkYs(
  glyphs: readonly ReturnType<typeof computeTechniqueGlyphs>[number][],
): number[] {
  const ys: number[] = [];
  for (const glyph of glyphs) {
    switch (glyph.kind) {
      case 'bend':
        ys.push(glyph.strokeToY, glyph.label?.y ?? Infinity);
        break;
      case 'bend-release':
        ys.push(glyph.strokeFromY, glyph.label?.y ?? Infinity);
        break;
      case 'tremolo-bar':
        ys.push(
          glyph.topArrow.y,
          glyph.bottomArrow.y,
          glyph.strokeFromY,
          glyph.strokeToY,
        );
        break;
      case 'band-marker':
        ys.push(glyph.marker.y);
        break;
      case 'staccato':
        ys.push(glyph.y);
        break;
      case 'let-ring':
        ys.push(glyph.marker.y);
        break;
      case 'brush':
        ys.push(glyph.strokeFromY, glyph.strokeToY);
        break;
      case 'link':
        ys.push(glyph.letter.y, glyph.arrow?.y ?? glyph.from?.y ?? Infinity);
        break;
    }
  }
  return ys;
}

describe('computeTechniqueGlyphs — bend (FR-4.1, FR-12.6.3)', () => {
  it('draws an up-pointing contour stroke from the note into the band', () => {
    const notes = [laidOut(2, 0, withEffect(plainNote(5), { type: 'bend' }))];
    const [glyph] = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    expect(glyph?.kind).toBe('bend');
    if (glyph?.kind !== 'bend') {
      throw new Error('unreachable');
    }
    // Compact TAB glyph (owner review): a SHORT up-arrow beside the
    // fret digit, inside the staff area — not a full-height contour
    // to the top of the measure.
    expect(glyph.strokeFromY).toBe(notes[0].y - 9); // 2px above the digit
    expect(glyph.strokeToY).toBe(notes[0].y - 19);
    expect(glyph.strokeX).toBe(notes[0].x + 7);
    // No arrow head (owner review): the curve carries the direction.
    expect('arrow' in glyph).toBe(false);
  });

  it('prints the §11 ratio label when a magnitude is recorded', () => {
    const notes = [
      laidOut(0, 0, withEffect(plainNote(5), { type: 'bend', value: 0.5 })),
    ];
    const [glyph] = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    if (glyph?.kind !== 'bend') {
      throw new Error('unreachable');
    }
    expect(glyph.label?.text).toBe('1/2');
    expect(glyph.label?.x).toBe(glyph.x + 12);
    // 14px above the note line, minus the 9px text baseline offset.
    expect(glyph.label?.y).toBe(notes[0].y - 23);
  });

  it('stays direction-only when the magnitude is absent or off-vocabulary', () => {
    // TEF import never carries a magnitude (notes §15f) — the glyph
    // must NOT invent a label.
    const imported = [
      laidOut(0, 0, withEffect(plainNote(5), { type: 'bend' })),
    ];
    const [noValue] = computeTechniqueGlyphs(
      imported,
      STAFF_TOP_Y,
      STAFF_BOTTOM_Y,
    );
    expect(
      noValue?.kind === 'bend' ? noValue.label : undefined,
    ).toBeUndefined();

    const offVocabulary = [
      laidOut(0, 0, withEffect(plainNote(5), { type: 'bend', value: 0.3 })),
    ];
    const [weird] = computeTechniqueGlyphs(
      offVocabulary,
      STAFF_TOP_Y,
      STAFF_BOTTOM_Y,
    );
    expect(weird?.kind === 'bend' ? weird.label : undefined).toBeUndefined();
  });
});

describe('computeTechniqueGlyphs — bend release (FR-4.1, notes §11)', () => {
  it('draws the release as a SEPARATE down-arrow event glyph + fraction', () => {
    const notes = [
      laidOut(
        0,
        0,
        withEffect(plainNote(5), { type: 'bend-release', value: 0.25 }),
      ),
    ];
    const [glyph] = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    expect(glyph?.kind).toBe('bend-release');
    if (glyph?.kind !== 'bend-release') {
      throw new Error('unreachable');
    }
    // Compact glyph beside the digit: line above, down arrow below
    // it (mockup/§11: "down-pointing arrow plus the fraction").
    expect(glyph.strokeFromY).toBe(notes[0].y - 19);
    expect(glyph.strokeToY).toBe(notes[0].y - 9);
    expect(glyph.strokeX).toBe(notes[0].x + 7);
    expect('arrow' in glyph).toBe(false);
    expect(glyph.label?.text).toBe('1/4');
  });

  it('never draws a return path on the bend glyph itself', () => {
    // FR-4.1: "a bend glyph never carries a return path" — a bend note
    // produces ONLY the bend glyph; the release is a separate note.
    const notes = [laidOut(0, 0, withEffect(plainNote(5), { type: 'bend' }))];
    const glyphs = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    expect(glyphs).toHaveLength(1);
    expect(glyphs[0].kind).toBe('bend');
  });
});

describe('computeTechniqueGlyphs — slides, hammer-ons, pull-offs (FR-4.2, FR-12.6.1/2)', () => {
  it('joins the effect note FORWARD to the following note with an h/p arc + letter', () => {
    // Owner review (post-P4, TEF parity): the effect rides the
    // STARTING note — the glyph runs from the carrier to the nearest
    // following same-string note, never backward from a predecessor.
    const notes = [
      laidOut(1, 0, withEffect(plainNote(2), { type: 'hammer-on' })),
      laidOut(1, 2, plainNote(0)),
    ];
    const [glyph] = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    expect(glyph?.kind).toBe('link');
    if (glyph?.kind !== 'link' || glyph.technique !== 'hammer-on') {
      throw new Error('unreachable');
    }
    // Owner review: arc ends stop clear of the fret numbers —
    // inset from each centre by half a glyph (+ connector inset,
    // capped at 30% of the span).
    const span = notes[1].x - notes[0].x;
    const inset0 = Math.min(notes[0].width / 2 + 3, span * 0.3);
    const inset1 = Math.min(notes[1].width / 2 + 3, span * 0.3);
    // Ends also ride the link lift clear of the string line.
    expect(glyph.from).toEqual({
      x: notes[0].x + inset0,
      y: notes[0].y - 4,
    });
    expect(glyph.to).toEqual({
      x: notes[1].x - inset1,
      y: notes[1].y - 4,
    });
    expect(glyph.arrow).toBeNull(); // arcs carry no arrow head
    expect(glyph.letter.text).toBe('h');
    // Letter sits above the arc peak (min y − lift − 10 rise − 1
    // baseline).
    const peakY = Math.min(notes[0].y, notes[1].y) - 4 - 10;
    expect(glyph.letter.y).toBe(peakY - 1);
    expect(glyph.letter.x).toBe((notes[0].x + notes[1].x) / 2);
  });

  it('marks pull-offs with p', () => {
    const notes = [
      laidOut(1, 0, plainNote(5)),
      laidOut(1, 2, withEffect(plainNote(3), { type: 'pull-off' })),
    ];
    const [glyph] = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    expect(glyph?.kind === 'link' && glyph.letter.text).toBe('p');
  });

  it('draws slides as a straight connector + arrow head + s letter', () => {
    // The carrier (middle of three, owner's scenario) starts the
    // slide; the arrow head lands on the FOLLOWING note.
    const notes = [
      laidOut(1, 0, plainNote(2)),
      laidOut(1, 4, withEffect(plainNote(0), { type: 'slide' })),
      laidOut(1, 8, plainNote(0)),
    ];
    const [glyph] = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    if (glyph?.kind !== 'link' || glyph.technique !== 'slide') {
      throw new Error('unreachable');
    }
    // Same string: horizontal connector, arrow pointing right (angle
    // 0) toward the target note.
    expect(glyph.from!.y).toBe(glyph.to!.y);
    expect(glyph.arrow?.angle).toBeCloseTo(0);
    // Ends stop short of the fret numbers (inset from both centers).
    expect(glyph.from!.x).toBeGreaterThan(notes[1].x);
    expect(glyph.to!.x).toBeLessThan(notes[2].x);
    expect(glyph.letter.text).toBe('s');
    // 6px letter offset PLUS the arrow/label lift (owner review:
    // the glyph must read clear of the string line).
    expect(glyph.letter.y).toBe(notes[1].y - 10);
  });

  it('refuses a cross-string join (same-string rule)', () => {
    // A slide may not start from a note on ANOTHER string: the origin
    // scan skips it, leaving the letter-only marker.
    const notes = [
      laidOut(0, 0, { string: 0, fret: 0, duration: QUARTER }),
      laidOut(
        3,
        4,
        withEffect(
          { string: 2, fret: 2, duration: QUARTER },
          { type: 'slide' },
        ),
      ),
    ];
    const [glyph] = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    if (glyph?.kind !== 'link') {
      throw new Error('unreachable');
    }
    expect(glyph.from).toBeNull();
  });

  it('keeps the link on the carrier string when a chord member joins its stem', () => {
    // Owner scenario: a slide starts on string 5; a chord member on
    // string 4 joins the SOURCE's stem — the link must still ride the
    // string-5 line, not the member's.
    const notes = [
      laidOut(0, 0, { string: 5, fret: 0, duration: QUARTER }),
      laidOut(1, 0, {
        string: 4,
        fret: 0,
        duration: QUARTER,
        chordMember: true,
      }),
      laidOut(
        0,
        4,
        withEffect(
          { string: 5, fret: 2, duration: QUARTER },
          { type: 'slide' },
        ),
      ),
      laidOut(0, 8, { string: 5, fret: 0, duration: QUARTER }),
    ];
    const [glyph] = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    if (glyph?.kind !== 'link') {
      throw new Error('unreachable');
    }
    // The carrier line (line 0, lifted clear per the slide-arrow
    // owner review) carries the join, not the member's line 1.
    if (glyph.from === null) {
      throw new Error('unreachable');
    }
    expect(glyph.from.y).toBe(notes[2].y - 4);
    expect(glyph.from.y).not.toBe(notes[1].y);
    // The target is the FOLLOWING string-5 note, not the member.
    expect(glyph.to!.y).toBe(notes[3].y - 4);
  });

  it('degrades to a letter-only marker with no joinable predecessor', () => {
    // First note of the measure (and after a rest): nothing to join.
    const firstNote = [
      laidOut(1, 0, withEffect(plainNote(2), { type: 'slide' })),
    ];
    const [glyph] = computeTechniqueGlyphs(
      firstNote,
      STAFF_TOP_Y,
      STAFF_BOTTOM_Y,
    );
    if (glyph?.kind !== 'link') {
      throw new Error('unreachable');
    }
    expect(glyph.from).toBeNull();
    expect(glyph.arrow).toBeNull();
    expect(glyph.letter.x).toBe(glyph.to.x);
    expect(glyph.letter.y).toBe(glyph.to.y - 11);

    const afterRest = [
      laidOut(0, 0, { string: 0, fret: -1, duration: QUARTER }),
      laidOut(1, 2, withEffect(plainNote(2), { type: 'hammer-on' })),
    ];
    const [after] = computeTechniqueGlyphs(
      afterRest,
      STAFF_TOP_Y,
      STAFF_BOTTOM_Y,
    );
    expect(after?.kind === 'link' ? after.from : undefined).toBeNull();
  });

  it('keeps the connector ordered for closely-spaced notes (no inversion)', () => {
    // Adjacent sixteenth-note slide: the inset cap must keep start < end.
    const notes = [
      laidOut(1, 0, withEffect(plainNote(2), { type: 'slide' }), 28),
      laidOut(1, 1, plainNote(0), 28),
    ];
    const [glyph] = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    if (glyph?.kind !== 'link') {
      throw new Error('unreachable');
    }
    expect(glyph.from!.x).toBeLessThan(glyph.to!.x);
  });
});

describe('computeTechniqueGlyphs — tremolo bar, palm mute (FR-4.2/4.3)', () => {
  it('draws the tremolo bar as a double-headed arrow (FR-12.6 pins no shape)', () => {
    const notes = [
      laidOut(1, 0, withEffect(plainNote(2), { type: 'tremolo-bar' })),
    ];
    const [glyph] = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    expect(glyph?.kind).toBe('tremolo-bar');
    if (glyph?.kind !== 'tremolo-bar') {
      throw new Error('unreachable');
    }
    expect(glyph.topArrow.angle).toBeCloseTo(-Math.PI / 2);
    expect(glyph.bottomArrow.angle).toBeCloseTo(Math.PI / 2);
    expect(glyph.topArrow.y).toBeLessThan(glyph.bottomArrow.y);
    // Both arrow heads inside the band.
    expect(glyph.topArrow.y).toBeGreaterThanOrEqual(BAND_TOP);
    expect(glyph.bottomArrow.y).toBeLessThanOrEqual(STAFF_TOP_Y);
  });

  it('marks palm mute above the staff at the note column', () => {
    const notes = [
      laidOut(3, 2, withEffect(plainNote(2), { type: 'palm-mute' })),
    ];
    const [glyph] = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    // P5.9: the marker family shares one plan shape (band-marker);
    // the technique discriminates the text.
    expect(glyph?.kind).toBe('band-marker');
    if (glyph?.kind !== 'band-marker') {
      throw new Error('unreachable');
    }
    expect(glyph.technique).toBe('palm-mute');
    expect(glyph.marker.text).toBe('P.M.');
    expect(glyph.marker.x).toBe(notes[0].x);
    expect(glyph.marker.y).toBe(STAFF_TOP_Y - 5);
  });
});

describe('computeTechniqueGlyphs — P5.9 vocabulary (06 §P5.9)', () => {
  it('marks slap and tap with band letters at the note column', () => {
    const notes = [
      laidOut(2, 0, withEffect(plainNote(2), { type: 'slap' })),
      laidOut(2, 2, withEffect(plainNote(3), { type: 'tap' })),
    ];
    const glyphs = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    expect(glyphs).toHaveLength(2);
    const [slap, tap] = glyphs;
    if (slap?.kind !== 'band-marker' || tap?.kind !== 'band-marker') {
      throw new Error('unreachable');
    }
    expect(slap.technique).toBe('slap');
    expect(slap.marker.text).toBe('S');
    expect(slap.marker.x).toBe(notes[0].x);
    expect(slap.marker.y).toBe(STAFF_TOP_Y - 5);
    expect(tap.technique).toBe('tap');
    expect(tap.marker.text).toBe('T');
    expect(tap.marker.x).toBe(notes[1].x);
  });

  it('marks picking tremolo with the "trem." band abbreviation', () => {
    // P5.9 vocabulary split: 'tremolo' (picking) is NOT 'tremolo-bar'
    // (the whammy event — its own double-arrow glyph).
    const notes = [
      laidOut(1, 0, withEffect(plainNote(2), { type: 'tremolo' })),
      laidOut(1, 2, withEffect(plainNote(2), { type: 'tremolo-bar' })),
    ];
    const glyphs = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    expect(glyphs).toHaveLength(2);
    const [tremolo, bar] = glyphs;
    if (tremolo?.kind !== 'band-marker' || bar?.kind !== 'tremolo-bar') {
      throw new Error('unreachable');
    }
    expect(tremolo.technique).toBe('tremolo');
    expect(tremolo.marker.text).toBe('trem.');
  });

  it('draws the staccato dot above the fret digit', () => {
    const notes = [
      laidOut(2, 0, withEffect(plainNote(2), { type: 'staccato' })),
    ];
    const [glyph] = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    expect(glyph?.kind).toBe('staccato');
    if (glyph?.kind !== 'staccato') {
      throw new Error('unreachable');
    }
    expect(glyph.x).toBe(notes[0].x);
    // Above the digit (standard staccato placement), clear of the
    // digit's knockout: 10px up from the note's line.
    expect(glyph.y).toBe(notes[0].y - 10);
    expect(glyph.radius).toBeGreaterThan(0);
  });

  it('draws the let-ring "o" above the fret digit (knocked out)', () => {
    const notes = [
      laidOut(2, 0, withEffect(plainNote(2), { type: 'let-ring' })),
    ];
    const [glyph] = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    expect(glyph?.kind).toBe('let-ring');
    if (glyph?.kind !== 'let-ring') {
      throw new Error('unreachable');
    }
    expect(glyph.marker.text).toBe('o');
    expect(glyph.marker.x).toBe(notes[0].x);
    expect(glyph.marker.y).toBe(notes[0].y - 11);
  });

  it('keeps the P5.9 band markers inside the reserved band', () => {
    const notes = [
      laidOut(0, 0, withEffect(plainNote(2), { type: 'slap' })),
      laidOut(0, 2, withEffect(plainNote(2), { type: 'tap' })),
      laidOut(0, 4, withEffect(plainNote(2), { type: 'tremolo' })),
      laidOut(0, 6, withEffect(plainNote(2), { type: 'palm-mute' })),
    ];
    const glyphs = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    expect(glyphs).toHaveLength(4);
    for (const y of bandInkYs(glyphs)) {
      expect(y).toBeGreaterThanOrEqual(BAND_TOP);
      expect(y).toBeLessThanOrEqual(STAFF_TOP_Y);
    }
  });
});

describe('computeTechniqueGlyphs — vocabulary boundaries', () => {
  it('emits no glyph for effects outside the pinned vocabulary', () => {
    // FR-12.6 pins no mark for these and P5.9 did not add one;
    // inventing notation is out of bounds (module doc + tef-format-
    // notes.md §17 owner question). BRUSH LEFT this list per the
    // owner's oracle answer (FR-12.6.8 — pinned below). NOTE:
    // ghost-note and dead-note are ALSO absent from the plan — but
    // they mark at the fret label instead (decoration/override;
    // pinned below), so they belong to the label-level pins, not this
    // refusal list.
    const unpinned: NonNullable<Note['effect']>['type'][] = [
      'roll',
      'choke',
      'rasgueado',
    ];
    const notes = unpinned.map((type, i) =>
      laidOut(i % 4, i, withEffect(plainNote(1), { type })),
    );
    expect(computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y)).toEqual(
      [],
    );
  });

  it('emits no glyph-plan entry for ghost/dead notes (label-level marks)', () => {
    // P5.9: ghost wraps the digit in parentheses, dead swaps the
    // digit for "X" — both ride fretLabelDecoration/fretLabelOverride,
    // NOT the glyph plan (the plan is band/above-staff geometry).
    const notes = [
      laidOut(0, 0, withEffect(plainNote(1), { type: 'ghost-note' })),
      laidOut(0, 2, withEffect(plainNote(1), { type: 'dead-note' })),
    ];
    expect(computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y)).toEqual(
      [],
    );
  });

  it('emits no glyph for plain notes or rests carrying effects', () => {
    const notes = [
      laidOut(0, 0, plainNote(0)),
      laidOut(0, 2, {
        string: 0,
        fret: -1,
        duration: QUARTER,
        effect: { type: 'vibrato' },
      }),
    ];
    expect(computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y)).toEqual(
      [],
    );
  });

  it('keeps every band glyph inside the reserved technique band', () => {
    // One note per pinned technique, all on the TOP string line — the
    // worst case for band overflow.
    // Bend/release moved OUT of the band (compact tab glyphs beside
    // the digit, owner review) — the band keeps tremolo + palm mute.
    const notes = [
      laidOut(0, 4, withEffect(plainNote(2), { type: 'tremolo-bar' })),
      laidOut(0, 6, withEffect(plainNote(2), { type: 'palm-mute' })),
    ];
    const glyphs = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    expect(glyphs).toHaveLength(2);
    for (const y of bandInkYs(glyphs)) {
      expect(y).toBeGreaterThanOrEqual(BAND_TOP);
      expect(y).toBeLessThanOrEqual(STAFF_TOP_Y);
    }
  });

  it('keeps bend/release glyphs compact beside the note (owner review)', () => {
    const notes = [
      laidOut(0, 0, withEffect(plainNote(5), { type: 'bend', value: 1 })),
      laidOut(
        0,
        2,
        withEffect(plainNote(5), { type: 'bend-release', value: 1 }),
      ),
    ];
    const glyphs = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    for (const [i, glyph] of glyphs.entries()) {
      if (glyph.kind !== 'bend' && glyph.kind !== 'bend-release') {
        throw new Error('unreachable');
      }
      // Ink stays within ~24px of the note's line (arrow tip and the
      // baseline-shifted ratio label included): beside the digit, not
      // a contour to the top of the measure.
      for (const y of bandInkYs([glyph])) {
        expect(y).toBeGreaterThanOrEqual(notes[i].y - 24);
        expect(y).toBeLessThanOrEqual(notes[i].y);
      }
    }
  });

  it('draws no bend glyph on an open string (owner review)', () => {
    const notes = [
      laidOut(0, 0, {
        string: 0,
        fret: 0,
        duration: QUARTER,
        effect: { type: 'bend', value: 0.5 },
      } as never),
    ];
    const glyphs = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    expect(glyphs).toHaveLength(0);
  });

  it('keeps top-line h/p letters inside the band', () => {
    const notes = [
      laidOut(0, 0, plainNote(0)),
      laidOut(0, 2, withEffect(plainNote(2), { type: 'hammer-on' })),
    ];
    const [glyph] = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);
    if (glyph?.kind !== 'link') {
      throw new Error('unreachable');
    }
    expect(glyph.letter.y).toBeGreaterThanOrEqual(BAND_TOP);
  });
});

describe('fretLabelDecoration (FR-12.6.4)', () => {
  it('suffixes vibrato with ∼', () => {
    expect(fretLabelDecoration({ type: 'vibrato' })).toEqual({ suffix: '∼' });
  });

  it('wraps harmonics as <n>', () => {
    expect(fretLabelDecoration({ type: 'natural-harmonic' })).toEqual({
      prefix: '<',
      suffix: '>',
    });
    expect(fretLabelDecoration({ type: 'artificial-harmonic' })).toEqual({
      prefix: '<',
      suffix: '>',
    });
  });

  it('wraps ghost notes in parentheses (P5.9)', () => {
    // The parenthesized notehead is standard-notation ghost vocabulary;
    // the digit stays legible inside.
    expect(fretLabelDecoration({ type: 'ghost-note' })).toEqual({
      prefix: '(',
      suffix: ')',
    });
  });

  it('leaves every other effect (and no effect) undecorated', () => {
    expect(fretLabelDecoration(undefined)).toBeUndefined();
    expect(fretLabelDecoration({ type: 'bend' })).toBeUndefined();
    expect(fretLabelDecoration({ type: 'slide' })).toBeUndefined();
    // Dead-note marks at the LABEL level (the "X" override below),
    // not as a decoration.
    expect(fretLabelDecoration({ type: 'dead-note' })).toBeUndefined();
  });
});

describe('fretLabelOverride (P5.9 dead note)', () => {
  it('swaps the fret digit for the "X" notehead on a dead note', () => {
    expect(fretLabelOverride({ type: 'dead-note' })).toBe('X');
  });

  it('leaves every other effect (and no effect) undecorated', () => {
    expect(fretLabelOverride(undefined)).toBeUndefined();
    expect(fretLabelOverride({ type: 'ghost-note' })).toBeUndefined();
    expect(fretLabelOverride({ type: 'vibrato' })).toBeUndefined();
    expect(fretLabelOverride({ type: 'slide' })).toBeUndefined();
  });
});

describe('computeTechniqueGlyphs — brush/strum mark (FR-12.6.8, owner oracle)', () => {
  // OWNER ORACLE ANSWER (brush lane, verbatim): "drawing across the
  // strings makes sense" — the strum/brush mark IS wanted, drawn
  // ACROSS THE STRINGS of the chord stack at the brush note's column
  // (the TablEdit reading; the owner specifies the convention at this
  // level of detail — he is the oracle for the rest). This lane
  // SUPERSEDES the FR-12.6.6 no-brush pin.

  it('stack brush spans the stack strings (not the whole staff)', () => {
    // GIVEN a slot-0 chord stack on lines 1/2/3 with the brush on the
    // MIDDLE string (the AB m37 shape: the brush byte rides a stack
    // member, not the outer string):
    const notes = [
      laidOut(1, 0, plainNote(2)),
      laidOut(2, 0, withEffect(plainNote(0), { type: 'brush' })),
      laidOut(3, 0, plainNote(1)),
      // A later unrelated note — the span must not swallow it:
      laidOut(0, 4, plainNote(0)),
    ];

    // WHEN the plan is computed,
    const glyphs = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);

    // THEN exactly one brush mark spans the STACK's strings (lines
    // 1..3 → y 60..100), on the brush note's column, span-only plan
    // (shape lives in paths.brushArrowPath) — and it never reaches
    // the staff edges.
    expect(glyphs).toHaveLength(1);
    const [glyph] = glyphs;
    if (glyph?.kind !== 'brush') {
      throw new Error('unreachable');
    }
    expect(glyph.noteIndex).toBe(1);
    expect(glyph.x).toBe(notes[1].x + 11); // clear of the knockouts
    expect(glyph.strokeFromY).toBe(60); // topmost stack string (line 1)
    expect(glyph.strokeToY).toBe(100); // bottommost stack string (line 3)
    expect(glyph.strokeFromY).toBeGreaterThan(STAFF_TOP_Y);
    expect(glyph.strokeToY).toBeLessThan(STAFF_BOTTOM_Y);
    // Shape lives in paths.brushArrowPath (owner oracle: straight
    // up-arrow — review round); the glyph carries the SPAN only.
  });

  it('single-note brush spans ALL track strings (a brush crosses the neck)', () => {
    // GIVEN a brush on a LONE note (no stack member at its onset):
    const notes = [laidOut(2, 0, withEffect(plainNote(0), { type: 'brush' }))];

    // WHEN the plan is computed,
    const glyphs = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);

    // THEN the mark spans the staff's FULL string range (recorded
    // span rule — the extension beyond the owner's stack instance,
    // flagged for the owner's cross-check in §23g).
    expect(glyphs).toHaveLength(1);
    const [glyph] = glyphs;
    if (glyph?.kind !== 'brush') {
      throw new Error('unreachable');
    }
    expect(glyph.strokeFromY).toBe(STAFF_TOP_Y);
    expect(glyph.strokeToY).toBe(STAFF_BOTTOM_Y);
  });

  it('two brush onsets emit one mark per onset (never merged)', () => {
    // GIVEN brushes at two distinct onsets (the task's "no merging"
    // rule — each stroke states itself):
    const notes = [
      laidOut(1, 0, withEffect(plainNote(0), { type: 'brush' })),
      laidOut(2, 4, plainNote(1)),
      laidOut(3, 8, withEffect(plainNote(2), { type: 'brush' })),
    ];

    // WHEN the plan is computed,
    const glyphs = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);

    // THEN there are TWO marks on the two onset columns — one per
    // onset, no merged span across them.
    expect(glyphs).toHaveLength(2);
    const [first, second] = glyphs;
    if (first?.kind !== 'brush' || second?.kind !== 'brush') {
      throw new Error('unreachable');
    }
    expect(first.noteIndex).toBe(0);
    expect(second.noteIndex).toBe(2);
    expect(first.x).toBe(notes[0].x + 11);
    expect(second.x).toBe(notes[2].x + 11);
    expect(first.x).not.toBe(second.x);
  });

  it('two brush members sharing one onset collapse to ONE mark', () => {
    // GIVEN two brush bytes on the SAME onset (degenerate input —
    // recorded decision: one mark per onset; two identical overlapping
    // arrows would be two inks on one stroke):
    const notes = [
      laidOut(0, 0, withEffect(plainNote(0), { type: 'brush' })),
      laidOut(1, 0, withEffect(plainNote(1), { type: 'brush' })),
    ];

    // WHEN the plan is computed,
    const glyphs = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);

    // THEN ONE mark carries the first brush note's index and spans
    // the two-string stack (20px → the 2-cycle floor).
    expect(glyphs).toHaveLength(1);
    const [glyph] = glyphs;
    if (glyph?.kind !== 'brush') {
      throw new Error('unreachable');
    }
    expect(glyph.noteIndex).toBe(0);
    expect(glyph.strokeFromY).toBe(40);
    expect(glyph.strokeToY).toBe(60);
  });

  it('a rest sharing the brush onset never extends the span', () => {
    // GIVEN a stack (lines 2/3) whose onset ALSO carries a rest
    // (corrupt-input edge — a rest is not on a string):
    const notes = [
      laidOut(2, 0, withEffect(plainNote(0), { type: 'brush' })),
      laidOut(3, 0, plainNote(1)),
      laidOut(0, 0, { string: 0, fret: -1, duration: QUARTER }),
    ];

    // WHEN the plan is computed,
    const glyphs = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);

    // THEN the span covers only the STRING lines (80..100) — the
    // rest's staff-center y must not stretch it.
    const [glyph] = glyphs;
    if (glyph?.kind !== 'brush') {
      throw new Error('unreachable');
    }
    expect(glyph.strokeFromY).toBe(80);
    expect(glyph.strokeToY).toBe(100);
  });

  it('marks a brush on an open string (the AB m37 instance is fret 0)', () => {
    // GIVEN a brush on an OPEN string (AB m37's #531 is fret 0 — the
    // owner's own instance): the bend-only open-string refusal must
    // NOT swallow it.
    const notes = [
      laidOut(3, 0, {
        string: 0,
        fret: 0,
        duration: QUARTER,
        effect: { type: 'brush' },
      }),
    ];

    // WHEN the plan is computed,
    const glyphs = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);

    // THEN the mark exists (single-note rule — full staff).
    expect(glyphs).toHaveLength(1);
    expect(glyphs[0]?.kind).toBe('brush');
  });

  it('the AB m37 slot-8 stack shape spans the stack strings, not the drone', () => {
    // GIVEN the AB m37 shape decoded from the owner's spot-check
    // measure (v2-golden.test.ts): the slot-8 stack #524/#526/#528/
    // #531 on lines 0..3 (model strings 3..0) with the BRUSH byte on
    // the bottom stack member (#531, model string 0) — the banjo
    // drone (line 4) is NOT in the stack:
    const notes = [
      laidOut(0, 8, withEffect(plainNote(0), { type: 'hammer-on' })), // #524
      laidOut(1, 8, plainNote(1)), // #526
      laidOut(2, 8, plainNote(0)), // #528
      laidOut(3, 8, withEffect(plainNote(0), { type: 'brush' })), // #531
    ];

    // WHEN the plan is computed,
    const glyphs = computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y);

    // THEN the brush mark spans lines 0..3 (y 40..100 — the stack's
    // four strings) and stops at the brush's own line: the drone
    // string (line 4, y 120) is outside the strum.
    const brush = glyphs.find((glyph) => glyph.kind === 'brush');
    if (brush?.kind !== 'brush') {
      throw new Error('unreachable');
    }
    expect(brush.noteIndex).toBe(3);
    expect(brush.strokeFromY).toBe(40); // the TOP string's line
    expect(brush.strokeToY).toBe(100); // the brush's own line
    expect(brush.strokeToY).toBeLessThan(STAFF_BOTTOM_Y);
  });
});

describe('technique glyph plan — golden snapshot (full FR-4.x vocabulary)', () => {
  it('matches the pinned plan for a vocabulary-covering measure', () => {
    // m0 of the P3 showcase shape: one technique family per pair,
    // the effect carried by the FIRST note of each joined pair (the
    // TEF/TablEdit convention: an effect extends forward from its
    // note — owner review post-P4).
    const notes: LaidOutNote[] = [
      laidOut(0, 0, withEffect(plainNote(0), { type: 'hammer-on' })),
      laidOut(0, 2, plainNote(2)),
      laidOut(1, 4, withEffect(plainNote(3), { type: 'pull-off' })),
      laidOut(1, 6, plainNote(1)),
      laidOut(2, 8, withEffect(plainNote(2), { type: 'slide' })),
      laidOut(2, 10, plainNote(0)),
      laidOut(3, 12, withEffect(plainNote(5), { type: 'bend', value: 0.5 })),
    ];
    expect(computeTechniqueGlyphs(notes, STAFF_TOP_Y, STAFF_BOTTOM_Y))
      .toMatchInlineSnapshot(`
      [
        {
          "arrow": null,
          "from": {
            "x": 31,
            "y": 36,
          },
          "kind": "link",
          "letter": {
            "bold": true,
            "fontSize": 8,
            "text": "h",
            "x": 56,
            "y": 25,
          },
          "letterKnockout": true,
          "noteIndex": 0,
          "technique": "hammer-on",
          "to": {
            "x": 81,
            "y": 36,
          },
        },
        {
          "arrow": null,
          "from": {
            "x": 255,
            "y": 56,
          },
          "kind": "link",
          "letter": {
            "bold": true,
            "fontSize": 8,
            "text": "p",
            "x": 280,
            "y": 45,
          },
          "letterKnockout": true,
          "noteIndex": 2,
          "technique": "pull-off",
          "to": {
            "x": 305,
            "y": 56,
          },
        },
        {
          "arrow": {
            "angle": 0,
            "halfWidth": 3,
            "length": 5,
            "x": 529,
            "y": 76,
          },
          "from": {
            "x": 479,
            "y": 76,
          },
          "kind": "link",
          "letter": {
            "bold": true,
            "fontSize": 8,
            "text": "s",
            "x": 504,
            "y": 70,
          },
          "letterKnockout": true,
          "noteIndex": 4,
          "technique": "slide",
          "to": {
            "x": 529,
            "y": 76,
          },
        },
        {
          "kind": "bend",
          "label": {
            "bold": true,
            "fontSize": 8,
            "text": "1/2",
            "x": 684,
            "y": 77,
          },
          "noteIndex": 6,
          "strokeFromY": 91,
          "strokeToY": 81,
          "strokeX": 679,
          "x": 672,
        },
      ]
    `);
  });
});
