/**
 * Canvas chrome zone (P1.6; FR-3.2.1 mouse-first entry, FR-12.8
 * selection affordances, FR-3.3 editing operations).
 *
 * Layout memo pattern from P1.5 (review item 4): layout runs ONCE per
 * (track, time-signature events); zoom is a scale transform applied by
 * TabScore and NEVER re-runs layout (FR-3.4.3).
 *
 * Interaction model (mouse-first per the v0.7 input decision;
 * OWNER ITEM 1 amendment, specs/05 FR-3.2.1 — clicking is TARGETING,
 * not creating):
 *  - LEFT click on a note's glyph → select it (unchanged — glyph
 *    clicks keep selecting as today);
 *  - LEFT click on an empty/covered cell → the cursor lands on the
 *    cell with the arrow-landing semantics (the single-note selection
 *    follows the cell's note if present, else clears — owner item 3)
 *    and NO note is inserted: "the likelihood of a zero fret number
 *    being the correct value is very low so we'd be changing it as
 *    often as it'd be right." Insertion is explicit — the measure
 *    menu's "Insert note ▸" flyout places at the CLICKED cell (the
 *    retired "Insert note at cursor…" row's target: the click moves
 *    the cursor there anyway, owner rework);
 *  - LEFT click outside any measure → clear selection;
 *  - RIGHT click → context menu: note scope on a note (and selects
 *    it, TablEdit-style), measure scope on an empty position.
 *
 * OWNER ITEM 2 (specs/05 FR-12.8.3): Escape's FALLBACK role hides
 * the active-state chrome — the selection highlight box AND the
 * edit-cursor marker ("the active state's visible obviousness") —
 * while the selection/cursor STATE stands; every action that moves
 * or acts (arrow, number, click, drag, insert) re-shows it. The
 * visibility flag is APP-LEVEL (the render lane stays untouched —
 * the canvas withholds the renderer's selectedNoteId while hidden
 * and gates the overlay's chrome pieces; the marquee rect + drag
 * ghost are gesture feedback, never hidden chrome).
 *
 * P5.1 MULTI-SELECTION layer (specs/06 §P5.1):
 *  - ctrl/cmd+click TOGGLES a note in/out of the selection;
 *  - shift+click EXTENDS the range from the anchor (the store's
 *    selection model owns the rules — ../edit/selection.ts);
 *  - dragging from ANY point on the canvas (past the click
 *    threshold) MARQUEES: a translucent accent rect tracks the drag
 *    live and the enclosed notes become the selection on release.
 *    The arming starts anywhere — empty staff cells, covered cells,
 *    above/below the staff band, the canvas margins (the owner:
 *    "draw the box from anywhere on the canvas") — and a click
 *    without movement keeps its semantics at every landing
 *    (deselect / target / extend, as today).
 *  - The extra selected notes' highlights + the marquee rect ride
 *    ONE overlay svg (the render lane owns glyph painting — the
 *    overlay mirrors NoteGlyph's highlight box; the primary note
 *    keeps its renderer-drawn data-selected highlight).
 *
 * P5.4/P5.5 DRAG-MOVE layer (specs/06 §P5.4/§P5.5):
 *  - dragging a NOTE GLYPH (past the SAME click threshold the
 *    marquee uses — one machine, ../components/usePointerDrag.ts)
 *    MOVES the selection: the dragged note arms the drag; past the
 *    threshold an unselected note is selected first ("drag selects
 *    +drags") and the WHOLE selection rides (P5.5: multi-selections
 *    move preserving relative onsets — the store's rigid-body
 *    translation owns the arithmetic);
 *  - the ghost preview = the selection's highlight boxes AT the
 *    hovered target cells (the overlay family), recomputed per move
 *    through the store's pure planner — an invalid target simply
 *    shows no ghost (the drop snaps back silently, owner: no noise);
 *  - the drop mints ONE undoable operation (the store's move-op
 *    region); the vacated span becomes a hole (nothing stretches —
 *    the move-correct semantics recorded in the store's planner).
 *
 * P5.6 CURSOR layer (specs/06 §P5.6): the canvas syncs the store's
 * edit cursor to pointer interactions (clicks, drag arms, drops) —
 * the cursor marker rides the SAME overlay svg (a cell-family box,
 * its own testid; the render lane stays untouched).
 *
 * Pointer events are delegated at the wrapper: coordinates are
 * converted client → viewBox (zoom-independent) and resolved against
 * the layout geometry (../edit/interaction.ts).
 *
 * P3.5 RESIDUAL (P3.6): the layout memo consumes the shared
 * useSafeLayout hook (../render/useSafeLayout.ts) — the LearnView M1
 * honest-degradation pattern, unified. A poisoned document (the cache
 * gate validates structure but NOT measure fill, so an overfull-grid
 * document reaches here) degrades to an error line in the canvas zone
 * + the header download affordance hidden (layoutHealthStore), never
 * a white screen over the owner's editor; the canvas goes inert.
 */

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'preact/hooks';
import { useSyncExternalStore } from 'preact/compat';
import {
  chordGridPositionsPerMeasure,
  resolveMeasureTimeSignatures,
  slotOffsetToChordPosition,
} from '../../core/layout/grid';
import {
  fretLabelDecoration,
  fretLabelOverride,
} from '../../core/layout/techniques';
import { firstVoiceNotes } from '../../core/edit/operations';
import type { LaidOutDocument, LaidOutNote } from '../../core/layout/types';
import type { NoteDuration } from '../../core/model/duration';
import { TabScore } from '../render/TabScore';
import {
  GLYPH_HIT_HALF_PX,
  cellOfTarget,
  clientToViewBox,
  parseNoteId,
  parseTextLineId,
  resolveCanvasTarget,
  type CanvasTarget,
  type CellPosition,
} from '../edit/interaction';
import {
  noteKey,
  rectFromCorners,
  sameNoteKey,
  type MarqueeBox,
  type NoteKey,
  type Rect,
} from '../edit/selection';
import type { ContextMenuAction } from '../edit/menuItems';
import {
  buildMeasureMenuItems,
  buildNoteMenuItems,
  repeatCountForAction,
  techniqueEffectForAction,
} from '../edit/menuItems';
import {
  canPasteIntoMeasureFor,
  canPasteIntoSelectionFor,
  canSetSelectedNoteDurationFor,
  canTieSelectedNoteForwardFor,
  chordAtFor,
  currentZoom,
  editorStore,
  effectiveKeyAt,
  firstTextSectionIndexAtMeasure,
  keySignatureEventAt,
  moveNotesPlan,
  restInsertBlockFor,
  selectedNoteOf,
  selectedTrackOf,
  timeSignatureChangeAt,
  type MoveGhost,
} from '../state/editorStore';
import { useEditorStore } from '../state/useEditorStore';
import { setLayoutFailure } from '../state/layoutHealthStore';
import { repeatMarkerOfAnyKindAt } from '../../core/model/repeats';
import { computeZoomedSize } from '../render/zoom';
import { RULER_TICK_LENGTH_PX } from '../../core/layout/paths';
import { useSafeLayout } from '../render/useSafeLayout';
import {
  HEADER_WIDTH_PX,
  MIN_SYSTEM_WIDTH_PX,
  RULER_HEIGHT_PX,
  SONG_END_DOUBLE_BAR_EXTENT_PX,
  TEXT_LINE_HEIGHT_PX,
} from '../../core/layout/metrics';
import { paletteForTheme } from '../render/palette';
import { useTheme } from '../state/themeStore';
import { playbackStore } from '../state/playbackStore';
import { ensurePlaybackController } from '../playback/controller';
import { buildMeasureTimings } from '../playback/timeline';
import { PlayheadOverlay } from '../render/PlayheadOverlay';
import { ChordDialog, type ChordDialogTarget } from './ChordDialog';
import { ContextMenu } from './ContextMenu';
import { TextLineEditor } from './TextLineEditor';
import {
  usePointerDrag,
  armedModeFor,
  type ArmedPointerDrag,
  type ArmingLanding,
} from './usePointerDrag';
import {
  TimeSignatureDialog,
  type TimeSignatureDialogTarget,
} from './TimeSignatureDialog';
import { KeySignatureDialog } from './KeySignatureDialog';

interface OpenMenu {
  readonly x: number;
  readonly y: number;
  readonly scope: 'note' | 'measure';
  /** Measure the right-click landed on (measure-scope menus). */
  readonly measureIndex: number;
  /** Chord-grid position of the right-clicked slot (measure scope;
   *  P3.3 — the chord rows target it). */
  readonly chordPosition: number;
  /** The right-clicked slot + string row (measure scope; the fret
   *  flyout places a note AT the clicked cell with the clicked fret —
   *  owner review: insert-fret must work where no note exists yet). */
  readonly slotOffset?: number;
  readonly stringIndex?: number;
}

/** P3.4 (FR-3.1.2): the song-structure dialog open state — which
 *  measure the change anchors at. */
interface StructureDialogState {
  readonly kind: 'ts' | 'key';
  readonly measureIndex: number;
}

const DURATION_ACTION_BASES: Readonly<Record<string, NoteDuration['base']>> = {
  'duration-whole': 'whole',
  'duration-half': 'half',
  'duration-quarter': 'quarter',
  'duration-eighth': 'eighth',
  'duration-sixteenth': 'sixteenth',
};

/** Sticky ruler bar: fixed chrome height (ticks + padding) and the
 *  tick top offset inside it (owner review: contained box, flush to
 *  the canvas top while the score scrolls). */
const STICKY_RULER_BOX_H_PX = 20;
const STICKY_RULER_TICK_Y_PX = 5;

/** P5.1 marquee / P5.4-P5.5 drag-move: the pointer must travel this
 *  far (client px) before the gesture becomes a drag — below it the
 *  gesture stays a plain click (the placement flow is untouched).
 *  ONE threshold, TWO gestures (usePointerDrag owns the machine). */
const DRAG_START_THRESHOLD_PX = 4;

