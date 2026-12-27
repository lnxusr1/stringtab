/**
 * Add-track dialog (P3.4; FR-12.3.3).
 *
 * "The add-track dialog picks instrument first, tuning driven by it;
 * the new track becomes selected." The instrument dropdown lists the
 * registry's fretted instruments; the tuning dropdown lists that
 * instrument's presets (re-driven on every instrument change). The
 * new track's name is the store's convention ("Instrument (Preset)");
 * rename lives on the track row.
 *
 * Escape/outside-click cancels via the shared useDismiss (the global
 * shortcut layer never sees the Escape while the dialog is open);
 * Enter submits (the ChordDialog pattern).
 */

import { useRef, useState } from 'preact/hooks';
import { listInstrumentDefinitions } from '../../core/instruments/registry';
import type { FrettedInstrumentDefinition } from '../../core/instruments/types';
import { useDismiss } from './useDismiss';

export function AddTrackDialog({
  onAdd,
  onCancel,
}: {
  readonly onAdd: (instrumentId: string, presetId: string) => void;
  readonly onCancel: () => void;
}) {
  const definitions = listInstrumentDefinitions().filter(
    (definition): definition is FrettedInstrumentDefinition =>
      definition.kind === 'fretted',
  );
  const [instrumentId, setInstrumentId] = useState(definitions[0]?.id ?? '');
  const instrument = definitions.find((d) => d.id === instrumentId);
  // Tuning driven by the instrument (FR-12.3.3): the default preset
  // is the starting point; the dropdown refines it.
  const [presetId, setPresetId] = useState(instrument?.defaultPresetId ?? '');
  const cardRef = useRef<HTMLFormElement>(null);
  useDismiss(cardRef, onCancel, true);

  const submit = (): void => {
    if (instrument && presetId !== '') {
      onAdd(instrument.id, presetId);
    }
  };

  return (
    <div
      class="settings-backdrop"
      data-testid="add-track-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="Add track"
    >
      <form
        class="settings-card"
        ref={cardRef}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <h2 class="settings-title">Add track</h2>
        <p class="sidebar-note">
          Instrument picks the tuning presets; the new track becomes selected.
        </p>
        <label class="auth-field">
          <span class="auth-field-label">Instrument</span>
          <select
            data-testid="add-track-instrument"
            aria-label="Instrument"
            value={instrumentId}
            onChange={(event) => {
              const next = (event.target as HTMLSelectElement).value;
              setInstrumentId(next);
              const definition = definitions.find((d) => d.id === next);
              setPresetId(definition?.defaultPresetId ?? '');
            }}
          >
            {definitions.map((definition) => (
              <option key={definition.id} value={definition.id}>
                {definition.name}
              </option>
            ))}
          </select>
        </label>
        <label class="auth-field">
          <span class="auth-field-label">Tuning</span>
          <select
            data-testid="add-track-tuning"
            aria-label="Tuning preset"
            value={presetId}
            onChange={(event) =>
              setPresetId((event.target as HTMLSelectElement).value)
            }
          >
            {(instrument?.presets ?? []).map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.name}
              </option>
            ))}
          </select>
        </label>
        <div class="settings-actions">
          <button
            type="submit"
            class="auth-submit"
            data-testid="add-track-confirm"
            disabled={instrument === undefined || presetId === ''}
          >
            Add track
          </button>
          <button
            type="button"
            data-testid="add-track-cancel"
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
