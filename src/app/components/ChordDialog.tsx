/**
 * Chord symbol entry dialog (P3.3; FR-11.1; P5.16 palette + manage).
 *
 * The symbol-entry half of the chord entry UX (the other half is the
 * sidebar library's click-to-insert — FR-12.3.1). Opens from the
 * measure-scope context menu (Insert chord… / Edit chord…) anchored at
 * the right-clicked slot position.
 *
 * Validation: the basic symbol grammar (core/chords/symbol.ts — 05
 * pins no grammar; the brief allows basic). The OK button stays
 * disabled until the symbol is valid; the library preview (FR-11.2)
 * shows the diagram when the symbol matches one.
 *
 * P5.16: the dialog carries a PALETTE of the merged chord library
 * (built-ins + custom chords — customChordsStore's merge rule: custom
 * wins name collisions); clicking a palette shape fills the symbol.
 * The preview lookup consumes the same merged list, so a custom
 * chord diagrams like a built-in. The "Manage chords…" row opens the
 * ChordManagerDialog (the manager's entry point — recorded decision);
 * while it is open, THIS dialog's dismissal is gated so the nested
 * surface owns Escape/outside-click (the manager renders inside this
 * backdrop, inheriting the canvas stopPropagation).
 *
 * INSTRUMENT-AWARE VOICING (owner report lane, verbatim in
 * chordVoicing.ts): the palette + preview re-voice every shape
 * through the SIDEBAR library's derivation for the SELECTED track's
 * tuning — the track the chord rides / gets placed on (FR-12.3.2;
 * insertChordAt places on it). The submitted SYMBOL stays untouched
 * (FR-11.1 — symbols are instrument-agnostic); standard guitar
 * tuning renders the authored shapes unchanged (the library doc's
 * promise).
 *
 * Escape/outside-click cancels via the shared useDismiss (capture +
 * stopPropagation — the global shortcut layer never sees the Escape
 * while the dialog is open); Enter submits.
 */

import { useMemo, useRef, useState } from 'preact/hooks';
import {
  BUILT_IN_CHORD_LIBRARY,
  deriveShapeForTuning,
  sortChordShapesForDisplay,
} from '../../core/chords/library';
import { isValidChordSymbol } from '../../core/chords/symbol';
import { mergeChordLibrary, useCustomChords } from '../state/customChordsStore';
import { useSelectedTrackDiagramTuning } from './chordVoicing';
import { ChordDiagramGlyph } from './ChordDiagramGlyph';
import { ChordManagerDialog } from './ChordManagerDialog';
import { useDismiss } from './useDismiss';

export interface ChordDialogTarget {
  readonly mode: 'insert' | 'edit';
  readonly measureIndex: number;
  /** Chord-grid (sixteenth) position within the measure. */
  readonly position: number;
  /** The measure's chord-grid size (the position label reads p/N). */
  readonly positionsPerMeasure: number;
  readonly initialSymbol: string;
}

