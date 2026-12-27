/**
 * Instrument-change migration prompt (P3.4; FR-8.4.2).
 *
 * "Per-track instrument change after song creation (with tuning
 * migration prompts)" — the spec pins the PROMPT, not the internals;
 * this dialog is the recorded policy's user surface:
 *
 *  - **Keep as written** (the positional default): fret numbers stay
 *    exactly as the user wrote them; notes whose string index no
 *    longer exists on the target instrument are dropped (the count is
 *    stated in the dialog — never silent). The product is positional,
 *    not pitch-based: FR-3.3.3's withdrawn transpose rationale
 *    ("offering a control that can produce unplayable output is worse
 *    than not offering it") rejects pitch-preserving fret remapping.
 *  - **Discard notes**: empty the track's measures — the fresh-start
 *    choice when retuning a track from scratch.
 *  - **Cancel**: abort; the document is untouched.
 *
 * The prompt fires ONLY when notes are at risk (the target has fewer
 * strings than the track's notes reference — see the store's
 * instrumentChangeImpact). Same-or-more strings apply directly: frets
 * as written, nothing to decide.
 *
 * One undo entry covers the whole migration (the command captures
 * instrument + notes together).
 */

import { useRef } from 'preact/hooks';
import { useDismiss } from './useDismiss';

export interface MigrationTarget {
  readonly trackId: string;
  readonly trackName: string;
  /** Human label of the target ("Banjo (Open G (gDGBD))"). */
  readonly targetLabel: string;
  /** Fretted notes whose string index the target cannot hold. */
  readonly orphanedNotes: number;
  readonly instrumentId: string;
  readonly presetId: string;
}

export function MigrationDialog({
  target,
  onChoose,
  onCancel,
}: {
  readonly target: MigrationTarget;
  readonly onChoose: (migration: 'keep' | 'discard') => void;
  readonly onCancel: () => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  useDismiss(cardRef, onCancel, true);

  return (
    <div
      class="settings-backdrop"
      data-testid="migration-dialog"
      role="dialog"
      aria-modal="true"
      aria-label={`Migrate "${target.trackName}" to ${target.targetLabel}`}
    >
      <div class="settings-card" ref={cardRef}>
        <h2 class="settings-title">
          Migrate “{target.trackName}” to {target.targetLabel}?
        </h2>
        <p data-testid="migration-orphan-count">
          {target.orphanedNotes} note{target.orphanedNotes === 1 ? '' : 's'}{' '}
          {target.orphanedNotes === 1 ? 'sits' : 'sit'} on string
          {target.orphanedNotes === 1 ? '' : 's'} the new instrument doesn’t
          have. Fret numbers stay as written either way — tab is positional, not
          pitch-based.
        </p>
        <div class="settings-actions migration-actions">
          <button
            type="button"
            class="auth-submit"
            data-testid="migration-keep"
            title="Keep the fret numbers as written; drop the notes the target instrument cannot hold"
            onClick={() => onChoose('keep')}
          >
            Keep as written (drops {target.orphanedNotes})
          </button>
          <button
            type="button"
            data-testid="migration-discard"
            title="Empty the track's measures — a fresh start on the new instrument"
            onClick={() => onChoose('discard')}
          >
            Discard all notes
          </button>
          <button
            type="button"
            data-testid="migration-cancel"
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
