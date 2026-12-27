/**
 * Metronome pins (P4.1 exit criteria: "metronome cadence").
 *
 * Two halves: the CADENCE (click times ride the resolved tempo map +
 * beat grid — tested through buildTimeline, the same stream the
 * scheduler consumes) and the CLICK SOUND (pure DSP, deterministic,
 * accent louder + higher than the beat).
 */

import { describe, expect, it } from 'vitest';
import { buildTimeline } from './timeline';
import {
  CLICK_ACCENT_HZ,
  CLICK_DURATION_SEC,
  CLICK_NORMAL_HZ,
  renderClickBuffer,
} from './metronome';
import {
  buildCompoundMeterDocument,
  buildFixtureDocument,
} from './testFixtures';
import type { ScheduledClickEvent } from './types';

const SAMPLE_RATE = 44100;

function clicksOf(
  events: ReturnType<typeof buildTimeline>['events'],
): ScheduledClickEvent[] {
  return events.filter(
    (event): event is ScheduledClickEvent => event.kind === 'click',
  );
}

describe('metronome cadence — click times on the beat grid', () => {
  it('clicks every beat at 120 BPM 4/4 (half-second cadence)', () => {
    // GIVEN the fixture document with the metronome ON:
    const document = buildFixtureDocument();

    // WHEN the timeline is built,
    const clicks = clicksOf(
      buildTimeline(document, {
        metronomeEnabled: true,
        includedTrackIds: new Set(),
        activeTrackId: null,
      }).events,
    );

    // THEN the cadence is exactly one click per 0.5 s beat — four
    // measures × four beats:
    expect(clicks).toHaveLength(16);
    for (let i = 0; i < 16; i += 1) {
      expect(clicks[i].timeSec).toBeCloseTo(i * 0.5, 10);
    }
  });

  it('follows a tempo change into the next measure', () => {
    // GIVEN a 120 → 90 BPM map at measure 2:
    const document = buildFixtureDocument({
      tempo: [
        { measureIndex: 0, bpm: 120 },
        { measureIndex: 2, bpm: 90 },
      ],
    });

    // WHEN the timeline is built,
    const clicks = clicksOf(
      buildTimeline(document, {
        metronomeEnabled: true,
        includedTrackIds: new Set(),
        activeTrackId: null,
      }).events,
    );

    // THEN measures 0-1 click at 0.5 s and measures 2-3 at 60/90 s
    // (the cadence IS the tempo map):
    const beat90 = 60 / 90;
    expect(clicks[8].timeSec).toBeCloseTo(4, 10);
    expect(clicks[9].timeSec).toBeCloseTo(4 + beat90, 10);
    // Measure 3 starts four 90-BPM beats into measure 2:
    expect(clicks[12].timeSec).toBeCloseTo(4 + 4 * beat90, 10);
  });

  it('respects compound meters (6/8: six clicks per 1.5 s measure)', () => {
    // GIVEN a 6/8 document:
    const document = buildCompoundMeterDocument();

    // WHEN the timeline is built,
    const clicks = clicksOf(
      buildTimeline(document, {
        metronomeEnabled: true,
        includedTrackIds: new Set(),
        activeTrackId: null,
      }).events,
    );

    // THEN the click is the EIGHTH (0.25 s at 120), six per measure:
    expect(clicks).toHaveLength(6);
    for (let i = 0; i < 6; i += 1) {
      expect(clicks[i].timeSec).toBeCloseTo(i * 0.25, 10);
    }
    // And only the measure head is accented:
    expect(clicks.filter((click) => click.accent)).toHaveLength(1);
  });

  it('emits no clicks with the metronome off', () => {
    // GIVEN the fixture with the metronome OFF:
    const document = buildFixtureDocument();

    // WHEN the timeline is built,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: new Set(['g1']),
      activeTrackId: null,
    });

    // THEN not a single click exists:
    expect(clicksOf(timeline.events)).toHaveLength(0);
  });

  it('accents the measure head only', () => {
    // GIVEN the fixture with the metronome ON:
    const document = buildFixtureDocument();

    // WHEN the timeline is built,
    const clicks = clicksOf(
      buildTimeline(document, {
        metronomeEnabled: true,
        includedTrackIds: new Set(),
        activeTrackId: null,
      }).events,
    );

    // THEN beats 1-3 of every measure are plain clicks and every
    // measure head is accented:
    expect(clicks.filter((click) => click.accent)).toHaveLength(4);
    expect(clicks[0].accent).toBe(true);
    expect(clicks[1].accent).toBe(false);
    expect(clicks[4].accent).toBe(true);
  });
});

describe('renderClickBuffer — the click sound', () => {
  it('renders a short, non-silent, deterministic click', () => {
    // GIVEN a click spec:
    const spec = { sampleRate: SAMPLE_RATE, accent: false };

    // WHEN the click is rendered twice,
    const first = renderClickBuffer(spec);
    const second = renderClickBuffer(spec);

    // THEN it is the documented length, non-silent, and identical
    // across renders (no noise term at all — pure DSP):
    expect(first.length).toBe(Math.round(CLICK_DURATION_SEC * SAMPLE_RATE));
    let peak = 0;
    for (const sample of first) {
      peak = Math.max(peak, Math.abs(sample));
    }
    expect(peak).toBeGreaterThan(0.1);
    expect(second.length).toBe(first.length);
    for (let i = 0; i < first.length; i += 1) {
      expect(second[i]).toBe(first[i]);
    }
  });

  it('makes the accent louder than the plain beat', () => {
    // GIVEN both click variants:
    const accent = renderClickBuffer({ sampleRate: SAMPLE_RATE, accent: true });
    const beat = renderClickBuffer({ sampleRate: SAMPLE_RATE, accent: false });

    // WHEN their peaks are compared (the accent is also higher —
    // CLICK_ACCENT_HZ vs CLICK_NORMAL_HZ, pinned by the constants),
    const peakOf = (samples: Float32Array): number => {
      let peak = 0;
      for (const sample of samples) {
        peak = Math.max(peak, Math.abs(sample));
      }
      return peak;
    };
    expect(peakOf(accent)).toBeGreaterThan(peakOf(beat));
    expect(CLICK_ACCENT_HZ).toBeGreaterThan(CLICK_NORMAL_HZ);
  });

  it('rejects an invalid sample rate', () => {
    // GIVEN a nonsense sample rate:
    // WHEN rendered,
    // THEN a RangeError comes out:
    expect(() => renderClickBuffer({ sampleRate: 0, accent: false })).toThrow(
      RangeError,
    );
  });
});
