/**
 * Instrument inventory dialog (owner review, post-P3.6; P5.15 logic).
 *
 * The Tracks section's "Manage Instruments…" button opens this
 * surface. It is now two lists:
 *  - BUILT-INS (read-only, TRIMMED): ONE compact line per instrument —
 *    name + the default tuning's string count. The owner's space
 *    budget (verbatim report): this window can't edit/create tunings,
 *    so the preset family (preset names, per-preset counts, the
 *    default marker) is information this surface can't act on — it is
 *    dropped here; Add-track owns preset choice (the default preset is
 *    pre-selected there). The registry deep-freezes built-ins (P1
 *    review item 8) — they are never editable/deletable here.
 *  - CUSTOM (device-local): instruments the owner added, persisted in
 *    customInstrumentsStore (the customTuningsStore pattern — local
 *    localStorage). ADD (name + string count + per-string tunings via
 *    the shared TuningStringsEditor), EDIT and DELETE (confirm step)
 *    live here; the inventory list reflects the store.
 *
 * CUSTOM INSTRUMENTS RIDE THE REGISTRY: a custom instrument is
 * registered in the instrument registry (customInstrumentsStore owns
 * that), so the Add-track dialog — which reads
 * `listInstrumentDefinitions()` — lists it automatically with no
 * change of its own. This dialog distinguishes built-in from custom
 * by the store's ids.
 *
 * TRACK-CAPTURE DECISION (recorded, P5.15): editing a custom
 * instrument edits the PRESET DEFINITION only. Tracks capture their
 * tuning at add time (buildInstrumentRef copies it), so an existing
 * track keeps the tuning it was created with — the manager never
 * rewrites live tracks. Deleting a custom instrument in use is
 * allowed: the tracks keep their captured tuning (they render/play
 * from the ref, not a registry lookup); the confirm says so.
 *
 * Escape/outside-click cancels via the shared useDismiss; the add/
 * edit form and the delete confirm are inline (the view owns
 * window.confirm — the store stays DOM-free, the sidebar precedent).
 * NESTED-DIALOG GATING (review round): useDismiss listens on the
 * window in CAPTURE — one Escape would fire BOTH the parent's and the
 * form's sibling listeners (both surfaces close), so the parent's
 * dismissal is gated on formMode === null. The inline form is
 * ESCAPE-ONLY (no window-level outside-click dismissal): clicking
 * elsewhere in the dialog mid-edit must not silently discard the
 * draft — Escape/Cancel/Submit own it (recorded decision).
 */

import { useRef, useState } from 'preact/hooks';
import { listInstrumentDefinitions } from '../../core/instruments/registry';
import type { InstrumentDefinition } from '../../core/instruments/types';
import { editorStore } from '../state/editorStore';
import {
  customInstrumentActions,
  useCustomInstruments,
  type CustomInstrumentEntry,
} from '../state/customInstrumentsStore';
import type { Tuning } from '../../core/model/types';
import { TuningStringsEditor, deriveTuningNames } from './TuningStringsEditor';
import { useDismiss } from './useDismiss';

/** A sane first guess for a brand-new custom instrument: the guitar's
 *  open strings (the owner corrects count + pitches — same spirit as
 *  the string-count stepper's octave seeding). */
const SEED_STRINGS: readonly number[] = [40, 45, 50, 55, 59, 64];

/** The string count of an instrument's DEFAULT tuning — the one number
 *  this window shows per built-in (the owner's trim: the window can't
 *  act on the preset family, so the default is the honest summary).
 *  registerInstrument validates defaultPresetId ∈ presets, so the find
 *  always hits; the fallback keeps the helper total for hand-rolled
 *  test registrations that bypass validation. */
function defaultTuningStringCount(definition: InstrumentDefinition): number {
  const preset =
    definition.presets.find((p) => p.id === definition.defaultPresetId) ??
    definition.presets[0];
  return preset.tuning.strings.length;
}

/** The add/edit form: a name field + the shared per-string tuning
 *  editor. `initial` seeds an edit; absent = add. */
