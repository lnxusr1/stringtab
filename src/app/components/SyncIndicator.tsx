/**
 * Sync status indicator (P2.4; FR-1.2.3 + FR-12.2.2 + SY-2/SY-5/SY-7).
 *
 * The status-bar chrome zone:
 *   - the DOT is colored per sync state (syncStatus.ts vocabulary)
 *     with an accessible label + live region for screen readers;
 *   - the TEXT next to it carries the FR-1.2.3 wording ("N changes
 *     pending" / "syncing" / "conflict" / offline / quarantine
 *     surfacing per SY-7);
 *   - clicking the dot opens the status panel: conflict resolutions
 *     (SY-2 — keep server / overwrite, with the no-silent-resolution
 *     guarantees), quarantined ops (SY-7 — discard with a
 *     confirmation naming the song + held-op count, or re-queue),
 *     and the SR-2 mirror-degradation warning;
 *   - SY-4 eviction notes surface as a transient toast ("X was
 *     deleted on another device; N unsynced edits discarded").
 *
 * Owner report (discoverability): the conflict note ("Conflict — 1
 * song needs resolution") had NO way forward — in the editor only the
 * DOT opened the panel, and the LIBRARY route carries no status bar
 * at all, so its conflict badge pointed at a panel that route could
 * never show. Two surfaces answer:
 *   - in the conflict state the status TEXT is a BUTTON that opens
 *     the same panel (the dot keeps its click);
 *   - the panel JSX is extracted below as SyncStatusPanel — the
 *     library appbar trigger (LibraryView) hosts the SAME component
 *     as a popover, one panel, two chrome zones (the AccountMenu
 *     pattern: one menu, two zones).
 *
 * Sync review round (fix round for 01e80e8 + 64b342b): the panel's
 * generic empty line is reserved for the synced state (the
 * deriveSyncPanelEmptyLine decision — unit-pinned, the old gate lied
 * in four of seven states); the library popover anchors with
 * viewport-guarded FIXED coordinates (the ContextMenu pattern — the
 * appbar wraps at phone widths and a wrapped trigger sits at the
 * LEFT edge); the conflict status button's accessible name CONTAINS
 * its visible text (WCAG 2.5.3 label-in-name); the stakes line names
 * "another device or tab" as the conflict source; and refreshLists
 * carries a request-sequence guard against stale out-of-order
 * responses (a resolution fires it twice).
 *
 * The repository instance comes from the app singleton (main.tsx
 * sets it at boot); the panel renders disabled/empty states when it
 * is absent so the chrome never crashes.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'preact/hooks';
import { getSyncingRepository } from '../sync/syncingRepository';
import type {
  ConflictedSongView,
  QuarantinedOpView,
} from '../sync/syncingRepository';
import { deriveSyncPanelEmptyLine, plural } from '../sync/syncStatus';
import {
  clearEvictionNote,
  useEvictionNote,
  useSyncStatus,
} from '../sync/syncStatusStore';

/** How long the SY-4 eviction toast stays up (judgment call — long
 *  enough to read, short enough not to nag). */
const EVICTION_TOAST_MS = 8000;

/** Popover placement guards (the ContextMenu pattern — house
 *  precedent for viewport-aware popovers): the gap between trigger
 *  and panel, and the margin the panel keeps from the viewport
 *  edges (review round #2 — see the placement effect below). */
const POPOVER_GAP_PX = 8;
const POPOVER_VIEWPORT_MARGIN_PX = 8;

interface PanelLists {
  conflicts: ConflictedSongView[];
  quarantined: QuarantinedOpView[];
}

export interface SyncStatusPanelProps {
  /** Closes the HOST surface (editor: toggles the panel; library:
   *  dismisses the popover). The session-expired affordance calls
   *  this before routing to the login view. */
  readonly onClose?: () => void;
  /** Where the panel opens relative to its host (review round #2):
   *  'above' (default) — the editor's status-bar panel opens upward
   *  (.sync-panel's bottom anchor); 'below' — the library appbar
   *  popover anchors BELOW its trigger with viewport-guarded fixed
   *  coordinates (the ContextMenu pattern — see the placement
   *  effect). */
  readonly anchor?: 'above' | 'below';
}

/** The resolution panel (SY-2 conflict rows, SY-7 quarantine rows,
 *  the SR-2 mirror-degradation warning, action errors) — extracted
 *  from SyncIndicator so every sync surface hosts the SAME panel
 *  (owner report: the conflict note was a dead end on #/library).
 *
 *  The panel owns its own list fetch + action state and reads the
 *  status from the store: it only exists while its host has it open,
 *  so the fetch rides the mount (the old `panelOpen` gate) and
 *  re-fires when the repository republishes new counts (a resolution
 *  elsewhere must not leave the lists stale). */
