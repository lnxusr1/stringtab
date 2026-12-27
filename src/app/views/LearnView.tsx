/**
 * Read-only learn view (P3.5; 05 F10 / FR-10.2.x; FR-12.1.1 chrome
 * stripping; route: the share URL /@<username>/<slug> — a PATH route,
 * parsed by sharePath.ts; anonymous access must work, so this view
 * never depends on the session phase).
 *
 * THE CHROME-STRIPPING INVENTORY (FR-12.1.1 "read-only mode hides
 * editing chrome but keeps canvas, status-bar transport and zoom";
 * FR-12.1.2/12.1.3):
 *
 *   header    brand + PLAIN title (FR-12.1.3 — no song switcher in
 *             read-only mode) + the owner byline + Download .tef
 *             (FR-12.1.2 "both modes", hidden when the effective
 *             allowDownload is false — FR-10.2.3). STRIPPED: Share
 *             (owner-only; this is the viewer surface), Print (the
 *             owner's document action per FR-12.1.2 — the learn
 *             surface keeps the download affordance, FR-10.2.3),
 *             Install app + the account menu (viewer-surface
 *             judgment — the FR-12.1.2 account menu belongs to the
 *             app shell).
 *   toolbar   STRIPPED entirely (editing tools — FR-12.1.1).
 *   sidebar   STRIPPED (track/song properties are editing chrome).
 *   canvas    KEPT: the score renders read-only (TabScore
 *             interactive=false — no hit rects, no placement), NO
 *             click placement, NO context menu, NO dialogs. Scroll +
 *             zoom work (FR-10.2.2). Multi-track songs keep the
 *             FR-12.3.4 single-track view via a minimal read-only
 *             track switcher (navigation, not editing — judgment
 *             call, reported).
 *   statusbar KEPT: the transport slot (disabled P4 honest slot —
 *             FR-12.1.1 "keeps ... status-bar transport") + the zoom
 *             stepper (FR-12.1.1 "and zoom"). STRIPPED: the tempo
 *             stepper (setTempoBpm edits the document — read-only
 *             must not offer it) + the sync dot (no sync machinery
 *             rides the learn route).
 *   keyboard  the editor shortcut layer never mounts here (it lives
 *             in EditorShell); the global "?" help overlay is gated
 *             off in main.tsx (it lists EDIT shortcuts).
 *
 * Save affordances: none exist by construction — the view never
 * touches the editor store, the sync layer or the cache (SR-1: the
 * public API surface is storage/shareApi.ts). FR-10.2.4: the view
 * reflects the latest server version on next load (fetch-on-mount;
 * no push in v1).
 *
 * FR-10.2.3: the download button rides GET /api/public/@username/
 * slug/tef (server-serialized); the learn payload carries the
 * effective allowDownload flag, so the affordance is hidden when
 * disabled — a 403 that arrives anyway (stale payload) surfaces
 * honestly.
 *
 * M1 DEGRADATION (P3.5 review): this view serves ANONYMOUS visitors a
 * STORED document — the API accepts opaque JSON (02), so a poisoned
 * duration (or any layout-level malformed shape) makes layoutTrack
 * THROW inside the layout memo. An unguarded throw white-screened the
 * whole view. Decision: a targeted try/catch AT THE CRASH SITE (not a
 * full validateDocument pass — the renderer tolerates many validation
 * issues, and rejecting them here would diverge from the owner's
 * editor) that swaps in the honest error line (same testid/copy family
 * as the fetch-error phase); the model-level guards (duration.ts) keep
 * the throw a named RangeError, not a stack overflow. The download
 * affordance hides with the score — a song that cannot render cannot
 * promise a download either.
 *
 * P3.6 (residual unification): the pattern now lives in the shared
 * useSafeLayout hook (../render/useSafeLayout.ts) — EditorCanvas
 * consumes the SAME hook, so both surfaces degrade with one
 * vocabulary.
 */

import { BrandMark } from '../components/BrandMark';
import { useEffect, useState } from 'preact/hooks';
import type { TabDocument } from '../../core/model/types';
import { getShareApi } from '../storage/shareApi';
import { ApiError, NetworkError } from '../storage/api';
import { createBrowserTefFileWriter } from '../library/tefFileDelivery';
import { ZOOM_STEPS } from '../state/editorStore';
import { TabScore } from '../render/TabScore';
import { useSafeLayout } from '../render/useSafeLayout';
import { paletteForTheme } from '../render/palette';
import { useTheme } from '../state/themeStore';

export interface LearnViewProps {
  readonly username: string;
  readonly slug: string;
}

type LoadPhase = 'loading' | 'ready' | 'error';

interface ReadyState {
  readonly title: string;
  readonly document: TabDocument;
  readonly ownerDisplayName: string;
  readonly allowDownload: boolean;
}

