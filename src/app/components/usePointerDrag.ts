/**
 * Canvas pointer-drag machine (P5.4/P5.5 — the lane-S refactor
 * suggestion: ONE ref machine serving BOTH drag gestures).
 *
 * The P5.1 marquee and the P5.4 note-move share every piece of
 * plumbing — the arming ref, the click-vs-drag travel threshold, the
 * pointer capture, the trailing-click suppression — and differ only
 * in WHAT they arm on (any non-glyph landing, or a glyph under
 * Shift, for the marquee; a bare glyph for the move) and
 * what they do with the live drag. This hook owns the machine; the
 * component supplies the behavior as callbacks. Keeping the machine
 * here is what keeps EditorCanvas honest: the two gestures can never
 * drift into two diverging ref machines with two thresholds.
 *
 * Gesture lifecycle:
 *
 *  1. pointerdown → {@link PointerDragConfig.arm} decides what (if
 *     anything) the gesture arms. A NEW gesture always resets the
 *     suppression flag first — a finalize whose trailing click never
 *     fired (released outside the wrapper, exotic pointer) must not
 *     eat the NEXT gesture's click (the P5.1 review contract).
 *  2. pointermove → under the travel threshold the gesture is still
 *     a potential plain click (the idle hover chrome keeps running);
 *     past it {@link PointerDragConfig.activate} fires ONCE and every
 *     further move feeds {@link PointerDragConfig.drag} with the
 *     live point + the grid cell under the pointer.
 *  3. pointerup while live → {@link PointerDragConfig.drop} finalizes
 *     and the trailing click is suppressed (the drag already applied
 *     its outcome). A sub-threshold release is NOT suppressed — the
 *     click path places/selects as before.
 *  4. pointerleave while live → {@link PointerDragConfig.leave}
 *     (the capture-less fallback: the pointer left the wrapper and
 *     setPointerCapture failed — the component finalizes with the
 *     last feedback or snaps back, per mode).
 *  5. pointercancel → {@link PointerDragConfig.abort}: the browser
 *     took the pointer over; no outcome, no suppression.
 *
 * The drag bookkeeping lives in refs, never state: a pointermove
 * before the threshold must not re-render the canvas (the P5.1
 * posture). The component's live feedback (marquee rect, ghost
 * preview) is its own state, set from the callbacks.
 */

import { useRef } from 'preact/hooks';
import type { CellPosition } from '../edit/interaction';
import type { NoteKey } from '../edit/selection';

/** The MOVE arming posture (P5.4): a note-glyph pointerdown arms the
 *  move drag on a BARE gesture only — no modifiers at all. ctrl/cmd
 *  +click toggles the selection and shift+click extends (those
 *  gestures belong to the click handler, not the drag machine), and
 *  ALT is browser-owned (the keyboard lane's rule: Alt+Arrow is
 *  back/forward history — an Alt+drag must never arm the move).
 *  Review round: the arming condition checked ctrl/cmd/shift and
 *  forgot altKey; the predicate is extracted here so the posture is
 *  unit-pinnable (the machine's contract, tested at the source). */
export function noModifiersHeld(event: {
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}): boolean {
  return !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}

/** Where a pointerdown landed, as far as arming is concerned (the
 *  matrix's row axis): a note GLYPH, an EMPTY staff cell, a cell
 *  COVERED by a note's span (off the glyph — the OWNER ITEM 1
 *  targeting surface), or the OUTSIDE (any point off the measure
 *  grid: above/below a staff band, the canvas margins, the gutter,
 *  between systems). The canvas resolves the landing through
 *  resolveCanvasTarget. Every landing now NAMES a drag arming — the
 *  marquee-from-anywhere lane (the owner: "Can we make it so that you
 *  can draw the box from anywhere on the canvas…") retired the null
 *  landing: no point on the canvas is inert to the rectangle. */
export type ArmingLanding = 'glyph' | 'empty-cell' | 'covered-cell' | 'outside';

