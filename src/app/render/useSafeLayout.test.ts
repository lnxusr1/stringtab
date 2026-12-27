/**
 * useSafeLayout — the P3.5 residual's honest-degradation unit (the
 * P3.5 M1 pattern, unified for LearnView + EditorCanvas in P3.6).
 *
 * computeSafeLayout is the pure core (the vitest env is node — no DOM,
 * no hook rendering): the crash-site try/catch, its discriminated
 * result, and the two poisoned-document families that reach it in
 * production — the M1 duration poison AND the residual's cache-gate
 * bypass (validateDocument does NOT check measure fill, so an
 * overfull-grid document passes the cache and lands in the memo).
 */

import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_LAYOUT_FAILURE_MESSAGE,
  computeSafeLayout,
} from './useSafeLayout';
import { validateDocument } from '../../core/model/validate';
import type { NoteDuration } from '../../core/model/duration';
import type { Measure, Note, TabDocument, Track } from '../../core/model/types';

const QUARTER: NoteDuration = { base: 'quarter', dots: 0, triplet: false };

function note(
  string: number,
  fret: number,
  duration: NoteDuration = QUARTER,
): Note {
  return { string, fret, duration };
}

function measure(notes: readonly Note[]): Measure {
  return { clef: 'tab', voices: [{ notes: [...notes] }] };
}

function trackWith(measures: readonly Measure[]): Track {
  return {
    id: 'track-1',
    name: 'Guitar',
    instrument: {
      kind: 'fretted',
      instrumentId: 'guitar',
      tuning: {
        strings: [40, 45, 50, 55, 59, 64],
        names: ['E', 'A', 'D', 'G', 'B', 'e'],
      },
    },
    connected: true,
    measures: [...measures],
  };
}

const FOUR_FOUR = [{ measureIndex: 0, numerator: 4, denominator: 4 }];

function documentWith(
  track: Track,
  overrides: Partial<TabDocument> = {},
): TabDocument {
  return {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: FOUR_FOUR,
    tracks: [track],
    ...overrides,
  };
}

describe('computeSafeLayout', () => {
  it('lays out a healthy track as status ok', () => {
    // GIVEN a well-formed track (two full 4/4 measures):
    const track = trackWith([
      measure([note(5, 0), note(4, 0), note(3, 0), note(2, 0)]),
      measure([note(5, 2), note(4, 2), note(3, 1), note(2, 0)]),
    ]);

    // WHEN the layout runs:
    const result = computeSafeLayout(track, documentWith(track), 'boom');

    // THEN it succeeds with a laid-out document:
    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.layout.systems.length).toBeGreaterThan(0);
      expect(result.layout.width).toBeGreaterThan(0);
    }
  });

  it('reports status none when no track is visible (guard, not UX)', () => {
    const result = computeSafeLayout(undefined, undefined, 'boom');
    expect(result.status).toBe('none');
  });

  it('degrades to the honest line on the M1 duration poison (named RangeError, never a stack death)', () => {
    // GIVEN a track carrying the M1 poison — a bare-number duration
    // (the API stores opaque JSON; durationAsWholeNoteFraction's
    // guard refuses it with a named RangeError):
    const poisoned = note(0, 0);
    (poisoned as { duration: unknown }).duration = 1;
    const track = trackWith([measure([poisoned])]);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    // WHEN the layout runs:
    const result = computeSafeLayout(track, documentWith(track), 'boom');

    // THEN the failure is caught at the crash site, the console
    // carries the real error, and the UI gets the honest line:
    expect(result.status).toBe('failed');
    if (result.status === 'failed') {
      expect(result.message).toBe('boom');
    }
    expect(errors).toHaveBeenCalledOnce();
    errors.mockRestore();
  });

  it('degrades on the residual family: an overfull-grid measure that PASSES validateDocument (the cache-gate bypass)', () => {
    // GIVEN a document whose measure overflows its 4/4 grid (5
    // quarters = 20 slots of 16) — the layout layer's overfull guard
    // (P1 review item 2) fails loud by design:
    const track = trackWith([
      measure([note(5, 0), note(4, 0), note(3, 0), note(2, 0), note(1, 0)]),
    ]);
    const document = documentWith(track);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    // AND the premise of the bypass holds — the structural validator
    // does NOT check measure fill, so this document passes the cache
    // gate and reaches the editor's layout memo:
    expect(validateDocument(document)).toEqual([]);

    // WHEN the layout runs:
    const result = computeSafeLayout(track, document, 'boom');

    // THEN it degrades honestly instead of white-screening:
    expect(result.status).toBe('failed');
    expect(errors).toHaveBeenCalledOnce();
    errors.mockRestore();
  });

  it('passes the caller failure message through verbatim (the default lives in the hook options)', () => {
    const poisoned = note(0, 0);
    (poisoned as { duration: unknown }).duration = { base: 'nonexistent' };
    const track = trackWith([measure([poisoned])]);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = computeSafeLayout(track, documentWith(track), '');

    // The surface's copy reaches the result untouched:
    expect(result.status).toBe('failed');
    if (result.status === 'failed') {
      expect(result.message).toBe('');
    }
    expect(DEFAULT_LAYOUT_FAILURE_MESSAGE).toContain('could not be displayed');
    errors.mockRestore();
  });

  it('tolerates a document without chords/time-signature arrays (structural subset)', () => {
    // GIVEN a track and a minimal document shell (no timeSignatures,
    // no chords — the 4/4 default applies, grid.ts contract):
    const track = trackWith([
      measure([note(5, 0), note(4, 0), note(3, 0), note(2, 0)]),
    ]);

    // WHEN the layout runs against the bare shell:
    const result = computeSafeLayout(track, {}, 'boom');

    // THEN it succeeds on the default grid:
    expect(result.status).toBe('ok');
  });
});
