/**
 * Context-menu item construction (P1.6; FR-3.2.1 menu contents,
 * FR-12.8.2 scope-labeled rows — owner rework: family submenus).
 *
 * Pure builders: they turn editor state into the menu's item list;
 * the canvas maps `action` ids to store calls. Keeping construction
 * headless-testable means the enable/disable logic (the fiddly part)
 * is unit-tested without a DOM.
 *
 * MENU ARCHITECTURE (owner rework — specs/05 FR-12.8.2 amendment):
 *  - FAMILY SUBMENUS: the measure-level rows group into ONE row per
 *    family (Repeat ▸ / Text ▸ / Chord ▸ / Measure ▸ / Signature ▸)
 *    instead of spreading insert/edit/delete at the root three times
 *    and insert-before/after/delete twice (the owner's cleanup
 *    report: "there is insert, edit, and delete a couple of times
 *    and an insert before/after/delete pattern a couple of times").
 *  - 1-LEVEL CAP — owner ruling (verbatim): "I'm okay with nesting 1
 *    level deep is fine. If we're going more than 1 level we need to
 *    confirm." The old Technique ▸ → Bend ▸ / Release ▸ → magnitudes
 *    nesting FLATTENS into Technique ▸ (prefixed "Bend 1/4"-style
 *    rows, separator-grouped: bend magnitudes, release magnitudes,
 *    simple technique rows), and the repeat-count flyout flattens
 *    into the Repeat ▸ rows. A unit pin machine-enforces the cap.
 *  - SYMMETRY: the measure-level block (the families + Paste) is ONE
 *    builder ({@link measureBlockRows}) used by BOTH menus — the
 *    owner's "if you click on an actual note you can't add things
 *    like repeat/text/whatever" report: the note menu now carries the
 *    same measure families as the cell menu. The scope delta stays:
 *    the note scope adds the note ops (Set fret ▸, Cut/Copy, Delete
 *    note, Duration ▸, Technique ▸, tie rows); the cell scope adds
 *    Insert note ▸ + Insert rest. A unit pin holds both menus'
 *    measure-block label sequences IDENTICAL.
 *  - ONE "Paste" row in both menus — owner ruling (verbatim): "we
 *    don't need two paste button with different descriptions, one
 *    simple 'Paste' is good enough". The scope decides the target
 *    (note: before the selected note; cell: append to the
 *    right-clicked measure) and the disabledTitle states it.
 *  - GROUP MENU (selection-gesture lane — owner report: "right-
 *    clicking any of the selected notes should give a context menu
 *    for the note group (thinking specifically things like
 *    copy/cut)"): with N > 1 selected, the note menu's header reads
 *    "Note — N selected" and the clipboard/delete rows carry counts
 *    ("Cut N notes", "Copy N notes", "Delete N notes"); N = 1 keeps
 *    the plain labels. The Paste row is unchanged. Duration ▸ is
 *    group-aware at the store (verified + pinned); Technique ▸ is
 *    single-note-only and GATES with a condition title (the recorded
 *    decision — TECHNIQUE_GROUP_CONDITION).
 *  - "Insert note at cursor…" RETIRED (owner report: "Do we need a
 *    'Insert note at cursor...' in the context menu if the cursor is
 *    going to move to where we click? that seems unnecessary and
 *    uninituitive") — the click moves the cursor, and the cell-scope
 *    fret flyout ALREADY places at the clicked cell. The fret flyout
 *    is named BY SCOPE: cell scope "Insert note ▸", note scope
 *    "Set fret ▸" (the action ids — insert-fret / set-fret-<n> — are
 *    stable across the rename; the canvas dispatch rides them).
 *
 * FR-12.8.2 conventions honoured here:
 *  - rows are scope-labeled (a "Note" / "Measure" header row plus
 *    explicit "note"/"measure" wording in the labels);
 *  - the Delete-note row carries the shortcut (Del);
 *  - every gated row states its condition: a disabled row carries
 *    the refusal title — the condition wording survives the rework
 *    on every gated row.
 *
 * Judgment calls (05 does not pin these):
 *  - Duration submenu: whole…16th (FR-3.2.2), plus dot/triplet
 *    toggles. Bases that would overflow the measure are disabled
 *    with a condition title rather than silently refused.
 *  - The repeat-count rows keep the pinned 1x–4x vocabulary (05
 *    FR-12.7.4 / 06 §P5.11: "Menu vocabulary 1x–4x"; 1x = the
 *    barlines are notation only, the section plays once) — the
 *    rework design's flattening enumeration ("2x / 3x / 4x") reads
 *    as shorthand for the count rows; dropping 1x would contradict
 *    the spec-pinned vocabulary.
 *  - The bend magnitudes keep the §11 notation labels ('1/4', '1/2',
 *    '3/4', '1' — BEND_MAGNITUDE_VOCABULARY, the same notation the
 *    canvas glyph prints) — "Bend ¼"-style means the family-prefix,
 *    not a glyph-notation change.
 */

import type { NoteDuration, NoteEffect } from '../../core/model/duration';
import { BEND_MAGNITUDE_VOCABULARY } from '../../core/model/duration';
import { isRest } from '../../core/model/notes';
import {
  REPEAT_COUNT_MENU_VOCABULARY,
  repeatCountOf,
} from '../../core/model/repeats';
import type { Note, RepeatMarker } from '../../core/model/types';
import type { NoteSelection, RestInsertRefusal } from '../state/editorStore';

export type ContextMenuScope = 'note' | 'measure';

/** Magnitude suffixes of the technique actions: the §11 vocabulary
 *  values (0.25/0.5/0.75/1) or 'none' (direction-only). */
type BendMagnitudeSuffix = '0.25' | '0.5' | '0.75' | '1' | 'none';

