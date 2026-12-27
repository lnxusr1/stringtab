/**
 * Dev-only render demo view (P1.5; P3.2 extension).
 *
 * Renders the seeded sample document (render/sampleDocument.ts) through
 * the real layout engine + SVG renderer so the fretted renderer can be
 * validated in a browser before chunk 3 lands the editor chrome.
 * P3.2 adds the technique showcase (render/techniqueShowcase.ts) as a
 * second section so the FR-12.6 glyph vocabulary is eyeball-verifiable
 * in dev. Gated behind `import.meta.env.DEV` + the `#render-demo` hash
 * in views/App.tsx — it is NOT part of the product shell.
 */

import { BrandMark } from '../components/BrandMark';
import { useMemo, useState } from 'preact/hooks';
import { layoutTrack } from '../../core/layout/layoutTrack';
import { TabScore } from '../render/TabScore';
import { buildSampleDocument } from '../render/sampleDocument';
import { buildTechniqueShowcaseDocument } from '../render/techniqueShowcase';

const ZOOM_STEPS = [0.5, 0.75, 1, 1.5, 2];

export function DevRenderDemo() {
  const document = useMemo(() => buildSampleDocument(), []);
  const techniqueDocument = useMemo(() => buildTechniqueShowcaseDocument(), []);
  // Layout runs ONCE per document (P1 review item 4): zoom is a scale
  // transform (FR-3.4.3) and must NEVER re-run layout. Re-running
  // layoutTrack on every render (zoom clicks included) would teach
  // the wrong pattern — the layout object identity must stay stable
  // across zoom changes so the memoized SystemView components bail.
  const trackLayouts = useMemo(
    () =>
      document.tracks.map((track) =>
        layoutTrack(track, document.timeSignatures),
      ),
    [document],
  );
  const techniqueLayouts = useMemo(
    () =>
      techniqueDocument.tracks.map((track) =>
        layoutTrack(track, techniqueDocument.timeSignatures),
      ),
    [techniqueDocument],
  );
  const [zoomIndex, setZoomIndex] = useState(2); // start at 1×
  const zoom = ZOOM_STEPS[zoomIndex];

  return (
    <div class="dev-demo">
      <header class="app-header">
        <BrandMark />
        <span class="app-header-note">
          P1.5 render demo + P3.2 technique showcase (dev only)
        </span>
      </header>
      <main class="wrap">
        <p>
          Seeded sample document · layout engine (P1.4) + SVG renderer (P1.5).
          Zoom is a scale transform — no re-layout, no reflow (FR-3.4.3).
        </p>
        <div
          style={{
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            margin: '8px 0 16px',
          }}
        >
          <button
            type="button"
            disabled={zoomIndex === 0}
            onClick={() => setZoomIndex((i) => Math.max(0, i - 1))}
          >
            −
          </button>
          <span>
            zoom: {Math.round(zoom * 100)}% ({ZOOM_STEPS[zoomIndex]}×)
          </span>
          <button
            type="button"
            disabled={zoomIndex === ZOOM_STEPS.length - 1}
            onClick={() =>
              setZoomIndex((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))
            }
          >
            +
          </button>
        </div>
        {document.tracks.map((track, trackIndex) => {
          const layout = trackLayouts[trackIndex];
          return (
            <section key={track.id} style={{ marginBottom: 32 }}>
              <h2 style={{ fontSize: 14, color: '#93a0b4' }}>{track.name}</h2>
              <TabScore
                layout={layout}
                tuning={track.instrument.tuning}
                zoom={zoom}
                label={`${track.name} tab`}
              />
            </section>
          );
        })}
        <p style={{ marginTop: 24 }}>
          P3.2 technique showcase (FR-4.x / FR-12.6): hammer-ons, pull-offs,
          slides, bends + release (§11 magnitudes), vibrato, harmonics, palm
          mute, tremolo bar.
        </p>
        {techniqueDocument.tracks.map((track, trackIndex) => {
          const layout = techniqueLayouts[trackIndex];
          return (
            <section key={track.id} style={{ marginBottom: 32 }}>
              <h2 style={{ fontSize: 14, color: '#93a0b4' }}>{track.name}</h2>
              <TabScore
                layout={layout}
                tuning={track.instrument.tuning}
                zoom={zoom}
                label={`${track.name} tab`}
              />
            </section>
          );
        })}
      </main>
    </div>
  );
}