// The render lane owns the glyph box metrics (SystemView.tsx — not
// touched by this lane); the selection overlay MIRRORS them so the
// multi-selection tint reads identical to the renderer's primary
// highlight (NoteGlyph's highlight rect). If the render lane retunes
// the glyph box, these constants follow.
const OVERLAY_DIGIT_WIDTH_PX = 7.5;
const OVERLAY_LABEL_PADDING_PX = 6;
const OVERLAY_HIGHLIGHT_PAD_PX = 2;
const OVERLAY_HIGHLIGHT_HALF_HEIGHT_PX = 9;
const OVERLAY_CORNER_RADIUS_PX = 3;

/** The glyph's label width (fret digits + padding + technique
 *  decoration) — the highlight/ghost box metric shared by the
 *  selection overlay and the drag-move ghost (one family). P5.9:
 *  the dead-note "X" notehead REPLACES the digit (fretLabelOverride),
 *  so the width rides the rendered label's length. */
function glyphLabelWidth(note: LaidOutNote): number {
  const decoration = fretLabelDecoration(note.note.effect);
  const decorationText = `${decoration?.prefix ?? ''}${decoration?.suffix ?? ''}`;
  const override = fretLabelOverride(note.note.effect);
  const label = override ?? String(Math.max(0, note.note.fret));
  return (
    label.length * OVERLAY_DIGIT_WIDTH_PX +
    OVERLAY_LABEL_PADDING_PX +
    decorationText.length * OVERLAY_DIGIT_WIDTH_PX
  );
}

/** The string row's geometry (y centre + band height) for a layout —
 *  the hover-cell/cursor/ghost family (SystemView mirrors the same
 *  math for the mouse hover box; the render lane stays untouched). */
function stringRowGeometry(
  laidOut: LaidOutDocument,
  systemIndex: number,
  stringIndex: number,
): { rowY: number; rowHeight: number } | null {
  const system = laidOut.systems[systemIndex];
  if (system === undefined) {
    return null;
  }
  const lineCount = laidOut.stringLines.length;
  const spacing =
    lineCount > 1
      ? (system.staffBottomY - system.staffTopY) / (lineCount - 1)
      : 0;
  const lineIndex = laidOut.stringLines.findIndex(
    (line) => line.stringIndex === stringIndex,
  );
  if (lineIndex < 0) {
    return null;
  }
  return {
    rowY: system.staffTopY + lineIndex * spacing,
    rowHeight: Math.max(spacing, 6),
  };
}

/** The P5.4 ghost-preview box for one moved note: the selection's
 *  highlight family (the overlay's box metrics) POSITIONED at the
 *  ghost's target cell — centred on the target onset, on the moved
 *  note's own string row. The label width rides the note's fret from
 *  the still-live pre-move layout (the document only changes on
 *  drop). Null when the target measure/string cannot resolve (a
 *  stale ghost never throws — it simply does not paint). */
function ghostRectFor(
  laidOut: LaidOutDocument,
  ghost: MoveGhost,
): { x: number; y: number; width: number; height: number } | null {
  const systemIndex = laidOut.systems.findIndex((system) =>
    system.measures.some(
      (measure) => measure.measureIndex === ghost.measureIndex,
    ),
  );
  const system = laidOut.systems[systemIndex];
  const measure = system?.measures.find(
    (candidate) => candidate.measureIndex === ghost.measureIndex,
  );
  const row = stringRowGeometry(laidOut, systemIndex, ghost.stringIndex);
  if (system === undefined || measure === undefined || row === null) {
    return null;
  }
  const sourceMeasure = laidOut.systems
    .flatMap((candidate) => candidate.measures)
    .find((candidate) => candidate.measureIndex === ghost.key.measureIndex);
  const sourceNote = sourceMeasure?.notes[ghost.key.noteIndex];
  const labelWidth =
    sourceNote !== undefined
      ? glyphLabelWidth(sourceNote)
      : 2 * OVERLAY_DIGIT_WIDTH_PX + OVERLAY_LABEL_PADDING_PX;
  const centreX = measure.gridX + ghost.slotOffset * measure.slotWidthPx;
  return {
    x: centreX - labelWidth / 2 - OVERLAY_HIGHLIGHT_PAD_PX,
    y: row.rowY - OVERLAY_HIGHLIGHT_HALF_HEIGHT_PX,
    width: labelWidth + OVERLAY_HIGHLIGHT_PAD_PX * 2,
    height: OVERLAY_HIGHLIGHT_HALF_HEIGHT_PX * 2,
  };
}

/** The P5.6 edit-cursor marker: the cell-family box (the hover-box
 *  geometry — the cursor hugs ONE string row and centres on the
 *  slot) at the cursor's cell. Null when the cell cannot resolve.
 *
 *  The marker's row is the CURSOR'S string — which is why the
 *  owner's stray below-staff square (rest_error.png) died at its
 *  SOURCES, not here: the two rest consumers of the cursor sync
 *  (the click fast path and the drag arm) used to park it on a
 *  rest's STORED string (0 — the display bottom line, because a
 *  rest spans every string). They now land it on the CLICKED row;
 *  this function just paints whatever cell it is given. */
function editCursorRectFor(
  laidOut: LaidOutDocument,
  cursor: CellPosition,
): { x: number; y: number; width: number; height: number } | null {
  const systemIndex = laidOut.systems.findIndex((system) =>
    system.measures.some(
      (measure) => measure.measureIndex === cursor.measureIndex,
    ),
  );
  const measure = laidOut.systems[systemIndex]?.measures.find(
    (candidate) => candidate.measureIndex === cursor.measureIndex,
  );
  const row = stringRowGeometry(laidOut, systemIndex, cursor.stringIndex);
  if (measure === undefined || row === null) {
    return null;
  }
  return {
    x:
      measure.gridX +
      cursor.slotOffset * measure.slotWidthPx -
      measure.slotWidthPx / 2,
    y: row.rowY - row.rowHeight / 2,
    width: measure.slotWidthPx,
    height: row.rowHeight,
  };
}

/** The laid-out note a key addresses (null when the layout lags the
 *  document — the stale-key posture every layout read here shares). */
function laidOutNoteFor(
  key: NoteKey,
  layout: LaidOutDocument,
): LaidOutNote | null {
  const measure = layout.systems
    .flatMap((system) => system.measures)
    .find((candidate) => candidate.measureIndex === key.measureIndex);
  return measure?.notes[key.noteIndex] ?? null;
}

/** The cell a laid-out note occupies (the cursor's home after a
 *  click/drag on it): the note's onset slot (rounded — the cursor
 *  sits on integer ticks of the ruler's grid) + its string. Null
 *  when the layout lags the document (a stale key — skip).
 *
 *  For a REST the string half is NOT trustworthy (a rest spans
 *  every string; the stored 0 is a fixture convention, not a row)
 *  — the callers that place a cursor on a rest override the row
 *  with the pointer's row (owner report rest_error.png). */
function cellForLaidOutNote(
  laidOut: LaidOutDocument,
  key: NoteKey,
): CellPosition | null {
  const note = laidOutNoteFor(key, laidOut);
  if (note === null) {
    return null;
  }
  return {
    measureIndex: key.measureIndex,
    slotOffset: Math.round(note.startSlot),
    stringIndex: note.note.string,
  };
}

/** The cursor row a rest interaction lands on: the pointer's own
 *  string row (the geometric resolve at the arm/click point), or
 *  null when the point resolves nowhere honest — the caller then
 *  keeps the laid-out cell's string (the degenerate stale-layout
 *  posture). A rest is string-independent (03 §REST_FRET): its
 *  stored string would park the cursor on the display bottom line
 *  — the owner's stray square (rest_error.png). */
function restCursorRow(
  layout: LaidOutDocument,
  key: NoteKey,
  point: { readonly x: number; readonly y: number } | null,
): number | null {
  if (laidOutNoteFor(key, layout)?.isRest !== true || point === null) {
    return null;
  }
  const target = resolveCanvasTarget(layout, point.x, point.y);
  return target.kind === 'outside' ? null : target.stringIndex;
}

/** The overlay highlight box for one selected note — mirrors
 *  NoteGlyph's highlight rect (notes center on the fret number at
 *  the onset x; rests hug their span box). Null when the layout lags
 *  the document (a stale key — skip, never throw). */
function overlayGlyphRect(
  key: NoteKey,
  layout: LaidOutDocument,
): { x: number; y: number; width: number; height: number } | null {
  const system = layout.systems.find((candidate) =>
    candidate.measures.some(
      (measure) => measure.measureIndex === key.measureIndex,
    ),
  );
  const measure = system?.measures.find(
    (candidate) => candidate.measureIndex === key.measureIndex,
  );
  const note = measure?.notes[key.noteIndex];
  if (note === undefined) {
    return null;
  }
  // OWNER BUG REPORT (rest_error.png): a rest draws NO overlay
  // chrome — the multi-selection mirror of the renderer's span band
  // is dead with it (the band itself died in SystemView's rest
  // branch). Null here means "nothing to paint", same as a stale
  // key: the overlay family simply skips the entry.
  if (note.isRest) {
    return null;
  }
  const labelWidth = glyphLabelWidth(note);
  return {
    x: note.x - labelWidth / 2 - OVERLAY_HIGHLIGHT_PAD_PX,
    y: note.y - OVERLAY_HIGHLIGHT_HALF_HEIGHT_PX,
    width: labelWidth + OVERLAY_HIGHLIGHT_PAD_PX * 2,
    height: OVERLAY_HIGHLIGHT_HALF_HEIGHT_PX * 2,
  };
}

/** Stable identity for the playhead overlay's rAF effect (P4.2): a
 *  fresh closure per render would tear the animation loop down and
 *  rebuild it on every canvas re-render (hover moves, selection,
 *  menu state). The controller singleton is ensured on EditorShell
 *  mount; ensure() here is the idempotent read the overlay ticks
 *  against — the engine's clock, not the store, is the tick's truth. */
function controllerPlayheadSec(): number | null {
  return ensurePlaybackController().getPlayheadSec();
}

/** Module-scope snapshot fn: the store is a singleton, so a per-render
 *  closure would re-run useSyncExternalStore's layout-effect churn for
 *  nothing (playhead review nit). */
const isPlayingSnapshot = (): boolean => playbackStore.getState().isPlaying;