export type ContextMenuAction =
  | 'insert-fret'
  /** The fret flyout rows (named by scope — "Set fret ▸" note scope /
   *  "Insert note ▸" cell scope): `set-fret-<n>` SETS the selected
   *  note's fret in the note menu; the canvas routes the SAME rows
   *  in the cell menu to placeNoteAt at the clicked cell (the action
   *  ids are stable across the owner-rework rename). */
  | `set-fret-${number}`
  | 'cut'
  | 'copy'
  /** ONE "Paste" row in BOTH menus (owner ruling): the menu's scope
   *  decides the target — the note menu pastes before the selected
   *  note, the cell menu appends to the right-clicked measure (the
   *  canvas dispatch branches on the menu scope; the old
   *  'paste-into-measure' row retired with it). */
  | 'paste'
  | 'delete-note'
  | 'insert-measure-before'
  | 'insert-measure-after'
  | 'delete-measure'
  /** P3.3 chord rows (FR-11.1 entry; the Chord ▸ family — measure
   *  scope, the position is the right-clicked slot or, in the note
   *  menu, the clicked note's own beat). */
  | 'chord-insert'
  | 'chord-edit'
  | 'chord-remove'
  /** P3.4 song-structure rows (FR-3.1.2 mid-song changes; the
   *  Signature ▸ family — measure scope, the event anchors at the
   *  right-clicked measure). The key-remove row rides the store's
   *  EXISTING removeKeySignatureAt (the key dialog's "No key
   *  signature" option was the only wired surface before the rework —
   *  the Signature family states it flat, per the design). */
  | 'ts-change'
  | 'ts-change-remove'
  | 'key-change'
  | 'key-change-remove'
  | 'duration-whole'
  | 'duration-half'
  | 'duration-quarter'
  | 'duration-eighth'
  | 'duration-sixteenth'
  | 'duration-dot'
  | 'duration-triplet'
  /** The Technique ▸ parent row (navigates the submenu; never
   *  dispatches an effect). */
  | 'technique'
  | `technique-bend-${BendMagnitudeSuffix}`
  | `technique-release-${BendMagnitudeSuffix}`
  | 'technique-slide'
  | 'technique-hammer-on'
  | 'technique-pull-off'
  | 'technique-tremolo-bar'
  | 'technique-vibrato'
  | 'technique-natural-harmonic'
  | 'technique-artificial-harmonic'
  | 'technique-palm-mute'
  /** P5.9 (06 §P5.9) vocabulary rows. */
  | 'technique-ghost-note'
  | 'technique-dead-note'
  | 'technique-let-ring'
  | 'technique-slap'
  | 'technique-tap'
  | 'technique-tremolo'
  | 'technique-staccato'
  | 'technique-remove'
  /** P5.9 tie entry (ties are a model construct — Note.tie — NOT an
   *  effect; the rows live beside the technique submenu). */
  | 'tie-insert'
  | 'tie-remove'
  /** P5.9 explicit rest (cell scope — placed at the clicked cell). */
  | 'insert-rest'
  /** P5.11 (06 §P5.11) repeat rows (the Repeat ▸ family — measure
   *  scope, anchored at the right-clicked measure): start/end
   *  insertion, removal, and the count rows `repeat-count-<n>` (the
   *  vocabulary in REPEAT_COUNT_MENU_VOCABULARY — the old count
   *  FLYOUT flattened into these rows, 1-level cap). */
  | 'repeat-insert-start'
  | 'repeat-insert-end'
  | 'repeat-remove'
  | `repeat-count-${number}`
  /** P5.12 (06 §P5.12) text rows (the Text ▸ family — measure scope,
   *  the section anchors at the right-clicked measure): insert
   *  (opens the inline editor), edit/remove (gated on a
   *  measure-ANCHORED line being here — the §18e first-wins
   *  precedent; the unpositioned carry lines are click-only,
   *  recorded §21). */
  | 'text-insert'
  | 'text-edit'
  | 'text-remove';

export interface ContextMenuItem {
  readonly kind: 'header' | 'separator' | 'item';
  readonly label?: string;
  readonly scope?: ContextMenuScope;
  readonly action?: ContextMenuAction;
  /** Keyboard shortcut shown right-aligned (FR-12.8.2). */
  readonly shortcut?: string;
  readonly disabled?: boolean;
  /** Condition/explanation title for disabled rows (FR-12.8.2). */
  readonly disabledTitle?: string;
  readonly checked?: boolean;
  readonly submenu?: readonly ContextMenuItem[];
  /** When set, the submenu renders as a grid of boxes this many
   *  columns wide (the fret-number flyout). */
  readonly gridColumns?: number;
}

/** The fret-number flyout range (owner review: clickable numbers
 *  beat keyboard typing; 0 = open string). The rows render as a GRID
 *  of BOXES five numbers wide (owner review: 28 stacked lines is a
 *  long mouse trip — 0–4, 5–9, 10–14, … cuts it to six rows). The
 *  ONE grid family serves BOTH scopes after the rework: the note
 *  menu's "Set fret ▸" sets the selected note's fret, the cell menu's
 *  "Insert note ▸" places at the clicked cell (the retired
 *  "Insert note at cursor…" row's target is the clicked cell now —
 *  the click moves the cursor there anyway). */
// Owner report (fret 28 export error: "fret 28 exceeds the v3-
// representable range 0..24"): the flyout OFFERED 25-28, a range the
// v3 note type byte cannot carry ((type & 0x1f) − 1 = fret caps at
// 24 — serializer.ts). Offering a number the format cannot export is
// a trap, so the ceiling is the FORMAT's, not the eye's: 0..24.
const FRET_MENU_RANGE: readonly number[] = Array.from(
  { length: 25 },
  (_, i) => i,
);
const FRET_GRID_COLUMNS = 5;

/** The fret-number flyout rows (the set-fret-<n> vocabulary shape —
 *  one row per fret number, labels the bare digits). */
function fretNumberRows(
  scope: NonNullable<ContextMenuItem['scope']>,
  actionFor: (fret: number) => ContextMenuAction,
): ContextMenuItem[] {
  return FRET_MENU_RANGE.map((n) => ({
    kind: 'item',
    scope,
    label: String(n),
    action: actionFor(n),
  }));
}

/** The fret flyout row, shared by the note and measure menus, NAMED
 *  BY SCOPE (owner rework): the note menu's "Set fret ▸" edits the
 *  selected note, the cell menu's "Insert note ▸" PLACES at the
 *  clicked cell (owner review: a number must be placeable where NO
 *  note exists yet — the measure-scope rows place the note at the
 *  clicked cell). `blocked` states the row's refusal (disabled +
 *  the condition title; FR-12.8.2): the note menu passes the
 *  no-selection / rest conditions, the measure menu (which PLACES at
 *  the clicked cell — never edits a selection) passes nothing. */
function insertFretFlyoutRow(
  scope: NonNullable<ContextMenuItem['scope']>,
  blocked?: { readonly disabled: boolean; readonly title?: string },
): ContextMenuItem {
  return {
    kind: 'item',
    scope,
    label: scope === 'note' ? 'Set fret ▸' : 'Insert note ▸',
    action: 'insert-fret',
    gridColumns: FRET_GRID_COLUMNS,
    disabled: blocked?.disabled ?? false,
    disabledTitle:
      blocked?.disabled === true
        ? (blocked.title ?? 'Select a note first')
        : undefined,
    submenu: fretNumberRows(scope, (n) => `set-fret-${n}` as ContextMenuAction),
  };
}

/** Everything the builders need to know — assembled by the canvas
 *  from store state (pure inputs, testable). */