/** THE arming matrix (owner ruling — selection-gesture lane,
 *  specs/05 FR-3.2.1 amendments): what does a pointerdown arm?
 *
 *  THE GLYPH ROW (unchanged by the from-anywhere lane):
 *  - NOTE GLYPH, BARE: 'move' — the P5.4 rule (the
 *    noModifiersHeld posture);
 *  - NOTE GLYPH, SHIFT held: 'marquee' — the selection-gesture
 *    lane's ruling. The owner report: "If I click and drag it just
 *    moves the note I clicked… the select could be done via drawing
 *    a rectangle"; his ruling: "That sounds reasonable. go for it."
 *    (press on a note + drag WITHOUT Shift moves it; press on a note
 *    + drag WITH Shift draws the selection rectangle);
 *  - NOTE GLYPH, ctrl/cmd WITHOUT shift: null — the click-handler
 *    family (toggle) carries no drag meaning;
 *  - NOTE GLYPH, ALT (with or without shift): null — Alt is
 *    browser-owned (the keyboard lane's rule: Alt+Arrow is
 *    back/forward history — an Alt+drag arms NOTHING).
 *
 *  EVERY NON-GLYPH LANDING arms 'marquee', modifiers be damned —
 *  the P5.1 rule extended to the WHOLE canvas by the from-anywhere
 *  lane. The owner report (verbatim): "works okay, but you have to
 *  have a note to start the rectangle with which makes it a little
 *  awkward. Can we make it so that you can draw the box from
 *  anywhere on the canvas and it'll highlight the notes within the
 *  box rather than having to have an existing note as a starting
 *  point?" — so the matrix's old null landing is GONE:
 *  - EMPTY staff cell: 'marquee' (the P5.1 rule, UNCHANGED);
 *  - COVERED cell (a note's span, off the glyph): 'marquee' (NEW —
 *    the landing used to stay a plain click, the OWNER ITEM 1
 *    targeting gesture; the CLICK keeps that semantics on a
 *    sub-threshold release — arming is only the drag's POTENTIAL);
 *  - OUTSIDE (above/below a staff band, the canvas margins, the
 *    header gutter, between systems): 'marquee' (NEW — the rectangle
 *    arms from ANY point on the canvas, the owner's ask).
 *
 *  Arming is only the POTENTIAL: the shared travel threshold decides
 *  — a sub-threshold release never activates the drag, so the click
 *  keeps TODAY's semantics at every landing (the outside click
 *  still deselects, the covered-cell click still targets, the
 *  shift+CLICK still extends); only past the threshold does the rect
 *  draw. The matrix lives HERE — the arming source — so the posture
 *  is unit-pinnable at the source and mutation-proof: every cell has
 *  its own pin in usePointerDrag.test.ts, and reverting any branch
 *  (e.g. a non-glyph landing back to unarmed) reddens it. */
export function armedModeFor(
  event: {
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    readonly shiftKey: boolean;
    readonly altKey: boolean;
  },
  landing: ArmingLanding,
): ArmedPointerDrag['mode'] | null {
  if (landing !== 'glyph') {
    // EVERY non-glyph landing arms the marquee, modifier-blind —
    // the empty-cell rule (P5.1) extended to the whole canvas (the
    // from-anywhere owner ruling). The glyph row below is the ONLY
    // landing with modifier meanings.
    return 'marquee';
  }
  // GLYPH:
  if (event.shiftKey) {
    return event.altKey ? null : 'marquee';
  }
  return noModifiersHeld(event) ? 'move' : null;
}

/** What a pointerdown may arm. `move` carries the grabbed note's key
 *  (the P5.4/P5.5 arming rule: the drag arms on GLYPHS); `marquee`
 *  carries none (it arms on EVERY non-glyph landing — empty cells,
 *  covered cells, the outside — and, since the selection-gesture
 *  lane's owner ruling, on a GLYPH under Shift; the rect works off
 *  the drag alone, so it never needs a key). */
export interface ArmedPointerDrag {
  readonly mode: 'marquee' | 'move';
  /** viewBox coords of the arming point. */
  readonly start: { readonly x: number; readonly y: number };
  readonly startClientX: number;
  readonly startClientY: number;
  readonly key: NoteKey | null;
}

export interface PointerDragConfig {
  /** Client px the pointer must travel before the gesture becomes a
   *  drag (P5.1: the marquee threshold; P5.4 reuses the SAME family —
   *  one threshold, two gestures). */
  readonly thresholdPx: number;
  /** The wrapper element for pointer capture (null = no capture —
   *  exotic pointers fall back to the leave path). */
  readonly captureElement: () => HTMLElement | null;
  /** What (if anything) the pointerdown arms — null keeps the
   *  gesture a plain click. */
  readonly arm: (event: PointerEvent) => ArmedPointerDrag | null;
  /** Client → viewBox coords (null when the score has not painted). */
  readonly point: (event: {
    readonly clientX: number;
    readonly clientY: number;
  }) => { readonly x: number; readonly y: number } | null;
  /** The grid cell under the pointer (null = outside any measure —
   *  the move drop snaps back on it). */
  readonly cell: (event: PointerEvent) => CellPosition | null;
  /** Threshold crossed — the gesture becomes live. */
  readonly activate: (drag: ArmedPointerDrag) => void;
  /** Live drag feedback (the component paints its rect/ghost). */
  readonly drag: (
    drag: ArmedPointerDrag,
    point: { readonly x: number; readonly y: number },
    cell: CellPosition | null,
  ) => void;
  /** Release while live — finalize. */
  readonly drop: (
    drag: ArmedPointerDrag,
    point: { readonly x: number; readonly y: number } | null,
    cell: CellPosition | null,
  ) => void;
  /** Pointer left the wrapper while live (capture-less fallback). */
  readonly leave: (
    drag: ArmedPointerDrag,
    point: { readonly x: number; readonly y: number } | null,
    cell: CellPosition | null,
  ) => void;
  /** Gesture aborted (pointercancel — the browser took over). */
  readonly abort: () => void;
  /** Idle pointermove (no gesture armed) — the hover chrome. */
  readonly idle: (event: PointerEvent) => void;
}