export function SyncStatusPanel({
  onClose,
  anchor = 'above',
}: SyncStatusPanelProps) {
  const status = useSyncStatus();
  const [lists, setLists] = useState<PanelLists>({
    conflicts: [],
    quarantined: [],
  });
  const [actionError, setActionError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // The 'below' popover's viewport-guarded coordinates (null until
  // the first layout effect measures the trigger + panel boxes).
  const [popoverPosition, setPopoverPosition] = useState<{
    left: number;
    top: number;
  } | null>(null);
  // Race guard (review round #7): a resolution fires refreshLists
  // TWICE (the action itself + the count republish that follows it)
  // and the two responses can land out of order. Every call claims
  // a sequence number; a response applies only while its claim is
  // still the latest — a stale response is dropped, never setLists'd
  // over the newer one.
  const listRequestSequenceRef = useRef(0);

  const refreshLists = useCallback(async () => {
    const requestId = ++listRequestSequenceRef.current;
    const repo = getSyncingRepository();
    if (repo === null) {
      setLists({ conflicts: [], quarantined: [] });
      return;
    }
    const [conflicts, quarantined] = await Promise.all([
      repo.getConflictedSongs(),
      repo.getQuarantinedOps(),
    ]);
    if (requestId !== listRequestSequenceRef.current) {
      return; // a newer refresh claimed the lists — this one is stale
    }
    setLists({ conflicts, quarantined });
  }, []);

  useEffect(() => {
    void refreshLists();
  }, [refreshLists, status.conflictedCount, status.quarantinedCount]);

  // The 'below' popover (library appbar) anchors to its trigger with
  // viewport-guarded FIXED coordinates (the ContextMenu pattern —
  // house precedent; review round #2): .library-appbar wraps at
  // phone widths, so a wrapped trigger sits at the LEFT edge, where
  // the old inherited right:0 anchor hung the 340px panel off-screen
  // into the void. Measure the trigger box + the rendered panel box,
  // clamp fully into the viewport, and place BEFORE paint
  // (useLayoutEffect — the panel never flashes at its static spot).
  // The clamp measures at MOUNT — before the lists land — so the
  // panel grows toward its cap after mount without re-clamping; the
  // max-height/overflow cap (.sync-panel in app.css) is the honest
  // mitigation while it grows (review note). A resize while open does
  // not re-measure (the ContextMenu precedent).
  useLayoutEffect(() => {
    if (anchor !== 'below') {
      return;
    }
    const panel = panelRef.current;
    const host = panel === null ? null : panel.parentElement;
    if (panel === null || host === null) {
      return;
    }
    const hostRect = host.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const left = Math.min(
      Math.max(hostRect.left, POPOVER_VIEWPORT_MARGIN_PX),
      Math.max(
        POPOVER_VIEWPORT_MARGIN_PX,
        window.innerWidth - POPOVER_VIEWPORT_MARGIN_PX - panelRect.width,
      ),
    );
    const top = Math.min(
      hostRect.bottom + POPOVER_GAP_PX,
      Math.max(
        POPOVER_VIEWPORT_MARGIN_PX,
        window.innerHeight - POPOVER_VIEWPORT_MARGIN_PX - panelRect.height,
      ),
    );
    setPopoverPosition({ left, top });
  }, [anchor]);

  const resolveConflict = async (
    songId: string,
    resolution: 'keep-server' | 'overwrite',
  ): Promise<void> => {
    const repo = getSyncingRepository();
    if (repo === null) {
      return;
    }
    const result = await repo.resolveConflict(songId, resolution);
    if (!result.ok) {
      setActionError(
        result.reason === 'unreachable'
          ? 'Cannot resolve right now — the server is unreachable. Your choice is kept; try again when reconnected.'
          : result.reason === 'session-expired'
            ? 'Your session expired — sign in again to resolve.'
            : 'The server changed again — please resolve once more.',
      );
    } else {
      setActionError(null);
    }
    await refreshLists();
  };

  const discardQuarantined = async (view: QuarantinedOpView): Promise<void> => {
    const repo = getSyncingRepository();
    if (repo === null) {
      return;
    }
    // SY-7: explicit confirmation naming the song + op count.
    const held = await repo.getHeldOpCountForSong(view.songId);
    const confirmed = window.confirm(
      `Discard the quarantined change for "${view.title}"? ` +
        (view.op === 'create'
          ? `This drops the create and the ${held} ${plural(
              held,
              'held change',
              'held changes',
            )} behind it. `
          : '') +
        'Unsynced edits for this song are lost.',
    );
    if (!confirmed) {
      return;
    }
    await repo.discardQuarantinedOp(view.key);
    setActionError(null);
    await refreshLists();
  };

  const requeueQuarantined = async (view: QuarantinedOpView): Promise<void> => {
    const repo = getSyncingRepository();
    if (repo === null) {
      return;
    }
    await repo.requeueQuarantinedOp(view.key);
    setActionError(null);
    await refreshLists();
  };

  const panelClass =
    anchor === 'below' ? 'sync-panel sync-panel-below' : 'sync-panel';

  // The honest empty lines (review round #1): the DECISION lives in
  // syncStatus.ts (deriveSyncPanelEmptyLine — pure, unit-pinned for
  // every state) so the generic line's only home is the synced state
  // with empty lists; the other six states say nothing here rather
  // than contradict the status line above.
  const emptyLine = deriveSyncPanelEmptyLine({
    state: status.state,
    conflictCount: lists.conflicts.length,
    // The STATUS count, not the list: quarantine ops never change the
    // state, so during the fetch window the list is briefly empty
    // while the status line already says "N changes quarantined" —
    // the gate must see the truth at mount (review admission).
    quarantineCount: status.quarantinedCount,
    mirrorDegraded: status.mirrorDegraded,
  });

  return (
    <div
      ref={panelRef}
      class={panelClass}
      data-testid="sync-panel"
      role="dialog"
      aria-label="Sync status details"
      style={
        popoverPosition === null
          ? undefined
          : {
              left: `${popoverPosition.left}px`,
              top: `${popoverPosition.top}px`,
            }
      }
    >
      <p class="sync-panel-status" data-testid="sync-panel-status">
        {status.text}
      </p>

      {status.state === 'error' && (
        // SY-7 session-expired affordance (P2.5): the error state
        // pauses the drain and preserves the outbox — the user's
        // way back is re-login. The guard keeps the editor
        // (cached content + local-only edits) while this phase
        // lasts; the button hands over to the login view.
        <div class="sync-panel-section" data-testid="sync-session-expired">
          <button
            type="button"
            data-testid="sign-in-again"
            onClick={() => {
              onClose?.();
              window.location.hash = '#/login';
            }}
          >
            Sign in again
          </button>
        </div>
      )}

      {status.mirrorDegraded && (
        <p class="sync-panel-warning" data-testid="sync-mirror-warning">
          Browser storage quota hit — offline durability is reduced to
          IndexedDB. Your changes still sync; crash recovery may be limited
          until space frees up.
        </p>
      )}

      {actionError !== null && (
        <p class="sync-panel-error" data-testid="sync-action-error">
          {actionError}
        </p>
      )}

      {lists.conflicts.length > 0 && (
        <div class="sync-panel-section" data-testid="sync-conflicts">
          <h3>Conflicts — resolve to keep syncing</h3>
          {lists.conflicts.map((conflict) => (
            <div class="sync-conflict-row" key={conflict.songId}>
              <div class="sync-conflict-info">
                <span class="sync-conflict-title">{conflict.title}</span>
                {/* No-silent-resolution copy (SY-2): the row names the
                    song AND states what each choice discards, in plain
                    language — the owner must never have to read specs
                    to choose. The buttons keep the SY-2 vocabulary
                    ("Keep server version" / "Overwrite server").
                    Honest copy (review round #4): the other side of
                    the change may be a device OR a second tab (the
                    user-guide documents two tabs as a conflict
                    source) — never just the device. */}
                <span
                  class="sync-conflict-stakes"
                  data-testid="sync-conflict-stakes"
                >
                  This song changed on this device and on another device or tab.
                  Keep server version discards the edits made here; Overwrite
                  server discards the server&apos;s version and keeps the edits
                  made here.
                </span>
              </div>
              <span class="sync-conflict-actions">
                <button
                  type="button"
                  data-testid={`conflict-keep-server-${conflict.songId}`}
                  title="Discard the edits made on this device and take the server's version"
                  onClick={() =>
                    void resolveConflict(conflict.songId, 'keep-server')
                  }
                >
                  Keep server version
                </button>
                <button
                  type="button"
                  data-testid={`conflict-overwrite-${conflict.songId}`}
                  title="Replace the server's version with the edits made on this device (if the server changed again, you'll be asked once more)"
                  onClick={() =>
                    void resolveConflict(conflict.songId, 'overwrite')
                  }
                >
                  Overwrite server
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      {lists.quarantined.length > 0 && (
        <div class="sync-panel-section" data-testid="sync-quarantined">
          {/* The SY-7 surfacing — the spec id stays OUT of the
              user-visible string (the row copy carries the meaning). */}
          <h3>Quarantined changes</h3>
          <p class="sync-panel-hint">
            These changes could not sync and are being held back. Re-queue tries
            them again once the cause is fixed (e.g. freeing library space);
            Discard throws them away for good.
          </p>
          {lists.quarantined.map((view) => (
            <div class="sync-quarantine-row" key={view.key}>
              <span class="sync-quarantine-title">
                {view.title}
                {view.code !== undefined && (
                  <span class="sync-quarantine-code"> ({view.code})</span>
                )}
              </span>
              <span class="sync-quarantine-actions">
                <button
                  type="button"
                  data-testid={`quarantine-requeue-${view.key}`}
                  title="Fix the cause (e.g. free library space) and queue this change again"
                  onClick={() => void requeueQuarantined(view)}
                >
                  Re-queue
                </button>
                <button
                  type="button"
                  data-testid={`quarantine-discard-${view.key}`}
                  title="Discard this change (a confirmation names the song and held ops)"
                  onClick={() => void discardQuarantined(view)}
                >
                  Discard
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Honest empty states (review round #1 — the decision is
          deriveSyncPanelEmptyLine in syncStatus.ts, unit-pinned for
          every state): the generic line renders ONLY in the synced
          state with empty lists; the conflict-with-empty-list race
          keeps its explanatory line. */}
      {emptyLine === 'conflict-list-race' && (
        <p class="sync-panel-empty" data-testid="sync-panel-conflict-empty">
          The status line reports a conflicted song, but the conflicted list
          came back empty — the song may have just been resolved or removed.
          Reopen this panel to refresh it.
        </p>
      )}

      {emptyLine === 'in-sync' && (
        <p class="sync-panel-empty" data-testid="sync-panel-empty">
          Nothing needs attention — the library is in sync.
        </p>
      )}
    </div>
  );
}

export function SyncIndicator() {
  const status = useSyncStatus();
  const evictionNote = useEvictionNote();
  const [panelOpen, setPanelOpen] = useState(false);

  // The eviction toast auto-dismisses (SR-4 SHOULD-toast).
  useEffect(() => {
    if (evictionNote === null) {
      return;
    }
    const timer = setTimeout(() => clearEvictionNote(), EVICTION_TOAST_MS);
    return () => clearTimeout(timer);
  }, [evictionNote]);

  // Owner report (discoverability): in the conflict state the status
  // TEXT is the affordance — a button that opens the panel (the dot
  // keeps its click). WCAG 2.5.3 label-in-name (review round #3):
  // the accessible name CONTAINS the visible text ("Conflict — 1
  // song needs resolution") and appends the action — a screen-reader
  // user hears what they would click, never a replacement for it.
  // The non-actionable span stays aria-hidden (the live region below
  // carries the state).
  const statusIsActionable = status.state === 'conflict';

  return (
    <span class="sync-indicator" data-testid="sync-indicator">
      <button
        type="button"
        class="sync-dot-button"
        data-testid="sync-dot"
        title={status.tooltip}
        aria-label={`Sync status: ${status.text}`}
        aria-expanded={panelOpen}
        onClick={() => setPanelOpen((open) => !open)}
      >
        <span class={`sync-dot sync-dot--${status.state}`} aria-hidden="true">
          ●
        </span>
        {status.quarantinedCount > 0 && (
          <span class="sync-quarantine-badge" aria-hidden="true">
            !
          </span>
        )}
      </button>

      {/* FR-1.2.3 wording lives here (visible) ... */}
      {statusIsActionable ? (
        <button
          type="button"
          class="sync-status-text sync-status-text-action"
          data-testid="sync-status"
          title="Open the sync panel to resolve the conflict"
          aria-label={`${status.text} — open the sync panel`}
          onClick={() => setPanelOpen(true)}
        >
          {status.text}
        </button>
      ) : (
        <span
          class="sync-status-text"
          data-testid="sync-status"
          aria-hidden="true"
        >
          {status.text}
        </span>
      )}
      {/* ... and the live region carries it for screen readers
          (FR-12.2.2 accessible labeling). */}
      <span class="sr-only" role="status" aria-live="polite">
        Sync status: {status.text}
      </span>

      {panelOpen && <SyncStatusPanel onClose={() => setPanelOpen(false)} />}

      {evictionNote !== null && (
        <div class="eviction-toast" data-testid="eviction-toast" role="status">
          “{evictionNote.title}” was deleted on another device
          {evictionNote.discardedOps > 0 &&
            `; ${evictionNote.discardedOps} ${plural(
              evictionNote.discardedOps,
              'unsynced edit',
              'unsynced edits',
            )} discarded`}
          .
        </div>
      )}
    </span>
  );
}
