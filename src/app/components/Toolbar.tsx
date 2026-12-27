/**
 * Toolbar chrome zone (P1.10; editing tools per FR-12.1.1).
 *
 * Vocabulary follows the static mockup: undo/redo icon buttons, the
 * default-duration picker (click placement, FR-3.2.1/3.2.2), the
 * measure menu (FR-12.8.2), the technique quick-actions (FR-4.x —
 * applied to the selected note), the chord-symbol dropdown (arms the
 * library for click placement) and the shortcut-help affordance.
 * Clipboard operations live in the context menu (the mockup's
 * toolbar carries none); the keyboard remains the fast path.
 */

import { useCallback, useRef, useState } from 'preact/hooks';
import type { DotCount, NoteEffect } from '../../core/model/duration';
import {
  BUILT_IN_CHORD_LIBRARY,
  sortChordShapesForDisplay,
} from '../../core/chords/library';
import { firstVoiceNotes } from '../../core/edit/operations';
import { editorStore, selectedTrackOf } from '../state/editorStore';
import { useEditorStore } from '../state/useEditorStore';
import { shortcutHelpStore } from '../state/shortcutHelpStore';
import { useDismiss } from './useDismiss';

/** FR-3.2.2: whole … 16th for the toolbar picker (32nd/64th exist in
 *  the model for TEF round-trips but are not P1 entry targets). */
const DURATION_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'whole', label: 'Whole' },
  { value: 'half', label: 'Half' },
  { value: 'quarter', label: 'Quarter' },
  { value: 'eighth', label: 'Eighth' },
  { value: 'sixteenth', label: '16th' },
];

/** Toolbar popup geometry: dismiss handling PLUS a viewport-fit max
 *  height (owner review: long lists — the 26-shape chord library —
 *  (review round 6a785b0 drive-by: the comment said 28; the
 *  inventory is 26 and the e2e exact-array pin is the authority)
 *  must SCROLL inside the pop instead of running off a short
 *  screen; the cap is measured from the trigger's bottom edge). */
function useToolbarPop() {
  const [open, setOpen] = useState(false);
  const [maxHeight, setMaxHeight] = useState<string | undefined>(undefined);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const close = useCallback(() => setOpen(false), []);
  // Chunk-3 review: the popup dismisses on outside pointerdown /
  // Escape (shared useDismiss). The anchor wraps BOTH trigger and
  // popup, so clicking the trigger toggles it closed instead of
  // dismissing-then-reopening. Dismissal arms only while open — an
  // armed-while-closed capture listener would swallow Escape from the
  // auxiliary keyboard layer (Escape clears the selection there).
  useDismiss(anchorRef, close, open);
  const toggle = (): void => {
    const rect = anchorRef.current?.getBoundingClientRect();
    if (rect !== undefined) {
      setMaxHeight(`calc(100vh - ${Math.round(rect.bottom) + 12}px)`);
    }
    setOpen((o) => !o);
  };
  return { open, setOpen, anchorRef, toggle, maxHeight };
}

function MeasureMenu() {
  const { open, setOpen, anchorRef, toggle, maxHeight } = useToolbarPop();
  const act = editorStore.getState;
  const measureCount = useEditorStore(
    (s) => selectedTrackOf(s).measures.length,
  );

  const closeAnd = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <span class="measure-menu" ref={anchorRef}>
      <button
        type="button"
        aria-expanded={open}
        data-testid="measure-menu-trigger"
        onClick={toggle}
      >
        ▤ Measure ▾
      </button>
      {open ? (
        <span
          class="measure-menu-pop"
          data-testid="measure-menu-pop"
          style={{ maxHeight }}
        >
          <button
            type="button"
            data-action="insert-measure-before"
            onClick={closeAnd(() => act().insertMeasureBeforeSelection())}
          >
            Insert measure before
          </button>
          <button
            type="button"
            data-action="insert-measure-after"
            onClick={closeAnd(() => act().insertMeasureAfterSelection())}
          >
            Insert measure after
          </button>
          {/* FR-12.8.2: the measure row states its condition. */}
          <button
            type="button"
            data-action="delete-measure"
            disabled={measureCount <= 1}
            title={
              measureCount <= 1
                ? 'A track must keep at least one measure'
                : undefined
            }
            onClick={closeAnd(() => {
              const state = act();
              state.deleteMeasureAt(
                state.selection?.measureIndex ?? measureCount - 1,
              );
            })}
          >
            Delete measure
          </button>
        </span>
      ) : null}
    </span>
  );
}

/** The mockup's duration dropdown: ONE "♪ Duration ▾" button opening
 *  the base list plus the dot/triplet toggles (owner review: the
 *  toolbar's duration cluster was a label + select + two bare
 *  squares — noisy next to the mockup's single dropdown). */
