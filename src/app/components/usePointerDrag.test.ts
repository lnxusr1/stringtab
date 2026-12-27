/**
 * usePointerDrag unit pins (P5.4 review round; selection-gesture +
 * marquee-from-anywhere lanes).
 *
 * The drag MACHINE is pointer plumbing (refs, capture, thresholds —
 * the e2e gesture suite owns its contract); the pure LOGIC of the
 * arming source gets pinned here:
 *
 *  - noModifiersHeld: the MOVE arming posture — a note glyph arms the
 *    move on a BARE gesture only (ctrl/cmd/shift belong to the click
 *    handler, Alt is browser-owned);
 *  - armedModeFor: THE ARMING MATRIX (owner rulings — selection-
 *    gesture lane, specs/05 FR-3.2.1 amendment: glyph rows unchanged;
 *    marquee-from-anywhere lane, the owner: "Can we make it so that
 *    you can draw the box from anywhere on the canvas…": EVERY
 *    non-glyph landing — empty cell, covered cell, outside — arms
 *    the marquee, modifier-blind). The click-vs-drag separation
 *    (sub-threshold releases keep the CLICK's semantics per landing)
 *    rides the machine's shared threshold — pinned e2e (the
 *    shift+click extend + the outside-band deselect pins in
 *    multi-note-selection.spec.ts, the covered-cell targeting pin in
 *    marquee-from-anywhere.spec.ts).
 */

import { describe, expect, it } from 'vitest';
import { armedModeFor, noModifiersHeld } from './usePointerDrag';

/** A bare pointer event posture (the default every case starts from). */
function eventWith(
  overrides: Partial<{
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
  }>,
): {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
} {
  return {
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...overrides,
  };
}

describe('noModifiersHeld (the MOVE arming posture — P5.4)', () => {
  it('arms the move on a bare gesture (no modifiers held)', () => {
    // GIVEN a pointerdown carrying no modifiers,
    // THEN the note-glyph move drag ARMS:
    expect(noModifiersHeld(eventWith({}))).toBe(true);
  });

  it('never arms the move under a click-handler modifier (ctrl/cmd/shift)', () => {
    // GIVEN each of the click handler's modifiers in turn,
    // WHEN the arming posture is asked,
    // THEN the move must NOT arm (those gestures belong to the click
    // handler — the P5.1/P5.4 division of labor):
    expect(noModifiersHeld(eventWith({ ctrlKey: true }))).toBe(false);
    expect(noModifiersHeld(eventWith({ metaKey: true }))).toBe(false);
    expect(noModifiersHeld(eventWith({ shiftKey: true }))).toBe(false);
  });

  it('never arms the move under ALT (browser-owned — the review round fix)', () => {
    // GIVEN Alt held (the keyboard lane's rule: Alt is a browser
    // chord — Alt+Arrow is back/forward history),
    // WHEN the arming posture is asked,
    // THEN the move must NOT arm (the old condition checked
    // ctrl/cmd/shift and forgot altKey — Alt+drag used to arm the
    // move):
    expect(noModifiersHeld(eventWith({ altKey: true }))).toBe(false);
  });

  it('never arms the move under any modifier combination', () => {
    // GIVEN Alt stacked with a click-handler modifier,
    // THEN the posture still refuses (the move needs a FULLY bare
    // gesture — one held modifier of any family disarms it):
    expect(noModifiersHeld(eventWith({ altKey: true, shiftKey: true }))).toBe(
      false,
    );
    expect(
      noModifiersHeld(
        eventWith({ altKey: true, ctrlKey: true, metaKey: true }),
      ),
    ).toBe(false);
  });
});

