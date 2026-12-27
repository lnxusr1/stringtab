/**
 * Editor shell (P1.10; FR-12.1.1 five chrome zones).
 *
 * header (identity, song switcher, document actions, account menu) +
 * toolbar (editing tools) + body [sidebar | canvas] + status bar.
 * Read-only mode (P3.5) will strip the editing chrome but keep
 * canvas + status-bar transport/zoom (FR-10.2.1) — the zone markup
 * already isolates them.
 *
 * P2.14 review item 2: the shell carries the TEF I/O error line.
 * The header "Download .tef" action writes failures to tefIo.error,
 * and the store contract says export never fails silently — but the
 * library view (the only other reader of tefIo.error) is a different
 * route. The editor route gets its own honest surface: a dismissable
 * alert between header and toolbar (the library's error-line pattern).
 *
 * P3.6 (FR-7.2 responsive): at phone width the shell reflows (the CSS
 * pass turns the sidebar into a summoned drawer) and mounts the touch
 * fret pad (05 Q1 prototype) between the canvas and the status bar.
 * Breakpoint transitions settle the chrome: entering phone width
 * closes the drawer (canvas first) and opens the pad (the usability
 * check needs it discoverable); a manual toggle afterwards is never
 * fought (the effect guards on the TRANSITION). The drawer also
 * dismisses on a BACKDROP tap (P3.6 review nit — the toggle is not
 * the only way out).
 *
 * P4.1 (playback lane): the shell owns the transport lifecycle — the
 * playback controller is ensured on mount and disposed on unmount
 * (navigating away stops the music; the status-bar transport is the
 * only surface that starts it), and the Space key toggles play/stop
 * (FR-12.2.1 transport + the mockup's "Play (Space)" affordance).
 * The shortcut respects the editor's exemptions: form fields stay
 * typable (FR-12.8.1), a FOCUSED BUTTON keeps its native Space
 * activation (double-toggle avoidance), a focused LINK keeps its
 * focus context, a key already consumed by another handler
 * (defaultPrevented) is honored, and modified chords / key repeat
 * stay out of the way (P4 review sweep).
 *
 * P5.8 (06 §P5.8): the shell feeds PrintScore the song title (the
 * repeated per-page header) and owns the PDF export trigger — the
 * thin view-layer action the P5.7 brief asks for (editorStore stays
 * untouched): the header's Download PDF button calls into
 * src/app/export/exportSongPdf with THIS shell's print layout memo +
 * the live print DOM's system nodes. Failures land in the same
 * honest-degradation banner as the TEF export line (the real error
 * goes to the console inside the export module — the useSafeLayout
 * precedent; components carry no console).
 */

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AppHeader } from './AppHeader';
import { EditorCanvas } from './EditorCanvas';
import { FretPad } from './FretPad';
import { Sidebar } from './Sidebar';
import { StatusBar } from './StatusBar';
import { Toolbar } from './Toolbar';
import {
  isFormTarget,
  useEditorKeyboardShortcuts,
} from './useEditorKeyboardShortcuts';
import { useMediaQuery } from './useMediaQuery';
import { PrintScore } from '../render/PrintScore';
import { solvePrintLayoutUnit } from '../render/printPagination';
import { useSafeLayout } from '../render/useSafeLayout';
import {
  collectPrintSystemNodes,
  deliverPdfDownload,
  exportSongPdf,
  PdfExportError,
} from '../export/exportSongPdf';
import { editorStore, selectedTrackOf } from '../state/editorStore';
import { useEditorStore } from '../state/useEditorStore';
import { useTefIoState } from '../library/tefIoStore';
import {
  disposePlaybackController,
  ensurePlaybackController,
} from '../playback/controller';

/** The phone-width gate (FR-7.2; judgment call — between phone and
 *  tablet-portrait widths; 05 pins none). */
export const NARROW_VIEWPORT_QUERY = '(max-width: 700px)';

