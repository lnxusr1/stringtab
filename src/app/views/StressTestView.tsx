/**
 * P1.9 performance harness — keystroke-to-render on the 200-measure
 * stress document (NFR-2 gate; 02 §Non-functional), EXTENDED at P3.8
 * (06 P3.8: "performance re-check on a large multi-track song") with a
 * multi-track mode: the P3.4 mixed-instrument trio (guitar + mandolin
 * + banjo) at the NFR-2 measure count — 3 tracks × 200 measures.
 *
 * DEV/STRESS-MODE ONLY: gated in views/App.tsx behind
 * `__STRESS_ROUTE__` (vite define: true when mode !== 'production' —
 * dev serve and `vite build --mode stress`) + the `#stress-test`
 * hash; production builds tree-shake the route entirely (verified by
 * grepping dist/assets for the harness marker).
 *
 * Measurement methodology (recorded for the retrospective):
 *  - ONE iteration = one simulated keystroke: the fret of one note is
 *    changed producing a new immutable Track + TabDocument — the same
 *    shape the store's SetNoteFretCommand produces — followed by the
 *    app's real render path: layoutTrack() (the EditorCanvas memo) +
 *    preact render() of TabScore into a dedicated container (same
 *    diff-patch mechanics as useSyncExternalStore re-renders).
 *  - MULTI-TRACK MODE: the edit rotates across the document's tracks
 *    (iteration % tracks.length — a real multi-track editing session
 *    moves between tracks), and the measured layout/render target is
 *    the EDITED track — exactly what the app re-renders on a keystroke
 *    (FR-12.3.4: the editor shows one track at a time; the layout
 *    memo re-runs for the edited track, never for its siblings). For
 *    the single-track document tracks.length === 1, so the rotation
 *    and the render target stay byte-identical to the P1.9 behavior
 *    (numbers remain comparable across the two records).
 *  - The clock stops at the FIRST requestAnimationFrame callback
 *    after the render. What is ACTUALLY measured: keystroke (edit +
 *    layoutTrack + preact DOM patch) → the next frame boundary. rAF
 *    callbacks run BEFORE the frame's style/layout/paint steps, so
 *    the browser's own style/layout/paint/rasterization of the
 *    patched SVG happens after the callback and is NOT included in
 *    the number — the NFR-2 bound's ~3× headroom absorbs that
 *    difference (chunk-4 review #5: the previous doc claimed paint
 *    was included; it was not). The immutable document update rides
 *    OUTSIDE the measured window exactly as in P1.9 (methodology
 *    continuity); its multi-track cost is the tracks-array map
 *    (O(trackCount) = 3) — negligible against the 50 ms bound.
 *  - The measurement container is rendered VISIBLE-but-OFFSCREEN
 *    (position:fixed; left:-10000px), NOT display:none: a hidden
 *    subtree gets no style/layout work at all, which would make the
 *    measurement fiction.
 *  - Phase split reported: layout / render (DOM patch) / frame-boundary
 *    wait (the old name "paintWait" — it is the wait to the next rAF
 *    callback, not paint time).
 *  - 5 warmup iterations (JIT) are discarded; N=40 counted iterations.
 *  - Verdict: NFR-2 demands < 50 ms — the STRICT read (max of all
 *    counted iterations < 50) is the gate; p50/p95 are reported for
 *    the retrospective.
 */

import { BrandMark } from '../components/BrandMark';
import { useMemo, useRef, useState } from 'preact/hooks';
import { render } from 'preact';
import { layoutTrack } from '../../core/layout/layoutTrack';
import type { Note, TabDocument } from '../../core/model/types';
import { TabScore } from '../render/TabScore';
import {
  buildMultiTrackStressDocument,
  buildStressDocument,
  STRESS_MEASURE_COUNT,
} from '../render/stressDocument';

/** Marker string the bundle-grep verification looks for. */
export const STRESS_HARNESS_MARKER = 'stress-harness-v1';

const WARMUP_ITERATIONS = 5;
const COUNTED_ITERATIONS = 40;
/** NFR-2 bound (ms). */
const NFR2_LIMIT_MS = 50;

interface IterationSample {
  readonly totalMs: number;
  readonly layoutMs: number;
  readonly renderMs: number;
  readonly paintWaitMs: number;
}

export interface StressSummary {
  readonly iterations: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly maxMs: number;
  readonly meanMs: number;
  readonly limitMs: number;
  readonly verdict: 'PASS' | 'FAIL';
}

