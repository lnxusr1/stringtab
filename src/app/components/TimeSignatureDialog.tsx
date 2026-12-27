/**
 * Time-signature change dialog (P3.4; FR-3.1.2 mid-song completion).
 *
 * Opens from the measure-scope context menu ("Time signature at this
 * measure…") anchored at the right-clicked measure; the event anchors
 * there (upsert — an existing change at the measure is replaced).
 *
 * Validation is structural by construction: the numerator select
 * offers 1..16 and the denominator the model's powers of two 2..64 —
 * every combination satisfies computeSlotGrid's contract, so the
 * submit button never needs an error state (the command still
 * validates as the boundary's second line). The 1..16 numerator range
 * is a judgment call (05 pins no range; compound meters up to 16/8
 * cover the corpus + real repertoire — 9/8 included).
 *
 * Escape/outside-click cancels via the shared useDismiss; Enter
 * submits (the ChordDialog pattern).
 */

import { useRef, useState } from 'preact/hooks';
import { useDismiss } from './useDismiss';

/** Numerator range offered by the select (judgment call — see doc). */
const NUMERATOR_OPTIONS: readonly number[] = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
];

/** Denominator options: the model's powers of two (03 TimeSignature). */
const DENOMINATOR_OPTIONS: readonly number[] = [2, 4, 8, 16, 32, 64];

export interface TimeSignatureDialogTarget {
  readonly measureIndex: number;
  /** The measure's CURRENT effective signature (pre-fill). */
  readonly initialNumerator: number;
  readonly initialDenominator: number;
}

export function TimeSignatureDialog({
  target,
  onSubmit,
  onCancel,
}: {
  readonly target: TimeSignatureDialogTarget;
  /** Returns false when the change was REFUSED (existing notes do not
   *  fit the new grid downstream) — the dialog then stays open with
   *  an inline message instead of the render degrading. */
  readonly onSubmit: (numerator: number, denominator: number) => boolean | void;
  readonly onCancel: () => void;
}) {
  const [numerator, setNumerator] = useState(
    NUMERATOR_OPTIONS.includes(target.initialNumerator)
      ? target.initialNumerator
      : 4,
  );
  const [refusalMessage, setRefusalMessage] = useState<string | null>(null);
  const [denominator, setDenominator] = useState(
    DENOMINATOR_OPTIONS.includes(target.initialDenominator)
      ? target.initialDenominator
      : 4,
  );
  const cardRef = useRef<HTMLFormElement>(null);
  useDismiss(cardRef, onCancel, true);

  const unchanged =
    numerator === target.initialNumerator &&
    denominator === target.initialDenominator;

  return (
    <div
      class="settings-backdrop"
      data-testid="time-signature-dialog"
      // The canvas wrapper delegates click handling (P1.6) — dialog
      // clicks must NOT bubble through to it (the stray-placement bug
      // the P3.6 auto-fill e2e surfaced; the ContextMenu precedent).
      role="dialog"
      aria-modal="true"
      aria-label={`Time signature at measure ${target.measureIndex + 1}`}
      onClick={(event) => event.stopPropagation()}
    >
      <form
        class="settings-card"
        ref={cardRef}
        onSubmit={(event) => {
          event.preventDefault();
          const applied = onSubmit(numerator, denominator);
          if (applied === false) {
            setRefusalMessage(
              'The notes already entered do not fit the new time ' +
                'signature (this measure onward). Adjust them first, ' +
                'or pick a signature whose grid they fit.',
            );
          }
        }}
      >
        <h2 class="settings-title">
          Time signature at measure {target.measureIndex + 1}
        </h2>
        <p class="sidebar-note">
          The change takes effect at this measure and governs every measure
          after it (FR-3.1.2 — song-wide change events). The measure currently
          reads {target.initialNumerator}/{target.initialDenominator}.
        </p>
        {refusalMessage !== null ? (
          <p
            class="auth-form-error"
            role="alert"
            data-testid="ts-dialog-refusal"
          >
            {refusalMessage}
          </p>
        ) : null}
        <label class="auth-field">
          <span class="auth-field-label">Numerator</span>
          <select
            data-testid="ts-dialog-numerator"
            aria-label="Numerator"
            value={String(numerator)}
            onChange={(event) =>
              setNumerator(Number((event.target as HTMLSelectElement).value))
            }
          >
            {NUMERATOR_OPTIONS.map((value) => (
              <option key={value} value={String(value)}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label class="auth-field">
          <span class="auth-field-label">Denominator</span>
          <select
            data-testid="ts-dialog-denominator"
            aria-label="Denominator"
            value={String(denominator)}
            onChange={(event) =>
              setDenominator(Number((event.target as HTMLSelectElement).value))
            }
          >
            {DENOMINATOR_OPTIONS.map((value) => (
              <option key={value} value={String(value)}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <div class="settings-actions">
          <button
            type="submit"
            class="auth-submit"
            data-testid="ts-dialog-confirm"
            disabled={unchanged}
            title={
              unchanged
                ? 'The measure already carries this signature'
                : undefined
            }
          >
            Set {numerator}/{denominator}
          </button>
          <button
            type="button"
            data-testid="ts-dialog-cancel"
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
