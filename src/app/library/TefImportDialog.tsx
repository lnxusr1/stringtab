/**
 * TEF import review dialog (P2.8; FR-2.1.1–2.1.3).
 *
 * The panel every dropped/picked file lands in BEFORE a song exists:
 *
 *  - ready rows: the FR-2.1.2 title (filename stem, EDITABLE here —
 *    "editable at import") + the file name;
 *  - error rows: the IR-3 surface (FR-2.1.3) — one message line + a
 *    "Details" expandable carrying the byte offset, the best-effort
 *    region and the all-or-nothing note. The region is diagnostics
 *    only: a failed file is never offered or imported as a partial
 *    song.
 *
 * Library-tags lane (owner ruling): the panel gains ONE optional
 * field — "Tag this import as…" — applied to the WHOLE ready set on
 * confirm (create-on-use; empty = untagged). Per-file tag inputs were
 * rejected as noise: the owner's import-time grouping moment is the
 * BATCH, not the row. The draft rides the store (batchTag — panel
 * state: a fresh panel starts untagged).
 *
 * Confirm creates one song per READY row (the store owns the flow);
 * error rows stay visible after the confirm so the user can read
 * them. Cancel clears the panel (the files were never touched —
 * IR-4: import never mutates the source).
 *
 * P2.14 review item 7 (dialog hygiene):
 *  - ESCAPE closes the panel (the FR-7.4 shortcut table claims it —
 *    "Close overlays and dialogs") EXCEPT while the confirm is in
 *    flight (Cancel is disabled then too — the panel freezes as one
 *    unit). Outside-click deliberately does NOT dismiss: a stray
 *    click would drop staged files with no warning; Cancel is the
 *    explicit clear (judgment call, reported).
 *  - a real FOCUS TRAP (useFocusTrap): aria-modal="true" claims the
 *    outside world is inert — the trap makes Tab respect that.
 *  - the panel FREEZES while busy (✕ + title inputs disabled — the
 *    P2.14 review item 3 races: the store re-checks membership per
 *    iteration regardless; the freeze keeps the visible state honest).
 *
 * The dialog owns NO business logic — it reads useTefIoState and
 * calls the store; navigation after a single import is the view's
 * (the onImported callback).
 */

import { useLayoutEffect, useRef } from 'preact/hooks';
import { useFocusTrap } from '../components/useFocusTrap';
import { useTefIoState, type ImportConfirmResult } from './tefIoStore';

export interface TefImportDialogProps {
  /** Fired after a confirm that imported at least one song (the view
   *  navigates — single imports open the new song). */
  readonly onImported: (result: ImportConfirmResult) => void;
}

export function TefImportDialog({ onImported }: TefImportDialogProps) {
  const tefIo = useTefIoState();
  const items = tefIo.importItems;
  const readyCount = items.filter((item) => item.status === 'ready').length;
  const cardRef = useRef<HTMLDivElement>(null);
  const panelOpen = items.length > 0;
  const { clearImportPanel } = tefIo;

  useFocusTrap(cardRef, panelOpen);

  // Escape closes the panel — capture phase + stopPropagation (the
  // useDismiss discipline: a lower keyboard layer must not also act
  // on the same keypress). Gated on !busy: the confirm is in flight.
  //
  // useLayoutEffect, NOT useEffect — the useDismiss lesson (chunk-3
  // e2e): Preact flushes passive effects via afterPaint, so the
  // listener would only exist a frame AFTER the panel is visible — a
  // fast Escape could land in the gap and be missed.
  useLayoutEffect(() => {
    if (!panelOpen || tefIo.busy) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      event.stopPropagation();
      clearImportPanel();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [panelOpen, tefIo.busy, clearImportPanel]);

  if (items.length === 0) {
    return null;
  }

  const confirm = async (): Promise<void> => {
    if (readyCount === 0 || tefIo.busy) {
      return;
    }
    const result = await tefIo.confirmImport();
    if (result !== null && result.imported > 0) {
      onImported(result);
    }
  };

  return (
    <div
      class="settings-backdrop"
      data-testid="tef-import-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="Import .tef files"
    >
      <div class="settings-card tef-import-card" ref={cardRef}>
        <h2 class="settings-title">Import .tef files</h2>

        <ul class="tef-import-list" data-testid="tef-import-list">
          {items.map((item) => (
            <li
              key={item.key}
              class="tef-import-row"
              data-testid="tef-import-row"
              data-status={item.status}
              data-filename={item.filename}
            >
              <div class="tef-import-row-head">
                <span class="tef-import-filename">{item.filename}</span>
                <button
                  type="button"
                  class="tef-import-remove"
                  aria-label={`Remove ${item.filename} from the import list`}
                  data-testid="tef-import-remove"
                  disabled={tefIo.busy}
                  onClick={() => tefIo.removeItem(item.key)}
                >
                  ✕
                </button>
              </div>

              {item.status === 'ready' ? (
                <label class="tef-import-title-field">
                  <span>Title (editable)</span>
                  <input
                    type="text"
                    value={item.title}
                    data-testid="tef-import-title"
                    disabled={tefIo.busy}
                    onChange={(event) =>
                      tefIo.setItemTitle(
                        item.key,
                        (event.target as HTMLInputElement).value,
                      )
                    }
                  />
                </label>
              ) : (
                <div class="tef-import-error" role="alert">
                  <span data-testid="tef-import-error-message">
                    {item.failure?.message}
                  </span>
                  {/* FR-2.1.3: the "details" expandable. */}
                  <details data-testid="tef-import-error-details">
                    <summary>Details</summary>
                    <ul>
                      {item.failure?.details.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </details>
                </div>
              )}
            </li>
          ))}
        </ul>

        {/* Library-tags lane (owner ruling): the ONE batch field —
            applied to the whole ready set on confirm; empty =
            untagged. The store owns the draft (batchTag) + the
            whole-set application. */}
        <label class="tef-import-batch-tag">
          <span>Tag this import as…</span>
          <input
            type="text"
            data-testid="tef-import-batch-tag"
            placeholder="optional — applied to every song in this batch"
            value={tefIo.batchTag}
            disabled={tefIo.busy}
            onChange={(event) =>
              tefIo.setBatchTag((event.target as HTMLInputElement).value)
            }
          />
        </label>

        {tefIo.error !== null && (
          <p
            class="auth-form-error"
            role="alert"
            data-testid="tef-import-error"
          >
            {tefIo.error}{' '}
            <button type="button" onClick={tefIo.clearError}>
              Dismiss
            </button>
          </p>
        )}

        <div class="settings-actions">
          <button
            type="button"
            class="auth-submit"
            data-testid="tef-import-confirm"
            disabled={readyCount === 0 || tefIo.busy}
            onClick={() => void confirm()}
          >
            {tefIo.busy
              ? 'Importing…'
              : `Import ${readyCount} song${readyCount === 1 ? '' : 's'}`}
          </button>
          <button
            type="button"
            data-testid="tef-import-cancel"
            disabled={tefIo.busy}
            onClick={tefIo.clearImportPanel}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