export interface PointerDragHandlers {
  readonly onPointerDown: (event: PointerEvent) => void;
  readonly onPointerMove: (event: PointerEvent) => void;
  readonly onPointerUp: (event: PointerEvent) => void;
  readonly onPointerCancel: () => void;
  readonly onPointerLeave: (event: PointerEvent) => void;
  /** The click handler's gate: true once per finalized live drag
   *  (consume-once — the flag resets on the NEXT pointerdown). */
  readonly consumeSuppressedClick: () => boolean;
}

export function usePointerDrag(config: PointerDragConfig): PointerDragHandlers {
  const dragRef = useRef<ArmedPointerDrag | null>(null);
  const activeRef = useRef(false);
  const suppressClickRef = useRef(false);

  const onPointerDown = (event: PointerEvent): void => {
    // Review round 75d4b92 armor: a SECOND pointerdown mid-gesture
    // must not stomp the live drag — arming-everywhere makes a stray
    // second pointer marginally more reachable, and one line retires
    // the class (the machine owns exactly one gesture at a time).
    if (dragRef.current !== null) {
      return;
    }
    // A NEW gesture never inherits a stale suppression (P5.1 review
    // contract — see the module doc).
    suppressClickRef.current = false;
    const drag = config.arm(event);
    if (drag === null) {
      return;
    }
    dragRef.current = drag;
    activeRef.current = false;
    // Capture so the drag tracks (and completes on release) even
    // when the pointer leaves the wrapper mid-drag.
    try {
      config.captureElement()?.setPointerCapture(event.pointerId);
    } catch {
      // Exotic pointer: the drag still tracks while the pointer
      // stays inside the wrapper (the leave handler finalizes).
    }
  };

  const onPointerMove = (event: PointerEvent): void => {
    const drag = dragRef.current;
    if (drag === null) {
      config.idle(event);
      return;
    }
    const point = config.point(event);
    if (point === null) {
      return;
    }
    const travel = Math.hypot(
      event.clientX - drag.startClientX,
      event.clientY - drag.startClientY,
    );
    if (!activeRef.current && travel < config.thresholdPx) {
      return; // under threshold: still a potential plain click
    }
    if (!activeRef.current) {
      activeRef.current = true;
      config.activate(drag);
    }
    config.drag(drag, point, config.cell(event));
  };

  const finalizeLive = (
    drag: ArmedPointerDrag,
    finish: (
      drag: ArmedPointerDrag,
      point: { readonly x: number; readonly y: number } | null,
      cell: CellPosition | null,
    ) => void,
    event: PointerEvent,
  ): void => {
    dragRef.current = null;
    activeRef.current = false;
    finish(drag, config.point(event), config.cell(event));
    // The click that follows a finalized drag must not place/select —
    // the drag already applied its outcome.
    suppressClickRef.current = true;
  };

  const onPointerUp = (event: PointerEvent): void => {
    const drag = dragRef.current;
    if (drag === null) {
      return;
    }
    if (!activeRef.current) {
      // Under threshold: the click path places/selects as before.
      dragRef.current = null;
      return;
    }
    finalizeLive(drag, config.drop, event);
  };

  const onPointerLeave = (event: PointerEvent): void => {
    const drag = dragRef.current;
    if (drag === null) {
      return;
    }
    const live = activeRef.current;
    // The gesture bookkeeping ALWAYS clears on leave — an
    // armed-but-inactive gesture must not strand its ref for the
    // next one (the P5.1 machine's contract).
    dragRef.current = null;
    activeRef.current = false;
    if (!live) {
      return; // never crossed the threshold: the click path owns it
    }
    config.leave(drag, config.point(event), config.cell(event));
    // The click that follows a finalized drag must not place/select
    // (the drag already applied its outcome — or decided not to).
    suppressClickRef.current = true;
  };

  const onPointerCancel = (): void => {
    // The browser took the pointer over (a scroll gesture, etc.):
    // abort the drag — no outcome, no suppression.
    dragRef.current = null;
    activeRef.current = false;
    config.abort();
  };

  const consumeSuppressedClick = (): boolean => {
    if (!suppressClickRef.current) {
      return false;
    }
    suppressClickRef.current = false;
    return true;
  };

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onPointerLeave,
    consumeSuppressedClick,
  };
}