export interface NoteMenuInput {
  readonly selection: NoteSelection | null;
  readonly selectedNote: Note | null;
  /** OWNER group-menu ruling (selection-gesture lane): the SELECTION
   *  SIZE — N > 1 speaks in counts (the header carries the size,
   *  "Note — N selected", and the clipboard/delete rows pluralize,
   *  "Cut N notes"); N = 1 keeps the plain labels (the owner chose
   *  header count + per-row counts — "(b) is fine either way").
   *  Derived by the canvas from the store's selectionKeys. */
  readonly selectedCount: number;
  readonly hasClipboard: boolean;
  /** Whether the track holds more than one measure. */
  readonly measureCount: number;
  /** The measure the menu anchors at — the right-clicked NOTE's
   *  measure (the shared measure block rides it; the canvas takes it
   *  from the menu state). */
  readonly measureIndex: number;
  /** Whether pasting before the selection fits the measure. */
  readonly canPasteIntoSelection: boolean;
  /** Whether changing the selected note to `duration` fits. */
  readonly canSetDurationTo: (duration: NoteDuration) => boolean;
  /** P5.9: whether the selected note can tie forward to its immediate
   *  same-pitch same-string successor (the tie-insert row's gate —
   *  the canvas derives it from canTieSelectedNoteForwardFor). */
  readonly tieForwardAvailable: boolean;
  // --- The shared measure block's inputs (owner rework — symmetry:
  // the note menu carries the SAME families as the cell menu) -------
  /** P3.3: whether a chord exists at the menu's chord position on the
   *  visible track (the Chord ▸ family's edit/remove enablement —
   *  FR-12.8.2 states the condition on disabled rows). The note menu
   *  targets the clicked note's OWN beat. */
  readonly hasChordAtPosition: boolean;
  /** P3.4 (FR-3.1.2): whether a time-signature change event is
   *  anchored exactly at the anchor measure (the Signature ▸ remove
   *  row's enablement). */
  readonly hasTimeSignatureChangeAtMeasure: boolean;
  /** P3.4 (FR-3.1.2): whether a key-signature event is anchored
   *  exactly at the anchor measure (the Signature ▸ key-remove row's
   *  enablement — the store action the key dialog already rides). */
  readonly hasKeySignatureChangeAtMeasure: boolean;
  /** P5.11 (06 §P5.11): the repeat marker anchored exactly at the
   *  anchor measure (null = none). */
  readonly repeatMarker: RepeatMarker | null;
  /** P5.12 (06 §P5.12): the index (into document.texts) of the FIRST
   *  measure-anchored text section at the anchor measure (null =
   *  none — the Text ▸ edit/remove rows condition-disable). */
  readonly textSectionIndexAtMeasure: number | null;
}

export interface MeasureMenuInput {
  readonly measureIndex: number;
  readonly measureCount: number;
  readonly hasClipboard: boolean;
  /** Whether appending the clipboard to the measure fits. */
  readonly canPasteIntoMeasure: boolean;
  /** P3.3: the chord-grid position the right-click landed on (the
   *  chord rows target it; FR-11.1). */
  readonly chordPosition: number;
  /** P3.3: whether a chord exists at the clicked position on the
   *  visible track (edit/remove row enablement — FR-12.8.2 states the
   *  condition on disabled rows). */
  readonly hasChordAtPosition: boolean;
  /** P3.4 (FR-3.1.2): whether a time-signature change event is
   *  anchored exactly at the clicked measure (the remove row's
   *  enablement; FR-12.8.2 states the condition on disabled rows). */
  readonly hasTimeSignatureChangeAtMeasure: boolean;
  /** P3.4 (FR-3.1.2): whether a key-signature event is anchored
   *  exactly at the clicked measure (the Signature ▸ key-remove
   *  row's enablement). */
  readonly hasKeySignatureChangeAtMeasure: boolean;
  /** OWNER REPORT fix (the dense-song census: every cell in a dense
   *  tab sits inside some note's span, so the old coverage gate left
   *  the insert-rest row dead EVERYWHERE): why the "Insert rest" row
   *  cannot open at the clicked cell, or null when it CAN — a free
   *  cell (the rest fills the span) OR a covered cell, NOTE OR REST
   *  (the covering run truncates at the clicked onset and the rest
   *  inserts at it — owner semantics report: covering-run truncation
   *  applies to every element kind).
   *  The canvas derives it via restInsertBlockFor — the SAME planner
   *  the store action runs — so the row never enables over a refusal.
   *  The old coverage gate (`coveringIndex !== null` → "rests cannot
   *  split one") is SUPERSEDED: a rest now DOES split a note — and a
   *  REST — by truncation, explicitly and undoably. */
  readonly restInsertBlocked: RestInsertRefusal | null;
  /** P5.11 (06 §P5.11): the repeat marker anchored exactly at the
   *  clicked measure (null = none). The Repeat ▸ rows state their
   *  same-kind conditions, the remove row gates on existence, and
   *  the count rows gate on the END marker — the count rides the
   *  closing bar line (the model's contract). */
  readonly repeatMarker: RepeatMarker | null;
  /** P5.12 (06 §P5.12): the index (into document.texts) of the FIRST
   *  measure-anchored text section at the clicked measure (null =
   *  none — the edit/remove rows condition-disable; the §18e
   *  first-wins precedent: a duplicated anchor always hits the
   *  first). The canvas derives it from the store's list. */
  readonly textSectionIndexAtMeasure: number | null;
}

/** The shared measure-level block's inputs — ONE builder serves BOTH
 *  menus (owner rework — symmetry): each builder maps its own input
 *  onto this shape. The paste rows' scope delta lives in `pasteFits`
 *  + `pasteTarget` (the note menu gates on the selection fit and
 *  pastes before the selected note; the cell menu gates on the
 *  measure fit and appends to the right-clicked measure). */
interface MeasureBlockInput {
  readonly measureIndex: number;
  readonly measureCount: number;
  readonly hasClipboard: boolean;
  readonly pasteFits: boolean;
  readonly pasteTarget: 'selection' | 'measure';
  readonly hasChordAtPosition: boolean;
  readonly hasTimeSignatureChangeAtMeasure: boolean;
  readonly hasKeySignatureChangeAtMeasure: boolean;
  readonly repeatMarker: RepeatMarker | null;
  readonly textSectionIndexAtMeasure: number | null;
}

const DURATION_ROW_ACTIONS: readonly {
  action: ContextMenuAction;
  base: NoteDuration['base'];
  label: string;
}[] = [
  { action: 'duration-whole', base: 'whole', label: 'Whole' },
  { action: 'duration-half', base: 'half', label: 'Half' },
  { action: 'duration-quarter', base: 'quarter', label: 'Quarter' },
  { action: 'duration-eighth', base: 'eighth', label: 'Eighth' },
  { action: 'duration-sixteenth', base: 'sixteenth', label: '16th' },
];