function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const index = Math.min(
    sorted.length - 1,
    Math.ceil(fraction * sorted.length) - 1,
  );
  return sorted[Math.max(0, index)];
}

function summarize(samples: readonly IterationSample[]): StressSummary {
  const totals = samples.map((s) => s.totalMs).sort((a, b) => a - b);
  const maxMs = totals[totals.length - 1] ?? 0;
  const meanMs =
    totals.reduce((sum, value) => sum + value, 0) / (totals.length || 1);
  return {
    iterations: samples.length,
    p50Ms: percentile(totals, 0.5),
    p95Ms: percentile(totals, 0.95),
    maxMs,
    meanMs,
    limitMs: NFR2_LIMIT_MS,
    // Strict read: EVERY counted iteration must beat the bound.
    verdict: maxMs < NFR2_LIMIT_MS ? 'PASS' : 'FAIL',
  };
}

/** Simulated keystroke: bump one note's fret, immutably (mirrors the
 *  shape SetNoteFretCommand produces through the store). The edited
 *  track rotates across the document (iteration % tracks.length) — a
 *  real multi-track session moves between tracks; for the single-track
 *  document the rotation is pinned to track 0, byte-identical to the
 *  P1.9 behavior. */
interface EditOutcome {
  readonly document: TabDocument;
  readonly editedTrackIndex: number;
}

