/**
 * Chord manager dialog (P5.16).
 *
 * The manager surface for the chord library, opened from the chord
 * dialog's "Manage chords…" row (entry-point decision, recorded:
 * the chord dialog is where the library is consumed, so the manage
 * affordance lives there — not the library appbar, which is far from
 * chord work).
 *
 * Lists the MERGED library (built-ins + custom, customChordsStore's
 * merge rule: custom wins name collisions, built-ins keep their
 * browse order) with a search filter. Built-in presets are READ-ONLY
 * (a frozen module constant — core/chords is out of scope); custom
 * chords can be ADDED (name + fret diagram), EDITED and DELETED
 * (confirm step, the view-owns-window.confirm precedent).
 *
 * AUTHORING CONVENTION (owner report — SUPERSEDES the recorded
 * guitar-box decision, verbatim: "the chords displaying are correct,
 * but when I click 'Add custom chord...' it goes back to the 6 guitar
 * strings even though I had the 5 string banjo selected."): the form
 * authors against the SELECTED TRACK's instrument — the box shows the
 * instrument's CHORD-BOOK string set (the diagram convention: banjo
 * drone-omitted 4 strings, mandolin course-collapsed, guitar 6), the
 * neck edits authored frets against it, and the entry STORES that
 * reference (customChordsStore's schema). The list glyphs and the
 * form preview still RE-VOICE per the selected track's tuning through
 * the same machinery the sidebar rides (chordVoicing.ts —
 * diagramTuningForTrack + deriveShapeForTuning, generalized with the
 * optional reference tuning), so a banjo-authored custom chord renders
 * as authored on banjo and derives on guitar. EDIT re-authors within
 * the entry's own reference (recorded judgment — the stored frets only
 * make sense in their box; see customChordsStore's module doc), with
 * the preview re-voicing to the selected track (the pair shows the
 * derivation live on a mismatched edit).
 *
 * CONTEXT: the manager never opens standalone — its only render site
 * is inside ChordDialog (the managerOpen gate), so it reads the
 * same selected-track reference the parent dialog does
 * (chordVoicing.ts — no standalone fallback posture exists).
 *
 * Name rules (customChordsStore): the name must be a valid chord
 * symbol (the palette inserts it AS a symbol) and must not duplicate
 * another custom chord (case-sensitive); built-in collisions are
 * allowed — the custom shape shadows the book's (merge rule).
 */

import { useMemo, useRef, useState } from 'preact/hooks';
import {
  BUILT_IN_CHORD_LIBRARY,
  deriveShapeForTuning,
  sortChordShapesForDisplay,
  type ChordShape,
} from '../../core/chords/library';
import type { Tuning } from '../../core/model/types';
import {
  CUSTOM_CHORD_MAX_FRET,
  customChordActions,
  mergeChordLibrary,
  referenceStringLabels,
  resolveAuthoringReference,
  useCustomChords,
  type CustomChordAuthoringRef,
  type CustomChordEntry,
} from '../state/customChordsStore';
import { useSelectedTrackAuthoringReference } from './chordVoicing';
import { ChordDiagramGlyph } from './ChordDiagramGlyph';
import {
  NECK_LINE_STROKE_PX,
  NECK_MARKER_HALF_PX,
  NECK_MARKER_STROKE_PX,
  NECK_NUT_STROKE_PX,
  computeNeckGeometry,
  hitTestNeck,
  neckPointFromClient,
  neckStateText,
  nextLadderValue,
  resolveNeckGesture,
  type NeckGestureOptions,
  type NeckHitTarget,
} from './chordNeck';
import { useDismiss } from './useDismiss';

/** The add form's default seed: an open A-minor box on the guitar
 *  reference, derived into whatever box the form authors against (the
 *  guitar box renders it untouched — the identity promise). */
const DEFAULT_BOX_SEED: ChordShape = { name: '—', frets: [-1, 0, 2, 2, 1, 0] };