// ---------------------------------------------------------------------------
// Technique entry (P3.2; FR-4.x vocabulary)
// ---------------------------------------------------------------------------

/** The FR-4.x + P5.9 techniques the menu offers. Effects OUTSIDE the
 *  pinned vocabulary (roll, brush, choke, rasgueado) stay
 *  import-only: they round-trip through the model regardless
 *  (tef-format-notes §17 records the owner question). Brush is the
 *  amended exception on the MARK side — the owner's oracle answer
 *  (FR-12.6.8 / §23g: "drawing across the strings makes sense") pins
 *  its strum glyph — but entry stays import-only (the menu is scoped
 *  to the FR-4.x vocabulary; the glyph renders the decoded byte). */
const SIMPLE_TECHNIQUE_ROWS: readonly {
  action: ContextMenuAction;
  label: string;
  effect: NoteEffect;
}[] = [
  { action: 'technique-slide', label: 'Slide', effect: { type: 'slide' } },
  {
    action: 'technique-hammer-on',
    label: 'Hammer-on',
    effect: { type: 'hammer-on' },
  },
  {
    action: 'technique-pull-off',
    label: 'Pull-off',
    effect: { type: 'pull-off' },
  },
  {
    action: 'technique-tremolo-bar',
    label: 'Tremolo bar',
    effect: { type: 'tremolo-bar' },
  },
  {
    action: 'technique-vibrato',
    label: 'Vibrato',
    effect: { type: 'vibrato' },
  },
  {
    action: 'technique-natural-harmonic',
    label: 'Natural harmonic',
    effect: { type: 'natural-harmonic' },
  },
  {
    action: 'technique-artificial-harmonic',
    label: 'Artificial harmonic',
    effect: { type: 'artificial-harmonic' },
  },
  {
    action: 'technique-palm-mute',
    label: 'Palm mute',
    effect: { type: 'palm-mute' },
  },
  // P5.9 (06 §P5.9, TablEdit parity pass): the vocabulary grew —
  // each row carries a renderer glyph (techniques.ts module doc).
  {
    action: 'technique-ghost-note',
    label: 'Ghost note',
    effect: { type: 'ghost-note' },
  },
  {
    action: 'technique-dead-note',
    label: 'Dead note',
    effect: { type: 'dead-note' },
  },
  {
    action: 'technique-let-ring',
    label: 'Let ring',
    effect: { type: 'let-ring' },
  },
  { action: 'technique-slap', label: 'Slap', effect: { type: 'slap' } },
  { action: 'technique-tap', label: 'Tap', effect: { type: 'tap' } },
  {
    action: 'technique-tremolo',
    label: 'Tremolo',
    effect: { type: 'tremolo' },
  },
  {
    action: 'technique-staccato',
    label: 'Staccato',
    effect: { type: 'staccato' },
  },
];

/** The action → effect map the canvas resolves (null = remove).
 *  The 'technique' parent row is NOT in the map — it navigates the
 *  submenu. */
const TECHNIQUE_ACTION_EFFECTS: ReadonlyMap<
  ContextMenuAction,
  NoteEffect | null
> = new Map([
  ['technique-bend-0.25', { type: 'bend', value: 0.25 }],
  ['technique-bend-0.5', { type: 'bend', value: 0.5 }],
  ['technique-bend-0.75', { type: 'bend', value: 0.75 }],
  ['technique-bend-1', { type: 'bend', value: 1 }],
  ['technique-bend-none', { type: 'bend' }],
  ['technique-release-0.25', { type: 'bend-release', value: 0.25 }],
  ['technique-release-0.5', { type: 'bend-release', value: 0.5 }],
  ['technique-release-0.75', { type: 'bend-release', value: 0.75 }],
  ['technique-release-1', { type: 'bend-release', value: 1 }],
  ['technique-release-none', { type: 'bend-release' }],
  ...SIMPLE_TECHNIQUE_ROWS.map((row) => [row.action, row.effect] as const),
  ['technique-remove', null],
]);

/**
 * Resolve a technique menu action to the effect it applies:
 * `NoteEffect` = apply/replace, `null` = remove, `undefined` = not a
 * technique action (the canvas's dispatch guard).
 */
export function techniqueEffectForAction(
  action: ContextMenuAction,
): NoteEffect | null | undefined {
  return TECHNIQUE_ACTION_EFFECTS.get(action);
}

/** Whether a menu row's effect matches the note's current one
 *  (checked state; the remove row is never checked). */
function techniqueRowChecked(
  current: NoteEffect | undefined,
  wanted: NoteEffect,
): boolean {
  return (
    current !== undefined &&
    current.type === wanted.type &&
    current.value === wanted.value
  );
}

/** The condition every technique row states when the selected note is
 *  a rest (P3.2 review fix). A rest technique is a silent-loss trap:
 *  the glyph planner skips rests (nothing renders) and the serializer's
 *  rest record drops the effect without a warning. Both layers guard —
 *  the menu condition-disables (this file, FR-12.8.2 pattern) AND
 *  createSetNoteEffectCommand hard-stops with a RangeError. */
const REST_TECHNIQUE_CONDITION = 'Rests cannot carry techniques';

/** The condition the note menu's fret row states over a rest (the
 *  digit-entry ticket, specs/06 follow-up): a rest is not a sounding
 *  note — setSelectedNoteFret REFUSES a rest target (the digit does
 *  nothing, no undo entry), so the row must not offer a dead action
 *  (the FR-12.8.2 truth-keeping pattern: the gate states the
 *  condition the action refuses on — the keys stay silent by nature,
 *  the menu row remains the communicated surface). */
const REST_FRET_CONDITION = 'Rests cannot take fret numbers';

/** P5.9: the tie rows state the rest condition in their own words —
 *  a tie joins two NOTES (06 §P5.9: same-pitch same-string). */
const REST_TIE_CONDITION = 'Rests cannot carry ties';

/** Owner review: an open string (fret 0) cannot bend — the row says so. */
const OPEN_STRING_BEND_CONDITION = 'An open string cannot bend';

/** OWNER group-menu ruling (selection-gesture lane): the technique
 *  entry is SINGLE-NOTE ONLY at the store (setSelectedNoteTechnique
 *  acts on the primary selection — and per-member eligibility varies
 *  inside a group: rests refuse effects outright, open strings refuse
 *  bends), so a group selection GATES the row instead of pretending
 *  the effect lands on all N. The honest gate is the recorded
 *  DECISION (make group-aware OR gate with a condition title — the
 *  gate won; the per-member eligibility mix is an owner-unrulled
 *  design question the group-menu lane did not open). */