describe('armedModeFor (THE arming matrix — owner rulings, selection-gesture + from-anywhere lanes)', () => {
  // The owner report (verbatim, the selection-gesture lane): "If I
  // click and drag it just moves the note I clicked… the select
  // could be done via drawing a rectangle that selects all the items
  // within its boundaries". His ruling (verbatim): "That sounds
  // reasonable. go for it." — press on a note + drag WITHOUT Shift
  // moves it; press on a note + drag WITH Shift draws the selection
  // rectangle; press on empty + drag draws it (unchanged).
  //
  // The follow-up owner report (verbatim, the from-anywhere lane):
  // "works okay, but you have to have a note to start the rectangle
  // with which makes it a little awkward. Can we make it so that you
  // can draw the box from anywhere on the canvas and it'll highlight
  // the notes within the box rather than having to have an existing
  // note as a starting point?" — EVERY non-glyph landing arms the
  // marquee now; the glyph row is untouched.

  it('empty-cell landing arms the marquee whatever the modifiers (the P5.1 rule, unchanged)', () => {
    // GIVEN an EMPTY staff cell under any modifier posture,
    // THEN the marquee arms (the empty-space arming is
    // modifier-blind — unchanged by either lane):
    expect(armedModeFor(eventWith({}), 'empty-cell')).toBe('marquee');
    expect(armedModeFor(eventWith({ shiftKey: true }), 'empty-cell')).toBe(
      'marquee',
    );
    expect(armedModeFor(eventWith({ ctrlKey: true }), 'empty-cell')).toBe(
      'marquee',
    );
    expect(armedModeFor(eventWith({ metaKey: true }), 'empty-cell')).toBe(
      'marquee',
    );
    expect(armedModeFor(eventWith({ altKey: true }), 'empty-cell')).toBe(
      'marquee',
    );
  });

  it('covered-cell landing arms the marquee whatever the modifiers (the from-anywhere lane)', () => {
    // GIVEN a cell COVERED by a note's span (off the glyph — the
    // OWNER ITEM 1 targeting surface) under any modifier posture,
    // THEN the marquee arms (NEW: the landing used to stay a plain
    // click; the mutation-proof core of the lane — reverting the
    // non-glyph branch to the old unarmed posture reddens this pin).
    // The CLICK keeps its targeting semantics on a sub-threshold
    // release (the shared threshold decides — pinned e2e in
    // marquee-from-anywhere.spec.ts):
    expect(armedModeFor(eventWith({}), 'covered-cell')).toBe('marquee');
    expect(armedModeFor(eventWith({ shiftKey: true }), 'covered-cell')).toBe(
      'marquee',
    );
    expect(armedModeFor(eventWith({ ctrlKey: true }), 'covered-cell')).toBe(
      'marquee',
    );
    expect(armedModeFor(eventWith({ metaKey: true }), 'covered-cell')).toBe(
      'marquee',
    );
    expect(armedModeFor(eventWith({ altKey: true }), 'covered-cell')).toBe(
      'marquee',
    );
  });

  it('outside landing arms the marquee whatever the modifiers (the from-anywhere lane)', () => {
    // GIVEN the OUTSIDE — above/below a staff band, the canvas
    // margins, the header gutter, between systems — under any
    // modifier posture, THEN the marquee arms (NEW: the owner's
    // "draw the box from ANY point on the canvas"; the mutation-
    // proof core of the lane — reverting the non-glyph branch to the
    // old null landing reddens this pin). The sub-threshold CLICK
    // keeps today's semantics (the outside click still deselects —
    // pinned e2e in marquee-from-anywhere.spec.ts):
    expect(armedModeFor(eventWith({}), 'outside')).toBe('marquee');
    expect(armedModeFor(eventWith({ shiftKey: true }), 'outside')).toBe(
      'marquee',
    );
    expect(armedModeFor(eventWith({ ctrlKey: true }), 'outside')).toBe(
      'marquee',
    );
    expect(armedModeFor(eventWith({ metaKey: true }), 'outside')).toBe(
      'marquee',
    );
    expect(armedModeFor(eventWith({ altKey: true }), 'outside')).toBe(
      'marquee',
    );
  });

  it('glyph + bare gesture arms the MOVE (the P5.4 rule, unchanged)', () => {
    // GIVEN a note glyph with no modifiers held,
    // THEN the move drag arms (plain drag on a note still moves it):
    expect(armedModeFor(eventWith({}), 'glyph')).toBe('move');
  });

  it('glyph + SHIFT arms the MARQUEE (the selection-gesture ruling)', () => {
    // GIVEN a note glyph with Shift held at pointerdown,
    // THEN the marquee arms (shift+drag draws the selection rect —
    // mutation-proof: reverting this branch to the old unarmed
    // posture reddens this pin):
    expect(armedModeFor(eventWith({ shiftKey: true }), 'glyph')).toBe(
      'marquee',
    );
  });

  it('glyph + SHIFT+ALT arms nothing (Alt stays browser-owned)', () => {
    // GIVEN Shift stacked with Alt (the keyboard lane's rule: Alt is
    // a browser chord — Alt+drag must never arm a gesture),
    // THEN nothing arms — the shift's drag meaning yields to Alt:
    expect(
      armedModeFor(eventWith({ shiftKey: true, altKey: true }), 'glyph'),
    ).toBeNull();
  });

  it('glyph + ALT alone arms nothing', () => {
    // GIVEN Alt alone on a glyph,
    // THEN nothing arms (the browser owns it — unchanged):
    expect(armedModeFor(eventWith({ altKey: true }), 'glyph')).toBeNull();
  });

  it('glyph + ctrl/cmd (no shift) arms nothing (the click-handler family)', () => {
    // GIVEN ctrl or cmd held on a glyph (the click handler's toggle
    // family — no drag meaning),
    // THEN nothing arms (unchanged):
    expect(armedModeFor(eventWith({ ctrlKey: true }), 'glyph')).toBeNull();
    expect(armedModeFor(eventWith({ metaKey: true }), 'glyph')).toBeNull();
  });

  it('glyph + SHIFT beats ctrl/cmd for the drag arming (the shift meaning is explicit)', () => {
    // GIVEN Shift stacked with ctrl on a glyph,
    // THEN the marquee still arms (the drag's meaning is shift's;
    // ctrl/cmd carry no drag meaning — recorded judgment call):
    expect(
      armedModeFor(eventWith({ shiftKey: true, ctrlKey: true }), 'glyph'),
    ).toBe('marquee');
  });

  it('the glyph row is the ONLY landing with modifier meanings (the matrix shape pin)', () => {
    // GIVEN every non-glyph landing under the modifier stack that
    // would disarm a glyph (ctrl + alt),
    // THEN all of them still arm the marquee — the glyph row's
    // modifier dance does NOT leak into the from-anywhere landings
    // (the matrix's shape, pinned so a future refactor cannot quietly
    // unify the rows):
    const stacked = eventWith({ ctrlKey: true, altKey: true });
    expect(armedModeFor(stacked, 'empty-cell')).toBe('marquee');
    expect(armedModeFor(stacked, 'covered-cell')).toBe('marquee');
    expect(armedModeFor(stacked, 'outside')).toBe('marquee');
    // AND the glyph row under the same stack stays unarmed:
    expect(armedModeFor(stacked, 'glyph')).toBeNull();
  });
});
