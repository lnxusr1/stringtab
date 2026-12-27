/**
 * Library view (P2.9; route #/library; 05 FR-1.2.x).
 *
 * The song library (FR-1.2.1–1.2.6):
 *   - list/search/sort: cache-first rows (title, artist, updated —
 *     FR-1.2.1) with client-side search + sort mirroring the server
 *     semantics (library/songList.ts — offline-correct);
 *   - open → becomes the working song (flush-first, the P2.4
 *     finding — library/workingSong.ts);
 *   - new song: reuses the P1.11 builder + the sync create feed
 *     (libraryStore.createSong);
 *   - rename + slug edit: the settings dialog (FR-1.2.2/FR-1.2.5,
 *     slug_taken error state mirrored client-side);
 *   - duplicate (FR-1.2.2: fresh UUID, "<title> (copy)", server-
 *     derived slug) and delete (FR-1.2.2 confirm dialog; tombstones
 *     vanish from the list — the cache record leaves on enqueue);
 *   - backup export/restore (FR-1.2.4 + 03 envelope; merge/replace
 *     user choice; the restore file input reads the JSON backup);
 *   - FR-1.2.6 cap error: the "library full" banner derives from the
 *     quarantine (create entries code song_limit_reached) — never a
 *     silent failure;
 *   - offline: the cached library is fully usable; the sync status
 *     carries the queue state (02 §PWA), the banner above the
 *     toolbar states it.
 *
 * P4 mockup pass (chrome fidelity — mockup/index.html
 * data-screen="library"): the appbar carries the brand, the pending-
 * changes pill + "Sync now" (the repository's trigger entry point,
 * via libraryStore.syncNow) and the shared account menu; the "My
 * Library" heading sits above a bare toolbar (search left, actions
 * right — the mockup's libtoolbar, minus its sort select: the
 * headers own sorting at every width — the select was removed at
 * owner direction); rows take the mockup's
 * table treatment (column grid, hover, small action buttons); the
 * empty state carries its CTA; the footnote states the library size
 * + the drag-drop import hint; the drop intake shows the mockup's
 * full-page dashed dropzone. Behavior is UNCHANGED — every FR-1.2.x
 * surface keeps its testid and flow.
 *
 * Owner report (sync-conflict discoverability): this route has NO
 * status bar (StatusBar lives in the editor shell), so a conflicted
 * row badge pointed at a sync panel the route could never show. When
 * songs need resolution (conflicts) or changes are held
 * (quarantine), the appbar carries a trigger button that hosts the
 * SAME SyncStatusPanel as a popover under it (the AccountMenu
 * dismiss pattern); resolving from there clears the row badge +
 * trigger live (the repo republishes, this view re-reads).
 *
 * Confirmations live HERE (the view owns the window.confirm calls —
 * the store stays DOM-free and headless-testable): delete names the
 * song (+ the working-song consequence); replace names both counts
 * (03 SR-5 discipline). The export-all batch is the exception (library
 * batch-scale lane): it is a MODE-CHOICE DIALOG (the RestoreChoice
 * precedent — "One .zip file" vs "Separate files") instead of a
 * confirm; window.confirm retires for that flow and the FR-2.2.1
 * batch-permission note rides the dialog.
 *
 * Owner report (library small-screen design lane): the row actions
 * were TEXT-ONLY while the toolbar already carried icons — every
 * library button now carries one from the hand-rolled set above (no
 * dependency), and below 900px the labels collapse ICON-ONLY
 * (aria-label + title keep the accessible name; e2e locators ride
 * data-testid). The ≤700px stacked rows were re-rhythmed in app.css:
 * a two-line card (title + icon-only actions, then a muted meta
 * line) with a type hierarchy, replacing four same-size stacked
 * cells ("a lot of white space with text that's all the same size").
 *
 * Owner lane (download flyout): the row's single "Download .tef"
 * button became ONE "Download" trigger with the SAME two-row flyout
 * the editor header carries (DownloadFlyout — one component, two
 * chrome zones; the shared row vocabulary rides AppHeader's
 * downloadFlyoutRows). The .tef row rides the UNCHANGED
 * tefIo.exportSong handler; the PDF row rides this view's
 * hidden-render flow (exportLibrarySongPdf below) — the library
 * route carries NO print DOM, so the export mounts PrintScore into
 * an offscreen LAID-OUT container for its duration and hands the
 * SAME exportSongPdf writer the systems it collects (the node-count
 * guard inside the writer stays the parity witness).
 */

import { BrandMark } from '../components/BrandMark';
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useLibraryState } from '../library/libraryStore';
import { SongSettingsDialog } from '../library/SongSettingsDialog';
import {
  formatUpdatedAt,
  listLibraryTags,
  sortStateAfterHeaderClick,
  visibleSongs,
  type LibrarySongItem,
} from '../library/songList';
import { parseBackupEnvelope, MAX_BACKUP_FILE_BYTES } from '../library/backup';
import {
  describeOversizeFile,
  MAX_TEF_IMPORT_FILE_BYTES,
  type TefImportIntake,
} from '../library/tefImport';
import { useSyncStatus } from '../sync/syncStatusStore';
import { getSyncingRepository } from '../sync/syncingRepository';
import { deriveSyncPanelTriggerLabel, plural } from '../sync/syncStatus';
import { useEditorStore } from '../state/useEditorStore';
import { useTefIoState, type ExportAllMode } from '../library/tefIoStore';
import { TefImportDialog } from '../library/TefImportDialog';
import {
  AccountMenuButton,
  DownloadFlyout,
  downloadFlyoutRows,
} from '../components/AppHeader';
import { SyncStatusPanel } from '../components/SyncIndicator';
import { useDismiss } from '../components/useDismiss';
import { PrintScore } from '../render/PrintScore';
import { computeSafeLayout } from '../render/useSafeLayout';
import { solvePrintLayoutUnit } from '../render/printPagination';
import {
  deliverPdfDownload,
  exportSongPdf,
  PdfExportError,
} from '../export/exportSongPdf';

/** FR-1.2.2 delete confirmation copy — the spec pins "confirm
 *  dialog"; the copy names the song + the consequence (judgment:
 *  tombstoning is permanent, and the working-song swap is stated so
 *  the editor switch is never a surprise). */
function deleteConfirmation(
  song: LibrarySongItem,
  isWorkingSong: boolean,
): string {
  const workingNote = isWorkingSong
    ? ' It is also your current working song — the editor will switch to another song.'
    : '';
  return (
    `Delete "${song.title}"? ` +
    'The song is removed from your library (the delete syncs to the server) ' +
    `and this cannot be undone.${workingNote}`
  );
}

/** 03 replace-mode confirmation — names BOTH counts (SR-5
 *  discipline: destructive actions state what they destroy). The
 *  noun pluralization rides the exported plural() (review round #5
 *  — no hand-rolled '=== 1 ? "" : "s"' next to the helper). */
function replaceConfirmation(
  backupCount: number,
  currentCount: number,
): string {
  return (
    `Replace your library with the ${backupCount} ${plural(
      backupCount,
      'song',
      'songs',
    )} from this backup? ` +
    `Your current ${currentCount} ${plural(
      currentCount,
      'song',
      'songs',
    )} will be deleted. ` +
    'This cannot be undone.'
  );
}

interface RestoreChoice {
  readonly text: string;
  readonly backupCount: number;
}