const TECHNIQUE_GROUP_CONDITION =
  'Techniques apply to one note at a time — select a single note';
// Review round 2a23cb6: the SAME honest gate on the other
// primary-only store actions — set-fret and tie ride ONE note, so a
// group selection gates the row instead of pretending the effect
// lands on all N (the technique verdict applied consistently).
const PRIMARY_ONLY_GROUP_CONDITION = (verb: string): string =>
  `${verb} apply to one note at a time — select a single note`;

/** Whether the right-clicked note is a rest — the condition that
 *  blocks every technique row. */
function selectedNoteIsRest(input: NoteMenuInput): boolean {
  return input.selectedNote !== null && isRest(input.selectedNote);
}

/** Condition-disable block for a technique row: rests block every
 *  row (disabled + the reason title); fretted notes get the empty
 *  block so the rows stay in their default enabled state. */
function restTechniqueGuard(
  restBlocked: boolean,
): Pick<ContextMenuItem, 'disabled' | 'disabledTitle'> {
  return restBlocked
    ? { disabled: true, disabledTitle: REST_TECHNIQUE_CONDITION }
    : {};
}

function openBendBlocked(input: NoteMenuInput): boolean {
  return input.selectedNote?.fret === 0;
}

/** Bend/Release magnitude rows: the §11 vocabulary (1/4, 1/2, 3/4, 1)
 *  plus the direction-only entry, family-PREFIXED ("Bend 1/4" — the
 *  old Bend ▸ / Release ▸ sub-submenus FLATTENED into Technique ▸,
 *  1-level cap; the rows stay separator-grouped). TEF records carry
 *  no magnitude (notes §15f), so imported bends land on the
 *  "unspecified" row. */
function magnitudeRows(
  kind: 'bend' | 'bend-release',
  input: NoteMenuInput,
): ContextMenuItem[] {
  const current = input.selectedNote?.effect;
  const restGuard = restTechniqueGuard(selectedNoteIsRest(input));
  // Owner review: open strings (fret 0) cannot bend — the rows state
  // the condition in place (FR-12.8.2 pattern).
  const openGuard = openBendBlocked(input)
    ? { disabled: true, disabledTitle: OPEN_STRING_BEND_CONDITION }
    : {};
  const actionKind = kind === 'bend' ? 'bend' : 'release';
  const labelBase = kind === 'bend' ? 'Bend' : 'Release';
  const rows: ContextMenuItem[] = BEND_MAGNITUDE_VOCABULARY.map((entry) => {
    const effect: NoteEffect = { type: kind, value: entry.value };
    return {
      kind: 'item',
      scope: 'note',
      label: `${labelBase} ${entry.label}`,
      action: `technique-${actionKind}-${entry.value}` as ContextMenuAction,
      checked: techniqueRowChecked(current, effect),
      ...restGuard,
      ...openGuard,
    };
  });
  rows.push({
    kind: 'item',
    scope: 'note',
    label: `${labelBase} (unspecified magnitude)`,
    action: `technique-${actionKind}-none` as ContextMenuAction,
    checked: techniqueRowChecked(current, { type: kind }),
    ...restGuard,
    ...openGuard,
  });
  return rows;
}

/**
 * Resolve a `repeat-count-<n>` action to its pass count (null = not a
 *  repeat-count action — the canvas's dispatch guard, the
 *  techniqueEffectForAction pattern).
 */
export function repeatCountForAction(action: ContextMenuAction): number | null {
  if (!action.startsWith('repeat-count-')) {
    return null;
  }
  const count = Number(action.slice('repeat-count-'.length));
  return REPEAT_COUNT_MENU_VOCABULARY.includes(count) ? count : null;
}

/** The Technique ▸ submenu (owner rework — FLATTENED, 1-level cap):
 *  the old Bend ▸ / Release ▸ sub-submenus become prefixed rows
 *  ("Bend 1/4"-style), separator-grouped: bend magnitudes, release
 *  magnitudes, simple technique rows, then the remove row. Rests
 *  block every row (P3.2 review): the rows carry the guard block
 *  directly (the parent disables too, so the entry stays
 *  unreachable, not just inert). The digit convention lives with the
 *  renderer (SystemView RepeatBarLayer) — checked states survive the
 *  flattening (the note's current effect checks its row). */
function techniqueSubmenu(input: NoteMenuInput): ContextMenuItem[] {
  const current = input.selectedNote?.effect;
  const restGuard = restTechniqueGuard(selectedNoteIsRest(input));
  return [
    ...magnitudeRows('bend', input),
    { kind: 'separator' },
    ...magnitudeRows('bend-release', input),
    { kind: 'separator' },
    ...SIMPLE_TECHNIQUE_ROWS.map((row) => ({
      kind: 'item' as const,
      scope: 'note' as const,
      label: row.label,
      action: row.action,
      checked: techniqueRowChecked(current, row.effect),
      ...restGuard,
    })),
    { kind: 'separator' },
    {
      kind: 'item',
      scope: 'note',
      label: 'Remove technique',
      action: 'technique-remove',
      disabled:
        selectedNoteIsRest(input) ||
        input.selection === null ||
        current === undefined,
      disabledTitle: selectedNoteIsRest(input)
        ? REST_TECHNIQUE_CONDITION
        : input.selection !== null && current === undefined
          ? 'The note carries no technique'
          : undefined,
    },
  ];
}

function durationRow(
  input: NoteMenuInput,
  row: (typeof DURATION_ROW_ACTIONS)[number],
): ContextMenuItem {
  const current = input.selectedNote?.duration;
  const fits = input.canSetDurationTo({
    base: row.base,
    dots: current?.dots ?? 0,
    triplet: current?.triplet ?? false,
  });
  return {
    kind: 'item',
    scope: 'note',
    label: row.label,
    action: row.action,
    checked: current?.base === row.base,
    disabled: !fits && current?.base !== row.base,
    disabledTitle: fits
      ? undefined
      : `A ${row.label.toLowerCase()} would overflow the measure`,
  };
}

// ---------------------------------------------------------------------------
// The shared measure-level block (owner rework — ONE builder, BOTH
// menus: Repeat ▸ / Text ▸ / Chord ▸ / Measure ▸ / Signature ▸ + Paste)
// ---------------------------------------------------------------------------

