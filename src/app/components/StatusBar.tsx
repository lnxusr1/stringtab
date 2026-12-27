/**
 * Status-bar chrome zone (P1.10; FR-12.2.1/FR-12.2.2).
 *
 * Machine state ONLY: transport (P4.1 — play/stop/metronome/loop,
 * the mockup's status-bar transport block; Space toggles play/stop
 * via the EditorShell shortcut), tempo stepper (±10 BPM, click
 * resets — FR-12.2.1), sync-state dot (P2.4 — FR-12.2.2: autosave +
 * offline readiness carried by the dot + pending queue, NO manual
 * save button anywhere), zoom stepper. Position/cursor readouts
 * belong to the canvas, not this bar (FR-12.2.1).
 *
 * Transport semantics (P4.1 mini-spec):
 *  - play is a TOGGLE (▶ stopped / ⏸ playing — the mockup swaps the
 *    glyph) carrying aria-pressed; stop is a momentary action (no
 *    aria-pressed — a pressed state on a momentary button is an a11y
 *    lie);
 *  - metronome + loop are toggles (aria-pressed); the mockup's SVG
 *    icons ride inline (visual authority), FR identifiers stay out
 *    of the user-visible strings (their titles live in the specs);
 *  - the buttons drive the playback controller singleton; the store
 *    is the UI truth, the engine the audio truth.
 */

import { useSyncExternalStore } from 'preact/compat';
import type { NoteKey } from '../edit/selection';
import {
  TEMPO_STEP_BPM,
  ZOOM_STEPS,
  currentTempoBpm,
  currentZoom,
  editorStore,
} from '../state/editorStore';
import { useEditorStore } from '../state/useEditorStore';
import { playbackStore } from '../state/playbackStore';
import { ensurePlaybackController } from '../playback/controller';
import { SyncIndicator } from './SyncIndicator';
import '../playback/playback.css';

function TempoStepper() {
  const bpm = useEditorStore(currentTempoBpm);
  const act = editorStore.getState;
  return (
    <span
      class="stepper"
      data-testid="tempo-stepper"
      title="Tempo (±10 BPM steps on the − / + buttons)"
    >
      <button
        type="button"
        aria-label="Decrease tempo"
        onClick={() => act().setTempoBpm(bpm - TEMPO_STEP_BPM)}
      >
        −
      </button>
      {/* Owner decision (2026-12-26): the readout is DISPLAY-ONLY text.
          It used to be a hidden reset button whose hover highlight
          suggested a click that did nothing at default values — the
          owner read it as "highlights but not clickable". The ±10 BPM
          buttons remain the tempo controls (FR-12.2.1 amended). */}
      <span class="stepper-value" data-testid="tempo-value">
        {bpm} BPM
      </span>
      <button
        type="button"
        aria-label="Increase tempo"
        onClick={() => act().setTempoBpm(bpm + TEMPO_STEP_BPM)}
      >
        +
      </button>
    </span>
  );
}

function ZoomStepper() {
  const zoom = useEditorStore(currentZoom);
  const zoomIndex = useEditorStore((s) => s.zoomIndex);
  const act = editorStore.getState;
  return (
    <span
      class="stepper"
      data-testid="zoom-stepper"
      title="Zoom (− / + buttons; the percentage is display-only)"
    >
      <button
        type="button"
        aria-label="Zoom out"
        data-testid="zoom-out"
        disabled={zoomIndex === 0}
        onClick={() => act().zoomOut()}
      >
        −
      </button>
      <span class="stepper-value" data-testid="zoom-value">
        {Math.round(zoom * 100)}%
      </span>
      <button
        type="button"
        aria-label="Zoom in"
        data-testid="zoom-in"
        disabled={zoomIndex === ZOOM_STEPS.length - 1}
        onClick={() => act().zoomIn()}
      >
        +
      </button>
    </span>
  );
}