export function EditorCanvas() {
  const document = useEditorStore((s) => s.document);
  const track = useEditorStore(selectedTrackOf);
  const zoom = useEditorStore(currentZoom);
  // FR-7.3 (P3.6): the score-side half of the theme — the chrome
  // rides the CSS tokens, the SVG rides the palette.
  const theme = useTheme();
  const selection = useEditorStore((s) => s.selection);
  // P5.1: the full multi-selection (the overlay paints the notes
  // beyond the primary; the store derives `selection` from the head).
  const selectionKeys = useEditorStore((s) => s.selectionKeys);
  // P5.1 marquee state + P5.4/P5.5 ghost preview: the live rect /
  // ghost set (viewBox coords — null when no drag is active). The
  // drag machinery itself lives in usePointerDrag (refs: the drag
  // bookkeeping must not re-render per pointermove before the
  // threshold; the feedback state does, once the drag is live).
  const [marqueeRect, setMarqueeRect] = useState<Rect | null>(null);
  const [moveGhost, setMoveGhost] = useState<readonly MoveGhost[] | null>(null);
  // P5.6: the edit cursor (the store owns the position; the canvas
  // paints the marker on the overlay svg and syncs it to pointer
  // interactions).
  const editCursor = useEditorStore((s) => s.editCursor);
  // OWNER ITEM 2 (FR-12.8.3): the active-state chrome's hide state —
  // Escape's fallback role hides the selection highlight + the cursor
  // marker while the STATE stands; every acting action re-shows.
  const activeChromeHidden = useEditorStore((s) => s.activeChromeHidden);
  // The score svg's origin inside the wrapper (the overlay svg must
  // land exactly on the score box — the origin rides the sticky
  // ruler's in-flow height). Measured per (layout, zoom): stable
  // between score re-paints (the PlayheadOverlay precedent).
  const [overlayOrigin, setOverlayOrigin] = useState<{
    x: number;
    y: number;
  } | null>(null);
  // Subscribed for menu reactivity (clipboard changes while open must
  // re-evaluate paste-row enablement).
  const clipboard = useEditorStore((s) => s.clipboard);
  // P4.2 playhead gate: the overlay is MOUNTED only while the
  // transport plays — the owner's "present/visible only while
  // actively playing" contract is structural (no element in the DOM
  // when stopped), not a CSS class.
  const isPlaying = useSyncExternalStore(
    playbackStore.subscribe,
    isPlayingSnapshot,
  );
  // P3.3: the chord entry dialog state. The armed library symbol is
  // read at click time via getState() (fresh by construction — the
  // canvas does not need to re-render for the arm state; the sidebar
  // shows it).
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [chordDialog, setChordDialog] = useState<ChordDialogTarget | null>(
    null,
  );
  const [structureDialog, setStructureDialog] =
    useState<StructureDialogState | null>(null);
  // P5.12: the inline text editor's session (the store owns it — the
  // menu's Edit row and the click fast path both funnel into it).
  const editingTextIndex = useEditorStore((s) => s.editingTextIndex);
  const wrapRef = useRef<HTMLDivElement>(null);

  // P3.4 review (the ts-dialog crash path): the auxiliary keyboard
  // layer is global — only form-field targets are exempt — so Ctrl+Z
  // can shrink the visible track WHILE a structure dialog is open.
  // A dialog whose target measure no longer exists on the track is
  // closed (the render guard below withholds it in the same frame —
  // the pre-fill resolve would index past the shrunken measure list).
  useEffect(() => {
    if (
      structureDialog !== null &&
      structureDialog.measureIndex >= track.measures.length
    ) {
      setStructureDialog(null);
    }
  }, [structureDialog, track.measures.length]);

  // Layout runs ONCE per (track, time-signature events, chords);
  // zoom is a scale transform applied by TabScore (P1.5 decision,
  // FR-3.4.3).
  //
  // P3.5 RESIDUAL (P3.6 fix): layoutTrack fails LOUD on a poisoned
  // document (the overfull-grid guard is deliberate — P1 review item
  // 2 / P2.6 untrusted import — and validateDocument does NOT check
  // measure fill, so an overfull document passes the cache gate and
  // lands here). The shared useSafeLayout hook (the LearnView M1
  // pattern, unified) degrades honestly: an error line in the canvas
  // zone + the header download affordance hidden (layoutHealthStore),
  // never a white screen over the owner's editor.
  // RESPONSIVE CANVAS (owner review: the canvas used to lay out at a
  // fixed system width and ignored browser resizing): the zone's
  // measured width feeds maxSystemWidthPx, so systems re-wrap to
  // fill the available space (clamped by MIN_SYSTEM_WIDTH_PX —
  // below that the score scrolls rather than crushing measures).
  const [zoneWidthPx, setZoneWidthPx] = useState<number | null>(null);
  // The hovered grid cell (owner review: the hover highlight shows
  // WHICH SPACE a click targets — the box replaces the spec's bare
  // vertical line, which was never implemented).
  const [hoverCell, setHoverCell] = useState<{
    measureIndex: number;
    slotOffset: number;
    stringIndex: number;
  } | null>(null);
  // Grid-snapped mouse indicator (owner review, mockup .cursorline):
  // a 1px accent line at the slot centre under the pointer, so the
  // ruler tick column is visible while placing notes.
  const [cursorLineX, setCursorLineX] = useState<number | null>(null);

  /** P5.6 idle pointermove (no gesture armed — usePointerDrag owns
   *  the drag branch): the hover chrome. The indicator snaps to the
   *  SLOT CENTRE of the cell under the pointer (the mockup's
   *  grid-snapped line): the measure box under the cursor decides
   *  the column, so wrapped systems align too. */
  const handleIdlePointerMove = (event: PointerEvent): void => {
    if (layout === null || menu !== null) {
      return;
    }
    const target = targetFromEvent(event);
    if (target === null || target.kind === 'outside') {
      setHoverCell((current) => (current === null ? current : null));
      setCursorLineX(null);
      return;
    }
    const underMeasure = layout.systems
      .flatMap((system) => system.measures)
      .find((measure) => measure.measureIndex === target.measureIndex);
    if (underMeasure !== undefined) {
      setCursorLineX(
        underMeasure.gridX + target.slotOffset * underMeasure.slotWidthPx,
      );
    }
    setHoverCell((current) =>
      current !== null &&
      current.measureIndex === target.measureIndex &&
      current.slotOffset === target.slotOffset &&
      current.stringIndex === target.stringIndex
        ? current
        : {
            measureIndex: target.measureIndex,
            slotOffset: target.slotOffset,
            stringIndex: target.stringIndex,
          },
    );
  };
  useEffect(() => {
    const el = wrapRef.current;
    if (el === null) {
      return;
    }
    setZoneWidthPx(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') {
      return; // no observer: the initial width stands (scroll path)
    }
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? el.clientWidth;
      setZoneWidthPx(Math.round(width));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const layoutOptions = useMemo(
    () =>
      zoneWidthPx === null
        ? {}
        : {
            maxSystemWidthPx: Math.max(
              MIN_SYSTEM_WIDTH_PX,
              zoneWidthPx - SONG_END_DOUBLE_BAR_EXTENT_PX,
            ),
          },
    [zoneWidthPx],
  );
  const layoutResult = useSafeLayout(track, document, { layoutOptions });

  // P4.2 playhead: the measure timings the overlay's geometry lookup
  // consumes (playheadMapping joins them with the layout). Rebuilt
  // per document change — never per frame (the overlay memoizes the
  // join; the rAF loop only resolves numbers against it).
  // Gated on isPlaying (review nit): a stopped transport never needs
  // the timings, and the overlay only mounts while playing — an edit
  // while stopped rebuilds nothing.
  const playheadTimings = useMemo(
    () => (isPlaying ? buildMeasureTimings(document) : []),
    [document, isPlaying],
  );

  // Cross-chrome sync: the header's Download .tef hides while a
  // failure stands (the LearnView precedent — a song that cannot
  // render cannot promise a download either). Effect, not render:
  // cross-component sync belongs here; cleanup clears on unmount so
  // a route swap never strands the hidden affordance.
  useEffect(() => {
    setLayoutFailure(
      layoutResult.status === 'failed' ? layoutResult.message : null,
    );
    return () => setLayoutFailure(null);
  }, [layoutResult]);

  const layout = layoutResult.status === 'ok' ? layoutResult.layout : null;
  /** Zoomed content size: the sticky ruler overlay mirrors the score
   *  svg's scale so its ticks land on the same columns. */
  const zoomedSize = layout !== null ? computeZoomedSize(layout, zoom) : null;
  const palette = paletteForTheme(theme);

  // P5.1 overlay origin: the selection/marquee overlay svg must land
  // exactly on the score svg's box (the origin rides the sticky
  // ruler's in-flow height). Measured per (layout, zoom) — both are
  // stable between score re-paints; the wrapper and the svg scroll
  // together, so the delta is scroll-independent (the PlayheadOverlay
  // measurement precedent).
  useLayoutEffect(() => {
    const container = wrapRef.current;
    if (container === null || layout === null) {
      return;
    }
    const svg = container.querySelector('[data-testid="score-svg"]');
    if (svg === null) {
      return; // the score has not painted into this wrapper yet
    }
    const containerRect = container.getBoundingClientRect();
    const svgRect = svg.getBoundingClientRect();
    setOverlayOrigin({
      x: svgRect.left - containerRect.left,
      y: svgRect.top - containerRect.top,
    });
  }, [layout, zoom]);

  // P5.12: the inline editor's anchor geometry (screen space) — the
  // section's FIRST rendered line. ROW MODEL (§22f): a section's
  // first rendered line is its row-0 segment — the shared baseline of
  // the band (the layout emits a section's segments in order, so this
  // find lands on lineIndex 0; `line.y - TEXT_LINE_HEIGHT_PX / 2` is
  // the band top). Unchanged semantics under the row model. A freshly
  // inserted EMPTY line has no rendered line yet, so it anchors at the
  // anchor measure's system band top — the insert flow opens the
  // editor on an invisible line and the overlay must still land
  // somewhere honest. (Unpositioned sections never reach the band-top
  // path: they return null midway through the memo — review round 2;
  // the stale-session effect below cancels the session on a null
  // anchor — that door is unchanged by the row model.)
  const textEditorAnchor = useMemo(() => {
    if (
      editingTextIndex === null ||
      layout === null ||
      overlayOrigin === null
    ) {
      return null;
    }
    const section = document.texts?.[editingTextIndex];
    if (section === undefined) {
      return null;
    }
    for (const system of layout.systems) {
      const line = system.textLines.find(
        (candidate) => candidate.sectionIndex === editingTextIndex,
      );
      if (line !== undefined) {
        return {
          leftPx: overlayOrigin.x + line.x * zoom,
          topPx: overlayOrigin.y + (line.y - TEXT_LINE_HEIGHT_PX / 2) * zoom,
          widthPx: line.widthPx * zoom,
        };
      }
    }
    // Unpositioned sections render NOWHERE (owner decision 2026-12-26,
    // §22e) — there is no honest position for their editor to float
    // at; the null anchor cancels the session (the stale-session
    // effect below). An editor floating at a guess is a lie — this
    // branch used to guess system 1's ruler for them.
    if (section.measureIndex === undefined) {
      return null;
    }
    const system = layout.systems.find((candidate) =>
      candidate.measures.some(
        (measure) => measure.measureIndex === section.measureIndex,
      ),
    );
    if (system === undefined) {
      return null;
    }
    return {
      leftPx: overlayOrigin.x + HEADER_WIDTH_PX * zoom,
      topPx: overlayOrigin.y + (system.rulerY + RULER_HEIGHT_PX) * zoom,
      widthPx: 80,
    };
  }, [editingTextIndex, layout, overlayOrigin, zoom, document.texts]);

  // P5.12: a stale session closes itself rather than stranding the
  // overlay — TWO stranding doors, ONE effect:
  //  - the section vanished under us (the store guards every mutation
  //    path; this is the belt-and-braces);
  //  - the section EXISTS but its anchor resolves null (the anchored
  //    measure lives on no system / the layout is degraded) — the
  //    textarea would never mount and the session would hang open
  //    with no visible door. Cancel beats a fallback render position
  //    (review round: simpler, honest — an editor floating at a
  //    guess is a lie).
  useEffect(() => {
    if (editingTextIndex === null) {
      return;
    }
    const sectionExists =
      (document.texts ?? [])[editingTextIndex] !== undefined;
    if (!sectionExists || textEditorAnchor === null) {
      editorStore.getState().cancelTextEdit();
    }
  }, [editingTextIndex, document.texts, textEditorAnchor]);

  /** Client coords → viewBox coords via the rendered SVG rect. */
  const pointFromEvent = (event: {
    clientX: number;
    clientY: number;
  }): { x: number; y: number } | null => {
    // The STICKY-RULER overlay carries its own <svg> ahead of the
    // score's: query the score svg by test id, never the first one.
    const svg = wrapRef.current?.querySelector('[data-testid="score-svg"]');
    if (!svg || layout === null) {
      return null;
    }
    return clientToViewBox(
      svg.getBoundingClientRect(),
      { width: layout.width, height: layout.height },
      event.clientX,
      event.clientY,
    );
  };

  const targetFromEvent = (event: {
    clientX: number;
    clientY: number;
  }): CanvasTarget | null => {
    const point = pointFromEvent(event);
    if (!point || layout === null) {
      return null;
    }
    return resolveCanvasTarget(layout, point.x, point.y);
  };

  /** P5.1 click resolution: a plain click selects, ctrl/cmd+click
   *  toggles, shift+click extends from the anchor (the rules live in
   *  ../edit/selection.ts — the store wires them). Modifiers only
   *  alter the SELECTION; placement keeps its own semantics. */
  const applyNoteSelection = (
    note: { readonly measureIndex: number; readonly noteIndex: number },
    event: MouseEvent,
  ): void => {
    const store = editorStore.getState();
    if (event.ctrlKey || event.metaKey) {
      store.toggleNoteSelection(note);
    } else if (event.shiftKey) {
      store.extendSelectionTo(note);
    } else {
      store.selectNote(note);
    }
  };

  /** P5.6 cursor landing SHARED by both click handlers (owner
   *  selection-report lane: a right click activates the cell it
   *  targets exactly like a left one): the glyph's layout-resolved
   *  cell, rest-row nuance included (rest_error.png), nothing when
   *  the layout cannot resolve the key. */
  const landCursorOnNoteGlyph = (
    parsed: { readonly measureIndex: number; readonly noteIndex: number },
    event: MouseEvent,
  ): void => {
    if (layout === null) {
      return;
    }
    const key = noteKey(track.id, parsed.measureIndex, parsed.noteIndex);
    const cell = cellForLaidOutNote(layout, key);
    if (cell === null) {
      return;
    }
    const point = pointFromEvent(event);
    const restRow = restCursorRow(layout, key, point);
    editorStore
      .getState()
      .setEditCursor(
        restRow === null ? cell : { ...cell, stringIndex: restRow },
      );
  };

  /** P5.1 marquee boxes: the laid-out notes' GLYPH HIT BOXES — the
   *  same hit model the click path uses (resolveCanvasTarget's glyph
   *  box: ±GLYPH_HIT_HALF_PX around the fret number, the string row's
   *  band), so what the marquee encloses matches what a click would
   *  have selected (one hit model). */
  const marqueeBoxesFor = (
    laidOut: LaidOutDocument,
    trackId: string,
  ): readonly MarqueeBox[] => {
    const boxes: MarqueeBox[] = [];
    const lineCount = laidOut.stringLines.length;
    for (const system of laidOut.systems) {
      const spacing =
        lineCount > 1
          ? (system.staffBottomY - system.staffTopY) / (lineCount - 1)
          : 0;
      const rowHalf = Math.max(spacing / 2, 6);
      for (const measure of system.measures) {
        for (const [noteIndex, note] of measure.notes.entries()) {
          // The glyph sits ON its onset column — notes and rests
          // alike (resolveCanvasTarget's exact rule; the owner
          // feedback lane moved the rest off the span's centerX).
          const hitX = note.x;
          boxes.push({
            key: {
              trackId,
              measureIndex: measure.measureIndex,
              noteIndex,
            },
            x: hitX - GLYPH_HIT_HALF_PX,
            y: note.y - rowHalf,
            width: GLYPH_HIT_HALF_PX * 2,
            height: rowHalf * 2,
          });
        }
      }
    }
    return boxes;
  };

  /** Arming rule (owner rulings — selection-gesture + marquee-
   *  from-anywhere lanes, specs/05 FR-3.2.1 amendments): what does
   *  this pointerdown arm? The matrix lives in usePointerDrag's
   *  armedModeFor (the arming source — the unit pins hold it at the
   *  source): EVERY NON-GLYPH landing arms the MARQUEE — empty staff
   *  cells (the P5.1 rule), cells covered by a note's span (off the
   *  glyph) and the OUTSIDE (above/below a staff band, the canvas
   *  margins, the gutter, between systems) — the owner: "Can we make
   *  it so that you can draw the box from anywhere on the canvas and
   *  it'll highlight the notes within the box rather than having to
   *  have an existing note as a starting point?" A NOTE GLYPH arms
   *  the MOVE on a BARE gesture and the MARQUEE under Shift (the
   *  owner: "press on a note + drag WITH Shift draws the selection
   *  rectangle" — "That sounds reasonable. go for it."); ctrl/cmd
   *  belong to the click handler and Alt is browser-owned — on a
   *  GLYPH neither arms a drag. The SHARED threshold decides the
   *  gesture: a sub-threshold release never activates, so the CLICK
   *  keeps today's semantics at every landing (the outside click
   *  still deselects, the covered-cell click still targets, the
   *  shift+click still extends). */
  const armPointerDrag = (event: PointerEvent): ArmedPointerDrag | null => {
    if (layout === null || event.button !== 0) {
      return null;
    }
    // The drag start must originate on the SCORE itself: chrome
    // inside the wrapper (context-menu rows, dialogs) bubbles its
    // pointerdowns here too, and capturing one would retarget the
    // trailing click away from the chrome's own handlers (the menu
    // row would never fire).
    if (
      !(event.target instanceof Element) ||
      event.target.closest('[data-testid="score-svg"]') === null
    ) {
      return null;
    }
    // THE TEXT-LINE CONSUMER WINS FIRST (conflict audit — the
    // from-anywhere extension must not steal a live gesture):
    // pointer capture RETARGETS the trailing click to the wrapper
    // (probed in Chromium: with capture, click.target = the capture
    // element; without it, the original target) — so arming on a
    // text line would blind handleClick's data-text-line fast path
    // and P5.12 click-to-edit would die. The text line's click owns
    // its pointerdown (first-wins): no arming, no capture, today's
    // semantics exactly.
    if (event.target.closest('[data-text-line]') !== null) {
      return null;
    }
    const point = pointFromEvent(event);
    if (point === null) {
      return null;
    }
    const target = resolveCanvasTarget(layout, point.x, point.y);
    const landing: ArmingLanding =
      target.kind === 'note'
        ? 'glyph'
        : target.kind === 'cell'
          ? target.coveringIndex === null
            ? 'empty-cell'
            : 'covered-cell'
          : 'outside';
    const mode = armedModeFor(event, landing);
    if (mode === null) {
      return null;
    }
    return {
      mode,
      start: point,
      startClientX: event.clientX,
      startClientY: event.clientY,
      // The move carries the grabbed note's key; the marquee carries
      // none — it arms on ANY non-glyph landing (or a glyph under
      // Shift) and works off the rect alone.
      key:
        mode === 'move' && target.kind === 'note'
          ? noteKey(track.id, target.measureIndex, target.noteIndex)
          : null,
    };
  };

  /** Threshold crossed: the gesture becomes live. Marquee: the rect
   *  is the feedback — the hover chrome stands down. Move: "drag
   *  selects +drags" (P5.4) — an unselected grabbed note becomes THE
   *  selection before the move starts (P5.5: a grabbed member of a
   *  multi-selection rides the WHOLE set), and the cursor sits on
   *  the grabbed cell (a snap-back leaves it honest). */
  const activatePointerDrag = (drag: ArmedPointerDrag): void => {
    // OWNER ITEM 2 (FR-12.8.3): a drag ACTS — re-show the active-state
    // chrome at the arm (the marquee rect + the move ghost ride the
    // overlay; the hide must never swallow gesture feedback).
    editorStore.getState().revealActiveChrome();
    // OWNER ITEM 2 (review round): THE GESTURE OWNS THE SCREEN — the
    // stand-down covers BOTH modes (marquee AND move). The pre-fix
    // flag was marquee-only: Escape during a MOVE drag fired the hide,
    // the drop's suppressed click skipped the reveal (handleClick's
    // ordering), and moveNotesTo does not re-show → the moved note
    // landed selected but UNHIGHLIGHTED. The flag keeps its marquee-
    // era name (the store's field doc records why no rename).
    editorStore.getState().setSelectionRangeGestureActive(true);
    if (drag.mode === 'marquee') {
      setHoverCell(null);
      setCursorLineX(null);
      return;
    }
    if (drag.key === null) {
      return;
    }
    const key = drag.key;
    const store = editorStore.getState();
    const alreadySelected = store.selectionKeys.some((existing) =>
      sameNoteKey(existing, key),
    );
    if (!alreadySelected) {
      store.selectNote({
        measureIndex: key.measureIndex,
        noteIndex: key.noteIndex,
      });
    }
    if (layout !== null) {
      const cell = cellForLaidOutNote(layout, key);
      if (cell !== null) {
        // A rest arm lands the cursor on the ARM point's row — the
        // stored rest string is not a row (owner report
        // rest_error.png: the stray below-staff square).
        const restRow = restCursorRow(layout, key, drag.start);
        store.setEditCursor(
          restRow === null ? cell : { ...cell, stringIndex: restRow },
        );
      }
    }
  };

  /** Live drag feedback. Marquee: the rect tracks. Move: the GHOST
   *  PREVIEW — the store's pure planner answers per hovered cell;
   *  an invalid target shows NOTHING (the drop will snap back
   *  silently — the owner hates noise). */
  const dragPointerDrag = (
    drag: ArmedPointerDrag,
    point: { readonly x: number; readonly y: number },
    cell: CellPosition | null,
  ): void => {
    if (drag.mode === 'marquee') {
      setMarqueeRect(rectFromCorners(drag.start, point));
      return;
    }
    if (layout === null || drag.key === null || cell === null) {
      setMoveGhost(null);
      return;
    }
    const plan = moveNotesPlan(editorStore.getState(), drag.key, cell);
    setMoveGhost(plan === null ? null : plan.ghosts);
  };

  /** Release while live. Marquee: the enclosed notes become the
   *  selection (P5.1). Move: the store's move-op mints the ONE
   *  undoable operation — a null cell (the release landed outside
   *  any measure) or a refused plan is the SILENT snap-back. */
  const dropPointerDrag = (
    drag: ArmedPointerDrag,
    point: { readonly x: number; readonly y: number } | null,
    cell: CellPosition | null,
  ): void => {
    setMarqueeRect(null);
    setMoveGhost(null);
    // The gesture ended (OWNER ITEM 2: the stand-down flag clears —
    // Escape's hide role is free again; the flag now rides BOTH
    // gesture modes, so this clear is load-bearing for the move
    // drop too).
    editorStore.getState().setSelectionRangeGestureActive(false);
    if (drag.mode === 'marquee') {
      if (layout === null || point === null) {
        return;
      }
      editorStore
        .getState()
        .selectNotesInRect(
          rectFromCorners(drag.start, point),
          marqueeBoxesFor(layout, track.id),
        );
      return;
    }
    if (layout === null || drag.key === null || cell === null) {
      return; // invalid drop — snap back, no toast
    }
    editorStore.getState().moveNotesTo(drag.key, cell);
  };

  /** Pointer left the wrapper while live (capture-less fallback):
   *  the marquee finalizes with the last rect (P5.1) rather than
   *  stranding the drag; the move snaps back (the pointer left the
   *  document — there is no drop cell out there). */
  const leavePointerDrag = (
    drag: ArmedPointerDrag,
    point: { readonly x: number; readonly y: number } | null,
  ): void => {
    setMarqueeRect(null);
    setMoveGhost(null);
    editorStore.getState().setSelectionRangeGestureActive(false);
    if (drag.mode === 'marquee' && layout !== null && point !== null) {
      editorStore
        .getState()
        .selectNotesInRect(
          rectFromCorners(drag.start, point),
          marqueeBoxesFor(layout, track.id),
        );
    }
  };

  // ONE machine, TWO gestures (the lane-S refactor suggestion): the
  // marquee and the move drag share the arming ref, the travel
  // threshold, the pointer capture and the suppression lifecycle —
  // usePointerDrag owns them; the callbacks above own the behavior.
  const pointerDrag = usePointerDrag({
    thresholdPx: DRAG_START_THRESHOLD_PX,
    captureElement: () => wrapRef.current,
    arm: armPointerDrag,
    point: pointFromEvent,
    cell: (event: PointerEvent): CellPosition | null => {
      const target = targetFromEvent(event);
      return target === null ? null : cellOfTarget(target);
    },
    activate: activatePointerDrag,
    drag: dragPointerDrag,
    drop: dropPointerDrag,
    leave: leavePointerDrag,
    abort: () => {
      // The browser took the pointer over (a scroll gesture, etc.):
      // abort the drag — no outcome, no suppression.
      setMarqueeRect(null);
      setMoveGhost(null);
      editorStore.getState().setSelectionRangeGestureActive(false);
    },
    idle: handleIdlePointerMove,
  });

  const handleClick = (event: MouseEvent): void => {
    if (layout === null) {
      return; // degraded layout — the canvas is an error line, inert.
    }
    // OWNER ITEM 2 (FR-12.8.3): ANY click re-shows the active-state
    // chrome — the hide is the resting state; a click acts. The
    // reveal runs BEFORE the suppression check (review round — the
    // ordering fix): a drag-follow click is suppressed as an OUTCOME
    // (no re-selection, no placement), but the click itself still
    // acts on the chrome — the reveal must not hide behind the
    // suppression early-return (the drag arm re-shows at its arm,
    // and the trailing suppressed click keeps the invariant in every
    // order; revealActiveChrome is idempotent).
    editorStore.getState().revealActiveChrome();
    // P5.1/P5.4: a click that FOLLOWS a finalized drag (marquee or
    // move) is suppressed — the drag already applied its outcome,
    // and the trailing click must not place a note or re-select.
    if (pointerDrag.consumeSuppressedClick()) {
      return;
    }
    // P5.12 fast path: a click on a rendered text line opens the
    // inline editor (the data-text-line id addresses the SECTION —
    // the raw text is edited whole). A direct glyph hit beats the
    // armed-chord flow (the data-note precedent: the glyph under the
    // cursor wins).
    const textLineId = (event.target as Element)
      ?.closest?.('[data-text-line]')
      ?.getAttribute('data-text-line');
    const textLineParts = textLineId ? parseTextLineId(textLineId) : null;
    if (textLineParts !== null) {
      editorStore.getState().beginTextEditAt(textLineParts.sectionIndex);
      setMenu(null);
      return;
    }
    // P3.3 armed-library flow (FR-12.3.1 click-to-insert): while a
    // library symbol is armed, ANY click inside a measure places the
    // chord at the clicked slot (chords live in the chord band — the
    // note under the cursor is irrelevant). Escape / re-click on the
    // library button disarms (the store owns the armed state).
    const armed = editorStore.getState().armedChordSymbol;
    if (armed !== null) {
      const armedTarget = targetFromEvent(event);
      if (armedTarget !== null && armedTarget.kind !== 'outside') {
        const timeSignature =
          layout.measureTimeSignatures[armedTarget.measureIndex];
        editorStore
          .getState()
          .insertChordAt(
            armedTarget.measureIndex,
            slotOffsetToChordPosition(armedTarget.slotOffset, timeSignature),
            armed,
          );
        setMenu(null);
        return;
      }
      // Outside any measure: cancel the arm (judgment call — a stray
      // click should not leave the canvas in insert mode).
      editorStore.getState().armChordSymbol(null);
      setMenu(null);
      return;
    }
    // The data-note fast path: clicks that land directly on a glyph
    // use the renderer's stable identifier (P1 review item 5).
    const glyphId = (event.target as Element)
      ?.closest?.('[data-note]')
      ?.getAttribute('data-note');
    const parsed = glyphId ? parseNoteId(glyphId) : null;
    if (parsed) {
      // P5.1: plain click selects, ctrl/cmd+click toggles,
      // shift+click extends from the anchor.
      applyNoteSelection(parsed, event);
      // P5.6: the cursor follows the clicked note (the shared
      // landing — the right-click path calls the same helper: the
      // owner's selection report rules BOTH buttons activate).
      landCursorOnNoteGlyph(parsed, event);
      setMenu(null);
      return;
    }
    const target = targetFromEvent(event);
    if (!target) {
      // OWNER SELECTION REPORT (item 2): a landing that names no
      // cell hides the active chrome (Esc's role) — it never
      // re-shows the stale square.
      editorStore.getState().hideActiveChrome();
      return;
    }
    if (target.kind === 'note') {
      applyNoteSelection(
        {
          measureIndex: target.measureIndex,
          noteIndex: target.noteIndex,
        },
        event,
      );
      // P5.6: the cursor follows the clicked note's cell.
      editorStore.getState().setEditCursor(cellOfTarget(target));
    } else if (target.kind === 'cell') {
      // OWNER ITEM 1 (FR-3.2.1): clicking a cell is TARGETING, not
      // creating — the cursor lands on the clicked cell (the
      // arrow-landing semantics: cursorToCell syncs the single-note
      // selection to the cell's note if present, else clears it).
      // The OLD placeNoteAt click path is GONE (owner: "the
      // likelihood of a zero fret number being the correct value is
      // very low so we'd be changing it as often as it'd be
      // right") — insertion is explicit via the measure menu's
      // insert rows. Modifiers keep their selection roles: ctrl+
      // click toggles / shift+click extends the note whose SPAN
      // covers the cell (the modifiers never change placement —
      // there IS no placement on a click anymore).
      const hasModifier = event.ctrlKey || event.metaKey || event.shiftKey;
      // A 'cell' target always carries a cell position (only
      // 'outside' does not) — the guard keeps the types honest
      // without a cast.
      const cell = cellOfTarget(target);
      if (hasModifier && target.coveringIndex !== null) {
        editorStore.getState().setEditCursor(cell);
        applyNoteSelection(
          {
            measureIndex: target.measureIndex,
            noteIndex: target.coveringIndex,
          },
          event,
        );
      } else if (cell !== null) {
        editorStore.getState().cursorToCell(cell);
      }
    } else {
      // OWNER SELECTION REPORT (item 2): an outside landing
      // (margins, between systems, anywhere a cell cannot live)
      // hides the active chrome like Escape — the stale square on
      // the last cell was the complaint. The deselect stays: the
      // spec's outside-measure click deselects (FR-12.8.3), and the
      // hide is the owner's new ruling on top of it.
      editorStore.getState().selectNote(null);
      editorStore.getState().hideActiveChrome();
    }
    setMenu(null);
  };

  const handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    if (layout === null) {
      return; // degraded layout — inert.
    }
    // The data-note fast path FIRST (mirrors handleClick): onset-placed
    // glyphs straddle the bar line (the number sits ON the tick), so a
    // geometric resolve at the glyph edge can land in the PREVIOUS
    // measure's last slot — the glyph the pointer is actually on wins.
    // The note-scope menu's chord-grid target: the clicked note's OWN
    // beat (owner rework — the note menu carries the Chord ▸ family
    // like the cell menu; a position-0 default would ignore WHERE the
    // owner clicked). The note's onset IS its slot; the conversion is
    // the cell path's own. Null/stale note → 0 (honest fallback — the
    // chord rows gate on hasChordAtPosition anyway).
    const chordPositionOfNote = (note: {
      readonly measureIndex: number;
      readonly noteIndex: number;
    }): number => {
      // The CLICKED note's own beat — read BY POSITION, not through
      // the primary selection: a right-click on a GROUP MEMBER keeps
      // the group (selectNoteUnlessSelected below — the owner's
      // group-menu ruling), so the primary selection is the set's
      // HEAD, which is not necessarily the clicked note.
      const measure = track.measures[note.measureIndex];
      const clicked =
        measure === undefined
          ? undefined
          : firstVoiceNotes(measure)[note.noteIndex];
      return clicked?.onset !== undefined
        ? slotOffsetToChordPosition(
            clicked.onset,
            layout.measureTimeSignatures[note.measureIndex],
          )
        : 0;
    };
    /** OWNER group-menu ruling (selection-gesture lane): a right-
     *  click on a note that is ALREADY selected KEEPS the whole
     *  selection — the menu is then the GROUP's menu ("Note — N
     *  selected", "Cut N notes" — the owner: "right-clicking any of
     *  the selected notes should give a context menu for the note
     *  group"). A right-click on an UNSELECTED note selects it alone
     *  (the TablEdit-style posture, unchanged). */
    const selectNoteUnlessSelected = (note: {
      readonly measureIndex: number;
      readonly noteIndex: number;
    }): void => {
      const store = editorStore.getState();
      const key = noteKey(track.id, note.measureIndex, note.noteIndex);
      if (!store.selectionKeys.some((existing) => sameNoteKey(existing, key))) {
        store.selectNote(note);
      }
    };
    const glyphId = (event.target as Element)
      ?.closest?.('[data-note]')
      ?.getAttribute('data-note');
    const parsed = glyphId ? parseNoteId(glyphId) : null;
    if (parsed) {
      selectNoteUnlessSelected(parsed);
      // OWNER SELECTION REPORT (item 1): a right click ACTIVATES the
      // cell it targets like a left one — the cursor lands on the
      // clicked glyph's cell (the shared landing) and the chrome
      // shows (activation is visible by definition).
      landCursorOnNoteGlyph(parsed, event);
      editorStore.getState().revealActiveChrome();
      setMenu({
        x: event.clientX,
        y: event.clientY,
        scope: 'note',
        measureIndex: parsed.measureIndex,
        chordPosition: chordPositionOfNote(parsed),
      });
      return;
    }
    const target = targetFromEvent(event);
    if (!target) {
      editorStore.getState().hideActiveChrome();
      return;
    }
    if (target.kind === 'note') {
      // TablEdit-style: right-click also selects the note — unless
      // it is ALREADY selected (the group-menu ruling: the right-
      // click then keeps the group and the menu is the group's).
      selectNoteUnlessSelected(target);
      // Item 1: the cursor follows the right-clicked note's cell,
      // like the left path's geometric resolve.
      editorStore.getState().setEditCursor(cellOfTarget(target));
      editorStore.getState().revealActiveChrome();
      setMenu({
        x: event.clientX,
        y: event.clientY,
        scope: 'note',
        measureIndex: target.measureIndex,
        chordPosition: chordPositionOfNote(target),
      });
    } else if (target.kind === 'cell') {
      // Item 1: a right click on a cell ACTIVATES it — the cursor
      // lands on the clicked cell and the chrome shows. Selection is
      // UNTOUCHED (the group-menu ruling owns it; a right click is a
      // menu gesture, not a selection act).
      const cell = cellOfTarget(target);
      if (cell !== null) {
        editorStore.getState().setEditCursor(cell);
      }
      editorStore.getState().revealActiveChrome();
      const timeSignature = layout.measureTimeSignatures[target.measureIndex];
      setMenu({
        x: event.clientX,
        y: event.clientY,
        scope: 'measure',
        measureIndex: target.measureIndex,
        chordPosition: slotOffsetToChordPosition(
          target.slotOffset,
          timeSignature,
        ),
        slotOffset: target.slotOffset,
        stringIndex: target.stringIndex,
      });
    } else {
      // Item 2: an outside landing hides the chrome (Esc's role).
      editorStore.getState().hideActiveChrome();
      setMenu(null);
    }
  };

  const handleAction = (action: ContextMenuAction): void => {
    // The menu only renders over a healthy layout (the render gate),
    // but the guard keeps the chord rows' geometry reads type-honest.
    if (layout === null) {
      return;
    }
    const store = editorStore.getState();
    // P3.2 technique rows (FR-4.x vocabulary): resolve the action to
    // the effect it applies (null = remove) before the legacy switch.
    // Parent rows ('technique', 'technique-bend', …) resolve to
    // undefined and fall through — they navigate submenus, never
    // dispatch.
    const technique = techniqueEffectForAction(action);
    if (technique !== undefined) {
      store.setSelectedNoteTechnique(technique);
      setMenu(null);
      return;
    }
    // The fret flyout rows ("Set fret ▸" note scope / "Insert note
    // ▸" cell scope — named by scope after the owner rework; the
    // action ids are stable across the rename): clicking a number
    // sets the selected note's fret in the note menu, or PLACES one
    // at the clicked cell in the cell menu (owner review: no
    // keyboard typing needed).
    if (action.startsWith('set-fret-')) {
      const fret = Number(action.slice('set-fret-'.length));
      if (Number.isInteger(fret) && fret >= 0) {
        if (
          menu !== null &&
          menu.scope === 'measure' &&
          menu.slotOffset !== undefined &&
          menu.stringIndex !== undefined
        ) {
          // No note at the cell: PLACE one there with the clicked fret
          // (owner review: the flyout works at any valid spot).
          store.placeNoteAt(
            menu.measureIndex,
            menu.stringIndex,
            menu.slotOffset,
            fret,
          );
        } else {
          store.setSelectedNoteFret(fret);
        }
      }
      setMenu(null);
      return;
    }
    // P5.11 repeat count rows (06 §P5.11 — the Repeat ▸ family's
    // flattened count rows; the old count flyout retired, 1-level
    // cap): `repeat-count-<n>` sets the END marker's pass count at
    // the right-clicked measure (the count rides the closing bar
    // line — the model's contract).
    const repeatCount = repeatCountForAction(action);
    if (repeatCount !== null) {
      if (menu !== null) {
        store.setRepeatCountAt(menu.measureIndex, repeatCount);
      }
      setMenu(null);
      return;
    }
    switch (action) {
      case 'insert-fret':
        // Parent row — the flyout navigates; never dispatched.
        break;
      case 'insert-rest':
        // P5.9 (06 §P5.9): the measure menu places an explicit rest at
        // the RIGHT-CLICKED cell (the placement posture: gap-fill).
        if (menu && menu.slotOffset !== undefined) {
          store.insertRestAt(menu.measureIndex, menu.slotOffset);
        }
        break;
      case 'tie-insert':
        // P5.9: tie the selected note forward (selection-based; the
        // row's gate keeps the command's RangeError unreachable).
        store.tieSelectedNote();
        break;
      case 'tie-remove':
        store.untieSelectedNote();
        break;
      case 'cut':
        store.cutSelection();
        break;
      case 'copy':
        store.copySelection();
        break;
      case 'paste':
        // ONE "Paste" row in BOTH menus (owner rework: "we don't need
        // two paste button with different descriptions, one simple
        // 'Paste' is good enough"): the menu's SCOPE decides the
        // target — the note menu pastes BEFORE the selected note,
        // the cell menu APPENDS to the right-clicked measure (the
        // old 'paste-into-measure' row retired with the rename).
        if (menu !== null && menu.scope === 'measure') {
          store.pasteIntoMeasureEnd(menu.measureIndex);
        } else {
          store.pasteAtSelection();
        }
        break;
      case 'delete-note':
        store.deleteSelectedNote();
        break;
      case 'insert-measure-before':
        // Measure-scope menu: insert relative to the RIGHT-CLICKED
        // measure (the menu carries the position; no selection needed).
        if (menu) {
          store.insertMeasureAt(menu.measureIndex);
        }
        break;
      case 'insert-measure-after':
        if (menu) {
          store.insertMeasureAt(menu.measureIndex + 1);
        }
        break;
      case 'delete-measure':
        if (menu) {
          store.deleteMeasureAt(menu.measureIndex);
        }
        break;
      // P5.11 (06 §P5.11) repeat rows: measure scope — the marker
      // anchors at the right-clicked measure.
      case 'repeat-insert-start':
        if (menu) {
          store.insertRepeatStartAt(menu.measureIndex);
        }
        break;
      case 'repeat-insert-end':
        if (menu) {
          store.insertRepeatEndAt(menu.measureIndex);
        }
        break;
      case 'repeat-remove':
        if (menu) {
          store.removeRepeatAt(menu.measureIndex);
        }
        break;
      // P5.12 (06 §P5.12) text rows: measure scope — the section
      // anchors at the right-clicked measure. Insert opens the inline
      // editor immediately; edit/remove target the FIRST
      // measure-anchored line (the §18e first-wins precedent; the
      // unpositioned carry lines are click-only — recorded §21).
      case 'text-insert':
        if (menu) {
          store.insertTextLineAt(menu.measureIndex);
        }
        break;
      case 'text-edit': {
        if (menu) {
          const index = firstTextSectionIndexAtMeasure(
            store,
            menu.measureIndex,
          );
          if (index !== null) {
            store.beginTextEditAt(index);
          }
        }
        break;
      }
      case 'text-remove': {
        if (menu) {
          const index = firstTextSectionIndexAtMeasure(
            store,
            menu.measureIndex,
          );
          if (index !== null) {
            store.removeTextSectionAt(index);
          }
        }
        break;
      }
      // P3.3 chord rows (FR-11.1): the menu carries the right-clicked
      // position; the dialog confirms the symbol before the store run.
      case 'chord-insert':
        if (menu) {
          setChordDialog({
            mode: 'insert',
            measureIndex: menu.measureIndex,
            position: menu.chordPosition,
            positionsPerMeasure: chordGridPositionsPerMeasure(
              layout.measureTimeSignatures[menu.measureIndex],
            ),
            initialSymbol: '',
          });
        }
        break;
      case 'chord-edit':
        if (menu) {
          const existing = chordAtFor(
            store,
            track.id,
            menu.measureIndex,
            menu.chordPosition,
          );
          if (existing !== null) {
            setChordDialog({
              mode: 'edit',
              measureIndex: menu.measureIndex,
              position: menu.chordPosition,
              positionsPerMeasure: chordGridPositionsPerMeasure(
                layout.measureTimeSignatures[menu.measureIndex],
              ),
              initialSymbol: existing.symbol,
            });
          }
        }
        break;
      case 'chord-remove':
        if (menu) {
          store.removeChordAt(menu.measureIndex, menu.chordPosition);
        }
        break;
      // P3.4 song-structure rows (FR-3.1.2): the dialog confirms the
      // value before the store run; the remove row acts directly
      // (the store guards the immutable opening signature).
      case 'ts-change':
        if (menu) {
          setStructureDialog({ kind: 'ts', measureIndex: menu.measureIndex });
        }
        break;
      case 'ts-change-remove':
        if (menu) {
          store.removeTimeSignatureChangeAt(menu.measureIndex);
        }
        break;
      case 'key-change':
        if (menu) {
          setStructureDialog({ kind: 'key', measureIndex: menu.measureIndex });
        }
        break;
      case 'key-change-remove':
        // The Signature ▸ family's key-remove row — the store action
        // the key dialog's "No key signature" option already rides
        // (the family states it flat, per the owner-rework design).
        if (menu) {
          store.removeKeySignatureAt(menu.measureIndex);
        }
        break;
      case 'technique':
        // Parent row — the submenu stack navigates; never dispatched.
        break;
      default: {
        const base = DURATION_ACTION_BASES[action];
        if (base !== undefined) {
          const current = selectedNoteOf(store)?.duration;
          store.setSelectedNoteDuration({
            base,
            dots: current?.dots ?? 0,
            triplet: current?.triplet ?? false,
          });
        } else if (action === 'duration-dot') {
          const current = selectedNoteOf(store)?.duration;
          store.setSelectedNoteDuration({
            base: current?.base ?? 'quarter',
            dots: current?.dots === 1 ? 0 : 1,
            triplet: current?.triplet ?? false,
          });
        } else if (action === 'duration-triplet') {
          const current = selectedNoteOf(store)?.duration;
          store.setSelectedNoteDuration({
            base: current?.base ?? 'quarter',
            dots: current?.dots ?? 0,
            triplet: !(current?.triplet ?? false),
          });
        }
        break;
      }
    }
    setMenu(null);
  };

  const state = editorStore.getState();
  const menuItems =
    menu?.scope === 'note'
      ? buildNoteMenuItems({
          selection: state.selection,
          selectedNote: selectedNoteOf(state),
          // OWNER group-menu ruling: the selection SIZE drives the
          // group labels ("Note — N selected", "Cut N notes" — N=1
          // keeps the plain labels).
          // Review round 2a23cb6 nit: selectionKeys is NOT
          // validated against the document here — a stale key would
          // count in the header while cut/copy/delete honestly skip
          // it (pre-existing store semantics, cosmetic impact).
          selectedCount: state.selectionKeys.length,
          hasClipboard: clipboard !== null,
          measureCount: track.measures.length,
          canPasteIntoSelection: canPasteIntoSelectionFor(state),
          canSetDurationTo: (duration) =>
            canSetSelectedNoteDurationFor(state, duration),
          tieForwardAvailable: canTieSelectedNoteForwardFor(state),
          // The SHARED measure block (owner rework — symmetry: the
          // note menu carries the SAME families as the cell menu).
          // The inputs anchor at the clicked note's measure; the
          // chord target is the note's own beat (the menu state's
          // chordPosition — derived at the right-click).
          measureIndex: menu.measureIndex,
          hasChordAtPosition:
            chordAtFor(
              state,
              track.id,
              menu.measureIndex,
              menu.chordPosition,
            ) !== null,
          hasTimeSignatureChangeAtMeasure:
            timeSignatureChangeAt(state, menu.measureIndex) !== null,
          hasKeySignatureChangeAtMeasure:
            keySignatureEventAt(state, menu.measureIndex) !== null,
          repeatMarker:
            repeatMarkerOfAnyKindAt(
              state.document.repeats,
              menu.measureIndex,
            ) ?? null,
          textSectionIndexAtMeasure: firstTextSectionIndexAtMeasure(
            state,
            menu.measureIndex,
          ),
        })
      : menu?.scope === 'measure'
        ? buildMeasureMenuItems({
            measureIndex: menu.measureIndex,
            measureCount: track.measures.length,
            hasClipboard: clipboard !== null,
            canPasteIntoMeasure: canPasteIntoMeasureFor(
              state,
              menu.measureIndex,
            ),
            chordPosition: menu.chordPosition,
            hasChordAtPosition:
              chordAtFor(
                state,
                track.id,
                menu.measureIndex,
                menu.chordPosition,
              ) !== null,
            hasTimeSignatureChangeAtMeasure:
              timeSignatureChangeAt(state, menu.measureIndex) !== null,
            hasKeySignatureChangeAtMeasure:
              keySignatureEventAt(state, menu.measureIndex) !== null,
            // OWNER REPORT fix (the dense-song census): the "Insert
            // rest" row's gate — the SAME planner the store action
            // runs (restInsertBlockFor), so the row enables over a
            // free OR a truncatable covered cell and never over a
            // refusal. slotOffset is always set for a measure-scope
            // menu (the cell target); -1 is the out-of-grid
            // TypeScript guard the planner refuses honestly.
            restInsertBlocked: restInsertBlockFor(
              state,
              menu.measureIndex,
              menu.slotOffset ?? -1,
            ),
            repeatMarker:
              repeatMarkerOfAnyKindAt(
                state.document.repeats,
                menu.measureIndex,
              ) ?? null,
            // P5.12: the first measure-anchored text line at the
            // clicked measure (the edit/remove rows' target — the
            // §18e first-wins precedent).
            textSectionIndexAtMeasure: firstTextSectionIndexAtMeasure(
              state,
              menu.measureIndex,
            ),
          })
        : [];

  const selectedNoteId =
    // OWNER ITEM 2 (FR-12.8.3): the active-state chrome's hide
    // state withholds the renderer's selected note id — the primary
    // highlight box disappears with the overlay's ("the active
    // state's visible obviousness"). APP-LEVEL decision: the render
    // lane stays untouched (it paints what it is told); the
    // selection/cursor STATE in the store is untouched — re-showing
    // restores both surfaces from the same state.
    activeChromeHidden || selection === null
      ? null
      : `m${selection.measureIndex}n${selection.noteIndex}`;

  // OWNER ITEM 2: the chrome pieces the hide gates — the selection
  // highlight boxes + the edit-cursor marker. The marquee rect and
  // the drag ghost are GESTURE FEEDBACK, never hidden chrome (and a
  // live gesture re-shows at its arm anyway — the hide cannot be
  // true mid-gesture: the gesture gate + the arm's reveal own that).
  const chromeShown = !activeChromeHidden;

  // P3.4 (FR-5.1 "mute = visual only in P3"): a muted (or off-solo,
  // with a solo set active) VISIBLE track dims its score — the
  // mockup's `.mutedtrack` treatment adapted to the FR-12.3.4
  // single-track view. Audio semantics arrive with P4 playback.
  const visibleTrackMuted = useEditorStore((s) =>
    s.mutedTrackIds.has(track.id),
  );
  const visibleTrackOffSolo = useEditorStore(
    (s) => s.soloTrackIds.size > 0 && !s.soloTrackIds.has(track.id),
  );

  // The structure dialog's ts pre-fill target (computed once — the
  // measure's effective signature comes from the song-wide events,
  // 03's authoritative-source rule). The index guard mirrors the
  // stale-dialog effect above (belt-and-braces in the same frame).
  let structureDialogTarget: TimeSignatureDialogTarget | null = null;
  if (
    structureDialog !== null &&
    structureDialog.kind === 'ts' &&
    structureDialog.measureIndex < track.measures.length
  ) {
    const effective = resolveMeasureTimeSignatures(
      document.timeSignatures,
      track.measures.length,
    )[structureDialog.measureIndex];
    structureDialogTarget = {
      measureIndex: structureDialog.measureIndex,
      initialNumerator: effective.numerator,
      initialDenominator: effective.denominator,
    };
  }

  return (
    <div
      class={`canvas-scroll${
        visibleTrackMuted || visibleTrackOffSolo ? ' score-dimmed' : ''
      }`}
      data-zone="canvas"
      data-track-muted={visibleTrackMuted ? 'true' : undefined}
      ref={wrapRef}
      onClick={handleClick}
      onContextMenu={handleContextMenu}
      onPointerDown={pointerDrag.onPointerDown}
      onPointerMove={pointerDrag.onPointerMove}
      onPointerUp={pointerDrag.onPointerUp}
      onPointerCancel={pointerDrag.onPointerCancel}
      onPointerLeave={(event: PointerEvent) => {
        // The hover chrome always stands down on leave; the drag
        // machine finalizes when a live drag exists.
        setHoverCell(null);
        setCursorLineX(null);
        pointerDrag.onPointerLeave(event);
      }}
    >
      {layoutResult.status === 'failed' && (
        <p
          class="canvas-layout-error"
          role="alert"
          data-testid="canvas-layout-error"
        >
          {layoutResult.message}
        </p>
      )}
      {layout !== null && zoomedSize !== null && (
        // STICKY RULER (owner review): the page scrolls vertically as
        // measures accumulate; the ruler must stay pinned to the top
        // of the canvas viewport. Height-0 sticky box with visible
        // overflow: no layout displacement, ticks ride the viewport
        // top while the score scrolls beneath.
        <div class="sticky-ruler" aria-hidden="true">
          {/* Fixed-height contained bar: the tick comb never scales
              with zoom (chrome, not score), its columns do. */}
          <svg
            width={zoomedSize.width}
            height={STICKY_RULER_BOX_H_PX}
            viewBox={`0 0 ${layout.width} ${STICKY_RULER_BOX_H_PX}`}
          >
            {layout.systems[0].rulerTicks.map((tick, i) => (
              <line
                key={i}
                x1={tick.x}
                y1={STICKY_RULER_TICK_Y_PX}
                x2={tick.x}
                y2={STICKY_RULER_TICK_Y_PX + RULER_TICK_LENGTH_PX[tick.level]}
                stroke={palette.ruler}
                strokeWidth={
                  tick.level === 'beat'
                    ? 2
                    : tick.level === 'subdivision'
                      ? 1.4
                      : 1
                }
              />
            ))}
          </svg>
        </div>
      )}
      {layout !== null && (
        <TabScore
          layout={layout}
          cursorLineX={cursorLineX}
          tuning={track.instrument.tuning}
          zoom={zoom}
          hoverCell={hoverCell}
          palette={paletteForTheme(theme)}
          label={`${track.name} tab`}
          interactive
          selectedNoteId={selectedNoteId}
          keySignatureEvents={document.keySignatures}
          capoFret={track.instrument.capo ?? null}
        />
      )}
      {layout !== null &&
        zoomedSize !== null &&
        overlayOrigin !== null &&
        ((chromeShown && selectionKeys.length > 1) ||
          marqueeRect !== null ||
          moveGhost !== null ||
          (chromeShown && editCursor !== null)) && (
          // P5.1 selection overlay: the marquee rect + the highlights
          // of the selected notes BEYOND the primary ride ONE svg over
          // the score (the render lane owns glyph painting — the
          // overlay mirrors NoteGlyph's highlight box). The primary
          // note keeps its renderer-drawn data-selected highlight;
          // the overlay paints the rest. pointer-events stay off (the
          // overlay never intercepts a click) and it sits under the
          // playhead line + sticky ruler lids (z-index in app.css).
          // OWNER ITEM 2 (FR-12.8.3): the chrome pieces (the overlay
          // highlights + the cursor marker) are gated on the hide
          // state; the gesture feedback (marquee rect, move ghost)
          // is not — it is never "the active state's obviousness".
          // The rect likewise rides EVERY marquee arming — the
          // empty-cell drag, the selection-gesture lane's shift+glyph
          // drag AND the from-anywhere landings (covered cells, the
          // outside band, the margins): the paint keys off the live
          // marqueeRect state, never off what armed the gesture
          // (verified: no arming-mode gate, no staff-band clip — the
          // overlay svg spans the WHOLE layout, so the rect paints
          // from the arming point anywhere on the canvas).
          <svg
            class="selection-overlay"
            data-testid="selection-overlay"
            aria-hidden="true"
            width={zoomedSize.width}
            height={zoomedSize.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            style={{
              left: `${overlayOrigin.x}px`,
              top: `${overlayOrigin.y}px`,
            }}
          >
            {chromeShown &&
              selectionKeys.slice(1).map((key) => {
                const rect = overlayGlyphRect(key, layout);
                return rect === null ? null : (
                  <rect
                    key={`overlay-${key.measureIndex}-${key.noteIndex}`}
                    data-overlay-note={`m${key.measureIndex}n${key.noteIndex}`}
                    x={rect.x}
                    y={rect.y}
                    width={rect.width}
                    height={rect.height}
                    rx={OVERLAY_CORNER_RADIUS_PX}
                    fill={palette.selection}
                    opacity={0.4}
                  />
                );
              })}
            {moveGhost !== null &&
              moveGhost.map((ghost, index) => {
                const rect = ghostRectFor(layout, ghost);
                return rect === null ? null : (
                  <rect
                    key={`ghost-${index}-${ghost.key.measureIndex}-${ghost.key.noteIndex}`}
                    data-testid="move-ghost"
                    data-move-ghost={`m${ghost.key.measureIndex}n${ghost.key.noteIndex}`}
                    x={rect.x}
                    y={rect.y}
                    width={rect.width}
                    height={rect.height}
                    rx={OVERLAY_CORNER_RADIUS_PX}
                    fill={palette.selection}
                    fillOpacity={0.55}
                    stroke={palette.selection}
                    strokeOpacity={0.8}
                    strokeWidth={1}
                  />
                );
              })}
            {chromeShown &&
              editCursor !== null &&
              (() => {
                // P5.6: the edit-cursor marker — the cell-family box
                // at the cursor's cell (the hover-box geometry; the
                // cursor may sit on an EMPTY cell, so it renders
                // independently of the selection). OWNER ITEM 2:
                // the hide gates the marker (the cursor STATE stands
                // — re-showing paints it back from the same cell).
                const rect = editCursorRectFor(layout, editCursor);
                return rect === null ? null : (
                  <rect
                    data-testid="edit-cursor"
                    x={rect.x}
                    y={rect.y}
                    width={rect.width}
                    height={rect.height}
                    fill="none"
                    stroke={palette.accent}
                    strokeOpacity={0.9}
                    strokeWidth={1.5}
                  />
                );
              })()}
            {marqueeRect !== null && (
              <rect
                class="marquee-rect"
                data-testid="marquee-rect"
                x={marqueeRect.x}
                y={marqueeRect.y}
                width={marqueeRect.width}
                height={marqueeRect.height}
                fill={palette.selection}
                fillOpacity={0.14}
                stroke={palette.selection}
                strokeOpacity={0.6}
                strokeWidth={1}
              />
            )}
          </svg>
        )}
      {isPlaying && layout !== null && (
        <PlayheadOverlay
          layout={layout}
          timings={playheadTimings}
          zoom={zoom}
          containerRef={wrapRef}
          getPlayheadSec={controllerPlayheadSec}
        />
      )}
      {layout !== null && menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems}
          onAction={handleAction}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {editingTextIndex !== null &&
      textEditorAnchor !== null &&
      document.texts?.[editingTextIndex] !== undefined ? (
        // P5.12: the inline text editor overlay (the store owns the
        // session; the component owns the draft + the key contract).
        // The key remounts per session (the draft starts from the
        // store's raw text every time).
        <TextLineEditor
          key={editingTextIndex}
          initialText={document.texts[editingTextIndex].text}
          leftPx={textEditorAnchor.leftPx}
          topPx={textEditorAnchor.topPx}
          widthPx={textEditorAnchor.widthPx}
          rows={document.texts[editingTextIndex].text.split('\n').length}
          onCommit={(text) =>
            editorStore.getState().commitTextEdit(editingTextIndex, text)
          }
          onCancel={() => editorStore.getState().cancelTextEdit()}
        />
      ) : null}
      {chordDialog ? (
        <ChordDialog
          target={chordDialog}
          onSubmit={(symbol) => {
            const store = editorStore.getState();
            if (chordDialog.mode === 'insert') {
              store.insertChordAt(
                chordDialog.measureIndex,
                chordDialog.position,
                symbol,
              );
            } else {
              store.updateChordAt(
                chordDialog.measureIndex,
                chordDialog.position,
                symbol,
              );
            }
            setChordDialog(null);
            setMenu(null);
          }}
          onCancel={() => {
            setChordDialog(null);
            setMenu(null);
          }}
        />
      ) : null}
      {structureDialog !== null &&
      structureDialog.measureIndex < track.measures.length ? (
        structureDialog.kind === 'ts' && structureDialogTarget !== null ? (
          <TimeSignatureDialog
            target={structureDialogTarget}
            onSubmit={(numerator, denominator) => {
              // The store refuses changes whose notes do not fit the
              // new grid (owner bug report: the old unguarded apply
              // threw inside layout and degraded the whole render);
              // the dialog stays open and explains itself.
              const applied = editorStore
                .getState()
                .setTimeSignatureAt(
                  structureDialog.measureIndex,
                  numerator,
                  denominator,
                );
              if (applied) {
                setStructureDialog(null);
                setMenu(null);
              }
              return applied;
            }}
            onCancel={() => {
              setStructureDialog(null);
              setMenu(null);
            }}
          />
        ) : structureDialog.kind === 'key' ? (
          <KeySignatureDialog
            target={{
              measureIndex: structureDialog.measureIndex,
              initialKey: effectiveKeyAt(
                editorStore.getState(),
                structureDialog.measureIndex,
              ),
              // P3.4 review: the removal path needs an anchored event
              // (the dialog disables "No key signature" without one).
              hasAnchoredKeyEvent:
                keySignatureEventAt(
                  editorStore.getState(),
                  structureDialog.measureIndex,
                ) !== null,
            }}
            onSubmit={(key) => {
              const store = editorStore.getState();
              if (key === null) {
                store.removeKeySignatureAt(structureDialog.measureIndex);
              } else {
                store.setKeySignatureAt(structureDialog.measureIndex, key);
              }
              setStructureDialog(null);
              setMenu(null);
            }}
            onCancel={() => {
              setStructureDialog(null);
              setMenu(null);
            }}
          />
        ) : null
      ) : null}
    </div>
  );
}