/** The Repeat ▸ family (P5.11, 06 §P5.11): insert start/end (same-
 *  kind condition stated in place), removal, and the count rows —
 *  the old count FLYOUT FLATTENS into these rows (1-level cap; the
 *  count rides the END bar line, so the count rows gate on the
 *  measure carrying an end marker — FR-12.8.2 condition wording
 *  throughout). The count digit convention lives with the renderer
 *  (SystemView RepeatBarLayer): the implicit default 2 prints no
 *  number, any other count prints itself — a digit beats doubling
 *  the barline pair, which would read as two separate regions
 *  (TablEdit convention; recorded). */
function repeatFamilyRow(input: MeasureBlockInput): ContextMenuItem {
  const marker = input.repeatMarker;
  const startHere = marker?.kind === 'start';
  const endHere = marker?.kind === 'end';
  const currentCount =
    endHere && marker !== null ? repeatCountOf(marker) : null;
  // The count rows' shared gate: the count rides the repeat END bar
  // line — every flattened count row states the condition (the old
  // "Repeat count ▸" parent's title, per row now).
  const countGate = !endHere
    ? {
        disabled: true,
        disabledTitle:
          'The count rides the repeat END bar line — right-click the measure where the repeat closes',
      }
    : {};
  return {
    kind: 'item',
    scope: 'measure',
    label: 'Repeat ▸',
    submenu: [
      {
        kind: 'item',
        scope: 'measure',
        label: 'Start here',
        action: 'repeat-insert-start',
        disabled: startHere,
        disabledTitle: startHere
          ? 'This measure already opens a repeat'
          : undefined,
      },
      {
        kind: 'item',
        scope: 'measure',
        label: 'End here',
        action: 'repeat-insert-end',
        disabled: endHere,
        disabledTitle: endHere
          ? 'This measure already closes a repeat'
          : undefined,
      },
      {
        kind: 'item',
        scope: 'measure',
        label: 'Remove repeat',
        action: 'repeat-remove',
        disabled: marker === null,
        disabledTitle:
          marker === null ? 'No repeat marker at this measure' : undefined,
      },
      ...REPEAT_COUNT_MENU_VOCABULARY.map((count) => ({
        kind: 'item' as const,
        scope: 'measure' as const,
        label: `${count}x`,
        action: `repeat-count-${count}` as ContextMenuAction,
        checked: currentCount === count,
        ...countGate,
      })),
    ],
  };
}

/** The Text ▸ family (P5.12, 06 §P5.12): insert opens the inline
 *  editor immediately; edit/remove gate on a measure-ANCHORED line
 *  being here (the §18e first-wins precedent — the unpositioned
 *  carry lines are click-only, recorded §21). */
function textFamilyRow(input: MeasureBlockInput): ContextMenuItem {
  const noLine = input.textSectionIndexAtMeasure === null;
  return {
    kind: 'item',
    scope: 'measure',
    label: 'Text ▸',
    submenu: [
      {
        kind: 'item',
        scope: 'measure',
        label: 'Insert text line',
        action: 'text-insert',
      },
      {
        kind: 'item',
        scope: 'measure',
        label: 'Edit text line',
        action: 'text-edit',
        disabled: noLine,
        disabledTitle: noLine ? 'No text line at this measure' : undefined,
      },
      {
        kind: 'item',
        scope: 'measure',
        label: 'Remove text line',
        action: 'text-remove',
        disabled: noLine,
        disabledTitle: noLine ? 'No text line at this measure' : undefined,
      },
    ],
  };
}

/** The Chord ▸ family (P3.3, FR-11.1): the position is the
 *  right-clicked slot (cell menu) or the clicked note's own beat
 *  (note menu — the canvas derives it from the note's onset). */
function chordFamilyRow(input: MeasureBlockInput): ContextMenuItem {
  const noChord = !input.hasChordAtPosition;
  const title = noChord ? 'No chord at this position' : undefined;
  return {
    kind: 'item',
    scope: 'measure',
    label: 'Chord ▸',
    submenu: [
      {
        kind: 'item',
        scope: 'measure',
        label: 'Insert chord…',
        action: 'chord-insert',
      },
      {
        kind: 'item',
        scope: 'measure',
        label: 'Edit chord…',
        action: 'chord-edit',
        disabled: noChord,
        disabledTitle: title,
      },
      {
        kind: 'item',
        scope: 'measure',
        label: 'Remove chord',
        action: 'chord-remove',
        disabled: noChord,
        disabledTitle: title,
      },
    ],
  };
}

/** The Measure ▸ family (FR-12.8.2): the insert-before/after +
 *  delete rows the owner's cleanup report counted TWICE at the root
 *  now live here, once. */
function measureFamilyRow(input: MeasureBlockInput): ContextMenuItem {
  const canDelete = input.measureCount > 1;
  return {
    kind: 'item',
    scope: 'measure',
    label: 'Measure ▸',
    submenu: [
      {
        kind: 'item',
        scope: 'measure',
        label: 'Insert measure before',
        action: 'insert-measure-before',
      },
      {
        kind: 'item',
        scope: 'measure',
        label: 'Insert measure after',
        action: 'insert-measure-after',
      },
      {
        kind: 'item',
        scope: 'measure',
        label: 'Delete measure',
        action: 'delete-measure',
        disabled: !canDelete,
        // FR-12.8.2: the measure row states its condition.
        disabledTitle: canDelete
          ? undefined
          : 'A track must keep at least one measure',
      },
    ],
  };
}

/** The Signature ▸ family (P3.4, FR-3.1.2): mid-song ts/key changes
 *  anchor at the right-clicked measure — FLAT, per the design. The
 *  ts remove row states its conditions (FR-12.8.2): no event here,
 *  or the immutable opening signature (measure 0 — the serializer
 *  requires the first event there). The key-remove row rides the
 *  store's EXISTING removeKeySignatureAt (the key dialog's "No key
 *  signature" option was the only wired surface before — a key event
 *  is removable at ANY measure, measure 0 included, so the gate is
 *  existence-only; ts has no "none" value — a song always carries a
 *  signature — hence the old asymmetry, now healed by the family). */
function signatureFamilyRow(input: MeasureBlockInput): ContextMenuItem {
  const tsRemoveBlocked =
    !input.hasTimeSignatureChangeAtMeasure || input.measureIndex === 0;
  return {
    kind: 'item',
    scope: 'measure',
    label: 'Signature ▸',
    submenu: [
      {
        kind: 'item',
        scope: 'measure',
        label: 'Time signature at this measure…',
        action: 'ts-change',
      },
      {
        kind: 'item',
        scope: 'measure',
        label: 'Remove time-signature change',
        action: 'ts-change-remove',
        // FR-12.8.2: the row states its condition. Measure 0 carries
        // the opening signature (an event is always there) but
        // removal is refused — the serializer requires the first
        // event at measure 0.
        disabled: tsRemoveBlocked,
        disabledTitle:
          input.measureIndex === 0
            ? 'The opening signature (measure 1) cannot be removed'
            : input.hasTimeSignatureChangeAtMeasure
              ? undefined
              : 'No time-signature change at this measure',
      },
      {
        kind: 'item',
        scope: 'measure',
        label: 'Key signature at this measure…',
        action: 'key-change',
      },
      {
        kind: 'item',
        scope: 'measure',
        label: 'Remove key-signature change',
        action: 'key-change-remove',
        disabled: !input.hasKeySignatureChangeAtMeasure,
        disabledTitle: input.hasKeySignatureChangeAtMeasure
          ? undefined
          : 'No key-signature change at this measure',
      },
    ],
  };
}