/** The learn view's honest error copy — the same non-leaking posture
 *  as the server (song_not_found covers every non-accessible case;
 *  the message must not distinguish them). The learn surface only
 *  emits song_not_found/rate_limited — anything else (a static
 *  preview without an API, a proxy hiccup) lands on the generic
 *  line rather than a raw internal message. */
function describeLearnError(error: unknown): string {
  if (error instanceof NetworkError) {
    return 'Network unavailable — check your connection and try again.';
  }
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'song_not_found':
        return 'This song is not available — the link may be wrong, or the song is not shared (or no longer shared) with you.';
      case 'rate_limited':
        return 'Too many requests — wait a moment and try again.';
      default:
        return 'This song could not be loaded.';
    }
  }

  return 'This song could not be loaded.';
}

export function LearnView({ username, slug }: LearnViewProps) {
  const [phase, setPhase] = useState<LoadPhase>('loading');
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState<ReadyState | null>(null);
  const [zoomIndex, setZoomIndex] = useState(2); // ZOOM_STEPS[2] = 1×
  const [visibleTrackIndex, setVisibleTrackIndex] = useState(0);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  // FR-7.3 (P3.6): the learn view themes too (the chrome rides the
  // CSS tokens; the score rides the palette).
  const theme = useTheme();

  // Fetch on mount (and when the route pair changes — the URL
  // normalizer below replaceStates to the canonical slug WITHOUT a
  // remount; a full navigation is a page load anyway).
  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      const shareApi = getShareApi();
      if (shareApi === null) {
        setError('This song could not be loaded.');
        setPhase('error');
        return;
      }
      setPhase('loading');
      setError(null);
      try {
        const payload = await shareApi.fetchPublicSong(username, slug);
        if (cancelled) {
          return;
        }
        const document = payload.song.document;
        if (!Array.isArray(document?.tracks) || document.tracks.length === 0) {
          setError('This song has no tracks to display.');
          setPhase('error');
          return;
        }
        // FR-10.2.4-adjacent hygiene: the server resolved the song
        // (possibly via a slug_history redirect — 05 Q10); make the
        // URL honest about the CURRENT slug. replaceState: a redirect
        // must not stack history entries.
        if (payload.song.slug !== slug) {
          window.history.replaceState(
            null,
            '',
            `/@${encodeURIComponent(username)}/${encodeURIComponent(payload.song.slug)}`,
          );
        }
        setReady({
          title: payload.song.title,
          document,
          ownerDisplayName:
            payload.owner.displayName !== ''
              ? payload.owner.displayName
              : payload.owner.username,
          allowDownload: payload.access.allowDownload,
        });
        setVisibleTrackIndex(0);
        setPhase('ready');
      } catch (loadFailure) {
        if (!cancelled) {
          setError(describeLearnError(loadFailure));
          setPhase('error');
        }
      }
    };
    void load();

    return () => {
      cancelled = true;
    };
  }, [username, slug]);

  const tracks = ready?.document.tracks ?? [];
  // Derived clamp (no effect): a document swap can only shrink the
  // track list; the index stays valid.
  const safeTrackIndex =
    tracks.length === 0 ? 0 : Math.min(visibleTrackIndex, tracks.length - 1);
  const visibleTrack = tracks[safeTrackIndex];

  // Layout runs ONCE per (track, time-signature events, chords) —
  // the EditorCanvas decision (P1.5 review item 4): zoom is a scale
  // transform, never a re-layout (FR-3.4.3).
  //
  // M1 degradation (module doc): layoutTrack throws on a malformed
  // STORED document — the shared useSafeLayout hook (P3.6
  // unification with EditorCanvas) catches it HERE (the crash site)
  // instead of white-screening the anonymous visitor's page; 'failed'
  // swaps in the honest error line and hides the download affordance.
  const layoutResult = useSafeLayout(visibleTrack, ready?.document, {
    failureMessage:
      'This song could not be displayed — the stored score data is malformed.',
  });

  const zoom = ZOOM_STEPS[Math.min(zoomIndex, ZOOM_STEPS.length - 1)] ?? 1;

  /** FR-10.2.3: the viewer download — server bytes, honest 403. */
  const download = async (): Promise<void> => {
    setDownloadBusy(true);
    setDownloadError(null);
    try {
      const shareApi = getShareApi();
      if (shareApi === null) {
        throw new ApiError(500, 'internal_error', 'download unavailable');
      }
      const result = await shareApi.fetchPublicTef(username, slug);
      await createBrowserTefFileWriter().write(result.filename, result.bytes);
    } catch (downloadFailure) {
      setDownloadError(
        downloadFailure instanceof ApiError &&
          downloadFailure.code === 'download_disabled'
          ? 'Downloads are disabled for this song.'
          : describeLearnError(downloadFailure),
      );
    } finally {
      setDownloadBusy(false);
    }
  };

  return (
    <div class="learn-view" data-testid="learn-view">
      {/* Header zone — stripped per the inventory above. */}
      <header class="app-header" data-zone="header">
        <BrandMark />
        {/* FR-12.1.3: plain title text in read-only mode. */}
        <div class="song-switcher-slot learn-title-slot">
          <span class="song-title" data-testid="learn-title">
            {ready?.title ?? '…'}
          </span>
          {ready !== null && (
            <span class="learn-owner" data-testid="learn-owner">
              by {ready.ownerDisplayName}
            </span>
          )}
        </div>
        <div class="header-spacer" />
        <div class="header-actions">
          {ready !== null &&
            ready.allowDownload &&
            layoutResult.status !== 'failed' && (
              <button
                type="button"
                data-testid="learn-download-tef"
                disabled={downloadBusy}
                title="Download the current song as a TablEdit file (.tef)"
                onClick={() => void download()}
              >
                Download .tef
              </button>
            )}
        </div>
      </header>

      {phase === 'loading' && (
        <main class="learn-main">
          <p data-testid="learn-loading">Loading the song…</p>
        </main>
      )}

      {phase === 'error' && error !== null && (
        <main class="learn-main">
          <p class="auth-form-error" role="alert" data-testid="learn-error">
            {error}
          </p>
        </main>
      )}

      {phase === 'ready' &&
        ready !== null &&
        layoutResult.status === 'failed' && (
          <main class="learn-main">
            <p class="auth-form-error" role="alert" data-testid="learn-error">
              {layoutResult.message}
            </p>
          </main>
        )}

      {phase === 'ready' && ready !== null && layoutResult.status === 'ok' && (
        <>
          {downloadError !== null && (
            <p
              class="editor-error-banner"
              role="alert"
              data-testid="learn-download-error"
            >
              {downloadError}
            </p>
          )}
          <div class="editor-body no-side learn-body">
            <main class="canvas-zone">
              {tracks.length > 1 && (
                <div
                  class="learn-track-tabs"
                  data-testid="learn-track-tabs"
                  role="tablist"
                  aria-label="Tracks"
                >
                  {tracks.map((track, index) => (
                    <button
                      key={track.id}
                      type="button"
                      role="tab"
                      aria-selected={index === safeTrackIndex}
                      class="learn-track-tab"
                      data-testid={`learn-track-tab-${index}`}
                      onClick={() => setVisibleTrackIndex(index)}
                    >
                      {track.name}
                    </button>
                  ))}
                </div>
              )}
              {/* Read-only canvas: NO click handlers, NO context
                  menu, interactive=false (no hit rects) — scroll +
                  zoom only (FR-10.2.2). */}
              <div class="canvas-scroll" data-zone="canvas">
                <TabScore
                  layout={layoutResult.layout}
                  tuning={visibleTrack?.instrument.tuning ?? { strings: [] }}
                  zoom={zoom}
                  palette={paletteForTheme(theme)}
                  label={`${visibleTrack?.name ?? 'Track'} tab`}
                  interactive={false}
                  capoFret={visibleTrack?.instrument.capo ?? null}
                  keySignatureEvents={ready.document.keySignatures}
                />
              </div>
            </main>
          </div>

          {/* Status-bar zone — transport slot + zoom only (the
              inventory above). */}
          <footer class="statusbar" data-zone="statusbar">
            <span
              class="transport-slot"
              title="Transport (play/stop/metronome/loop) arrives in P4 (F6)"
            >
              <button type="button" disabled aria-label="Play">
                ▶
              </button>
              <button type="button" disabled aria-label="Stop">
                ■
              </button>
              <button type="button" disabled aria-label="Metronome">
                ⏱
              </button>
              <button type="button" disabled aria-label="Loop">
                ⟳
              </button>
            </span>
            <span class="grow" />
            <span
              class="stepper"
              data-testid="learn-zoom-stepper"
              title="Zoom (click the percentage to reset to 100%)"
            >
              <button
                type="button"
                aria-label="Zoom out"
                data-testid="learn-zoom-out"
                disabled={zoomIndex === 0}
                onClick={() => setZoomIndex((index) => Math.max(0, index - 1))}
              >
                −
              </button>
              {/* Owner decision (2026-12-26): display-only readout,
                  same as the status bar's — no hidden reset click,
                  no hover highlight. */}
              <span class="stepper-value" data-testid="learn-zoom-value">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                data-testid="learn-zoom-in"
                disabled={zoomIndex >= ZOOM_STEPS.length - 1}
                onClick={() =>
                  setZoomIndex((index) =>
                    Math.min(ZOOM_STEPS.length - 1, index + 1),
                  )
                }
              >
                +
              </button>
            </span>
          </footer>
        </>
      )}
    </div>
  );
}