export function EditorShell() {
  const sidebarVisible = useEditorStore((s) => s.sidebarVisible);
  const fretPadVisible = useEditorStore((s) => s.fretPadVisible);
  const songTitle = useEditorStore((s) => s.songTitle);
  const tefIo = useTefIoState();
  useEditorKeyboardShortcuts();
  const narrow = useMediaQuery(NARROW_VIEWPORT_QUERY);

  // P4.1: the transport lifecycle belongs to the editor route — the
  // controller is ensured here (no WebAudio until a gesture starts
  // it) and disposed on unmount, so navigating away stops the music.
  useEffect(() => {
    ensurePlaybackController();
    return () => disposePlaybackController();
  }, []);

  // P4.1 (FR-12.2.1 + the mockup): Space toggles play/stop. Exempt
  // surfaces: keys another handler already consumed (P4 review
  // sweep — defaultPrevented wins), form fields (FR-12.8.1
  // typability), focused BUTTONS (native Space activation —
  // handling both would double-toggle) and focused LINKS (they keep
  // their focus context — P4 review sweep), modified chords (the
  // browser/OS owns them), and key repeat (one toggle per press,
  // not per frame).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) {
        return;
      }
      if (event.key !== ' ' || event.repeat) {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const target = event.target;
      if (isFormTarget(target)) {
        return;
      }
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'BUTTON' || target.tagName === 'A')
      ) {
        return;
      }
      event.preventDefault();
      ensurePlaybackController().togglePlayPause();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // FR-7.2/7.3 (P3.6): the print path — a SECOND layout at the PRINT
  // unit (the owner-spec solve: US Letter portrait, 4 measures per
  // line, floored text; each system renders as its own
  // break-inside:avoid block). The unit is DOCUMENT-ADAPTIVE
  // (solvePrintLayoutUnit — the grid resolver's per-measure slot
  // counts drive the worst-case window), so the options are memoized
  // on the time-signature events + measure count: the identity stays
  // stable across edits that do not change them (useSafeLayout's
  // memo deps ride it), and re-solves exactly when the grids move.
  // A failed print layout renders nothing (the screen-side error
  // line already carries the story).
  const printTrack = useEditorStore(selectedTrackOf);
  const printDocument = useEditorStore((s) => s.document);
  const printLayoutOptions = useMemo(
    () =>
      solvePrintLayoutUnit(
        printDocument?.timeSignatures ?? [],
        printTrack?.measures.length ?? 0,
      ).layoutOptions,
    [printDocument?.timeSignatures, printTrack?.measures.length],
  );
  const printLayout = useSafeLayout(printTrack, printDocument, {
    layoutOptions: printLayoutOptions,
  });

  // P5.7 (06 §P5.7): the PDF export trigger — busy + honest error
  // line state. The export itself is the thin view-layer action in
  // src/app/export/ (this shell hands it the print layout memo + the
  // live print DOM nodes; editorStore stays untouched).
  const [pdfExportBusy, setPdfExportBusy] = useState(false);
  const [pdfExportError, setPdfExportError] = useState<string | null>(null);
  const handleDownloadPdf = (): void => {
    if (printLayout.status !== 'ok' || pdfExportBusy) {
      return;
    }
    setPdfExportBusy(true);
    setPdfExportError(null);
    const run = async (): Promise<void> => {
      try {
        const { filename, bytes } = await exportSongPdf({
          title: songTitle,
          layout: printLayout.layout,
          systemNodes: collectPrintSystemNodes(),
        });
        await deliverPdfDownload(filename, bytes);
      } catch (error) {
        setPdfExportError(
          error instanceof PdfExportError
            ? error.message
            : 'PDF export failed — the file was not downloaded.',
        );
      } finally {
        setPdfExportBusy(false);
      }
    };
    void run();
  };

  // P5.7 review: the banner shows ONE error at a time — the ?? wins
  // (the TEF line first); Dismiss clears ONLY the SHOWN error, so a
  // second live error becomes visible after the dismissal instead of
  // being masked by it (the old handler cleared BOTH at once).
  const shownExportError = tefIo.error ?? pdfExportError;

  const wasNarrow = useRef<boolean | null>(null);
  const collapsedByNarrow = useRef(false);
  useEffect(() => {
    if (wasNarrow.current === narrow) {
      return;
    }
    wasNarrow.current = narrow;
    const store = editorStore.getState();
    if (narrow) {
      // Entering phone width: the sidebar becomes a summoned drawer
      // and the touch fret pad appears (FR-7.2).
      if (store.sidebarVisible) {
        store.toggleSidebar();
        collapsedByNarrow.current = true;
      }
      if (!store.fretPadVisible) {
        store.toggleFretPad();
      }
      return;
    }
    // Leaving phone width: UNDO what the breakpoint collapsed, so a
    // resize round-trip restores the wide layout (owner review: the
    // canvas chrome must be dynamic to browser resizing — the old
    // one-way collapse left the sidebar stranded hidden at wide
    // widths).
    if (collapsedByNarrow.current) {
      collapsedByNarrow.current = false;
      if (!store.sidebarVisible) {
        store.toggleSidebar();
      }
      if (store.fretPadVisible) {
        store.toggleFretPad();
      }
    }
  }, [narrow]);

  return (
    <div class="editor-shell" data-testid="editor-shell">
      <AppHeader
        pdfExport={{ busy: pdfExportBusy, onDownload: handleDownloadPdf }}
      />
      {/* P5.7: the export-error line is shared with the TEF export
          (one honest surface for both). The SHOWN error follows the
          ?? precedence; Dismiss clears ONLY the shown one — the
          other becomes visible after the dismissal (module body). The
          testid keeps its TEF-era identity, pinned. */}
      {shownExportError !== null && (
        <p
          class="editor-error-banner"
          role="alert"
          data-testid="editor-tef-error"
        >
          {shownExportError}{' '}
          <button
            type="button"
            onClick={() => {
              if (tefIo.error !== null) {
                tefIo.clearError();
              } else {
                setPdfExportError(null);
              }
            }}
          >
            Dismiss
          </button>
        </p>
      )}
      <Toolbar narrow={narrow} />
      <div class={`editor-body${sidebarVisible ? '' : ' no-side'}`}>
        {narrow && sidebarVisible ? (
          <div
            class="sidebar-backdrop"
            data-testid="sidebar-backdrop"
            aria-hidden="true"
            onClick={() => editorStore.getState().toggleSidebar()}
          />
        ) : null}
        <Sidebar />
        <main class="canvas-zone">
          <EditorCanvas />
        </main>
      </div>
      {narrow && fretPadVisible ? <FretPad /> : null}
      <StatusBar />
      {printLayout.status === 'ok' ? (
        <PrintScore
          layout={printLayout.layout}
          tuning={printTrack.instrument.tuning}
          songTitle={songTitle}
          capoFret={printTrack.instrument.capo ?? null}
          keySignatureEvents={printDocument.keySignatures}
          label={`${printTrack.name} tab (print)`}
        />
      ) : null}
    </div>
  );
}