/** THE shared measure-level block (owner rework — symmetry): the
 *  family rows + the ONE "Paste" row, IDENTICAL in both menus (the
 *  unit pin holds the label sequences equal — drop a row from one
 *  scope and the pin reddens). The scope delta lives OUTSIDE the
 *  block: the note menu adds the note ops, the cell menu adds
 *  Insert note ▸ + Insert rest. */
function measureBlockRows(input: MeasureBlockInput): ContextMenuItem[] {
  return [
    repeatFamilyRow(input),
    textFamilyRow(input),
    chordFamilyRow(input),
    measureFamilyRow(input),
    signatureFamilyRow(input),
    { kind: 'separator' },
    {
      // ONE "Paste" row in both menus (owner ruling: "we don't need
      // two paste button with different descriptions, one simple
      // 'Paste' is good enough"). The target is the menu's scope —
      // the canvas dispatch branches on it — and the disabledTitle
      // states WHICH target the row serves (selection vs measure).
      kind: 'item',
      scope: 'measure',
      label: 'Paste',
      action: 'paste',
      // Review round 2a6b50e nit 1: the badge rides ONLY the
      // selection target — Ctrl+V dispatches pasteAtSelection, so a
      // badge on the measure-target row would promise a key that
      // lands somewhere else entirely.
      shortcut: input.pasteTarget === 'selection' ? 'Ctrl+V' : undefined,
      disabled: !input.hasClipboard || !input.pasteFits,
      disabledTitle: !input.hasClipboard
        ? 'Nothing on the clipboard'
        : !input.pasteFits
          ? input.pasteTarget === 'selection'
            ? 'The selected note\u2019s measure cannot hold the pasted notes'
            : 'The right-clicked measure cannot hold the pasted notes'
          : undefined,
    },
  ];
}

/** Right-click on a NOTE: the note ops (Set fret ▸, clipboard,
 *  delete, duration, technique, ties) + the SHARED measure block
 *  (owner rework — the note menu carries the same measure families
 *  as the cell menu; the owner's "clicking a note can't add
 *  repeat/text/whatever" report). */
export function buildNoteMenuItems(input: NoteMenuInput): ContextMenuItem[] {
  const hasSelection = input.selection !== null;
  const current = input.selectedNote?.duration;
  const selected = input.selectedNote;
  const restBlocked = selectedNoteIsRest(input);
  // OWNER group-menu ruling (selection-gesture lane): N > 1 speaks in
  // counts — the header carries the size and the clipboard/delete
  // rows pluralize; N = 1 keeps the plain labels.
  const count = input.selectedCount;
  const group = count > 1;
  return [
    {
      kind: 'header',
      label: group ? `Note — ${count} selected` : 'Note',
      scope: 'note',
    },
    // The fret-number flyout (owner review: reachable at ANY valid
    // right-click spot) — NAMED BY SCOPE after the rework: "Set fret
    // ▸" SETS the selected note's fret. A rest refuses it
    // (setSelectedNoteFret's rest guard, the digit-entry ticket), so
    // the row states the condition instead of offering a dead action
    // (the FR-12.8.2 truth-keeping pattern).
    insertFretFlyoutRow(
      'note',
      restBlocked
        ? { disabled: true, title: REST_FRET_CONDITION }
        : group
          ? {
              disabled: true,
              title: PRIMARY_ONLY_GROUP_CONDITION('Fret changes'),
            }
          : { disabled: !hasSelection },
    ),
    { kind: 'separator' },
    {
      kind: 'item',
      scope: 'note',
      label: group ? `Cut ${count} notes` : 'Cut note',
      action: 'cut',
      shortcut: 'Ctrl+X',
      disabled: !hasSelection,
    },
    {
      kind: 'item',
      scope: 'note',
      label: group ? `Copy ${count} notes` : 'Copy note',
      action: 'copy',
      shortcut: 'Ctrl+C',
      disabled: !hasSelection,
    },
    {
      kind: 'item',
      scope: 'note',
      label: group ? `Delete ${count} notes` : 'Delete note',
      action: 'delete-note',
      // FR-12.8.2: the delete-note row carries the shortcut.
      shortcut: 'Del',
      disabled: !hasSelection,
    },
    { kind: 'separator' },
    {
      // Duration ▸ is GROUP-AWARE at the store (verified at the
      // source): setSelectedNoteDuration applies the change to EVERY
      // selected note's run, and the gate (canSetSelectedNoteDuration
      // For) proves EVERY selected note's available span first — the
      // rows act on the whole selection. The checked state reads the
      // HEAD (the primary-selection rule — selection.ts).
      kind: 'item',
      scope: 'note',
      label: 'Duration ▸',
      disabled: !hasSelection,
      submenu: [
        ...DURATION_ROW_ACTIONS.map((row) => durationRow(input, row)),
        { kind: 'separator' },
        {
          kind: 'item',
          scope: 'note',
          label: 'Dotted',
          action: 'duration-dot',
          checked: current?.dots === 1,
          disabled: !hasSelection,
        },
        {
          kind: 'item',
          scope: 'note',
          label: 'Triplet',
          action: 'duration-triplet',
          checked: current?.triplet === true,
          disabled: !hasSelection,
        },
      ],
    },
    { kind: 'separator' },
    {
      // P3.2 (FR-4.x): the technique entry is LIVE — the FR-4.x
      // vocabulary + the §11 bend magnitudes, FLATTENED (1-level
      // cap — owner ruling). Was the P1.6 disabled placeholder
      // ("Techniques arrive in P3.2"). Rests block the entry too
      // (P3.2 review): the reason rides on the row the user sees
      // first, like every other technique row. The open-string bend
      // gate rides the magnitude ROWS individually (simple
      // techniques work on open strings — the parent must not
      // blanket-disable them).
      kind: 'item',
      scope: 'note',
      label: 'Technique ▸',
      action: 'technique',
      // The group gate (owner ruling — TECHNIQUE_GROUP_CONDITION):
      // the store action is primary-only, so a multi-selection gates
      // the row instead of pretending the effect lands on all N.
      disabled: restBlocked || !hasSelection || group,
      disabledTitle: restBlocked
        ? REST_TECHNIQUE_CONDITION
        : group
          ? TECHNIQUE_GROUP_CONDITION
          : undefined,
      submenu: techniqueSubmenu(input),
    },
    // P5.9 (06 §P5.9): tie entry — ties are a model construct
    // (Note.tie starts/stops), NOT an effect, so the rows sit beside
    // the technique submenu instead of inside it.
    { kind: 'separator' },
    {
      kind: 'item',
      scope: 'note',
      label: 'Tie to next note',
      action: 'tie-insert',
      disabled:
        restBlocked ||
        !hasSelection ||
        group ||
        selected?.tie !== undefined ||
        !input.tieForwardAvailable,
      // P5.9 review round: the title covers EVERY ineligible shape —
      // no successor, a rest successor, a tied successor, or a wrong
      // pitch/string. The old one named only the pitch mismatch and
      // lied about the other three.
      disabledTitle: restBlocked
        ? REST_TIE_CONDITION
        : group
          ? PRIMARY_ONLY_GROUP_CONDITION('Ties')
          : selected !== null && selected.tie !== undefined
            ? 'The note already carries a tie'
            : hasSelection && !input.tieForwardAvailable
              ? 'Tie needs a same-pitch same-string successor that carries no tie'
              : undefined,
    },
    {
      kind: 'item',
      scope: 'note',
      label: 'Remove tie',
      action: 'tie-remove',
      disabled: !hasSelection || group || selected?.tie === undefined,
      disabledTitle: group
        ? PRIMARY_ONLY_GROUP_CONDITION('Ties')
        : hasSelection && selected !== null && selected.tie === undefined
          ? 'The note carries no tie'
          : undefined,
    },
    // Owner rework (symmetry): the SHARED measure block — the SAME
    // family rows + Paste the cell menu carries (ONE builder; the
    // label sequences are unit-pinned identical). The old foot
    // copy-paste block + "Measure" header group is replaced by it;
    // the families self-label their scope.
    { kind: 'separator' },
    ...measureBlockRows({
      measureIndex: input.measureIndex,
      measureCount: input.measureCount,
      hasClipboard: input.hasClipboard,
      pasteFits: input.canPasteIntoSelection,
      pasteTarget: 'selection',
      hasChordAtPosition: input.hasChordAtPosition,
      hasTimeSignatureChangeAtMeasure: input.hasTimeSignatureChangeAtMeasure,
      hasKeySignatureChangeAtMeasure: input.hasKeySignatureChangeAtMeasure,
      repeatMarker: input.repeatMarker,
      textSectionIndexAtMeasure: input.textSectionIndexAtMeasure,
    }),
  ];
}