export function ChordDialog({
  target,
  onSubmit,
  onCancel,
}: {
  readonly target: ChordDialogTarget;
  readonly onSubmit: (symbol: string) => void;
  readonly onCancel: () => void;
}) {
  const [symbol, setSymbol] = useState(target.initialSymbol);
  const [managerOpen, setManagerOpen] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  // Gated while the chord manager is open: the nested surface owns
  // Escape/outside-click (two simultaneous dismissals would close
  // both dialogs on one keypress).
  useDismiss(cardRef, onCancel, !managerOpen);
  // P5.16: the palette + preview consume the MERGED library
  // (built-ins + custom; custom wins name collisions). Memoized on
  // the custom list (review-round perf): the symbol input re-renders
  // per keystroke — rebuilding the merged library every render is
  // waste the memo removes (customChords is identity-stable between
  // mutations — the store replaces it immutably).
  const customChords = useCustomChords();
  // Display order (owner lane, chord-list ordering): the PALETTE
  // renders the merged library ALPHABETICALLY through the shared
  // helper (05 FR-11.2 amendment); custom entries join the sorted
  // display list — the merge rule's own order is unchanged and the
  // source arrays are never mutated (sorting is display-only).
  const mergedShapes = useMemo(
    () =>
      sortChordShapesForDisplay(
        mergeChordLibrary(BUILT_IN_CHORD_LIBRARY, customChords),
      ),
    [customChords],
  );
  // Instrument-aware voicing (owner report): the SELECTED track's
  // tuning re-voices every palette + preview shape — the sidebar
  // library's derivation (chordVoicing.ts). The map is cheap (the
  // standard tuning short-circuits to the authored shapes) and rides
  // the render like the sidebar's grid does; the merged memo above
  // keeps the expensive rebuild off the keystroke path. Custom shapes
  // measure against their OWN authoring reference (the merged library
  // carries it; the per-instrument authoring lane) — built-ins stay
  // guitar-referenced by the derivation's default.
  const diagramTuning = useSelectedTrackDiagramTuning();
  const paletteShapes = mergedShapes.map((shape) =>
    deriveShapeForTuning(shape, diagramTuning, shape.authoring?.tuning),
  );

  const trimmed = symbol.trim();
  const valid = isValidChordSymbol(trimmed);
  // The preview looks the symbol up in the VOICED list (derivation
  // preserves the name — FR-11.1), so the preview renders the same
  // re-voiced shape the palette shows.
  const shape =
    paletteShapes.find((candidate) => candidate.name === trimmed) ?? null;
  const showInvalid = trimmed.length > 0 && !valid;

  const submit = (): void => {
    if (valid) {
      onSubmit(trimmed);
    }
  };

  return (
    <div
      class="settings-backdrop"
      data-testid="chord-dialog"
      // The canvas wrapper delegates click handling (P1.6) — dialog
      // clicks must NOT bubble through to it (the stray-placement bug
      // the P3.6 auto-fill e2e surfaced; the ContextMenu precedent).
      role="dialog"
      aria-modal="true"
      aria-label={target.mode === 'insert' ? 'Insert chord' : 'Edit chord'}
      onClick={(event) => event.stopPropagation()}
    >
      <div class="settings-card chord-dialog-card" ref={cardRef}>
        <h2 class="settings-title">
          {target.mode === 'insert' ? 'Insert chord' : 'Edit chord'}
        </h2>
        <p class="sidebar-note" data-testid="chord-dialog-position">
          Measure {target.measureIndex + 1} · position {target.position} of{' '}
          {target.positionsPerMeasure}
        </p>
        <input
          class="chord-dialog-input"
          data-testid="chord-dialog-input"
          type="text"
          value={symbol}
          placeholder="e.g. Am, F#m7, C/E"
          aria-label="Chord symbol"
          aria-invalid={showInvalid}
          autoFocus
          onInput={(event) =>
            setSymbol((event.target as HTMLInputElement).value)
          }
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              submit();
            }
          }}
        />
        {showInvalid ? (
          <p class="chord-dialog-error" data-testid="chord-dialog-error">
            Not a chord symbol: root A–G (+ #/b), then suffix characters (m, 7,
            sus, add, /bass…) — 12 characters max, no spaces.
          </p>
        ) : null}
        {shape !== null ? (
          <div class="chord-dialog-preview" data-testid="chord-dialog-preview">
            <ChordDiagramGlyph shape={shape} />
          </div>
        ) : (
          <p class="sidebar-note">No diagram for this symbol yet.</p>
        )}
        <div
          class="chord-dialog-palette"
          data-testid="chord-dialog-palette"
          aria-label="Chord palette"
        >
          {paletteShapes.map((candidate) => (
            <button
              key={candidate.name}
              type="button"
              class="chord-library-item chord-dialog-palette-item"
              data-chord-shape={candidate.name}
              title={`Insert ${candidate.name}`}
              aria-label={`Insert ${candidate.name}`}
              onClick={() => setSymbol(candidate.name)}
            >
              <ChordDiagramGlyph shape={candidate} />
            </button>
          ))}
        </div>
        <div class="settings-actions">
          <button
            type="button"
            data-testid="chord-dialog-ok"
            disabled={!valid}
            onClick={submit}
          >
            {target.mode === 'insert' ? 'Insert' : 'Save'}
          </button>
          <button
            type="button"
            data-testid="chord-dialog-manage"
            onClick={() => setManagerOpen(true)}
          >
            Manage chords…
          </button>
          <button
            type="button"
            data-testid="chord-dialog-cancel"
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
        {managerOpen ? (
          <ChordManagerDialog onClose={() => setManagerOpen(false)} />
        ) : null}
      </div>
    </div>
  );
}
