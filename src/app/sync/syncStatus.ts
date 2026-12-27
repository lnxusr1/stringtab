/**
 * Sync status state machine (P2.4; FR-1.2.3 + FR-12.2.2 + SY-5;
 * 02 §PWA + §Sync model).
 *
 * State mapping (the REPORT's SY-x → UI table, in code form):
 *
 *   UI state     | meaning                                        | spec anchors
 *   -------------|------------------------------------------------|---------------------------
 *   local        | no session — P1 local-only mode preserved      | 05 F1.1.4 / 02 §Sync
 *                | (edits autosave to cache, nothing syncs)        |   ("no guest editing")
 *   synced       | session active, outbox empty, last sync clean  | FR-1.2.3 (implicit)
 *   syncing      | drain/pull in flight                           | FR-1.2.3 "syncing"
 *   offline      | device offline (changes queue in the outbox)   | SY-5, 02 §PWA
 *                |                                                |   "offline — changes
 *                |                                                |    will sync"
 *   pending      | online, outbox non-empty (drain not yet run /  | FR-1.2.3 "N changes
 *                | 5xx-network retry pending — SY-7)              |    pending"
 *   conflict     | ≥1 song hit 409 — user must resolve            | SY-2 / FR-1.2.3 "conflict"
 *   error        | session expired mid-offline: drain PAUSED,     | SY-7 (401 path)
 *                | outbox preserved, re-login prompted            |
 *
 * Precedence (highest first): error > conflict > syncing > offline >
 * pending > synced. Rationale: an expired session blocks ALL sync
 * (nothing else is actionable until re-login); a conflict needs user
 * action and must not hide behind a transient "syncing"; offline is
 * reported even while entries are pending because the actionable
 * truth is "wait for the network" (the pending count rides along in
 * the text). Quarantined ops (SY-7) do NOT change the state — the
 * queue flows around them by design — but they are surfaced in the
 * text + the status panel ("quarantined-op surfacing per SY-7",
 * FR-1.2.3) so a quarantined create never fails silently.
 *
 * `local` is the one state outside SY-1..7: those rules assume a
 * session; the account-gated task requires P1 local-only behaviour
 * to stay visible and honest when logged out. An EXPIRED session
 * outranks `local` too (error sits at the top of the chain): the
 * combination is unreachable from the repository (expired implies an
 * active session that died; signOut clears both flags), but the
 * branch order keeps the pure function consistent with the table
 * instead of silently contradicting it.
 */

export type SyncState =
  'local' | 'synced' | 'syncing' | 'offline' | 'pending' | 'conflict' | 'error';

export interface SyncStatusInput {
  readonly sessionActive: boolean;
  /** SY-7: 401 during the offline session — drain paused. */
  readonly sessionExpired: boolean;
  readonly online: boolean;
  readonly draining: boolean;
  /** Drain depth (library batch-scale lane — the "Syncing k of N…"
   *  surface): the entries consumed so far in THIS drain run over
   *  the run's discovered total. Null (or total 0) = the plain
   *  "Syncing…" (a pull-only run, or the opening moment before the
   *  drain has listed the outbox). */
  readonly drainProgress?: {
    readonly done: number;
    readonly total: number;
  } | null;
  /** Non-quarantined outbox entries ("N changes pending"). */
  readonly pendingCount: number;
  /** Quarantined outbox entries (SY-7 surfacing). */
  readonly quarantinedCount: number;
  /** Songs in the SY-2 conflicted state. */
  readonly conflictedCount: number;
  /** SR-2/NFR-6: localStorage mirror unavailable (quota) — the
   *  one-time warning the status UI carries. */
  readonly mirrorDegraded: boolean;
}

export interface SyncStatusView {
  readonly state: SyncState;
  /** User-facing status text (FR-1.2.3 vocabulary). */
  readonly text: string;
  /** Tooltip content (FR-12.2.2: autosave + offline readiness). */
  readonly tooltip: string;
  /** The drain depth the syncing text was derived from (the library
   *  appbar's pill reads it — "Syncing k of N…" on the library route,
   *  which carries no status bar). Null outside a drain with a
   *  discovered total. */
  readonly drainProgress: {
    readonly done: number;
    readonly total: number;
  } | null;
  readonly pendingCount: number;
  readonly quarantinedCount: number;
  readonly conflictedCount: number;
  readonly mirrorDegraded: boolean;
}

/** Conjugates the NOUN ("1 song" / "2 songs") — EXPORTED (review
 *  round #5): the sync surfaces used to hand-roll this ternary in
 *  four places (the conflict verb, the eviction toast, the library
 *  pill, the held-change confirm) instead of calling this. The VERB
 *  has to agree with the count too (owner report: the conflict note
 *  shipped as "1 song need resolution") — conjugating strings pass
 *  the verb forms ("needs" / "need"); the sibling strings
 *  (pending/offline/quarantine) use intransitive or adjectival forms
 *  ("N changes pending", "will sync", "quarantined") that do NOT
 *  conjugate — verified and pinned in syncStatus.test.ts. */
export function plural(
  count: number,
  singular: string,
  pluralForm: string,
): string {
  return count === 1 ? singular : pluralForm;
}

const AUTOSAVE_TOOLTIP =
  'Autosave is on — every edit is saved on this device and synced ' +
  'to your library when you are online.';