/** The insert-rest row's refusal title per planner condition (the
 *  FR-12.8.2 condition wording — the row states its refusal instead
 *  of opening a dead action). Null = the row is ENABLED (a free cell
 *  OR a truncatable covered cell — note OR rest) — no title. The old
 *  "rests cannot split one" title is SUPERSEDED: a covered cell is no
 *  longer a refusal, it is a truncation target — and the old
 *  'rest-at-cell' refusal is DEAD too (owner semantics report:
 *  covering-run truncation applies to EVERY element kind, so a
 *  rest-covered cell truncates the covering rest like a note-covered
 *  cell truncates the note). */
function restInsertRefusalTitle(
  blocked: RestInsertRefusal | null,
): string | undefined {
  switch (blocked) {
    case 'occupied-onset':
      return 'A note or rest already starts at this cell — a rest cannot share its onset';
    case 'no-room':
      // Catch-all admission (review round): stale measure and
      // out-of-grid slot also surface here — both are
      // canvas-never-produces paths, so the title's approximation
      // is the honest one until a second caller exists.
      return 'There is no room after this cell for a rest';
    case 'unrepresentable-span':
      return 'This span cannot be notated as a run of rests';
    case null:
      return undefined;
    default: {
      // Exhaustive by construction (review round): a new refusal
      // member MUST add a title here — falling through would render
      // a disabled row with no stated condition, the dead-row
      // symptom this row exists to cure.
      const _exhaustive: never = blocked;
      throw new Error(`unmapped rest-insert refusal: ${String(_exhaustive)}`);
    }
  }
}

/** Right-click on an EMPTY measure position (cell scope): Insert note
 *  ▸ + Insert rest + the SHARED measure block (owner rework — the
 *  cell menu keeps its cell-scope preamble; the families below it
 *  are the note menu's, ONE builder). */
export function buildMeasureMenuItems(
  input: MeasureMenuInput,
): ContextMenuItem[] {
  return [
    { kind: 'header', label: 'Measure', scope: 'measure' },
    // The cell-scope fret flyout — NAMED BY SCOPE after the rework:
    // "Insert note ▸" PLACES a note at the clicked cell with the
    // clicked fret (owner review: the flyout works at any valid
    // spot). The retired "Insert note at cursor…" row's target is
    // this row: the click moves the cursor to the clicked cell
    // anyway, so a cursor-targeted sibling was redundant (owner
    // report: "unnecessary and uninituitive").
    insertFretFlyoutRow('measure'),
    {
      // OWNER REPORT fix (the dense-song census): the row GATES on the
      // insert-rest planner (restInsertBlockFor — the SAME planner the
      // store action runs). It ENABLES whenever the operation is
      // possible — a free cell (the rest fills the span) OR a covered
      // cell, NOTE or REST (the covering run truncates at the clicked
      // onset and the rest inserts at it). The refusals state their
      // condition (FR-12.8.2 condition wording).
      kind: 'item',
      scope: 'measure',
      label: 'Insert rest',
      action: 'insert-rest',
      disabled: input.restInsertBlocked !== null,
      disabledTitle: restInsertRefusalTitle(input.restInsertBlocked),
    },
    { kind: 'separator' },
    // The SHARED measure block (owner rework — symmetry): identical
    // to the note menu's (ONE builder; the label sequences are
    // unit-pinned identical).
    ...measureBlockRows({
      measureIndex: input.measureIndex,
      measureCount: input.measureCount,
      hasClipboard: input.hasClipboard,
      pasteFits: input.canPasteIntoMeasure,
      pasteTarget: 'measure',
      hasChordAtPosition: input.hasChordAtPosition,
      hasTimeSignatureChangeAtMeasure: input.hasTimeSignatureChangeAtMeasure,
      hasKeySignatureChangeAtMeasure: input.hasKeySignatureChangeAtMeasure,
      repeatMarker: input.repeatMarker,
      textSectionIndexAtMeasure: input.textSectionIndexAtMeasure,
    }),
  ];
}