/** The mockup's metronome icon (status-bar transport block). */
function MetronomeIcon() {
  return (
    <svg
      viewBox="0 0 16 14"
      style="width: 14px; height: 13px"
      aria-hidden="true"
    >
      <path
        d="M5.5 1.5 h5 l3 11 h-11 z"
        fill="none"
        stroke="currentColor"
        stroke-width="1.3"
      />
      <path d="M8 10.5 L11 3.5" stroke="currentColor" stroke-width="1.3" />
      <circle cx="11" cy="3.5" r="1" fill="currentColor" />
    </svg>
  );
}

/** The mockup's loop icon (status-bar transport block). */
function LoopIcon() {
  return (
    <svg
      viewBox="0 0 16 14"
      style="width: 14px; height: 13px"
      aria-hidden="true"
    >
      <path
        d="M13 7 A5 5 0 1 1 8 2"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
      />
      <polygon points="8,0 8,4.5 11,2.2" fill="currentColor" />
    </svg>
  );
}

/** The loop button's region name (P5.1 review round — "the
 *  toolbar/transport shows the active region honestly"): the
 *  selection's measure span in BAR numbers (1-based — the
 *  ChordDialog convention; the ruler itself is an unnumbered tick
 *  comb), or null when no selection exists (the generic name
 *  stands). Singular for a one-measure span. Attributes only — zero
 *  visual noise, no new DOM. */
function loopRegionLabel(selectionKeys: readonly NoteKey[]): string | null {
  if (selectionKeys.length === 0) {
    return null;
  }
  const measures = selectionKeys.map((key) => key.measureIndex);
  const start = Math.min(...measures) + 1;
  const end = Math.max(...measures) + 1;
  return start === end
    ? `Loop measure ${start}`
    : `Loop measures ${start}–${end}`;
}

function TransportBlock() {
  const isPlaying = useSyncExternalStore(
    playbackStore.subscribe,
    () => playbackStore.getState().isPlaying,
  );
  const metronomeEnabled = useSyncExternalStore(
    playbackStore.subscribe,
    () => playbackStore.getState().metronomeEnabled,
  );
  const loopEnabled = useSyncExternalStore(
    playbackStore.subscribe,
    () => playbackStore.getState().loopEnabled,
  );
  // P5.1 review round: the loop button's name carries the ACTIVE
  // region whenever a selection exists (the region the transport's
  // loop lane resolves against), falling back to the generic name.
  const selectionKeys = useEditorStore((s) => s.selectionKeys);
  const regionLabel = loopRegionLabel(selectionKeys);
  const act = () => ensurePlaybackController();
  return (
    <span class="transport" data-testid="transport">
      <button
        type="button"
        class="transport-play"
        data-testid="transport-play"
        aria-label={isPlaying ? 'Pause' : 'Play'}
        aria-pressed={isPlaying}
        title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
        onClick={() => act().togglePlayPause()}
      >
        {isPlaying ? '⏸' : '▶'}
      </button>
      <button
        type="button"
        data-testid="transport-stop"
        aria-label="Stop"
        title="Stop"
        onClick={() => act().stop()}
      >
        ⏹
      </button>
      <button
        type="button"
        data-testid="transport-metronome"
        aria-label="Metronome"
        aria-pressed={metronomeEnabled}
        title="Metronome"
        onClick={() => act().toggleMetronome()}
      >
        <MetronomeIcon />
      </button>
      <button
        type="button"
        data-testid="transport-loop"
        aria-label={regionLabel ?? 'Loop'}
        aria-pressed={loopEnabled}
        title={regionLabel ?? 'Loop selection'}
        onClick={() => act().toggleLoop()}
      >
        <LoopIcon />
      </button>
    </span>
  );
}

export function StatusBar() {
  return (
    <footer class="statusbar" data-zone="statusbar">
      <TransportBlock />

      <TempoStepper />

      <span class="grow" />

      {/* FR-12.2.2: the sync dot carries autosave/sync state — the
          P2.4 sync layer drives it (states + panel + eviction
          toast live in SyncIndicator). */}
      <SyncIndicator />

      <ZoomStepper />
    </footer>
  );
}