function DurationMenu() {
  const { open, anchorRef, toggle, maxHeight } = useToolbarPop();
  const defaultDuration = useEditorStore((s) => s.defaultDuration);
  const act = editorStore.getState;

  return (
    <span class="measure-menu" ref={anchorRef}>
      <button
        type="button"
        aria-expanded={open}
        data-testid="default-duration"
        title="Default note duration for click placement"
        onClick={toggle}
      >
        ♪ Duration ▾
      </button>
      {open ? (
        <span
          class="measure-menu-pop"
          data-testid="default-duration-pop"
          style={{ maxHeight }}
        >
          {DURATION_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={defaultDuration.base === option.value}
              onClick={() =>
                act().setDefaultDuration({
                  ...defaultDuration,
                  base: option.value as
                    'whole' | 'half' | 'quarter' | 'eighth' | 'sixteenth',
                })
              }
            >
              {option.label}
            </button>
          ))}
          <span class="pop-sep" aria-hidden="true" />
          <button
            type="button"
            aria-pressed={defaultDuration.dots === 1}
            title="Dotted (×1.5)"
            onClick={() =>
              act().setDefaultDuration({
                ...defaultDuration,
                dots: (defaultDuration.dots === 1 ? 0 : 1) as DotCount,
              })
            }
          >
            Dotted ·
          </button>
          <button
            type="button"
            aria-pressed={defaultDuration.triplet}
            title="Triplet"
            onClick={() =>
              act().setDefaultDuration({
                ...defaultDuration,
                triplet: !defaultDuration.triplet,
              })
            }
          >
            Triplet 3
          </button>
        </span>
      ) : null}
    </span>
  );
}

/** Display order (owner lane, chord-list ordering): the toolbar's
 *  chord menu renders the library ALPHABETICALLY through the shared
 *  comparator/helper (05 FR-11.2 amendment) — sorted ONCE at module
 *  load from the immutable source; the library array itself keeps its
 *  authoring order (storage truth, unit-pinned). Sorting is
 *  display-only. */
const CHORD_MENU_SHAPES = sortChordShapesForDisplay(BUILT_IN_CHORD_LIBRARY);

/** The mockup's chord dropdown: a compact list of the built-in
 *  library shapes; picking one arms it for click placement (the same
 *  flow as the sidebar's chord library — Esc cancels). */
function ChordMenu() {
  const { open, setOpen, anchorRef, toggle, maxHeight } = useToolbarPop();
  const armed = useEditorStore((s) => s.armedChordSymbol);

  return (
    <span class="measure-menu" ref={anchorRef}>
      <button
        type="button"
        aria-expanded={open}
        data-testid="toolbar-chord"
        onClick={toggle}
      >
        𝄞 Chord ▾
      </button>
      {open ? (
        <span class="measure-menu-pop chord-pop" style={{ maxHeight }}>
          {CHORD_MENU_SHAPES.map((shape) => (
            <button
              key={shape.name}
              type="button"
              data-action={`arm-chord-${shape.name}`}
              aria-pressed={armed === shape.name}
              onClick={() => {
                editorStore
                  .getState()
                  .armChordSymbol(armed === shape.name ? null : shape.name);
                setOpen(false);
              }}
            >
              {shape.name}
            </button>
          ))}
        </span>
      ) : null}
    </span>
  );
}