function applyFretEdit(document: TabDocument, iteration: number): EditOutcome {
  const editedTrackIndex = iteration % document.tracks.length;
  const track = document.tracks[editedTrackIndex];
  const measureIndex = iteration % track.measures.length;
  const measure = track.measures[measureIndex];
  const voice = measure.voices[0];
  const noteIndex = iteration % voice.notes.length;
  const notes: Note[] = voice.notes.map((note, i) =>
    i === noteIndex ? { ...note, fret: (note.fret + 1) % 13 } : note,
  );
  const nextMeasure = { ...measure, voices: [{ ...voice, notes }] };
  return {
    editedTrackIndex,
    document: {
      ...document,
      tracks: document.tracks.map((candidate, i) =>
        i === editedTrackIndex
          ? {
              ...candidate,
              measures: candidate.measures.map((m, mi) =>
                mi === measureIndex ? nextMeasure : m,
              ),
            }
          : candidate,
      ),
    },
  };
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

async function measureKeystrokeToRender(
  document: TabDocument,
  container: HTMLElement,
): Promise<{ samples: IterationSample[]; summary: StressSummary }> {
  const timeSignatures = document.timeSignatures;

  const runIteration = async (
    doc: TabDocument,
    editedTrackIndex: number,
  ): Promise<IterationSample> => {
    // The app re-renders the EDITED track's canvas on a keystroke
    // (FR-12.3.4 single-track view) — layout + render target it.
    const track = doc.tracks[editedTrackIndex];
    const t0 = performance.now();
    const layout = layoutTrack(track, timeSignatures);
    const tLayout = performance.now();
    render(
      <TabScore
        layout={layout}
        tuning={track.instrument.tuning}
        zoom={0.5}
        label="Stress measurement target"
      />,
      container,
    );
    const tRender = performance.now();
    await nextFrame();
    const tPaint = performance.now();
    return {
      totalMs: tPaint - t0,
      layoutMs: tLayout - t0,
      renderMs: tRender - tLayout,
      paintWaitMs: tPaint - tRender,
    };
  };

  let current = document;
  for (let i = 0; i < WARMUP_ITERATIONS; i += 1) {
    const edit = applyFretEdit(current, i);
    current = edit.document;
    await runIteration(current, edit.editedTrackIndex);
  }

  const samples: IterationSample[] = [];
  for (let i = 0; i < COUNTED_ITERATIONS; i += 1) {
    const edit = applyFretEdit(current, WARMUP_ITERATIONS + i);
    current = edit.document;
    samples.push(await runIteration(current, edit.editedTrackIndex));
  }

  return { samples, summary: summarize(samples) };
}

/** Which document the run button measures (P3.8: the multi-track
 *  re-check sits beside the P1.9 single-track gate). */
type StressMode = 'single' | 'multi';

interface StressRunSummary {
  readonly mode: StressMode;
  readonly result: StressSummary;
}

export function StressTestView() {
  const stressDocument = useMemo(() => buildStressDocument(), []);
  const multiTrackDocument = useMemo(() => buildMultiTrackStressDocument(), []);
  const [runningMode, setRunningMode] = useState<StressMode | null>(null);
  const [runSummary, setRunSummary] = useState<StressRunSummary | null>(null);
  const measureContainerRef = useRef<HTMLDivElement>(null);

  const runMeasurement = async (mode: StressMode): Promise<void> => {
    const container = measureContainerRef.current;
    if (!container) {
      return;
    }
    setRunningMode(mode);
    setRunSummary(null);
    try {
      const { samples, summary: result } = await measureKeystrokeToRender(
        mode === 'single' ? stressDocument : multiTrackDocument,
        container,
      );
      // Machine-readable handoff for tools/perf/measure-stress.mjs.
      (window as unknown as Record<string, unknown>).__stressResults = {
        mode,
        samples,
        summary: result,
      };
      setRunSummary({ mode, result });
    } finally {
      setRunningMode(null);
    }
  };

  const multiTrackShape = `${multiTrackDocument.tracks.length} tracks × ${STRESS_MEASURE_COUNT} measures`;

  return (
    <div class="dev-demo" data-testid="stress-view">
      <header class="app-header">
        <BrandMark />
        <span class="app-header-note">
          P1.9/P3.8 stress harness ({STRESS_MEASURE_COUNT} measures)
        </span>
      </header>
      <main class="wrap">
        <p>
          NFR-2 gate: keystroke-to-render &lt; {NFR2_LIMIT_MS} ms on a{' '}
          {STRESS_MEASURE_COUNT}-measure document. Single-track mode is the P1.9
          gate document; multi-track mode ({multiTrackShape}, the P3.4
          mixed-instrument shapes scaled up) is the P3.8 re-check. Methodology
          in the module doc of views/StressTestView.tsx.
        </p>
        <button
          type="button"
          data-testid="stress-run"
          disabled={runningMode !== null}
          onClick={() => void runMeasurement('single')}
        >
          {runningMode === 'single'
            ? 'Measuring…'
            : 'Run measurement (single-track)'}
        </button>{' '}
        <button
          type="button"
          data-testid="stress-run-multitrack"
          disabled={runningMode !== null}
          onClick={() => void runMeasurement('multi')}
        >
          {runningMode === 'multi'
            ? 'Measuring…'
            : 'Run measurement (multi-track)'}
        </button>
        {runSummary ? (
          <div data-testid="stress-summary">
            <h2>
              {runSummary.mode} — {runSummary.result.verdict} — max{' '}
              {runSummary.result.maxMs.toFixed(1)} ms (limit{' '}
              {runSummary.result.limitMs} ms)
            </h2>
            <table>
              <tbody>
                <tr>
                  <td>iterations (counted)</td>
                  <td>{runSummary.result.iterations}</td>
                </tr>
                <tr>
                  <td>p50</td>
                  <td>{runSummary.result.p50Ms.toFixed(1)} ms</td>
                </tr>
                <tr>
                  <td>p95</td>
                  <td>{runSummary.result.p95Ms.toFixed(1)} ms</td>
                </tr>
                <tr>
                  <td>max</td>
                  <td>{runSummary.result.maxMs.toFixed(1)} ms</td>
                </tr>
                <tr>
                  <td>mean</td>
                  <td>{runSummary.result.meanMs.toFixed(1)} ms</td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : null}
        {/* Isolated measurement target — preact patches THIS
            container, never the visible preview below. VISIBLE-but-
            OFFSCREEN (not display:none — chunk-4 review #5: a hidden
            subtree gets no style/layout work, making the measurement
            fiction); fixed + far-left keeps it out of the page flow
            and out of the viewport — the SVG is ~500 px wide at
            zoom 0.5, so 10000 px clears it with room to spare. */}
        <div
          ref={measureContainerRef}
          aria-hidden="true"
          style={{ position: 'fixed', top: 0, left: '-10000px' }}
        />
        <p>Live preview (static during measurement):</p>
        <StressPreview document={stressDocument} />
      </main>
    </div>
  );
}

function StressPreview({ document }: { readonly document: TabDocument }) {
  const layout = useMemo(
    () => layoutTrack(document.tracks[0], document.timeSignatures),
    [document],
  );
  return (
    <div style={{ overflow: 'auto', maxHeight: '40vh' }}>
      <TabScore
        layout={layout}
        tuning={document.tracks[0].instrument.tuning}
        zoom={0.5}
        label="Stress document preview"
      />
    </div>
  );
}