/** The add/edit form: a name field + the VISUAL NECK editor (owner
 *  request — click-to-fret / cap-toggle / dot-release / keyboard
 *  ladder; the six per-string dropdowns are RETIRED, see chordNeck.ts)
 *  + a live glyph preview. `initial` seeds an edit. The form authors
 *  against `formBox` — the form's authoring box (the SELECTED
 *  TRACK's chord-book box on add; the entry's own reference on
 *  edit — review round 76dcb75 renamed the prop away from the
 *  hook's `authoringReference` name)
 *  on add, the entry's own reference on edit (recorded judgment). */
function ChordForm({
  initial,
  formBox,
  diagramTuning,
  onCancel,
  onSubmit,
}: {
  readonly initial: CustomChordEntry | null;
  /** The box the form authors against (string count + labels + the
   *  reference the frets are stored against). */
  readonly formBox: CustomChordAuthoringRef;
  /** The selected track's diagram tuning — the preview re-voices the
   *  authored box through it (identity when the entry is authored for
   *  this track's instrument). */
  readonly diagramTuning: Tuning;
  readonly onCancel: () => void;
  readonly onSubmit: (name: string, frets: number[]) => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  // Review round 76dcb75: no memo — the add path mints a fresh
  // reference object every render, so the deps changed every render
  // and the memo recomputed every render (a placebo); a six-element
  // map needs no caching.
  const stringLabels = referenceStringLabels(formBox);
  const [frets, setFrets] = useState<number[]>(() =>
    initial
      ? [...initial.frets]
      : // A sane first guess: the open A-minor box derived into the
        // authoring box (the guitar box renders it untouched).
        [...deriveShapeForTuning(DEFAULT_BOX_SEED, formBox.tuning).frets],
  );
  const cardRef = useRef<HTMLDivElement>(null);
  // ESCAPE-ONLY dismissal (recorded review-round decision): an INLINE
  // form must NOT be dismissed by an outside press — the true
  // draft-loss path was the BACKDROP click riding the PARENT's
  // listener (the search box was always inside the parent card, so
  // it never lost drafts; review round 2 corrected this rationale).
  // While the form is open the parent's gate disables its pointerdown
  // listener too, so BACKDROP CLICKS ARE INERT — the draft survives
  // until Escape/Cancel/Submit decides. Escape/Cancel/Submit own the
  // form's dismissal, and the parent gate keeps one Escape from
  // closing both surfaces (window-level capture listeners all fire
  // on the same keypress).
  useDismiss(cardRef, onCancel, true, {
    dismissOnOutsidePointerDown: false,
  });

  // The neck editor's geometry rides the glyph family's metrics
  // (chordNeck.ts); recomputed per fret change — the preview glyph
  // below stays live from the same array.
  const geometry = useMemo(() => computeNeckGeometry(frets), [frets]);
  const neckSvgRef = useRef<SVGSVGElement>(null);

  const neckHitFromEvent = (event: {
    readonly clientX: number;
    readonly clientY: number;
  }): NeckHitTarget | null => {
    const svg = neckSvgRef.current;
    if (svg === null) {
      return null;
    }
    const point = neckPointFromClient(
      event.clientX,
      event.clientY,
      svg.getBoundingClientRect(),
      geometry,
    );
    return point === null ? null : hitTestNeck(point.x, point.y, geometry);
  };

  const applyNeckGesture = (
    target: NeckHitTarget,
    options: NeckGestureOptions,
  ): void => {
    setFrets((current) =>
      current.map((value, index) =>
        index === target.stringIndex
          ? resolveNeckGesture(value, target, options)
          : value,
      ),
    );
  };

  return (
    <div
      class="chord-manager-form"
      ref={cardRef}
      data-testid="chord-manager-form"
    >
      <h3 class="inventory-form-title">
        {initial === null ? 'Add custom chord' : 'Edit custom chord'}
      </h3>
      <p class="inventory-note" data-testid="chord-form-note">
        The box shows the instrument&apos;s chord-book string set — banjo omits
        the 5th drone string, as every banjo chord book does; standard guitar
        renders the 6-string box untouched. The neck edits the authored frets
        (stored against this reference); the preview below RE-VOICES the shape
        for the selected track&apos;s tuning — the two coincide when the entry
        is authored for this track&apos;s instrument.
      </p>
      <label class="auth-field">
        <span class="auth-field-label">Name (chord symbol)</span>
        <input
          type="text"
          data-testid="chord-manager-name"
          placeholder="e.g. Am, Cadd9"
          value={name}
          onInput={(event) => setName((event.target as HTMLInputElement).value)}
        />
      </label>
      <div class="chord-neck-editor" data-testid="chord-neck-editor">
        {/* The neck rides the preview glyph's diagram family (vertical
            strings, horizontal fret lines, dots, X/O caps above the
            nut) — one visual language, two canvases. The SVG is the
            POINTER surface (aria-hidden); the six slider stops below
            carry the assistive-tech semantics. */}
        <svg
          ref={neckSvgRef}
          class="chord-neck-svg"
          data-testid="chord-neck"
          width={geometry.width}
          height={geometry.height}
          viewBox={`0 0 ${geometry.width} ${geometry.height}`}
          aria-hidden="true"
          onClick={(event) => {
            // The dblclick gesture owns double-clicks: suppress the
            // second single-click so the cap/cell gestures do not
            // double-fire underneath it (recorded ruling).
            if (event.detail >= 2) {
              return;
            }
            const target = neckHitFromEvent(event);
            if (target !== null) {
              applyNeckGesture(target, {
                release: false,
                shiftKey: event.shiftKey,
              });
            }
          }}
          onDblClick={(event) => {
            // Only the dot gesture rides dblclick (recorded): cap and
            // cell were already acted on by their single clicks.
            const target = neckHitFromEvent(event);
            if (target !== null && target.kind === 'dot') {
              applyNeckGesture(target, { release: true, shiftKey: false });
            }
          }}
        >
          {/* Transparent cell rects: e2e addressing + click affordance.
              The geometric hit test decides what a click means — the
              rects ride the SAME geometry, so they cannot disagree
              with it. */}
          {frets.map((_fret, stringIndex) => (
            <g key={`cells-${stringIndex}`}>
              {Array.from({ length: geometry.fretCount }, (_row, rowIndex) => (
                <rect
                  key={`cell-${stringIndex}-${rowIndex}`}
                  data-testid={`chord-neck-cell-${stringIndex}-${rowIndex + 1}`}
                  x={
                    geometry.stringXs[stringIndex] - geometry.stringSpacing / 2
                  }
                  y={geometry.fretRowYs[rowIndex]}
                  width={geometry.stringSpacing}
                  height={geometry.fretHeight}
                  fill="transparent"
                />
              ))}
            </g>
          ))}
          {/* Fret rows + the nut (the glyph's idiom: thin rows, thick
              nut over the top line). */}
          {/* Decorative strokes are pointer-inert: the transparent
              rects + dots are the hit surfaces (the geometric hit
              test decides meaning), so a click aimed at a cell centre
              never lands on a string line first. */}
          {geometry.fretRowYs.map((y, index) => (
            <line
              key={`row-${index}`}
              x1={geometry.stringXs[0]}
              y1={y}
              x2={geometry.stringXs[geometry.stringXs.length - 1] ?? 0}
              y2={y}
              stroke="currentColor"
              strokeWidth={NECK_LINE_STROKE_PX}
              opacity={0.7}
              pointerEvents="none"
            />
          ))}
          <line
            x1={geometry.stringXs[0]}
            y1={geometry.gridTopY}
            x2={geometry.stringXs[geometry.stringXs.length - 1] ?? 0}
            y2={geometry.gridTopY}
            stroke="currentColor"
            strokeWidth={NECK_NUT_STROKE_PX}
            pointerEvents="none"
          />
          {/* String lines (nut → last fret row, the glyph's span). */}
          {geometry.stringXs.map((x, index) => (
            <line
              key={`string-${index}`}
              x1={x}
              y1={geometry.gridTopY}
              x2={x}
              y2={geometry.fretRowYs[geometry.fretRowYs.length - 1]}
              stroke="currentColor"
              strokeWidth={NECK_LINE_STROKE_PX}
              opacity={0.7}
              pointerEvents="none"
            />
          ))}
          {/* Finger dots (addressable: the e2e release pins click them). */}
          {geometry.dots.map((dot) => (
            <circle
              key={`dot-${dot.stringIndex}`}
              data-testid={`chord-neck-dot-${dot.stringIndex}`}
              cx={dot.x}
              cy={dot.y}
              r={geometry.dotRadius}
              fill="currentColor"
            />
          ))}
          {/* Cap zone: per-string hit rect + the glyph's X/O markers
              (a fretted string carries NO marker — its cap zone is
              inert; muting it is the documented two-step path). */}
          {frets.map((fret, stringIndex) => {
            const x = geometry.stringXs[stringIndex];
            return (
              <g key={`cap-${stringIndex}`}>
                <rect
                  data-testid={`chord-neck-cap-${stringIndex}`}
                  x={x - geometry.stringSpacing / 2}
                  y={0}
                  width={geometry.stringSpacing}
                  height={geometry.gridTopY}
                  fill="transparent"
                />
                {fret === -1 ? (
                  <g
                    stroke="currentColor"
                    strokeWidth={NECK_MARKER_STROKE_PX}
                    fill="none"
                    pointerEvents="none"
                  >
                    <line
                      x1={x - NECK_MARKER_HALF_PX}
                      y1={geometry.capCenterY - NECK_MARKER_HALF_PX}
                      x2={x + NECK_MARKER_HALF_PX}
                      y2={geometry.capCenterY + NECK_MARKER_HALF_PX}
                    />
                    <line
                      x1={x + NECK_MARKER_HALF_PX}
                      y1={geometry.capCenterY - NECK_MARKER_HALF_PX}
                      x2={x - NECK_MARKER_HALF_PX}
                      y2={geometry.capCenterY + NECK_MARKER_HALF_PX}
                    />
                  </g>
                ) : fret === 0 ? (
                  <circle
                    cx={x}
                    cy={geometry.capCenterY}
                    r={NECK_MARKER_HALF_PX}
                    stroke="currentColor"
                    strokeWidth={NECK_MARKER_STROKE_PX}
                    fill="none"
                    pointerEvents="none"
                  />
                ) : null}
              </g>
            );
          })}
        </svg>
        {/* The keyboard ladder: ONE slider stop per string (Tab walks
            them in string order; arrows edit the value live). */}
        <div class="chord-neck-stops" data-testid="chord-neck-stops">
          {frets.map((fret, index) => (
            <div
              key={index}
              class="chord-neck-stop"
              role="slider"
              tabIndex={0}
              data-testid={`chord-neck-stop-${index}`}
              aria-label={`String ${stringLabels[index]} — ${neckStateText(fret)}`}
              aria-orientation="vertical"
              aria-valuemin={-1}
              aria-valuemax={CUSTOM_CHORD_MAX_FRET}
              aria-valuenow={fret}
              aria-valuetext={neckStateText(fret)}
              onKeyDown={(event) => {
                // Arrows only, live, no commit key (recorded): the
                // walk clamps at the ladder's ends (no wrap).
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
                  return;
                }
                event.preventDefault();
                // Review round afdd9b8 fix 1: the step reads the
                // FRESHEST frets through a functional updater (the
                // house form for every transition here — the click +
                // dblclick pair of one gesture can land before a
                // re-render) — the closure's `fret` drops a step
                // under two synchronous arrows.
                setFrets((current) =>
                  current.map((value, i) =>
                    i === index
                      ? nextLadderValue(
                          value,
                          event.key === 'ArrowDown' ? 1 : -1,
                        )
                      : value,
                  ),
                );
              }}
            >
              <span class="chord-neck-stop-label">{stringLabels[index]}</span>
              <span class="chord-neck-stop-state">{neckStateText(fret)}</span>
            </div>
          ))}
        </div>
        <p class="inventory-note" data-testid="chord-neck-help">
          Click a fret space to fret a string; click its cap mark (✕ / ○ above
          the nut) to toggle muted ⇄ open; double-click or shift+click a fretted
          dot to release it to open. Double-clicking a MUTED string's empty cell
          nets open (the first click frets, the dblclick releases). A fretted
          string mutes in TWO steps — release the dot first, then toggle its
          cap. The string stops take ArrowUp / ArrowDown live (muted → open →
          fret 1…
          {CUSTOM_CHORD_MAX_FRET}, clamped at the ends).
        </p>
      </div>
      <div class="chord-manager-preview" data-testid="chord-manager-preview">
        {/* The preview re-voices the authored box for the SELECTED
            track, measured against the form's authoring reference (the
            neck above edits the authored frets — on a mismatched edit
            the pair shows the derivation live; on add they coincide). */}
        <ChordDiagramGlyph
          shape={deriveShapeForTuning(
            { name: name.trim() === '' ? '—' : name.trim(), frets },
            diagramTuning,
            formBox.tuning,
          )}
        />
      </div>
      <div class="settings-actions">
        <button
          type="button"
          class="auth-submit"
          data-testid="chord-manager-save"
          disabled={name.trim() === ''}
          onClick={() => onSubmit(name, frets)}
        >
          {initial === null ? 'Add chord' : 'Save changes'}
        </button>
        <button
          type="button"
          data-testid="chord-manager-cancel"
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

export function ChordManagerDialog({
  onClose,
}: {
  readonly onClose: () => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  // Which form is open: null = none, 'add' = the add form, or the ID
  // of the custom chord being edited.
  const [formMode, setFormMode] = useState<string | null>(null);
  // NESTED-DIALOG GATING (review round): useDismiss listens on the
  // window in CAPTURE — stopPropagation does NOT stop a sibling
  // listener, so while the inline form is mounted ONE Escape would
  // fire both dismissal listeners (both surfaces close). The parent's
  // dismissal is therefore GATED on formMode === null: the form owns
  // Escape while open (and has no outside-click dismissal of its own
  // — see its useDismiss options).
  useDismiss(cardRef, onClose, formMode === null);
  // Subscribing re-renders on every custom mutation; the merged read
  // below reflects the fresh list.
  const customChords = useCustomChords();
  // Memoized on the custom list (review-round perf): the search input
  // re-renders per keystroke — rebuilding the merged library every
  // render is waste the memo removes (customChords is identity-stable
  // between mutations — the store replaces it immutably).
  // Display order (owner lane, chord-list ordering): the LIST renders
  // the merged library ALPHABETICALLY through the shared helper (05
  // FR-11.2 amendment); custom entries join the sorted display list —
  // the merge rule's own order is unchanged and the source arrays are
  // never mutated (sorting is display-only).
  const merged = useMemo(
    () =>
      sortChordShapesForDisplay(
        mergeChordLibrary(BUILT_IN_CHORD_LIBRARY, customChords),
      ),
    [customChords],
  );
  const customNames = new Set(customChords.map((entry) => entry.name));
  // Instrument-aware voicing (owner report): the list glyphs + the
  // form preview re-voice for the selected track's tuning — the same
  // derivation the sidebar and the chord dialog ride (the manager
  // opens inside the chord dialog; one source, no standalone path).
  // The authoring reference (add form's box source) rides the SAME
  // read: its tuning IS the diagram tuning.
  const authoringReference = useSelectedTrackAuthoringReference();
  const diagramTuning = authoringReference.tuning;

  const [query, setQuery] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const editingEntry =
    formMode !== null && formMode !== 'add'
      ? (customChords.find((entry) => entry.id === formMode) ?? null)
      : null;
  // The form's authoring box: the SELECTED TRACK's reference on add
  // (the owner's report — "even though I had the 5 string banjo
  // selected"); the entry's OWN reference on edit (the stored frets
  // only make sense in their box — recorded judgment).
  const formReference =
    editingEntry !== null
      ? resolveAuthoringReference(editingEntry)
      : authoringReference;

  const needle = query.trim().toLowerCase();
  const visible = merged.filter((shape) =>
    shape.name.toLowerCase().includes(needle),
  );

  const submitForm = (name: string, frets: number[]): void => {
    const result =
      editingEntry !== null
        ? customChordActions.update(editingEntry.id, name, frets)
        : customChordActions.add(name, frets, authoringReference);
    if (result.ok) {
      setFormMode(null);
      setFormError(null);
    } else {
      setFormError(result.error);
    }
  };

  const confirmRemove = (entry: CustomChordEntry): void => {
    // The view owns window.confirm (the sidebar precedent); the
    // store stays DOM-free. Built-ins never reach here (the row
    // conditionally renders the button).
    if (
      window.confirm(
        `Delete custom chord "${entry.name}"? This cannot be undone.`,
      )
    ) {
      customChordActions.remove(entry.id);
    }
  };

  return (
    <div
      class="settings-backdrop chord-manager-backdrop"
      data-testid="chord-manager"
      role="dialog"
      aria-modal="true"
      aria-label="Chord manager"
      onClick={(event) => event.stopPropagation()}
    >
      <div class="settings-card inventory-card" ref={cardRef}>
        <h2 class="settings-title">Chords</h2>
        <p class="inventory-note">
          Built-in shapes are read-only. Custom chords are device-local (this
          browser) — the chord dialog and the sidebar library show the merged
          list; a custom name shadows a built-in of the same name.
        </p>
        <input
          class="chord-dialog-input"
          type="text"
          data-testid="chord-manager-search"
          placeholder="Search chords…"
          aria-label="Search chords"
          value={query}
          onInput={(event) =>
            setQuery((event.target as HTMLInputElement).value)
          }
        />
        <div class="chord-manager-list" data-testid="chord-manager-list">
          {visible.map((shape) => {
            const isCustom = customNames.has(shape.name);
            const entry = isCustom
              ? customChords.find((candidate) => candidate.name === shape.name)
              : undefined;
            return (
              <div
                class="chord-manager-item"
                key={shape.name}
                data-testid={`chord-manager-item-${shape.name}`}
              >
                {/* The list glyph re-voices per the selected track —
                    custom shapes ride the identical path, measured
                    against their OWN authoring reference (the merged
                    library carries it; built-ins stay
                    guitar-referenced). */}
                <ChordDiagramGlyph
                  shape={deriveShapeForTuning(
                    shape,
                    diagramTuning,
                    shape.authoring?.tuning,
                  )}
                />
                <span class="chord-manager-item-kind">
                  {isCustom ? 'custom' : 'built-in'}
                </span>
                {isCustom && entry !== undefined ? (
                  <span class="track-row-actions">
                    <button
                      type="button"
                      data-testid={`chord-manager-edit-${entry.id}`}
                      title={`Edit "${shape.name}"`}
                      onClick={() => {
                        setFormError(null);
                        setFormMode(entry.id);
                      }}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      data-testid={`chord-manager-remove-${entry.id}`}
                      title={`Delete "${shape.name}"`}
                      onClick={() => confirmRemove(entry)}
                    >
                      🗑
                    </button>
                  </span>
                ) : null}
              </div>
            );
          })}
          {visible.length === 0 ? (
            <p class="inventory-note" data-testid="chord-manager-no-results">
              No chords match “{query}”.
            </p>
          ) : null}
        </div>
        {formMode === null ? (
          <button
            type="button"
            data-testid="chord-manager-add"
            onClick={() => {
              setFormError(null);
              setFormMode('add');
            }}
          >
            ＋ Add custom chord…
          </button>
        ) : null}
        {formError !== null ? (
          <p
            class="auth-form-error"
            role="alert"
            data-testid="chord-manager-error"
          >
            {formError}
          </p>
        ) : null}
        {formMode !== null ? (
          <ChordForm
            initial={editingEntry}
            formBox={formReference}
            diagramTuning={diagramTuning}
            onCancel={() => {
              setFormMode(null);
              setFormError(null);
            }}
            onSubmit={submitForm}
          />
        ) : null}
        <div class="settings-actions">
          <button
            type="button"
            data-testid="chord-manager-close"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