export function Toolbar({ narrow = false }: { narrow?: boolean }) {
  const canUndo = useEditorStore((s) => s.canUndo);
  const canRedo = useEditorStore((s) => s.canRedo);
  const hasSelection = useEditorStore((s) => s.selection !== null);
  // Owner review: open strings (fret 0) cannot bend — the toolbar
  // bend toggle disables for them like the menu rows do.
  const selectedNoteIsOpen = useEditorStore((s) => {
    const sel = s.selection;
    if (sel === null) {
      return false;
    }
    const track = selectedTrackOf(s);
    const note = firstVoiceNotes(track.measures[sel.measureIndex])[
      sel.noteIndex
    ];
    return note !== undefined && note.fret === 0;
  });
  const sidebarVisible = useEditorStore((s) => s.sidebarVisible);
  const fretPadVisible = useEditorStore((s) => s.fretPadVisible);
  const act = editorStore.getState;

  /** The selected note's current effect (undefined = none). */
  const selectedEffect = (): NoteEffect | undefined => {
    const state = act();
    const selection = state.selection;
    if (selection === null) {
      return undefined;
    }
    const track = selectedTrackOf(state);
    const notes = firstVoiceNotes(track.measures[selection.measureIndex]);
    return notes[selection.noteIndex]?.effect;
  };

  /** Toggle-style technique application (mockup toolbar quick
   *  actions): same type again = remove, otherwise apply. */
  const toggleTechnique = (effect: NoteEffect) => () => {
    const current = selectedEffect();
    const same =
      current !== undefined &&
      current.type === effect.type &&
      current.value === effect.value;
    act().setSelectedNoteTechnique(same ? null : effect);
  };

  /** H/P cycles none → hammer-on → pull-off → none. */
  const cycleHammerPull = () => {
    const current = selectedEffect();
    const next: NoteEffect | null =
      current?.type === 'hammer-on'
        ? { type: 'pull-off' }
        : current?.type === 'pull-off'
          ? null
          : { type: 'hammer-on' };
    act().setSelectedNoteTechnique(next);
  };

  /** Bend applies the common half-step bend; again removes it. */
  const toggleBend = () => {
    const current = selectedEffect();
    const same =
      current !== undefined &&
      (current.type === 'bend' || current.type === 'bend-release');
    act().setSelectedNoteTechnique(same ? null : { type: 'bend', value: 0.5 });
  };

  return (
    <div class="toolbar" data-zone="toolbar" role="toolbar">
      <button
        type="button"
        class="sidebar-toggle"
        aria-pressed={sidebarVisible}
        data-testid="sidebar-toggle"
        title="Hide / show the track sidebar"
        onClick={() => act().toggleSidebar()}
      >
        ☰
      </button>

      {/* P3.6 (FR-7.2 touch entry, 05 Q1): the fret pad's toggle —
        phone width only (the pad is a touch surface; desktop entry is
        mouse-first per FR-3.2.1). */}
      {narrow ? (
        <button
          type="button"
          aria-pressed={fretPadVisible}
          data-testid="fret-pad-toggle"
          title="Show / hide the on-screen fret pad (touch entry)"
          onClick={() => act().toggleFretPad()}
        >
          Fret pad
        </button>
      ) : null}

      <span class="sep" />

      <button
        type="button"
        class="tool-ic"
        disabled={!canUndo}
        aria-label="Undo (Ctrl+Z)"
        title="Undo (Ctrl+Z)"
        data-testid="undo"
        onClick={() => act().undo()}
      >
        <svg class="ic" viewBox="0 0 16 14" aria-hidden="true">
          <path
            d="M6 3 L2.5 6.5 L6 10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M2.5 6.5 H10 A4.5 4.5 0 0 1 10 15.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
      </button>
      <button
        type="button"
        class="tool-ic"
        disabled={!canRedo}
        aria-label="Redo (Ctrl+Shift+Z)"
        title="Redo (Ctrl+Shift+Z)"
        data-testid="redo"
        onClick={() => act().redo()}
      >
        <svg class="ic" viewBox="0 0 16 14" aria-hidden="true">
          <path
            d="M10 3 L13.5 6.5 L10 10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M13.5 6.5 H6 A4.5 4.5 0 0 0 6 15.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
      </button>

      <span class="sep" />

      {/* Default duration for click placement (FR-3.2.1/FR-3.2.2):
          the mockup's single dropdown. */}
      <DurationMenu />

      <span class="sep" />

      <MeasureMenu />

      <span class="sep" />

      {/* Technique quick-actions (FR-4.x): applied to the selected
        note; disabled without a selection. The precise entry (magnitudes,
        release, full vocabulary) stays in the context menu. */}
      <button
        type="button"
        title={
          selectedNoteIsOpen
            ? 'An open string cannot bend'
            : 'Bend (half-step) — selected note'
        }
        disabled={!hasSelection || selectedNoteIsOpen}
        onClick={toggleBend}
      >
        <svg viewBox="0 0 16 12" aria-hidden="true">
          <path
            d="M8 11 V4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <circle cx="8" cy="2.5" r="2" fill="currentColor" />
        </svg>
        Bend
      </button>
      <button
        type="button"
        disabled={!hasSelection}
        title="Slide — selected note"
        onClick={toggleTechnique({ type: 'slide' })}
      >
        → Slide
      </button>
      <button
        type="button"
        disabled={!hasSelection}
        title="Hammer-on / pull-off (cycles) — selected note"
        onClick={cycleHammerPull}
      >
        <svg viewBox="0 0 16 12" aria-hidden="true">
          <path
            d="M3 6.5 Q8 0.5 13 6.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <circle cx="3" cy="9.5" r="1.7" fill="currentColor" />
          <circle cx="13" cy="9.5" r="1.7" fill="currentColor" />
        </svg>
        H/P
      </button>
      <button
        type="button"
        disabled={!hasSelection}
        title="Vibrato — selected note"
        onClick={toggleTechnique({ type: 'vibrato' })}
      >
        ~ Vib
      </button>
      <button
        type="button"
        disabled={!hasSelection}
        title="Natural harmonic — selected note"
        onClick={toggleTechnique({ type: 'natural-harmonic' })}
      >
        ◇ Harm
      </button>
      <button
        type="button"
        disabled={!hasSelection}
        title="Palm mute — selected note"
        onClick={toggleTechnique({ type: 'palm-mute' })}
      >
        ⊥ P.M.
      </button>

      <span class="sep" />

      <ChordMenu />

      <span class="grow" />

      <button
        type="button"
        data-testid="toolbar-shortcuts"
        title="Keyboard shortcuts (?)"
        onClick={() => shortcutHelpStore.getState().toggle()}
      >
        <svg class="ic" viewBox="0 0 16 14" aria-hidden="true">
          <rect
            x="1.5"
            y="3.5"
            width="13"
            height="8"
            rx="1.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
          />
          <path
            d="M4 6 h1 M7 6 h1 M10 6 h1 M4.5 8.5 h7"
            stroke="currentColor"
            strokeWidth="1.3"
          />
        </svg>
        Shortcuts
      </button>
    </div>
  );
}
