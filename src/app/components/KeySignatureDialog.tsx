/**
 * Key-signature change dialog (P3.4; FR-3.1.2 mid-song completion).
 *
 * Opens from the measure-scope context menu ("Key signature at this
 * measure…") anchored at the right-clicked measure; the event anchors
 * there (upsert — an existing change at the measure is replaced).
 *
 * The vocabulary is the TEF-encodable set (core/tef/tables
 * KEY_SIGNATURE_VOCABULARY — the circle-of-fifths tables cover
 * ±1..7 sharps/flats): a key outside it has no TEF byte and would
 * fail the serializer at export, so the UI never offers one.
 * "No key signature" REMOVES the event at the measure (the 03
 * optional shape — absent = no key set); it is the key-removal path
 * (time signatures have no "none" value — a song always carries a
 * signature — hence the menu's asymmetry: ts gets a remove row, key
 * gets this option).
 *
 * P3.4 review guards (the silent-no-op traps):
 *  - "No key signature" is DISABLED when no key event is anchored at
 *    the measure — the removal path only applies when there is an
 *    event here to remove (otherwise the measure's key comes from an
 *    earlier event or nothing is set, and "removing" would be a
 *    silent no-op).
 *  - Submit is disabled when nothing would change (the ts dialog's
 *    unchanged pattern): re-confirming the pre-fill would anchor a
 *    redundant event (or remove nothing) and burn an undo entry for
 *    zero musical change.
 *
 * Escape/outside-click cancels via the shared useDismiss; Enter
 * submits (the ChordDialog pattern).
 */

import { useRef, useState } from 'preact/hooks';
import { KEY_SIGNATURE_VOCABULARY } from '../../core/tef/tables';
import { useDismiss } from './useDismiss';

const NO_KEY_VALUE = '__no_key__';

export interface KeySignatureDialogTarget {
  readonly measureIndex: number;
  /** The measure's CURRENT effective key (pre-fill); null = no key. */
  readonly initialKey: string | null;
  /** Whether a key event is anchored EXACTLY at this measure. The
   *  "No key signature" removal path needs one (P3.4 review guard). */
  readonly hasAnchoredKeyEvent: boolean;
}

export function KeySignatureDialog({
  target,
  onSubmit,
  onCancel,
}: {
  readonly target: KeySignatureDialogTarget;
  /** null = "No key signature" (remove the event at the measure). */
  readonly onSubmit: (key: string | null) => void;
  readonly onCancel: () => void;
}) {
  const initial =
    target.initialKey !== null &&
    KEY_SIGNATURE_VOCABULARY.includes(target.initialKey)
      ? target.initialKey
      : NO_KEY_VALUE;
  const [key, setKey] = useState(initial);
  const cardRef = useRef<HTMLFormElement>(null);
  useDismiss(cardRef, onCancel, true);

  // P3.4 review: submitting is only enabled when it CHANGES something
  // (the ts dialog's unchanged pattern). "No key signature" without an
  // anchored event removes nothing; re-confirming the pre-fill would
  // burn an undo entry on a redundant event.
  const unchanged =
    key === NO_KEY_VALUE ? !target.hasAnchoredKeyEvent : key === initial;
  const unchangedReason =
    key === NO_KEY_VALUE
      ? 'No key event is anchored at this measure — there is nothing to remove'
      : 'The measure already carries this key';

  return (
    <div
      class="settings-backdrop"
      data-testid="key-signature-dialog"
      // The canvas wrapper delegates click handling (P1.6) — dialog
      // clicks must NOT bubble through to it (the stray-placement bug
      // the P3.6 auto-fill e2e surfaced; the ContextMenu precedent).
      role="dialog"
      aria-modal="true"
      aria-label={`Key signature at measure ${target.measureIndex + 1}`}
      onClick={(event) => event.stopPropagation()}
    >
      <form
        class="settings-card"
        ref={cardRef}
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(key === NO_KEY_VALUE ? null : key);
        }}
      >
        <h2 class="settings-title">
          Key signature at measure {target.measureIndex + 1}
        </h2>
        <p class="sidebar-note">
          The change takes effect at this measure and governs every measure
          after it (FR-3.1.2). Keys are display metadata — the tab stays
          positional (FR-3.3.3).
        </p>
        {!target.hasAnchoredKeyEvent ? (
          <p class="sidebar-note" data-testid="key-dialog-no-event-note">
            {target.initialKey !== null
              ? `No key event is anchored at this measure — it reads "${target.initialKey}" from an earlier change, so "No key signature" is unavailable (there is nothing here to remove).`
              : 'No key event is anchored at this measure and no key is set — pick a key to anchor one here.'}
          </p>
        ) : null}
        <label class="auth-field">
          <span class="auth-field-label">Key</span>
          <select
            data-testid="key-dialog-select"
            aria-label="Key signature"
            value={key}
            onChange={(event) =>
              setKey((event.target as HTMLSelectElement).value)
            }
          >
            <option value={NO_KEY_VALUE} disabled={!target.hasAnchoredKeyEvent}>
              No key signature
            </option>
            {KEY_SIGNATURE_VOCABULARY.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <div class="settings-actions">
          <button
            type="submit"
            class="auth-submit"
            data-testid="key-dialog-confirm"
            disabled={unchanged}
            title={unchanged ? unchangedReason : undefined}
          >
            {key === NO_KEY_VALUE ? 'Remove key' : `Set key ${key}`}
          </button>
          <button
            type="button"
            data-testid="key-dialog-cancel"
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