/** The library button icon set (owner report lane — "adjust the
 *  buttons to include icons to free up some horizontal space on
 *  smaller screens"). Hand-rolled paths in the brand's geometric
 *  language (BrandMark's filled geometry + the appbar `.ic` stroke
 *  vocabulary: 16×14 box, 1.3 stroke, currentColor, round joins —
 *  EXCEPT plus and clear which carry strokeWidth 1.5 deliberately
 *  (they echo the appbar's heavier plus; review round 551de88) —
 *  NO icon dependency. Decorative by construction: aria-hidden, the
 *  owning button's aria-label carries the accessible name (the e2e
 *  locators ride data-testid, the a11y tree rides the label).
 *
 *  The set (recorded in the 05 amendment): plus = new, pencil =
 *  edit/open, sliders = settings, copy = duplicate, file+arrow =
 *  download .tef, trash = delete, cross = clear search. The
 *  toolbar's existing glyphs (plus / import / export / backup /
 *  restore) keep their places — the owner's report was about the
 *  ROW actions, which were text-only. */
type LibraryIconKind =
  'plus' | 'edit' | 'settings' | 'duplicate' | 'download' | 'delete' | 'clear';

function LibraryIcon({ kind }: { kind: LibraryIconKind }) {
  return (
    <svg
      class="ic"
      viewBox="0 0 16 14"
      width="16"
      height="14"
      aria-hidden="true"
    >
      {kind === 'plus' && (
        <path
          d="M8 1.5 v11 M2.5 7 h11"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      )}
      {kind === 'edit' && (
        <>
          <path
            d="M10.5 1.5 l4 4 L7 13 H3 V9 Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path
            d="M9 3 l4 4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
          />
        </>
      )}
      {kind === 'settings' && (
        <>
          <path
            d="M2 3.5 h12 M2 7 h12 M2 10.5 h12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
          <circle cx="10.5" cy="3.5" r="1.7" fill="currentColor" />
          <circle cx="5" cy="7" r="1.7" fill="currentColor" />
          <circle cx="9" cy="10.5" r="1.7" fill="currentColor" />
        </>
      )}
      {kind === 'duplicate' && (
        <>
          <path
            d="M5.5 1.5 h7 a2 2 0 0 1 2 2 V10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
          <rect
            x="1.5"
            y="4.5"
            width="9"
            height="8"
            rx="1.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
          />
        </>
      )}
      {kind === 'download' && (
        <>
          <path
            d="M3.5 1.5 h6 l3 3 v8 h-9 Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path
            d="M9.5 1.5 v3 h3"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path
            d="M8 5.5 v3.5 M6.5 7.5 l1.5 1.5 1.5-1.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {kind === 'delete' && (
        <path
          d="M2.5 3.5 h11 M6.5 1.5 h3 M4.5 3.5 l0.7 9 h5.6 l0.7-9 M6.8 6 v3.8 M9.2 6 v3.8"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {kind === 'clear' && (
        <path
          d="M4 3.5 l8 7 M12 3.5 l-8 7"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

function goTo(hash: string): void {
  window.location.hash = hash;
}

/** The frame-boundary wait (the StressTestView precedent — the wait
 *  is to the next rAF callback, not paint time). */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

/** The honest layout-failure line for the library PDF export — the
 *  export-shaped variant of useSafeLayout's default ("could not be
 *  displayed" would misdescribe an EXPORT failure). */
const LIBRARY_PDF_LAYOUT_FAILURE_MESSAGE =
  'This song could not be exported — the document data is malformed.';

/** The library route's PDF export (owner lane — the hidden-render
 *  path). THE LIBRARY ROUTE CARRIES NO PRINT DOM: PrintScore + the
 *  print stylesheet live with the editor shell, so the row's "Download
 *  PDF" cannot read a live print render the way the editor's header
 *  export does (EditorShell hands exportSongPdf the shell's print
 *  layout memo + the live print DOM's system nodes). This flow
 *  mirrors the editor's print-lane inputs EXACTLY:
 *   1. the song record loads through the repository's canonical
 *      cache-first read (Q5/SY-3 — cache, server fill on an eviction
 *      race; the .tef row keeps its own cache-only miss message —
 *      tefIoStore is outside this lane);
 *   2. the print unit solves over the SAME inputs the editor shell
 *      feeds (solvePrintLayoutUnit over the time signatures + the
 *      measure count) and layoutTrack runs through computeSafeLayout
 *      — the guarded funnel — in the same argument order (track,
 *      timeSignatures, chords, options, repeats, texts);
 *   3. PrintScore mounts into an offscreen LAID-OUT container (the
 *      StressTestView measurement-container precedent: position
 *      fixed far offscreen, NOT display:none — a hidden subtree gets
 *      no style/layout work at all, and the rasteriser reads
 *      computed styles + the svg's px size attributes);
 *   4. the system nodes are collected FROM THE HOST (scoped — the
 *      export module's global collector would let a mid-export route
 *      change bleed the editor's print DOM into the count; the
 *      writer's node-count guard stays the parity witness either
 *      way);
 *   5. exportSongPdf (the SAME writer, same print geometry) + the
 *      anchor/blob delivery — the filename rides pdfFilename's title
 *      slug, the editor's naming rule.
 *  The host unmounts + leaves the DOM in `finally` — the export
 *  never leaks a container, success or failure.
 *
 *  TRACK JUDGMENT (recorded): the editor's print lane prints the
 *  SELECTED track (selectedTrackOf); a library row has no selection
 *  context — the row PDF prints the song's FIRST track (the
 *  document's primary; single-track songs are the norm — the seed /
 *  new-song shape).
 *
 * @throws PdfExportError with the honest UI line (the real error
 *  already has a console home inside the module that caught it —
 *  computeSafeLayout / exportSongPdf; the house posture).
 */
async function exportLibrarySongPdf(songId: string): Promise<void> {
  const repository = getSyncingRepository();
  const record =
    repository === null ? null : await repository.loadWorkingSong(songId);
  if (record === null) {
    throw new PdfExportError('That song is no longer available.');
  }
  const songDocument = record.document;
  const track = songDocument.tracks[0];
  if (track === undefined) {
    throw new PdfExportError(
      'PDF export failed — this song has no notation to export.',
    );
  }
  // The editor's print-lane inputs, mirrored (EditorShell's memo +
  // useSafeLayout's call shape).
  const solve = solvePrintLayoutUnit(
    songDocument.timeSignatures ?? [],
    track.measures.length,
  );
  const layoutResult = computeSafeLayout(
    track,
    songDocument,
    LIBRARY_PDF_LAYOUT_FAILURE_MESSAGE,
    solve.layoutOptions,
  );
  if (layoutResult.status !== 'ok') {
    // 'failed' carries the honest line; 'none' is unreachable here
    // (the track guard above) — the no-notation line is the honest
    // fallback anyway rather than a crash site.
    throw new PdfExportError(
      layoutResult.status === 'failed'
        ? layoutResult.message
        : 'PDF export failed — this song has no notation to export.',
    );
  }

  // The hidden-render host (app.css .pdf-render-host): LAID OUT
  // offscreen — never display:none (the module doc above).
  const host = document.createElement('div');
  host.className = 'pdf-render-host';
  host.setAttribute('aria-hidden', 'true');
  document.body.appendChild(host);
  try {
    render(
      <PrintScore
        layout={layoutResult.layout}
        tuning={track.instrument.tuning}
        songTitle={record.title}
        capoFret={track.instrument.capo ?? null}
        keySignatureEvents={songDocument.keySignatures}
        label={`${track.name} tab (library PDF render)`}
      />,
      host,
    );
    // One frame boundary so the offscreen subtree has had its style/
    // layout work before the rasteriser reads it.
    await nextFrame();
    const systemNodes = Array.from(
      host.querySelectorAll<SVGSVGElement>('svg.print-system'),
    );
    const { filename, bytes } = await exportSongPdf({
      title: record.title,
      layout: layoutResult.layout,
      systemNodes,
    });
    await deliverPdfDownload(filename, bytes);
  } finally {
    // Unmount + remove (render(null, host) is Preact's documented
    // teardown) — the host never outlives the export.
    render(null, host);
    host.remove();
  }
}

/** P4 sortable columns — the table head's sort buttons, in grid
 *  track order. The label doubles as the accessible-name piece
 *  ("Sort by <label>") and the visible head text. */
const SORTABLE_COLUMNS = [
  { key: 'title', label: 'Title' },
  { key: 'artist', label: 'Artist' },
  { key: 'updatedAt', label: 'Updated' },
] as const;

/** Reads ONE dropped/picked file into an intake entry (the view owns
 *  the File API; the store stays DOM-free). P2.14 review item 1 — two
 *  honest failure paths, both per-file:
 *   - the pre-read size bound (MAX_TEF_IMPORT_FILE_BYTES — the restore
 *     guard's rationale, applied to .tef): a 2 GB drop is refused
 *     BEFORE the bytes land, never OOMing the tab;
 *   - a rejected arrayBuffer() (cloud placeholder files, permission
 *     denials): caught per file and fed to the panel as an error row —
 *     one bad file must not reject the Promise.all (the panel would
 *     never open and the user would see nothing). */
async function readImportFile(file: File): Promise<TefImportIntake> {
  if (file.size > MAX_TEF_IMPORT_FILE_BYTES) {
    return { name: file.name, readError: describeOversizeFile() };
  }
  try {
    return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
  } catch (error) {
    return {
      name: file.name,
      readError:
        error instanceof Error ? error.message : 'the file could not be read',
    };
  }
}

/** Reads dropped/picked files into intake entries (bytes or honest
 *  read failures — readImportFile above). */
async function readFileEntries(files: FileList): Promise<TefImportIntake[]> {
  return Promise.all(Array.from(files).map(readImportFile));
}

export function LibraryView() {
  const library = useLibraryState();
  const syncStatus = useSyncStatus();
  const tefIo = useTefIoState();
  const workingSongId = useEditorStore((s) => s.songId);
  const [settingsSongId, setSettingsSongId] = useState<string | null>(null);
  const [restoreChoice, setRestoreChoice] = useState<RestoreChoice | null>(
    null,
  );
  // The export-all mode choice (library batch-scale lane — the
  // RestoreChoice precedent: the view owns the dialog, the store owns
  // the flow; window.confirm RETIRES for this flow). Holds the
  // library size for the dialog's copy (the store re-reads the cache
  // FRESH at execution — the authoritative count, P2.14 item 11).
  const [exportChoice, setExportChoice] = useState<number | null>(null);
  // Owner lane (download flyout): the library route's PDF export
  // busy state — VIEW-owned (the thin view-layer action posture: the
  // editor shell owns the same shape for the header export; the
  // tefIoStore stays untouched — the .tef row keeps riding it).
  const [libraryPdfBusy, setLibraryPdfBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  // Owner report (sync-conflict discoverability): the appbar trigger
  // hosts the SAME SyncStatusPanel the editor's status bar opens —
  // the AccountMenu pattern (one panel, two chrome zones), dismissed
  // with the shared useDismiss hook (outside pointerdown + Escape).
  const [syncPanelOpen, setSyncPanelOpen] = useState(false);
  const syncPanelRef = useRef<HTMLDivElement>(null);
  useDismiss(syncPanelRef, () => setSyncPanelOpen(false), syncPanelOpen);

  // P4 review round (accessible sort state): aria-sort is INVALID on
  // a button — axe-core's ARIA data allows it only on
  // columnheader/rowheader, and NVDA/JAWS/VoiceOver ignore it there.
  // The direction therefore rides the ACTIVE column's ACCESSIBLE
  // NAME ("Sort by Title, sorted ascending"), and THIS polite live
  // region announces every change. House live-region pattern (the
  // appbar sync pill's role=status precedent): the region stays
  // MOUNTED with EMPTY content and the announcement is injected on
  // CHANGE — a region that appears PRE-FILLED is not reliably
  // announced. The ref pins the mount: the initial sort is not a
  // "change" and must not announce on load.
  const [sortAnnouncement, setSortAnnouncement] = useState('');
  const announcedSortRef = useRef(library.sort);
  useEffect(() => {
    const previous = announcedSortRef.current;
    if (
      previous.key === library.sort.key &&
      previous.direction === library.sort.direction
    ) {
      return;
    }
    announcedSortRef.current = library.sort;
    const label =
      SORTABLE_COLUMNS.find((column) => column.key === library.sort.key)
        ?.label ?? library.sort.key;
    setSortAnnouncement(
      `Sorted by ${label}, ${
        library.sort.direction === 'asc' ? 'ascending' : 'descending'
      }`,
    );
  }, [library.sort]);

  // Cache-first on mount; re-read on every sync-status transition
  // (the cache changes under the store during pulls/evictions) and
  // re-derive the FR-1.2.6 cap banner from the quarantine. The TEF
  // import-meta orphan sweep rides the same mount (deleted/purged
  // songs' fidelity records drop out — tefImportMeta.ts).
  useEffect(() => {
    void library.load();
    void library.refreshCapErrors();
    void tefIo.sweepOrphans();
  }, []);

  useEffect(() => {
    void library.load();
    void library.refreshCapErrors();
  }, [
    syncStatus.state,
    syncStatus.pendingCount,
    syncStatus.quarantinedCount,
    // conflictedCount rides along: resolving ONE of several conflicts
    // keeps the state at "conflict" — without this dep the row badge
    // would only refresh on the final resolution (owner report:
    // resolving from the appbar popover must clear the badge live).
    syncStatus.conflictedCount,
  ]);

  // The trigger unmounts when the last item resolves; the popover
  // state must not stay armed for a FUTURE conflict (it would pop
  // open on its own the next time a song conflicts).
  const resolutionCount =
    syncStatus.conflictedCount + syncStatus.quarantinedCount;
  useEffect(() => {
    if (resolutionCount === 0 && syncPanelOpen) {
      setSyncPanelOpen(false);
    }
  }, [resolutionCount, syncPanelOpen]);

  const rows = visibleSongs(
    library.items,
    library.query,
    library.sort,
    library.tagFilter,
  );
  // Library-tags lane: the toolbar dropdown's vocabulary — every tag
  // in the library, PLAIN string sort (owner ruling: "that dropdown
  // should just list all the tags in the system sorted of course").
  const libraryTags = listLibraryTags(library.items);
  const settingsSong =
    library.items.find((item) => item.id === settingsSongId) ?? null;
  const otherSlugs = library.items
    .filter((item) => item.id !== settingsSongId)
    .map((item) => item.slug);

  const handleNewSong = async (): Promise<void> => {
    const songId = await library.createSong();
    if (songId !== null) {
      goTo(''); // the new song is the working song — back to the editor
    }
  };

  const handleOpen = async (songId: string): Promise<void> => {
    const opened = await library.openSong(songId);
    if (opened) {
      goTo('');
    }
  };

  const handleDuplicate = async (songId: string): Promise<void> => {
    await library.duplicateSong(songId);
  };

  const handleDelete = async (song: LibrarySongItem): Promise<void> => {
    // The confirm dialog lives HERE (the store stays DOM-free).
    if (!window.confirm(deleteConfirmation(song, song.id === workingSongId))) {
      return;
    }
    await library.deleteSong(song.id);
  };

  /** Owner lane (download flyout): the row's PDF export — the
   *  hidden-render flow (exportLibrarySongPdf). Failures land on the
   *  library's one honest error surface (the store's reportError —
   *  the view's established error line); the real error already has
   *  a console home inside the module that caught it (the house
   *  honest-degradation posture — no console here). */
  const handleDownloadSongPdf = async (songId: string): Promise<void> => {
    if (libraryPdfBusy) {
      return;
    }
    setLibraryPdfBusy(true);
    try {
      await exportLibrarySongPdf(songId);
    } catch (error) {
      library.reportError(
        error instanceof PdfExportError
          ? error.message
          : 'PDF export failed — the file was not downloaded.',
      );
    } finally {
      setLibraryPdfBusy(false);
    }
  };

  const handleExport = async (): Promise<void> => {
    await library.exportBackup();
  };

  // --- P2.8 TEF import/export (FR-2.1.x/FR-2.2.x) -------------------

  const handleImportFiles = async (files: FileList): Promise<void> => {
    // P2.14 review item 3: the panel is FROZEN while confirmImport is
    // in flight (the store re-checks membership per iteration anyway —
    // the freeze keeps the panel's visible state honest: no ✕, no
    // title edits, no new drops mid-flight).
    if (tefIo.busy) {
      return;
    }
    tefIo.addFiles(await readFileEntries(files));
  };

  const handleImportInput = async (event: Event): Promise<void> => {
    const input = event.target as HTMLInputElement;
    if (input.files !== null && input.files.length > 0) {
      await handleImportFiles(input.files);
    }
    input.value = ''; // the same file twice must re-fire change
  };

  const handleDragOver = (event: DragEvent): void => {
    event.preventDefault(); // the drop is allowed
    setDragActive(true);
  };

  const handleDragLeave = (event: DragEvent): void => {
    // Only clear when the pointer truly leaves the zone (dragenter
    // fires again for child elements).
    if (event.currentTarget === event.target) {
      setDragActive(false);
    }
  };

  const handleDrop = async (event: DragEvent): Promise<void> => {
    event.preventDefault();
    setDragActive(false);
    const files = event.dataTransfer?.files;
    if (files !== undefined && files.length > 0) {
      await handleImportFiles(files);
    }
  };

  /* The row's action group as ONE fragment: the table head renders a
     hidden mirror of it (library-table-head-spacer) so both grids
     size the actions track from identical content — see the head's
     comment for the misalignment this prevents. */
  const rowActions = (item: LibrarySongItem, mirror = false) => (
    <>
      <button
        type="button"
        class="library-btn library-btn-sm"
        data-testid={mirror ? undefined : `library-row-open`}
        aria-label={`Edit ${item.title}`}
        title="Open this song in the editor"
        onClick={() => void handleOpen(item.id)}
      >
        <LibraryIcon kind="edit" />
        <span class="library-btn-label">Edit</span>
      </button>
      <button
        type="button"
        class="library-btn library-btn-sm"
        data-testid={mirror ? undefined : `library-row-settings`}
        aria-label={`Change settings for ${item.title}`}
        title="Rename the song or change its slug"
        onClick={() => setSettingsSongId(item.id)}
      >
        <LibraryIcon kind="settings" />
        <span class="library-btn-label">Settings</span>
      </button>
      <button
        type="button"
        class="library-btn library-btn-sm"
        data-testid={mirror ? undefined : `library-row-duplicate`}
        aria-label={`Duplicate ${item.title}`}
        title="Create a copy of this song"
        disabled={library.busy}
        onClick={() => void handleDuplicate(item.id)}
      >
        <LibraryIcon kind="duplicate" />
        <span class="library-btn-label">Duplicate</span>
      </button>
      {/* Owner lane (download flyout): the row's single "Download
          .tef" button became ONE "Download" trigger — a 1:1
          replacement (the row space is tight: the trigger takes the
          old button's place, no extra width; same icon vocabulary;
          icon-only ≤900px per the small-screen lane — the caret
          hides with the label there so the icon square stays
          bounded). The two rows ride the EXISTING handlers: .tef →
          tefIo.exportSong (UNCHANGED); PDF → the hidden-render flow
          (exportLibrarySongPdf — the library route carries no print
          DOM). The head's mirror renders the same trigger with no
          testid: the track measures, nothing is findable. */}
      <DownloadFlyout
        triggerTestId={mirror ? undefined : 'library-row-download'}
        triggerAriaLabel={`Download ${item.title}`}
        triggerTitle="Download this song as a .tef file or PDF"
        triggerIcon={<LibraryIcon kind="download" />}
        triggerClassName="library-btn library-btn-sm"
        labelClassName="library-btn-label"
        wrapperClassName="library-download-wrap"
        popClassName="library-download-pop"
        popTestId="library-download-flyout"
        placement="measured"
        rows={downloadFlyoutRows({
          tef: {
            testId: 'library-row-download-tef',
            title: 'Download this song as a TablEdit file (.tef)',
            disabled: tefIo.busy,
            onAction: () => void tefIo.exportSong(item.id),
          },
          pdf: {
            testId: 'library-row-download-pdf',
            title: 'Download this song as a PDF',
            disabled: libraryPdfBusy,
            onAction: () => void handleDownloadSongPdf(item.id),
          },
        })}
      />
      <button
        type="button"
        class="library-btn library-btn-sm library-row-delete"
        data-testid={mirror ? undefined : `library-row-delete`}
        aria-label={`Delete ${item.title}`}
        title="Delete this song from the library"
        onClick={() => void handleDelete(item)}
      >
        <LibraryIcon kind="delete" />
        <span class="library-btn-label">Delete</span>
      </button>
    </>
  );

  const handleExportAll = (): void => {
    // The mode choice opens HERE (the view owns the dialog — the
    // RestoreChoice precedent). The FR-2.2.1 batch-permission note
    // RIDES the dialog's sequential option (the confirm retires);
    // declining routes to the per-song fallback guidance.
    //
    // P2.14 review item 11 (count drift — commented truth, not
    // unified): THREE counts can diverge here —
    //   1. the button's disabled state keys off `rows.length` (the
    //      VISIBLE rows: a search filtered to zero disables it);
    //   2. this dialog names `library.items.length` (the WHOLE
    //      library — seed already excluded by the store's load);
    //   3. tefIo.exportAll re-reads the cache FRESH at execution (the
    //      authoritative count — a library change between the choice
    //      and execution lands there, and the post-export notice
    //      names it). The dialog number states the intent honestly;
    //      the fresh read is the truth of what was exported.
    setExportChoice(library.items.length);
  };

  const handleExportMode = async (mode: ExportAllMode): Promise<void> => {
    setExportChoice(null);
    await tefIo.exportAll(mode);
  };

  const handleExportCancel = (): void => {
    setExportChoice(null);
    // The decline guidance the confirm used to carry (FR-2.2.1
    // fallback copy — the per-song path stays the escape hatch).
    tefIo.reportNotice(
      'Batch export cancelled — use the Download button on individual songs instead.',
    );
  };

  const handleImported = (result: { openSongId: string | null }): void => {
    if (result.openSongId !== null) {
      goTo(''); // the new song is the working song — back to the editor
    }
  };

  const handleRestoreFile = async (event: Event): Promise<void> => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // the same file twice must re-fire change
    if (file === undefined) {
      return;
    }
    // Size guard BEFORE the read (P2.9 review): a pathological file
    // must not drag 50+ MB into memory just to be refused — the
    // honest error arrives before the bytes land. parseBackupEnvelope
    // carries the same bound for programmatic callers.
    if (file.size > MAX_BACKUP_FILE_BYTES) {
      library.reportError(
        `The backup file is too large — over ${Math.round(
          MAX_BACKUP_FILE_BYTES / (1024 * 1024),
        )} MB is not supported.`,
      );
      return;
    }
    const text = await file.text();
    try {
      // Parse HERE for the confirm counts (03 SR-5 discipline); the
      // store re-parses on execute (pure, idempotent).
      const envelope = parseBackupEnvelope(text);
      setRestoreChoice({ text, backupCount: envelope.songs.length });
    } catch (error) {
      // A bad file surfaces through the store's error surface (the
      // view's one honest error line) — no restore panel for a file
      // that is not a backup.
      library.reportError(
        error instanceof Error
          ? error.message
          : 'The backup file is unreadable.',
      );
    }
  };

  const handleRestoreMode = async (
    mode: 'merge' | 'replace',
  ): Promise<void> => {
    if (restoreChoice === null) {
      return;
    }
    if (
      mode === 'replace' &&
      !window.confirm(
        replaceConfirmation(restoreChoice.backupCount, library.items.length),
      )
    ) {
      return;
    }
    setRestoreChoice(null);
    await library.restoreBackup(restoreChoice.text, mode);
  };

  return (
    <div
      class={`library-page${dragActive ? ' library-drop-active' : ''}`}
      data-testid="library-view"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={(event) => void handleDrop(event)}
    >
      <header class="app-header library-appbar">
        <BrandMark />
        {/* Owner review: the way back to the editor lives in the
            header, not in a floating footer row. */}
        <button
          type="button"
          class="header-back"
          data-testid="library-back"
          title="Back to the editor"
          onClick={() => goTo('')}
        >
          <svg
            class="ic"
            viewBox="0 0 16 14"
            width="16"
            height="14"
            aria-hidden="true"
          >
            <path
              d="M9.5 2.5 L4.5 7 l5 4.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />
          </svg>
          <span class="header-btn-label">Back to editor</span>
        </button>
        <div class="library-appbar-grow" />
        {/* The mockup's appbar pill: the queue state, honestly
            derived (the sync status view owns the count — FR-1.2.3
            vocabulary). "Sync now" rides the repository's trigger
            entry point; while a drain runs, the button says so.

            P4 review item 3: the pill NODE stays mounted in every
            session state — a role="status" region that appears
            PRE-FILLED is not reliably announced, so the live region
            must exist before its content changes. The idle variant
            (empty queue) renders no content and takes no visual
            space (.library-sync-pill-idle in app.css); the content
            injection into the already-mounted region is the
            announcement. Judgment call (reported): keep-mounted
            beat dropping role="status" because the library route
            carries NO status bar (StatusBar lives in the editor
            shell) — the pill is this route's only queue-state
            surface, and dropping it would silence FR-1.2.3-style
            feedback for assistive tech on #/library. */}
        <span
          class={`library-sync-pill${
            syncStatus.pendingCount === 0 && syncStatus.state !== 'syncing'
              ? ' library-sync-pill-idle'
              : ''
          }`}
          role="status"
          data-testid="library-sync-pill"
        >
          {syncStatus.state === 'syncing' ? (
            <>
              <span class="library-sync-dot" aria-hidden="true" />
              {/* Drain depth (library batch-scale lane): "Syncing k of
                  N…" while the drain has a discovered total (the
                  pill is this route's queue-state surface — the
                  route carries no status bar); the plain "Syncing…"
                  otherwise. The editor's status text carries the
                  same wording via deriveSyncStatus. */}
              {syncStatus.drainProgress !== null &&
              syncStatus.drainProgress.total > 0
                ? `Syncing ${syncStatus.drainProgress.done} of ${
                    syncStatus.drainProgress.total
                  }…`
                : 'Syncing…'}
            </>
          ) : (
            syncStatus.pendingCount > 0 && (
              <>
                <span class="library-sync-dot" aria-hidden="true" />
                {/* plural() from syncStatus.ts (review round #5 — the
                    pill used to hand-roll the singular branch). */}
                {`${syncStatus.pendingCount} ${plural(
                  syncStatus.pendingCount,
                  'change',
                  'changes',
                )} pending`}
              </>
            )
          )}
        </span>
        {/* Owner report (sync-conflict discoverability): conflicts +
            quarantined ops need a resolution surface THIS route can
            reach — the trigger hosts the shared SyncStatusPanel as a
            popover under the button (viewport-guarded fixed anchor —
            review round #2: the appbar WRAPS at phone widths, so a
            wrapped trigger sits at the LEFT edge where an inherited
            right:0 anchor hung the panel off-screen). Icon + label in
            the appbar's vocabulary (the label collapses icon-only
            ≤900px like its siblings — the title carries the accessible
            name then).

            Review round #6 (honest trigger copy): the count label
            names the action the panel can actually take on the
            count — conflicts are RESOLVED, quarantined ops are
            RELEASED (re-queued or discarded, never "resolved"), so a
            quarantine-only count says "to release", never the
            umbrella "to resolve". Both variants are pinned e2e
            (conflict-proof run 3 / library-cap spec). */}
        {resolutionCount > 0 && (
          <div class="library-sync-trigger-wrap" ref={syncPanelRef}>
            <button
              type="button"
              class="library-btn library-btn-sm library-sync-trigger"
              data-testid="library-sync-panel-trigger"
              aria-expanded={syncPanelOpen}
              aria-haspopup="dialog"
              title="Open the sync panel to resolve conflicts and release held changes"
              onClick={() => setSyncPanelOpen((open) => !open)}
            >
              <svg
                class="ic"
                viewBox="0 0 16 14"
                width="16"
                height="14"
                aria-hidden="true"
              >
                <path
                  d="M8 1.8 L14.6 12.4 H1.4 Z"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.3"
                  strokeLinejoin="round"
                />
                <path
                  d="M8 5.4 v3.2 M8 10.6 v0.1"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.3"
                  strokeLinecap="round"
                />
              </svg>
              <span class="header-btn-label">
                {deriveSyncPanelTriggerLabel(
                  syncStatus.conflictedCount,
                  syncStatus.quarantinedCount,
                )}
              </span>
            </button>
            {syncPanelOpen && (
              <SyncStatusPanel
                anchor="below"
                onClose={() => setSyncPanelOpen(false)}
              />
            )}
          </div>
        )}
        <button
          type="button"
          class="library-btn library-btn-sm"
          data-testid="library-sync-now"
          disabled={syncStatus.state === 'syncing'}
          title="Drain the outbox and pull server changes now"
          onClick={() => void library.syncNow()}
        >
          <svg
            class="ic"
            viewBox="0 0 16 14"
            width="16"
            height="14"
            aria-hidden="true"
          >
            <path
              d="M13.2 7 A5.2 5.2 0 0 0 4 4.4 M2.8 7 A5.2 5.2 0 0 0 12 9.6"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
            />
            <path
              d="M4 1.6 v2.8 h2.8 M12 12.4 v-2.8 h-2.8"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
            />
          </svg>
          <span class="header-btn-label">
            {syncStatus.state === 'syncing' ? 'Syncing…' : 'Sync now'}
          </span>
        </button>
        <AccountMenuButton />
      </header>
      <main class="library-main">
        <div class="library-card">
          <h1 class="library-title" data-testid="library-title">
            My Library
          </h1>

          {/* The mockup's banner treatment for the offline state
              (warn dot + honest queue copy; the FR-1.2.3 vocabulary
              lives in the sync status — this is the library's own
              statement). Testid + copy pinned by the sync suite. */}
          {syncStatus.state === 'offline' && (
            <p class="library-offline-note" data-testid="library-offline-note">
              <span class="library-offline-dot" aria-hidden="true" />
              Offline — showing your local library. Edits queue and sync when
              you reconnect.
            </p>
          )}

          <div class="library-toolbar">
            <div class="library-search">
              <input
                type="search"
                class="library-search-input"
                placeholder="Search by title, artist or tag…"
                aria-label="Search songs by title, artist or tag"
                value={library.query}
                data-testid="library-search"
                onInput={(event) =>
                  library.setQuery((event.target as HTMLInputElement).value)
                }
              />
            </div>
            {/* Library-tags lane (owner ruling): the dropdown-type
                filter chip — EVERY tag in the library, sorted; single
                active + All. The row badges write the same field
                (click = filter by that tag). */}
            {libraryTags.length > 0 && (
              <select
                class="library-tag-filter"
                aria-label="Filter library by tag"
                data-testid="library-tag-filter"
                value={library.tagFilter ?? ''}
                onChange={(event) => {
                  const value = (event.target as HTMLSelectElement).value;
                  library.setTagFilter(value === '' ? null : value);
                }}
              >
                <option value="">All tags</option>
                {libraryTags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            )}
            {/* P4 owner direction (the sort select is REMOVED): the
                toolbar no longer carries a sort control — the table
                head's column buttons own sorting at EVERY width
                (the select did the same job the headers already did;
                and at ≤700px the head becomes the phone's control
                strip, so phones keep sorting through the same
                vocabulary — see app.css). The mockup deviation
                ("search + sort left") is documented in docs/library.md. */}
            <span class="library-toolbar-grow" />
            <button
              type="button"
              class="library-btn library-btn-primary"
              data-testid="library-new-song"
              disabled={library.busy}
              title="Create a new song"
              onClick={() => void handleNewSong()}
            >
              <svg
                class="ic"
                viewBox="0 0 16 14"
                width="16"
                height="14"
                aria-hidden="true"
              >
                <path
                  d="M8 1.5 v11 M2.5 7 h11"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
              </svg>
              <span class="header-btn-label">New song</span>
            </button>
            <button
              type="button"
              class="library-btn"
              data-testid="library-import"
              disabled={library.busy || tefIo.busy}
              title="Import TablEdit files (.tef)"
              onClick={() => importInputRef.current?.click()}
            >
              <svg
                class="ic"
                viewBox="0 0 16 14"
                width="16"
                height="14"
                aria-hidden="true"
              >
                <path
                  d="M8 1.5 v7 M5 5.5 l3 3 3-3 M2.5 12.5 h11"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.3"
                />
              </svg>
              <span class="header-btn-label">Import .tef</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".tef"
              multiple
              data-testid="library-import-input"
              class="library-file-input"
              onChange={(event) => void handleImportInput(event)}
            />
            {/* P2.14 review item 11: disabled on the VISIBLE rows —
                the confirm + the fresh cache read at execution can
                name different counts (the truth is commented in
                handleExportAll). */}
            <button
              type="button"
              class="library-btn"
              data-testid="library-export-all"
              disabled={library.busy || tefIo.busy || rows.length === 0}
              title="Download all songs — one .zip archive or separate files"
              onClick={() => handleExportAll()}
            >
              <svg
                class="ic"
                viewBox="0 0 16 14"
                width="16"
                height="14"
                aria-hidden="true"
              >
                <path
                  d="M8 8.5 v-7 M5 4.5 l3-3 3 3 M2.5 12.5 h11"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.3"
                />
              </svg>
              <span class="header-btn-label">
                {tefIo.busy ? 'Exporting…' : 'Export all'}
              </span>
            </button>
            <button
              type="button"
              class="library-btn"
              data-testid="library-export"
              disabled={library.busy}
              title="Account backup"
              onClick={() => void handleExport()}
            >
              <svg
                class="ic"
                viewBox="0 0 16 14"
                width="16"
                height="14"
                aria-hidden="true"
              >
                <rect
                  x="2.5"
                  y="4.5"
                  width="11"
                  height="8"
                  rx="1.2"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.3"
                />
                <path
                  d="M2.5 4.5 L4 1.5 h8 l1.5 3 M6.5 7.5 h3"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.3"
                />
              </svg>
              <span class="header-btn-label">
                {library.busy ? 'Working…' : 'Backup…'}
              </span>
            </button>
            {/* The mockup's toolbar stops at "Backup…" — the restore
                entry (FR-1.2.4) is this app's own surface and keeps
                its place beside it. */}
            <button
              type="button"
              class="library-btn"
              data-testid="library-restore"
              disabled={library.busy}
              title="Restore a backup from this account"
              onClick={() => restoreInputRef.current?.click()}
            >
              <svg
                class="ic"
                viewBox="0 0 16 14"
                width="16"
                height="14"
                aria-hidden="true"
              >
                <rect
                  x="2.5"
                  y="6.5"
                  width="11"
                  height="6"
                  rx="1.2"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.3"
                />
                <path
                  d="M8 1.5 v4 M6 3.5 l2 2 2-2"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.3"
                />
              </svg>
              <span class="header-btn-label">Restore backup</span>
            </button>
            <input
              ref={restoreInputRef}
              type="file"
              accept=".json,application/json"
              data-testid="library-restore-input"
              class="library-file-input"
              onChange={(event) => void handleRestoreFile(event)}
            />
          </div>

          {/* P4 review round: the polite sort announcement — keep-
              mounted, injected on change (house live-region pattern;
              the sync pill's role=status precedent — see the effect
              above). sr-only (app.css): the visible state is the
              ▲/▼ glyph + the active column's name. */}
          <span
            class="sr-only"
            role="status"
            aria-live="polite"
            data-testid="library-sort-announcement"
          >
            {sortAnnouncement}
          </span>

          {library.capErrors.length > 0 && (
            <div
              class="library-cap-error"
              role="alert"
              data-testid="library-cap-error"
            >
              <strong>Library full</strong> — your account has reached the song
              limit, so these songs could not be created:
              <ul>
                {library.capErrors.map((capError) => (
                  <li
                    key={capError.songId}
                    data-testid="library-cap-error-song"
                  >
                    {capError.title} — delete a song to make room, then re-queue
                    the change from the sync panel.
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* One honest error line: while the settings dialog is open
              it CARRIES the error (its own surface) — rendering the
              page line underneath would show the same message twice
              (P2.9 review footnote). */}
          {library.error !== null &&
            restoreChoice === null &&
            settingsSong === null && (
              <p
                class="auth-form-error"
                role="alert"
                data-testid="library-error"
              >
                {library.error}{' '}
                <button type="button" onClick={library.clearError}>
                  Dismiss
                </button>
              </p>
            )}

          {library.notice !== null && (
            <p
              class="auth-form-notice"
              role="status"
              data-testid="library-notice"
            >
              {library.notice}{' '}
              <button type="button" onClick={library.clearNotice}>
                Dismiss
              </button>
            </p>
          )}

          {/* P2.8 TEF I/O notice/error: the dialog OWNS tefIo.error
              while it is open (same single-surface rule as the P2.9
              settings dialog footnote); the page carries the rest. */}
          {tefIo.notice !== null && (
            <p
              class="auth-form-notice"
              role="status"
              data-testid="tef-io-notice"
            >
              {tefIo.notice}{' '}
              <button type="button" onClick={tefIo.clearNotice}>
                Dismiss
              </button>
            </p>
          )}
          {tefIo.error !== null && tefIo.importItems.length === 0 && (
            <p class="auth-form-error" role="alert" data-testid="tef-io-error">
              {tefIo.error}{' '}
              <button type="button" onClick={tefIo.clearError}>
                Dismiss
              </button>
            </p>
          )}

          {/* The batch-scale progress notice (library batch-scale
              lane — option 2): "Packaging k / N…" (zip) or
              "Exporting k / N…" (sequential) instead of a silent
              minute at 200 songs. Mounted only while a batch is
              mid-flight (the FINAL notice carries the truth for
              assistive tech — transient progress decoration is not
              the announcement surface). */}
          {/* Review round b29c478 fix 3: NO live role on the progress
              line — it is decoration; the FINAL notice carries the
              truth for assistive tech (the comment above already said
              so, and role="status" contradicted it: 200 per-entry
              interruptions for a progress line). */}
          {tefIo.progress !== null && (
            <p class="library-export-progress" data-testid="tef-io-progress">
              {tefIo.progress}
            </p>
          )}

          {restoreChoice !== null && (
            <div class="library-restore-choice" data-testid="restore-choice">
              <p>
                Restore this backup ({restoreChoice.backupCount}{' '}
                {plural(restoreChoice.backupCount, 'song', 'songs')})? Imported
                songs become songs of YOUR account (03 — the backup's account
                block is provenance only).
              </p>
              <div class="library-restore-actions">
                <button
                  type="button"
                  data-testid="restore-mode-merge"
                  disabled={library.busy}
                  onClick={() => void handleRestoreMode('merge')}
                >
                  Merge into library
                </button>
                <button
                  type="button"
                  class="auth-submit-danger"
                  data-testid="restore-mode-replace"
                  disabled={library.busy}
                  onClick={() => void handleRestoreMode('replace')}
                >
                  Replace library
                </button>
                <button
                  type="button"
                  data-testid="restore-cancel"
                  onClick={() => setRestoreChoice(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* The export-all mode choice (library batch-scale lane —
              the RestoreChoice precedent: an inline panel, the view
              owns it, the store owns the flow). window.confirm
              RETIRES for this flow; the FR-2.2.1 batch-permission
              note rides the sequential option below. The .zip option
              is the recommended default (first + labelled): ONE
              download, no browser multi-download gate to clear. */}
          {exportChoice !== null && (
            <div
              class="library-restore-choice"
              data-testid="export-mode-choice"
            >
              <p>Export all {plural(exportChoice, 'song', 'songs')} — how?</p>
              <div class="library-restore-actions">
                <button
                  type="button"
                  data-testid="export-mode-zip"
                  title="All .tef files in ONE .zip archive — a single download, no browser batch permission needed"
                  disabled={tefIo.busy}
                  onClick={() => void handleExportMode('zip')}
                >
                  One .zip file (recommended)
                </button>
                <button
                  type="button"
                  data-testid="export-mode-sequential"
                  title="One .tef download per song, spaced out — your browser may ask permission for multiple downloads"
                  disabled={tefIo.busy}
                  onClick={() => void handleExportMode('sequential')}
                >
                  Separate files
                </button>
                <button
                  type="button"
                  data-testid="export-cancel"
                  onClick={handleExportCancel}
                >
                  Cancel
                </button>
              </div>
              {/* FR-2.2.1 batch-permission note (rides the dialog —
                  the confirm retires): the sequential option names
                  the browser gate + the per-song fallback; the zip
                  option needs no such permission. */}
              <p class="library-export-choice-note">
                Separate files downloads each song one after another — your
                browser may ask permission for multiple downloads: allow it, or
                only the first file will arrive. If you decline the browser
                prompt, download songs individually instead. The .zip option
                needs no such permission.
              </p>
            </div>
          )}

          {rows.length === 0 ? (
            <div class="library-empty" data-testid="library-empty">
              {library.query.trim() !== '' || library.tagFilter !== null ? (
                <>
                  <p class="library-empty-copy">No songs match your filters.</p>
                  <button
                    type="button"
                    class="library-btn"
                    data-testid="library-clear-search"
                    title="Clear the search query and tag filter"
                    onClick={() => {
                      library.setQuery('');
                      library.setTagFilter(null);
                    }}
                  >
                    <LibraryIcon kind="clear" />
                    <span class="library-btn-label">Clear filters</span>
                  </button>
                </>
              ) : (
                <>
                  <p class="library-empty-copy">
                    No songs yet — create your first song.
                  </p>
                  <button
                    type="button"
                    class="library-btn library-btn-primary"
                    data-testid="library-empty-new-song"
                    disabled={library.busy}
                    title="Create a new song"
                    onClick={() => void handleNewSong()}
                  >
                    <LibraryIcon kind="plus" />
                    <span class="library-btn-label">New song</span>
                  </button>
                </>
              )}
            </div>
          ) : (
            /* The mockup's table treatment on list semantics: one
               panel, column-aligned rows, hover, small action
               buttons. The e2e suite pins `library-list li` — the
               grid delivers the table's LOOK without trading the
               list's semantics (and its pins) away. */
            <div class="library-table">
              {/* Grid elements size their OWN tracks: with an empty
                  fourth cell the head's `auto` (actions) track
                  collapses to zero while the rows' carries the
                  buttons — the head's fr columns then drift wide of
                  the row's (owner report: Title/Artist/Updated
                  misaligned). The head therefore carries a hidden
                  MIRROR of the action group: same content, same
                  track width, invisible and inert — desktop-only
                  chrome: at ≤700px the rows stack (no columns to
                  align on), the head becomes a compact CONTROL
                  STRIP and the spacer hides (app.css). */}
              {/* P4 (owner: "clicking on a header to re-sort via
                  that column"): the head's columns are sort BUTTONS
                  now — the row was aria-hidden because it was pure
                  decoration, and it STOPS being aria-hidden once
                  interactive (the spacer mirror keeps its own
                  aria-hidden: chrome, not content).

                  P4 owner direction (the toolbar select is REMOVED):
                  the headers own sorting at every width. At ≤700px
                  the head stops being display:none and becomes a
                  compact control strip — the leading "Sort:" prefix
                  labels it there (display:none on desktop: the
                  column grid needs no label; the buttons'
                  accessible names already say "Sort by …" —
                  hence aria-hidden on the prefix).

                  Review round (aria-sort REMOVED): aria-sort is
                  valid ARIA only on columnheader/rowheader (axe-
                  core's ARIA data) — on a BUTTON the screen readers
                  ignore it, and an e2e pin on the DOM attribute
                  would pin chrome, not the exposed state. The
                  direction now rides the ACTIVE column's ACCESSIBLE
                  NAME ("Sort by Title, sorted ascending") + the
                  polite live region above the table (keep-mounted,
                  injected on change — house pattern); the up/down
                  triangle glyph is the visible affordance on the
                  active column only (aria-hidden — the name + the
                  region are the truth). The buttons ARE the grid
                  items, so the sync suite's head-x-equals-row-x
                  alignment pin holds by construction. */}
              <div class="library-table-head">
                <span
                  class="library-table-head-prefix"
                  aria-hidden="true"
                  data-testid="library-sort-prefix"
                >
                  Sort:
                </span>
                {SORTABLE_COLUMNS.map(({ key, label }) => {
                  const isActive = library.sort.key === key;
                  const isAscending = library.sort.direction === 'asc';
                  return (
                    <button
                      key={key}
                      type="button"
                      class="library-sort-head"
                      data-testid={`library-sort-head-${key}`}
                      aria-label={
                        isActive
                          ? `Sort by ${label}, sorted ${
                              isAscending ? 'ascending' : 'descending'
                            }`
                          : `Sort by ${label}`
                      }
                      onClick={() =>
                        library.setSort(
                          sortStateAfterHeaderClick(library.sort, key),
                        )
                      }
                    >
                      {label}
                      <span
                        class="library-sort-indicator"
                        data-testid={`library-sort-indicator-${key}`}
                        aria-hidden="true"
                      >
                        {isActive ? (isAscending ? '▲' : '▼') : null}
                      </span>
                    </button>
                  );
                })}
                <span class="library-table-head-spacer" aria-hidden="true">
                  {rows[0] !== undefined ? rowActions(rows[0], true) : null}
                </span>
              </div>
              <ul class="library-list" data-testid="library-list">
                {rows.map((item) => (
                  <li
                    class="library-row"
                    data-testid={`library-row-${item.id}`}
                    data-song-id={item.id}
                  >
                    {/* Owner review: the row's text cells open the
                          song like Edit does. The BUTTON is the grid
                          item itself (owner review round 3: the cell
                          tiles the row edge-to-edge and top-to-bottom,
                          so no whitespace inside the row's box is
                          left unclickable). */}
                    <button
                      type="button"
                      class="library-cell library-cell-title library-cell-open"
                      title="Open this song in the editor"
                      onClick={() => void handleOpen(item.id)}
                    >
                      <span
                        class="library-row-title"
                        data-testid="library-row-title"
                      >
                        {item.title}
                      </span>
                      {/* Owner review (round 2): the WHOLE cell is
                            the hit area — the badges ride inside the
                            button so clicking them opens too. */}
                      {item.localOnly && (
                        <span
                          class="library-row-badge"
                          data-testid="library-row-badge-unsynced"
                          title="This song has not reached the server yet"
                        >
                          not synced yet
                        </span>
                      )}
                      {item.conflicted && (
                        <span
                          class="library-row-badge library-row-badge-conflict"
                          data-testid="library-row-badge-conflict"
                          title="This song hit a sync conflict — resolve it from the sync panel"
                        >
                          conflict
                        </span>
                      )}
                      {/* Library-tags lane (owner ruling): muted
                          clickable badges — click = filter by that
                          tag. aria-hidden on purpose: the badge is a
                          pointer convenience duplicating the toolbar
                          dropdown (the accessible filter surface);
                          the stopPropagation keeps the cell's
                          open-song click from riding the badge click. */}
                      {item.tags.map((tag) => (
                        <span
                          key={tag}
                          class="library-row-badge library-row-tag"
                          aria-hidden="true"
                          title={`Filter the library by the tag "${tag}"`}
                          data-testid={`library-row-tag-${tag}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            library.setTagFilter(tag);
                          }}
                        >
                          {tag}
                        </span>
                      ))}
                    </button>
                    <button
                      type="button"
                      class="library-cell library-cell-artist library-cell-open"
                      title="Open this song in the editor"
                      onClick={() => void handleOpen(item.id)}
                    >
                      <span
                        class="library-row-artist"
                        data-testid="library-row-artist"
                      >
                        {item.artist ?? '—'}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="library-cell library-cell-updated library-cell-open"
                      title="Open this song in the editor"
                      onClick={() => void handleOpen(item.id)}
                    >
                      <span
                        class="library-row-updated"
                        data-testid="library-row-updated"
                      >
                        {formatUpdatedAt(item)}
                      </span>
                    </button>
                    {/* P4 review item 1: every row action carries a
                        per-row accessible NAME (the "ten Deletes"
                        problem — bare verbs repeat down the column
                        and say nothing about WHICH song). The
                        reviewer's `${Verb} ${item.title}` shape, with
                        minimal grammar for the label that is not a
                        verb alone (Settings). Owner flyout lane: the
                        download trigger keeps the shape — "Download
                        ${title}" (the flyout's rows carry the format
                        names). */}
                    <span class="library-cell library-cell-actions">
                      {rowActions(item)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* The mockup's footnote: the library size + the drag-drop
              intake hint (FR-2.1.1 — no FR identifiers in user-
              visible strings). The cap count stays out: the cap is
              a server-side config the list API never exposes —
              "N of M" would be a lie. */}
          <div class="library-footnote" data-testid="library-footnote">
            {/* P4 review item 6: the count span carries its own
                testid — an exact-text pin on THIS node cannot be
                substring-trapped by "11 songs" the way the whole-
                footnote toContainText('1 song') was. */}
            <span data-testid="library-footnote-count">
              {library.items.length}{' '}
              {plural(library.items.length, 'song', 'songs')}
            </span>
            <span>
              Drag &amp; drop a .tef file anywhere on this page to import it.
            </span>
          </div>
        </div>
      </main>

      {/* The mockup's dropzone: the full-page dashed intake overlay
          (pointer-events NONE — it must never eat the drop it
          advertises; the page root owns the drag handlers). */}
      {dragActive && (
        <div
          class="library-dropzone"
          aria-hidden="true"
          data-testid="library-dropzone"
        >
          Drop .tef files to import
        </div>
      )}

      {settingsSong !== null && (
        <SongSettingsDialog
          song={settingsSong}
          otherSlugs={otherSlugs}
          onClose={() => {
            library.clearError();
            setSettingsSongId(null);
          }}
        />
      )}

      {/* P2.8: the import review panel (FR-2.1.2 editable titles,
          FR-2.1.3 IR-3 error surface). */}
      <TefImportDialog onImported={handleImported} />
    </div>
  );
}
