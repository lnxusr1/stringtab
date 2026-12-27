/**
 * DEV-only manual-validation fixture loader (P1.12; 06 exit criterion
 * "P1.12 manual song authored and committed; opens cleanly in the
 * app after a fresh install").
 *
 * Lists the committed regression songs under specs/fixtures/manual/
 * and hydrates the editor store with the picked one — the real
 * hydration path (hydrateSong → store swap → render), not a mock.
 *
 * Prod-safety per the chunk-2 precedent (views/App.tsx): the route
 * gate is `import.meta.env.DEV`, the fixtures are statically imported
 * HERE only, so the JSON lands in this route's lazy chunk — never in
 * the main bundle, and the chunk is unreachable in production builds.
 * The vite precache manifest excludes it (vite.config globIgnores).
 *
 * Loading a fixture makes it the working song, so autosave persists
 * it under the fixture id like any edit — intended: it exercises the
 * real persistence path. specs/fixtures/manual/README.md documents
 * the e2e (prod-preview) load check for the automated side.
 */

import type { JSX } from 'preact';
import type { TabDocument } from '../../core/model/types';
import { BrandMark } from '../components/BrandMark';
import { editorStore } from '../state/editorStore';
import maryLambFixture from '../../../specs/fixtures/manual/mary-lamb-mandolin.json';
import odeToJoyFixture from '../../../specs/fixtures/manual/ode-to-joy-guitar.json';

interface FixtureSong {
  readonly id: string;
  readonly title: string;
  readonly document: TabDocument;
}

/** The JSON module types widen string literals to `string` (e.g.
 *  instrument kind), so the fixtures are cast once here instead of
 *  re-annotated field by field — the committed files are validated
 *  by src/core/model/manualValidationFixtures.test.ts and the e2e
 *  load check, not trusted blind. */
const FIXTURES: readonly FixtureSong[] = [
  odeToJoyFixture as unknown as FixtureSong,
  maryLambFixture as unknown as FixtureSong,
];

function fixtureSummary(fixture: FixtureSong): string {
  const track = fixture.document.tracks[0];
  const bpm = fixture.document.tempo[0]?.bpm ?? '?';
  return `${track.measures.length} measures · ${bpm} BPM · ${track.instrument.instrumentId}`;
}

export function ValidationSongsView(): JSX.Element {
  const load = (fixture: FixtureSong): void => {
    editorStore.getState().hydrateSong(fixture);
    // Hand the user back to the editor with the song loaded.
    window.location.hash = '';
  };

  return (
    <div class="shell" data-testid="validation-songs">
      <header class="app-header">
        <BrandMark />
        <span class="app-header-note">validation songs (dev)</span>
      </header>
      <main class="wrap">
        <p>
          P1.12 manual-validation regression fixtures (specs/fixtures/manual/).
          Loading one hydrates the editor through the real store path.
        </p>
        <ul>
          {FIXTURES.map((fixture) => (
            <li key={fixture.id}>
              <button
                type="button"
                data-testid={`load-${fixture.id}`}
                onClick={() => load(fixture)}
              >
                Load
              </button>{' '}
              <strong>{fixture.title}</strong> — {fixtureSummary(fixture)}
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