export function deriveSyncStatus(input: SyncStatusInput): SyncStatusView {
  const {
    sessionActive,
    sessionExpired,
    online,
    draining,
    drainProgress = null,
    pendingCount,
    quarantinedCount,
    conflictedCount,
    mirrorDegraded,
  } = input;

  const quarantineNote =
    quarantinedCount > 0
      ? ` — ${quarantinedCount} ${plural(quarantinedCount, 'change', 'changes')} quarantined`
      : '';

  let state: SyncState;
  let text: string;
  let tooltip = AUTOSAVE_TOOLTIP;

  if (sessionExpired) {
    // Error outranks EVERYTHING — including `local` (the precedence
    // chain above; see the module doc on the unreachable combo).
    state = 'error';
    text = 'Session expired — sign in again to sync';
    tooltip =
      'Your session expired during an offline session. Your changes ' +
      'are kept safely on this device — sign in again to sync them.';
  } else if (!sessionActive) {
    state = 'local';
    text = 'Local only — sign in to sync';
    tooltip += ' Sign in to sync across devices.';
  } else if (conflictedCount > 0) {
    state = 'conflict';
    // The verb conjugates with the count: "1 song NEEDS" / "N songs
    // NEED" (the owner-reported grammar bug — see plural()'s doc).
    text =
      `Conflict — ${conflictedCount} ` +
      `${plural(conflictedCount, 'song', 'songs')} ` +
      `${plural(conflictedCount, 'needs', 'need')} resolution`;
    // Honest copy (review round #4): a second tab on the same song
    // is a conflict source too (the user-guide documents it) — the
    // stakes line and this tooltip name BOTH paths, never just the
    // device one.
    tooltip =
      'Another device or tab changed this song while you were ' +
      'offline. Open the sync panel to choose Keep server version ' +
      'or Overwrite server — no edit is discarded without your choice.';
  } else if (draining && online) {
    state = 'syncing';
    // Drain depth (library batch-scale lane): a drain WITH a
    // discovered total carries its progress — "Syncing k of N…"
    // (the batch-scale restore that fills the outbox shows its
    // depth instead of a silent minute). Total 0 / null = the
    // opening moment or a pull-only run: the plain "Syncing…".
    text =
      drainProgress !== null && drainProgress.total > 0
        ? `Syncing ${drainProgress.done} of ${drainProgress.total}…`
        : 'Syncing…';
  } else if (!online) {
    state = 'offline';
    text =
      pendingCount > 0
        ? `Offline — ${pendingCount} ${plural(pendingCount, 'change', 'changes')} will sync`
        : 'Offline — changes will sync';
    tooltip =
      'You are offline. Edits are saved on this device and will ' +
      'sync automatically when you reconnect.';
  } else if (pendingCount > 0) {
    state = 'pending';
    text = `${pendingCount} ${plural(pendingCount, 'change', 'changes')} pending`;
  } else {
    state = 'synced';
    text = 'Synced';
  }

  if (quarantineNote !== '' && state !== 'error') {
    text += quarantineNote;
  }

  return {
    state,
    text,
    tooltip,
    drainProgress: draining ? drainProgress : null,
    pendingCount,
    quarantinedCount,
    conflictedCount,
    mirrorDegraded,
  };
}

/** Which empty line the status panel's tail renders (null = nothing).
 *
 *  Review round #1 (the generic empty line lied in four states): the
 *  panel used to gate "Nothing needs attention — the library is in
 *  sync" on (empty lists && !mirrorDegraded && state !== 'conflict')
 *  — so pending/offline/error/local rendered it directly under a
 *  status line saying the OPPOSITE ("2 changes pending", "will
 *  sync", "session expired", "sign in to sync"). The gate is now
 *  state === 'synced': the generic line's only honest home. The
 *  conflict branch keeps its fetch-race line — a conflicted song
 *  with an empty list is a race (or a song resolved/removed under
 *  us), not "in sync".
 *
 *  Judgment call (documented, reviewer's two options): the MINIMUM
 *  gate (state === 'synced' + the existing empties) was chosen over
 *  the per-state honest-lines alternative — one extra line per
 *  state buys nothing the status line above does not already say,
 *  and the decision lives HERE (a pure function) so every state's
 *  tail is unit-pinnable without a DOM. */
/** The library appbar's sync-panel trigger label. Honest per population:
 *  conflicts are RESOLVED, quarantined ops are RELEASED (re-queued or
 *  discarded) — a mixed count keeps the umbrella verb only while
 *  conflicts drive it (the title names both verbs). Pure so the mixed
 *  case is unit-pinnable. */
export function deriveSyncPanelTriggerLabel(
  conflictedCount: number,
  quarantinedCount: number,
): string | null {
  const total = conflictedCount + quarantinedCount;
  if (total === 0) {
    return null;
  }
  return `Sync panel — ${total} ${plural(total, 'change', 'changes')} to ${
    conflictedCount > 0 ? 'resolve' : 'release'
  }`;
}

export type SyncPanelEmptyLine = 'in-sync' | 'conflict-list-race' | null;

export function deriveSyncPanelEmptyLine(input: {
  readonly state: SyncState;
  readonly conflictCount: number;
  readonly quarantineCount: number;
  readonly mirrorDegraded: boolean;
}): SyncPanelEmptyLine {
  if (input.state === 'conflict' && input.conflictCount === 0) {
    return 'conflict-list-race';
  }
  if (
    input.state === 'synced' &&
    input.conflictCount === 0 &&
    input.quarantineCount === 0 &&
    !input.mirrorDegraded
  ) {
    return 'in-sync';
  }
  return null;
}
/* QUARANTINE-RACE ADMISSION (review follow-up, recorded here so it
 * cannot die in a chat log): the in-sync gate reads quarantineCount
 * from the STATUS line, not the fetched list — the status count is
 * truth at mount, the list lands a fetch later. The fetch window that
 * this closes (synced + quarantinedCount > 0 + lists.quarantined
 * briefly empty) is pre-existing and was narrow; the conflict-race
 * branch keeps reading the LIST length, because that mismatch IS the
 * race it names. */