function CustomInstrumentForm({
  initial,
  onCancel,
  onSubmit,
}: {
  readonly initial: CustomInstrumentEntry | null;
  readonly onCancel: () => void;
  readonly onSubmit: (name: string, tuning: Tuning) => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [strings, setStrings] = useState<number[]>(() =>
    initial ? [...initial.tuning.strings] : [...SEED_STRINGS],
  );
  const cardRef = useRef<HTMLDivElement>(null);
  // ESCAPE-ONLY dismissal (recorded review-round decision): an INLINE
  // form must NOT be dismissed by an outside press — the true
  // draft-loss path was the BACKDROP click riding the PARENT's
  // listener (review round 2 corrected this rationale). While the
  // form is open the parent's gate disables its pointerdown listener
  // too, so BACKDROP CLICKS ARE INERT — the draft survives until
  // Escape/Cancel/Submit decides. Escape/Cancel/Submit own the form's
  // dismissal, and the parent gate keeps one Escape from closing both
  // surfaces (window-level capture listeners all fire on the same
  // keypress).
  useDismiss(cardRef, onCancel, true, {
    dismissOnOutsidePointerDown: false,
  });

  const submit = (): void => {
    const tuning: Tuning = {
      strings: [...strings],
      names: deriveTuningNames(strings),
    };
    onSubmit(name, tuning);
  };

  return (
    <div
      class="inventory-form"
      ref={cardRef}
      data-testid="inventory-custom-form"
    >
      <h3 class="inventory-form-title">
        {initial === null ? 'Add custom instrument' : 'Edit custom instrument'}
      </h3>
      <label class="auth-field">
        <span class="auth-field-label">Name</span>
        <input
          type="text"
          data-testid="inventory-custom-name"
          placeholder="e.g. Drop-C Banjo"
          value={name}
          onInput={(event) => setName((event.target as HTMLInputElement).value)}
        />
      </label>
      <TuningStringsEditor
        strings={strings}
        order={[...strings.keys()].reverse()}
        onStringsChange={setStrings}
      />
      <div class="settings-actions">
        <button
          type="button"
          class="auth-submit"
          data-testid="inventory-custom-save"
          disabled={name.trim() === ''}
          onClick={submit}
        >
          {initial === null ? 'Add instrument' : 'Save changes'}
        </button>
        <button
          type="button"
          data-testid="inventory-custom-cancel"
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

export function InstrumentInventoryDialog({
  onClose,
}: {
  readonly onClose: () => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  // Which form is open: null = none, 'add' = the add form, or the ID
  // of the custom instrument being edited.
  const [formMode, setFormMode] = useState<string | null>(null);
  // NESTED-DIALOG GATING (review round): useDismiss listens on the
  // window in CAPTURE — stopPropagation does NOT stop a sibling
  // listener, so while the inline form is mounted ONE Escape would
  // fire both dismissal listeners (both surfaces close). The parent's
  // dismissal is therefore GATED on formMode === null: the form owns
  // Escape while open (and has no outside-click dismissal of its own
  // — see its useDismiss options).
  useDismiss(cardRef, onClose, formMode === null);
  // Subscribing to the store re-renders the dialog on every custom
  // mutation; the registry read below then sees the new definition.
  const customEntries = useCustomInstruments();
  const customIds = new Set(customEntries.map((entry) => entry.id));
  const builtIns = listInstrumentDefinitions().filter(
    (definition) => !customIds.has(definition.id),
  );
  const [formError, setFormError] = useState<string | null>(null);
  const editingEntry =
    formMode !== null && formMode !== 'add'
      ? (customEntries.find((entry) => entry.id === formMode) ?? null)
      : null;

  const submitForm = (name: string, tuning: Tuning): void => {
    const result =
      editingEntry !== null
        ? customInstrumentActions.update(editingEntry.id, name, tuning)
        : customInstrumentActions.add(name, tuning);
    if (result.ok) {
      setFormMode(null);
      setFormError(null);
    } else {
      // Refusals (empty/duplicate name, invalid tuning) keep the form
      // open WITH the reason on screen (a silent no-op reads as a
      // broken button).
      setFormError(result.error);
    }
  };

  const confirmRemove = (entry: CustomInstrumentEntry): void => {
    const state = editorStore.getState();
    const usedBy = state.document.tracks.filter(
      (track) => track.instrument.instrumentId === entry.id,
    ).length;
    const usageNote =
      usedBy > 0
        ? ` ${usedBy} track${usedBy === 1 ? '' : 's'} use it — they keep their captured tuning but lose the registry entry.`
        : '';
    // The view owns window.confirm (the sidebar track-remove
    // precedent); the store stays DOM-free.
    if (
      window.confirm(
        `Delete custom instrument "${entry.name}"?${usageNote} This cannot be undone.`,
      )
    ) {
      customInstrumentActions.remove(entry.id);
    }
  };

  return (
    <div
      class="settings-backdrop"
      data-testid="instrument-inventory"
      role="dialog"
      aria-modal="true"
      aria-label="Instrument inventory"
    >
      <div class="settings-card inventory-card" ref={cardRef}>
        <h2 class="settings-title">Instruments</h2>
        <p class="inventory-note">
          Built-ins are read-only — choose their tuning when you add a track.
          Custom instruments are device-local (this browser): add, edit and
          delete them here; they appear in the Add-track list.
        </p>

        {/* ONE compact line per built-in (owner space budget): name left,
            default-tuning string count right. No buttons — the row is
            informational; preset choice lives in Add-track. */}
        <section class="inventory-instrument" aria-label="Built-in instruments">
          <h3>Built-in</h3>
          <ul>
            {builtIns.map((definition) => (
              <li class="inventory-built-in-row" key={definition.id}>
                <span class="inventory-built-in-name">{definition.name}</span>
                <span class="inventory-built-in-strings">
                  {defaultTuningStringCount(definition)} strings
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section class="inventory-instrument inventory-custom">
          <h3>Custom</h3>
          {customEntries.length === 0 ? (
            <p class="inventory-note" data-testid="inventory-custom-empty">
              No custom instruments yet.
            </p>
          ) : (
            <ul>
              {customEntries.map((entry) => (
                <li class="inventory-custom-row" key={entry.id}>
                  {/* Review round 5822ed0: the count rides its OWN
                      nowrap span — a long name ellipsizes the NAME,
                      never the actionable string count. */}
                  <span class="inventory-custom-name">
                    <span class="inventory-custom-name-text">{entry.name}</span>
                    <span class="inventory-custom-count">
                      {' — '}
                      {entry.tuning.strings.length} strings
                    </span>
                  </span>
                  {/* Owner defect (pre-fix): the actions reused the
                      sidebar's STACKED .track-row-actions (width:100% +
                      border-top) — its rule drew OVER the buttons and
                      the pair spanned most of the card. The cluster is
                      its own compact flex: inline-RIGHT, never
                      full-width, no rule of its own. */}
                  <span class="inventory-custom-actions">
                    <button
                      type="button"
                      data-testid={`inventory-custom-edit-${entry.id}`}
                      title={`Edit "${entry.name}"`}
                      onClick={() => setFormMode(entry.id)}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      data-testid={`inventory-custom-remove-${entry.id}`}
                      title={`Delete "${entry.name}"`}
                      onClick={() => confirmRemove(entry)}
                    >
                      🗑
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {formMode === null ? (
            <button
              type="button"
              class="inventory-custom-add"
              data-testid="inventory-custom-add"
              onClick={() => {
                setFormError(null);
                setFormMode('add');
              }}
            >
              ＋ Add custom instrument…
            </button>
          ) : null}
        </section>

        {formError !== null ? (
          <p
            class="auth-form-error"
            role="alert"
            data-testid="inventory-custom-error"
          >
            {formError}
          </p>
        ) : null}
        {formMode !== null ? (
          <CustomInstrumentForm
            initial={editingEntry}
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
            data-testid="instrument-inventory-close"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
