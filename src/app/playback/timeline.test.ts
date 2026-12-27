/**
 * Timeline pins (P4.1 exit criteria: "scheduler (tempo map → schedule
 * times, loop bounds, mute/solo)").
 *
 * The fixture song is hand-checkable (testFixtures.ts): 4/4 at 120 BPM
 * means beat = 0.5 s, slot = 0.125 s, measure = 2 s — every expectation
 * below is an exact second value.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  ACTIVE_TRACK_GAIN_MULTIPLIER,
  audibleTrackIds,
  buildMeasureTimings,
  buildTimeline,
  INACTIVE_TRACK_DUCK_GAIN,
  loopBoundsToSeconds,
  MAX_RING_SEC,
  MIN_RING_SEC,
  resolveLoopBounds,
} from './timeline';
import {
  buildCompoundMeterDocument,
  buildFixtureDocument,
  banjoTrack,
  buildSingleTrackDocument,
  mandolinTrack,
} from './testFixtures';
import {
  GENERIC_PROFILE,
  profileForInstrumentId,
  resolveNoteVoice,
  type InstrumentSynthProfile,
} from './instrumentProfiles';
import type { PlaybackEvent, ScheduledNoteEvent } from './types';
import type { TabDocument } from '../../core/model/types';

const ALL_TRACKS = new Set(['g1', 'b1']);
const NO_TRACKS = new Set<string>();

function noteEvents(
  timelineEvents: readonly PlaybackEvent[],
): ScheduledNoteEvent[] {
  return timelineEvents.filter(
    (event): event is ScheduledNoteEvent => event.kind === 'note',
  );
}

describe('buildMeasureTimings — tempo map → measure times', () => {
  it('integrates a flat 120 BPM map into 2-second measures (4/4)', () => {
    // GIVEN the fixture document (4/4, 120 BPM, 4 measures):
    const document = buildFixtureDocument();

    // WHEN the timings are built,
    const timings = buildMeasureTimings(document);

    // THEN each measure starts 2 s apart (beat = 0.5 s × 4 beats),
    // and the total duration is 8 s:
    expect(timings.map((t) => t.startSec)).toEqual([0, 2, 4, 6]);
    expect(timings.map((t) => t.durationSec)).toEqual([2, 2, 2, 2]);
    expect(timings[0].beats).toBe(4);
    expect(timings[0].beatSec).toBeCloseTo(0.5, 10);
  });

  it('applies a tempo change from its measure onward', () => {
    // GIVEN a tempo map 120 → 90 at measure 2:
    const document = buildFixtureDocument({
      tempo: [
        { measureIndex: 0, bpm: 120 },
        { measureIndex: 2, bpm: 90 },
      ],
    });

    // WHEN the timings are built,
    const timings = buildMeasureTimings(document);

    // THEN m0/m1 run at 120 (2 s each) and m2/m3 at 90 (4 × 60/90 s
    // ≈ 2.6667 s) — the change takes effect AT its measure:
    expect(timings[1].startSec).toBeCloseTo(2, 10);
    expect(timings[2].startSec).toBeCloseTo(4, 10);
    expect(timings[2].durationSec).toBeCloseTo((4 * 60) / 90, 10);
    expect(timings[3].startSec).toBeCloseTo(4 + (4 * 60) / 90, 10);
  });

  it('treats the beat as the denominator note in compound meters (6/8)', () => {
    // GIVEN a 6/8 document at 120 BPM:
    const document = buildCompoundMeterDocument();

    // WHEN the timings are built,
    const timings = buildMeasureTimings(document);

    // THEN the beat is the EIGHTH (0.25 s at 120) and the measure is
    // 6 × 0.25 = 1.5 s — the naive numerator × 60/bpm would say 3 s:
    expect(timings[0].beats).toBe(6);
    expect(timings[0].beatSec).toBeCloseTo(0.25, 10);
    expect(timings[0].durationSec).toBeCloseTo(1.5, 10);
  });

  it('falls back to the store default tempo before the first event', () => {
    // GIVEN a document with an EMPTY tempo map:
    const document = buildFixtureDocument({ tempo: [] });

    // WHEN the timings are built,
    const timings = buildMeasureTimings(document);

    // THEN measure 0 still resolves (the editor's default 120 BPM
    // stands in — same fallback as currentTempoBpm):
    expect(timings[0].durationSec).toBeCloseTo(2, 10);
  });

  it('returns empty timings for an empty document', () => {
    // GIVEN a document with no tracks:
    const document = buildFixtureDocument({ tracks: [] });

    // WHEN the timings are built,
    // THEN there are no measures at all:
    expect(buildMeasureTimings(document)).toEqual([]);
  });
});

describe('buildTimeline — notes, onsets, tuning', () => {
  it('places quarter notes on the 0.5 s beat grid', () => {
    // GIVEN the fixture document with all tracks audible:
    const document = buildFixtureDocument();

    // WHEN the timeline is built,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: ALL_TRACKS,
      activeTrackId: null,
    });

    // THEN the guitar's m0 quarters land at 0 / 0.5 / 1.0 / 1.5 s
    // (onsets 0/4/8/12 × 0.125 s per slot):
    const guitarM0 = noteEvents(timeline.events).filter(
      (event) => event.trackId === 'g1' && event.timeSec < 2,
    );
    expect(guitarM0.map((event) => event.timeSec)).toEqual([0, 0.5, 1, 1.5]);
    // And the total duration is the 4-measure song:
    expect(timeline.durationSec).toBeCloseTo(8, 10);
  });

  it('sounds chord members together at one onset', () => {
    // GIVEN the fixture's m1 chord stack (strings 5 + 4 at onset 0):
    const document = buildFixtureDocument();

    // WHEN the timeline is built,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: new Set(['g1']),
      activeTrackId: null,
    });

    // THEN both members fire at the measure start (m1 = 2 s) —
    // a stack sounds at ONE time:
    const atMeasureStart = noteEvents(timeline.events).filter(
      (event) => Math.abs(event.timeSec - 2) < 1e-9,
    );
    expect(atMeasureStart).toHaveLength(2);
    // The two members differ in pitch (string 5 = E4 open = 64,
    // string 4 + fret 0 = B3 open = 59):
    expect(
      atMeasureStart.map((event) => event.midi).sort((a, b) => a - b),
    ).toEqual([59, 64]);
  });

  it('derives the sounding pitch from the track tuning + as-written fret', () => {
    // GIVEN the fixture document:
    const document = buildFixtureDocument();

    // WHEN the timeline is built,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: ALL_TRACKS,
      activeTrackId: null,
    });

    // THEN guitar m0 string 5 fret 0 = E4 (64), string 0 fret 3 of
    // the bass... the bass m1 fret 3 on string 0 = 28 + 3 = 31:
    const events = noteEvents(timeline.events);
    const e4 = events.find(
      (event) => event.trackId === 'g1' && event.timeSec === 0,
    );
    expect(e4?.midi).toBe(64);
    const bassFret3 = events.find(
      (event) => event.trackId === 'b1' && event.timeSec === 2,
    );
    expect(bassFret3?.midi).toBe(31);
  });

  it('suppresses a tie continuation the starting voice already covers', () => {
    // GIVEN the fixture's m2 tie pair (starts + stops, same string):
    const document = buildFixtureDocument();

    // WHEN the timeline is built for the guitar alone,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: new Set(['g1']),
      activeTrackId: null,
    });

    // THEN m2 (4 s → 6 s) carries ONE event for the tie pair (the
    // starting pluck at 4 s) plus the quarter at 4.5 s — the stops
    // note is suppressed, not re-plucked:
    const m2Events = noteEvents(timeline.events).filter(
      (event) =>
        event.trackId === 'g1' && event.timeSec >= 4 && event.timeSec < 6,
    );
    expect(m2Events.map((event) => event.timeSec)).toEqual([4, 4.5]);
  });

  it('skips rests and out-of-model pitches', () => {
    // GIVEN a document with a rest, an out-of-range string index and
    // a fret that would push the pitch past MIDI 127:
    const document = buildFixtureDocument({
      tracks: [
        {
          id: 'poison',
          name: 'Poison',
          instrument: {
            kind: 'fretted',
            instrumentId: 'guitar',
            tuning: { strings: [40, 45, 50, 55, 59, 64] },
          },
          connected: true,
          measures: [
            {
              clef: 'tab',
              voices: [
                {
                  notes: [
                    {
                      string: 0,
                      fret: -1,
                      duration: { base: 'quarter', dots: 0, triplet: false },
                      onset: 0,
                    },
                    {
                      string: 99,
                      fret: 0,
                      duration: { base: 'quarter', dots: 0, triplet: false },
                      onset: 4,
                    },
                    {
                      string: 5,
                      fret: 100,
                      duration: { base: 'quarter', dots: 0, triplet: false },
                      onset: 8,
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    // WHEN the timeline is built,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: new Set(['poison']),
      activeTrackId: null,
    });

    // THEN not one event survives (playback never crashes on poison
    // document data — the model validation owns that):
    expect(timeline.events).toEqual([]);
  });

  it('drops a note whose open string is fractional (keeps the song)', () => {
    // GIVEN a document whose tuning carries a FRACTIONAL open string
    // (custom tunings can carry anything — model validation checks
    // fret integrality, not tuning values):
    const document = buildFixtureDocument({
      tracks: [
        {
          id: 'fractional',
          name: 'Fractional',
          instrument: {
            kind: 'fretted',
            instrumentId: 'guitar',
            tuning: { strings: [40.5, 45, 50, 55, 59, 64] },
          },
          connected: true,
          measures: [
            {
              clef: 'tab',
              voices: [
                {
                  notes: [
                    {
                      string: 0,
                      fret: 0,
                      duration: { base: 'quarter', dots: 0, triplet: false },
                      onset: 0,
                    },
                    {
                      string: 1,
                      fret: 0,
                      duration: { base: 'quarter', dots: 0, triplet: false },
                      onset: 4,
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    // WHEN the timeline is built,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: new Set(['fractional']),
      activeTrackId: null,
    });

    // THEN the fractional-open note is DROPPED (a 40.5 open string
    // detonates midiToFrequency and bricks EVERY start — P4 review
    // #4) and the song keeps playing: the integer-open note on
    // string 1 (45) survives:
    const notes = noteEvents(timeline.events);
    expect(notes).toHaveLength(1);
    expect(notes[0].midi).toBe(45);
  });

  it('drops a note with a forged FRACTIONAL FRET (keeps the song)', () => {
    // GIVEN a document carrying a forged fractional fret (2.5 — model
    // validation owns fret integrality; a hand-forged document
    // bypasses it, and the sounding midi comes out fractional):
    const document = buildFixtureDocument({
      tracks: [
        {
          id: 'fractional-fret',
          name: 'Fractional fret',
          instrument: {
            kind: 'fretted',
            instrumentId: 'guitar',
            tuning: { strings: [40, 45, 50, 55, 59, 64] },
          },
          connected: true,
          measures: [
            {
              clef: 'tab',
              voices: [
                {
                  notes: [
                    {
                      string: 2,
                      fret: 2.5, // D3 + 2.5 = 52.5 — not an integer midi
                      duration: { base: 'quarter', dots: 0, triplet: false },
                      onset: 0,
                    },
                    {
                      string: 1,
                      fret: 0,
                      duration: { base: 'quarter', dots: 0, triplet: false },
                      onset: 4,
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    // WHEN the timeline is built,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: new Set(['fractional-fret']),
      activeTrackId: null,
    });

    // THEN the fractional-fret note is DROPPED at the timeline's own
    // drop condition (!Number.isInteger(midi)) — resolveNoteVoice's
    // midi contract would otherwise throw and the song would REFUSE
    // to start — while the integer note on string 1 (45) keeps the
    // song playing (P4 review #4 posture, extended by the P5.13
    // review round):
    const notes = noteEvents(timeline.events);
    expect(notes).toHaveLength(1);
    expect(notes[0].midi).toBe(45);
  });

  it('maps the ring window: floor for tiny spans, cap for long ones', () => {
    // GIVEN the fixture (m3 carries a sixteenth and a half note):
    const document = buildFixtureDocument();

    // WHEN the timeline is built for the guitar alone,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: new Set(['g1']),
      activeTrackId: null,
    });

    // THEN the sixteenth (0.25 s span... 2 slots = 0.25 s) takes the
    // MIN ring floor, and the half at onset 4 (12 slots = 1.5 s span)
    // keeps its span:
    const m3 = noteEvents(timeline.events).filter(
      (event) => event.trackId === 'g1' && event.timeSec >= 6,
    );
    const sixteenth = m3.find((event) => event.timeSec === 6.25);
    const half = m3.find((event) => event.timeSec === 6.5);
    expect(sixteenth?.durationSec).toBe(MIN_RING_SEC);
    expect(half?.durationSec).toBeCloseTo(1.5, 10);
    // And no voice ever exceeds the cap:
    expect(
      noteEvents(timeline.events).every(
        (event) => event.durationSec <= MAX_RING_SEC,
      ),
    ).toBe(true);
  });

  it('scales gain by dynamics and the master volume', () => {
    // GIVEN the fixture with master volume 0.5 (the m2 quarter
    // carries dynamics 0 = fff, gain 1.0 before scaling):
    const document = buildFixtureDocument({ masterVolume: 0.5 });

    // WHEN the timeline is built for the guitar alone,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: new Set(['g1']),
      activeTrackId: null,
    });

    // THEN the fff quarter fires at half the default-post-fader gain
    // (1.0 × 0.5), and an absent-dynamics note takes the model
    // default (code 2 → 0.82) scaled by the master volume:
    const fff = noteEvents(timeline.events).find(
      (event) => event.timeSec === 4.5,
    );
    const plain = noteEvents(timeline.events).find(
      (event) => event.timeSec === 4,
    );
    expect(fff?.gain).toBeCloseTo(0.5, 10);
    expect(plain?.gain).toBeCloseTo(0.82 * 0.5, 10);
  });

  it('emits an empty timeline for an empty document', () => {
    // GIVEN a document with no tracks:
    const document = buildFixtureDocument({ tracks: [] });

    // WHEN the timeline is built,
    const timeline = buildTimeline(document, {
      metronomeEnabled: true,
      includedTrackIds: NO_TRACKS,
      activeTrackId: null,
    });

    // THEN there is nothing to schedule and no duration:
    expect(timeline.events).toEqual([]);
    expect(timeline.durationSec).toBe(0);
  });
});

describe('buildTimeline — the active-track loudness split (P4 follow-up: boost + duck)', () => {
  it('boosts the active track voices by the documented constant', () => {
    // GIVEN the fixture document with g1 ACTIVE:
    const document = buildFixtureDocument();

    // WHEN the timeline is built for both tracks with g1 as the
    // active track,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: ALL_TRACKS,
      activeTrackId: 'g1',
    });

    // THEN the constants are the documented ~+3 dB boost / ~−2 dB
    // duck, and the guitar's default-dynamics notes take the boost
    // while the audible bass takes the duck (absent dynamics → code
    // 2 → 0.82):
    expect(ACTIVE_TRACK_GAIN_MULTIPLIER).toBe(1.4);
    expect(INACTIVE_TRACK_DUCK_GAIN).toBe(0.8);
    const guitar = noteEvents(timeline.events).filter(
      (event) => event.trackId === 'g1',
    );
    const bass = noteEvents(timeline.events).filter(
      (event) => event.trackId === 'b1',
    );
    expect(guitar.every((event) => event.gain > 0.82)).toBe(true);
    for (const event of bass) {
      expect(event.gain).toBeCloseTo(0.82 * INACTIVE_TRACK_DUCK_GAIN, 10);
    }
    expect(guitar[0]?.gain).toBeCloseTo(
      0.82 * ACTIVE_TRACK_GAIN_MULTIPLIER,
      10,
    );
  });

  it('boosts the multiplier on top of dynamics and master volume', () => {
    // GIVEN the fixture with master volume 0.5 and g1 ACTIVE (the
    // m2 fff quarter carries dynamics 0 → post-fader gain 1.0):
    const document = buildFixtureDocument({ masterVolume: 0.5 });

    // WHEN the timeline is built,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: ALL_TRACKS,
      activeTrackId: 'g1',
    });

    // THEN the boost multiplies the FULL post-fader chain (the fff
    // quarter lands at 1.0 × 0.5 × 1.4 — not at the dynamics-only
    // value):
    const fff = noteEvents(timeline.events).find(
      (event) => event.timeSec === 4.5,
    );
    expect(fff?.gain).toBeCloseTo(0.5 * ACTIVE_TRACK_GAIN_MULTIPLIER, 10);
  });

  it('leaves every audible track at unity with no active track (no boost AND no duck)', () => {
    // GIVEN the fixture with NO active track (null — a surface with
    // no selection):
    const document = buildFixtureDocument();

    // WHEN the timeline is built,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: ALL_TRACKS,
      activeTrackId: null,
    });

    // THEN no voice is boosted OR ducked anywhere (ducking without
    // a lead would just sit the mix 2 dB down — the m0 notes, default
    // dynamics 0.82, sit at unity; the m2 fff note keeps its
    // dynamics-derived 1.0):
    for (const event of noteEvents(timeline.events)) {
      const expected = event.timeSec === 4.5 ? 1 : 0.82;
      expect(event.gain).toBeCloseTo(expected, 10);
    }
  });

  it('ducks every audible track when the active track id names no track', () => {
    // GIVEN a stale/unknown active track id:
    const document = buildFixtureDocument();

    // WHEN the timeline is built,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: ALL_TRACKS,
      activeTrackId: 'no-such-track',
    });

    // THEN every audible voice DUCKS (a stale id names no track, so
    // every audible track is non-active — the mix sits 2 dB down
    // rather than pretending a lead exists; the m2 fff note keeps
    // its 1.0 base, ducked like the rest):
    for (const event of noteEvents(timeline.events)) {
      const base = event.timeSec === 4.5 ? 1 : 0.82;
      expect(event.gain).toBeCloseTo(base * INACTIVE_TRACK_DUCK_GAIN, 10);
    }
  });

  it('never resurrects a gated track — mute and solo still gate', () => {
    // GIVEN g1 ACTIVE and MUTED (the sidebar's mute on the selected
    // track):
    const mutedDocument = buildFixtureDocument();
    const mutedTimeline = buildTimeline(mutedDocument, {
      metronomeEnabled: false,
      includedTrackIds: audibleTrackIds(
        mutedDocument,
        new Set(),
        new Set(['g1']),
      ),
      activeTrackId: 'g1',
    });

    // THEN the muted active track emits nothing — the boost never
    // reaches a gated track (the multiplier applies AFTER the
    // audibility decision):
    expect(
      noteEvents(mutedTimeline.events).every((event) => event.trackId !== 'g1'),
    ).toBe(true);

    // GIVEN g1 ACTIVE and OFF-SOLO (a solo set exists without it):
    const soloedDocument = buildFixtureDocument();
    const soloedTimeline = buildTimeline(soloedDocument, {
      metronomeEnabled: false,
      includedTrackIds: audibleTrackIds(
        soloedDocument,
        new Set(['b1']),
        new Set(),
      ),
      activeTrackId: 'g1',
    });

    // THEN the off-solo active track is silent and the soloed
    // track — NOT the active one — sounds DUCKED (the duck applies
    // to every audible non-active track; the gate still runs first):
    const soloed = noteEvents(soloedTimeline.events);
    expect(soloed.every((event) => event.trackId === 'b1')).toBe(true);
    for (const event of soloed) {
      expect(event.gain).toBeCloseTo(0.82 * INACTIVE_TRACK_DUCK_GAIN, 10);
    }
  });
});

describe('buildTimeline — the duck rule (unit pin: non-active audible × 0.8, active × 1.4, gate before both)', () => {
  it('splits every audible voice 1.4 (active) / 0.8 (non-active) — the +4.86 dB PRE-LIMITER bound (post-limit compression pinned in engine.test.ts)', () => {
    // GIVEN the fixture with g1 ACTIVE (the m2 fff quarter carries
    // post-fader 1.0; every other note defaults to 0.82):
    const timeline = buildTimeline(buildFixtureDocument(), {
      metronomeEnabled: false,
      includedTrackIds: ALL_TRACKS,
      activeTrackId: 'g1',
    });
    const baseGainOf = (event: ScheduledNoteEvent) =>
      event.timeSec === 4.5 ? 1 : 0.82;

    // WHEN the split is read per track,
    const guitar = noteEvents(timeline.events).filter(
      (event) => event.trackId === 'g1',
    );
    const bass = noteEvents(timeline.events).filter(
      (event) => event.trackId === 'b1',
    );

    // THEN every active voice carries dynamics × 1.4 and every
    // audible non-active voice carries dynamics × 0.8:
    for (const event of guitar) {
      expect(event.gain).toBeCloseTo(
        baseGainOf(event) * ACTIVE_TRACK_GAIN_MULTIPLIER,
        10,
      );
    }
    for (const event of bass) {
      expect(event.gain).toBeCloseTo(
        baseGainOf(event) * INACTIVE_TRACK_DUCK_GAIN,
        10,
      );
    }

    // AND the PRE-LIMITER separation (the timeline never sees the
    // limiter — this is the voice-gain bound ONLY) is the documented
    // +4.86 dB: 1.4 / 0.8 = 1.75 → 20·log10(1.75) ≈ +4.86 dB. The
    // master bus (0.85 headroom ride) + tanh limiter COMPRESS the
    // split at the feature's operating levels — post-limit ≈ +3.4 dB
    // — pinned in engine.test.ts (review round #1):
    const separation = ACTIVE_TRACK_GAIN_MULTIPLIER / INACTIVE_TRACK_DUCK_GAIN;
    expect(separation).toBeCloseTo(1.75, 10);
    expect(20 * Math.log10(separation)).toBeCloseTo(4.86, 2);
  });

  it('gates BEFORE both the boost and the duck — a muted active track stays silent, its rival ducks', () => {
    // GIVEN g1 ACTIVE and MUTED (the sidebar's mute on the selected
    // track), b1 audible:
    const document = buildFixtureDocument();
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: audibleTrackIds(document, new Set(), new Set(['g1'])),
      activeTrackId: 'g1',
    });

    // THEN only b1 sounds — ducked as the non-active audible track,
    // never boosted, and the muted active track is never
    // resurrected by either side of the split:
    const events = noteEvents(timeline.events);
    expect(events.every((event) => event.trackId === 'b1')).toBe(true);
    for (const event of events) {
      expect(event.gain).toBeCloseTo(0.82 * INACTIVE_TRACK_DUCK_GAIN, 10);
    }
  });
});

describe('buildTimeline — metronome clicks', () => {
  it('clicks every beat with the measure head accented', () => {
    // GIVEN the fixture document with the metronome ON:
    const document = buildFixtureDocument();

    // WHEN the timeline is built,
    const timeline = buildTimeline(document, {
      metronomeEnabled: true,
      includedTrackIds: NO_TRACKS,
      activeTrackId: null,
    });

    // THEN every 0.5 s carries a click (16 in four 4/4 measures) and
    // the measure heads (0/2/4/6 s) are accented:
    const clicks = timeline.events.filter((event) => event.kind === 'click');
    expect(clicks).toHaveLength(16);
    expect(clicks[0].timeSec).toBeCloseTo(0, 10);
    expect(clicks[1].timeSec).toBeCloseTo(0.5, 10);
    const accents = clicks.filter(
      (click) => click.kind === 'click' && click.accent,
    );
    expect(accents.map((click) => click.timeSec)).toEqual([0, 2, 4, 6]);
  });
});

describe('buildTimeline — repeat expansion (P5.11, 06 §P5.11)', () => {
  // The fixture song: 4 measures × 2 s (4/4 at 120 BPM — beat 0.5 s).
  // A 2x region over m1..m2 expands the visit walk to
  // [0, 1, 2, 1, 2, 3] → a 12 s timeline (the region's 4 s replay).
  const REPEAT_DOCUMENT = buildFixtureDocument({
    repeats: [
      { measureIndex: 1, kind: 'start' },
      { measureIndex: 2, kind: 'end', count: 2 },
    ],
  });

  function guitarTimeline(document: TabDocument) {
    return buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: new Set(['g1']),
      activeTrackId: 'g1',
    });
  }

  it('replays the enclosed measures per pass count (the event-sequence pin)', () => {
    // GIVEN the fixture with a 2x region over m1..m2:
    const timeline = guitarTimeline(REPEAT_DOCUMENT);

    // WHEN the timeline is built,
    // THEN the duration covers the expanded walk (8 s of notation +
    // the region's 4 s replay):
    expect(timeline.durationSec).toBeCloseTo(12, 10);

    // AND m1's chord-stack leader (string 5 fret 0 → midi 64) fires
    // TWICE for the region: first pass at 2 s, second pass at 6 s
    // (m0's own 64 at 0 s makes three):
    const sixtyFours = noteEvents(timeline.events)
      .filter((event) => event.midi === 64)
      .map((event) => event.timeSec);
    expect(sixtyFours).toEqual([0, 2, 6]);

    // AND m1's onset-4 quarter (string 3 fret 2 → midi 57) replays
    // 4 s later (2.5 → 6.5):
    const fiftySevens = noteEvents(timeline.events)
      .filter((event) => event.midi === 57)
      .map((event) => event.timeSec);
    expect(fiftySevens).toEqual([2.5, 6.5]);
  });

  it('exposes the per-measure visit windows (the timing-table pin)', () => {
    const timings = buildMeasureTimings(REPEAT_DOCUMENT);

    // THEN the repeated measures carry their visit windows (each a
    // full 2 s measure) and their startSec is the FIRST visit:
    expect(timings[1].startSec).toBeCloseTo(2, 10);
    expect(timings[1].visits).toEqual([
      { startSec: 2, durationSec: 2 },
      { startSec: 6, durationSec: 2 },
    ]);
    expect(timings[2].visits).toEqual([
      { startSec: 4, durationSec: 2 },
      { startSec: 8, durationSec: 2 },
    ]);
    // AND the untouched measures keep the flat shape (no visits field
    // — the pre-P5.11 shape exactly) with startSec after the expansion:
    expect(timings[0].visits).toBeUndefined();
    expect(timings[0].startSec).toBeCloseTo(0, 10);
    expect(timings[3].visits).toBeUndefined();
    expect(timings[3].startSec).toBeCloseTo(10, 10);
  });

  it('maps a loop region onto the expanded axis (the loop/repeat contract pin)', () => {
    const timings = buildMeasureTimings(REPEAT_DOCUMENT);

    // THEN a region over the whole repeat span wraps the FULL
    // expansion per cycle (start = first visit of m1, end = the LAST
    // visit's end of m2 — the recorded contract):
    expect(
      loopBoundsToSeconds(timings, { startMeasure: 1, endMeasure: 2 }),
    ).toEqual({
      startSec: 2,
      endSec: 10,
    });
    // AND the whole-song region ends at the expanded end (= the
    // timeline duration):
    const wholeSong = loopBoundsToSeconds(timings, {
      startMeasure: 0,
      endMeasure: 3,
    });
    expect(wholeSong).not.toBeNull();
    expect(wholeSong!.endSec).toBeCloseTo(12, 10);
  });

  it('rides metronome clicks through the repeat passes', () => {
    const timeline = buildTimeline(REPEAT_DOCUMENT, {
      metronomeEnabled: true,
      includedTrackIds: NO_TRACKS,
      activeTrackId: null,
    });

    // THEN m1's second pass clicks again (6/6.5/7/7.5 s — the accent
    // stays the measure head):
    const clicks = timeline.events.filter(
      (event) =>
        event.kind === 'click' &&
        event.timeSec >= 6 - 1e-9 &&
        event.timeSec < 8 - 1e-9,
    );
    expect(clicks).toHaveLength(4);
    expect((clicks[0] as { accent: boolean }).accent).toBe(true);
  });

  it('leaves a repeat-free document exactly as before (the flat-case pin)', () => {
    // GIVEN the same document with the markers REMOVED:
    const flat = buildFixtureDocument();
    const timeline = guitarTimeline(flat);

    // WHEN the timeline is built,
    // THEN the duration and event times are the pre-P5.11 values
    // (8 s; m1's leader at 2 s, no replay):
    expect(timeline.durationSec).toBeCloseTo(8, 10);
    expect(
      noteEvents(timeline.events)
        .filter((event) => event.midi === 64)
        .map((event) => event.timeSec),
    ).toEqual([0, 2]);
  });
});

describe('audibleTrackIds — sidebar S/M feed the mix', () => {
  it('includes every track by default', () => {
    // GIVEN the fixture document with no solo/mute flags:
    const document = buildFixtureDocument();

    // WHEN audibility is collapsed,
    const audible = audibleTrackIds(document, new Set(), new Set());

    // THEN both tracks are in the mix:
    expect([...audible].sort()).toEqual(['b1', 'g1']);
  });

  it('drops muted tracks', () => {
    // GIVEN the guitar muted:
    const document = buildFixtureDocument();

    // WHEN audibility is collapsed,
    const audible = audibleTrackIds(document, new Set(), new Set(['g1']));

    // THEN only the bass sounds:
    expect([...audible]).toEqual(['b1']);
  });

  it('solo wins over the others — only soloed tracks sound', () => {
    // GIVEN the bass soloed:
    const document = buildFixtureDocument();

    // WHEN audibility is collapsed,
    const audible = audibleTrackIds(document, new Set(['b1']), new Set());

    // THEN only the bass sounds:
    expect([...audible]).toEqual(['b1']);
  });

  it('a muted + soloed track is silent (mute wins)', () => {
    // GIVEN both flags on the same track:
    const document = buildFixtureDocument();

    // WHEN audibility is collapsed,
    const audible = audibleTrackIds(document, new Set(['g1']), new Set(['g1']));

    // THEN nothing sounds:
    expect(audible.size).toBe(0);
  });

  it('excludes muted tracks from the event stream end-to-end', () => {
    // GIVEN the fixture with the bass muted:
    const document = buildFixtureDocument();

    // WHEN the timeline is built through the audibility set,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: audibleTrackIds(document, new Set(), new Set(['b1'])),
      activeTrackId: null,
    });

    // THEN no bass event survives:
    expect(
      noteEvents(timeline.events).every((event) => event.trackId !== 'b1'),
    ).toBe(true);
  });
});

describe('resolveLoopBounds — current measure or the whole song', () => {
  it('bounds the loop to the selected note’s measure', () => {
    // GIVEN a selection in measure 2:
    const document = buildFixtureDocument();

    // WHEN the bounds are resolved,
    const bounds = resolveLoopBounds(
      { measureIndex: 2, noteIndex: 0 },
      document.tracks[0].measures.length,
    );

    // THEN the loop is exactly that measure:
    expect(bounds).toEqual({ startMeasure: 2, endMeasure: 2 });
  });

  it('falls back to the whole song with no selection', () => {
    // GIVEN no selection:
    const document = buildFixtureDocument();

    // WHEN the bounds are resolved,
    const bounds = resolveLoopBounds(null, document.tracks[0].measures.length);

    // THEN the loop covers every measure:
    expect(bounds).toEqual({ startMeasure: 0, endMeasure: 3 });
  });

  it('clamps an out-of-range selection measure', () => {
    // GIVEN a selection past the last measure (stale-state guard):
    const bounds = resolveLoopBounds({ measureIndex: 99, noteIndex: 0 }, 4);

    // THEN it clamps to the last measure:
    expect(bounds).toEqual({ startMeasure: 3, endMeasure: 3 });
  });

  it('converts bounds to timeline seconds', () => {
    // GIVEN the fixture timings:
    const document = buildFixtureDocument();
    const timings = buildMeasureTimings(document);

    // WHEN measure 1 is converted,
    const seconds = loopBoundsToSeconds(timings, {
      startMeasure: 1,
      endMeasure: 1,
    });

    // THEN the region is [2 s, 4 s):
    expect(seconds).toEqual({ startSec: 2, endSec: 4 });
  });

  it('returns null for an empty song or null bounds', () => {
    // GIVEN no timings and no bounds:
    expect(loopBoundsToSeconds([], null)).toBeNull();
    expect(
      loopBoundsToSeconds([], { startMeasure: 0, endMeasure: 0 }),
    ).toBeNull();
  });
});

describe('the pre-limiter rail under the boost (review acknowledgment)', () => {
  it('master 2.0 + fff + the 1.4 boost bakes 2.8 pre-limiter (the soft limiter catches it downstream)', () => {
    // GIVEN a document whose master volume sits at the clamp rail's
    // top (2.0 — import-only, no UI setter):
    const document = buildFixtureDocument({
      masterVolume: 2,
    });

    // WHEN the timeline builds with the active track set,
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: new Set(['g1']),
      activeTrackId: 'g1',
    });

    // THEN the loudest voice (fff, post-fader 1.0) bakes
    // 1.0 × 2.0 × 1.4 = 2.8 PRE-LIMITER (this pin is the TIMELINE
    // layer — the master bus gain lives in the engine). The soft
    // limiter (engine.ts master bus: voices → master → tanh shaper →
    // destination) catches it downstream: at the 0.85 master ride
    // the rail arrives as 2.8 × 0.85 = 2.38, past the curve's ±1
    // range, so WebAudio clamps it to the ~0.95 endpoint (the flat
    // rail) instead of the destination's hard clip. The arithmetic
    // is pinned so a future cap or a master-UI landing sees the
    // corner it changes (review note).
    const peak = Math.max(
      ...timeline.events.filter((e) => e.kind === 'note').map((e) => e.gain),
    );
    expect(peak).toBeCloseTo(2.8, 10);
  });
});

describe('capo transposition in playback pitch (owner audit 2026-12-25)', () => {
  const midiOf = (doc: TabDocument): number[] =>
    buildTimeline(doc, {
      metronomeEnabled: false,
      includedTrackIds: new Set([doc.tracks[0].id]),
      activeTrackId: null,
    })
      .events.filter((e) => e.kind === 'note')
      .map((e) => e.midi);

  it('raises every open string by the track capo (notation stays as-written)', () => {
    // GIVEN the fixture with capo 2 on the first track,
    const base = buildFixtureDocument();
    const capoDoc: TabDocument = {
      ...base,
      tracks: [
        {
          ...base.tracks[0],
          instrument: { ...base.tracks[0].instrument, capo: 2 },
        },
      ],
    };

    // THEN every sounding pitch rides +2 semitones (the capo presses
    // the open strings; written frets stack on top):
    expect(midiOf(capoDoc)).toEqual(midiOf(base).map((m) => m + 2));
  });

  it('capo 0 or absent leaves pitch untouched; a forged negative capo drops the note', () => {
    const base = buildFixtureDocument();
    const zero: TabDocument = {
      ...base,
      tracks: [
        {
          ...base.tracks[0],
          instrument: { ...base.tracks[0].instrument, capo: 0 },
        },
      ],
    };
    expect(midiOf(zero)).toEqual(midiOf(base));

    const bad: TabDocument = {
      ...base,
      tracks: [
        {
          ...base.tracks[0],
          instrument: { ...base.tracks[0].instrument, capo: -1 },
        },
      ],
    };
    expect(midiOf(bad)).toEqual([]);

    // Fractional capo: same drop posture (review pin-coverage gap).
    const frac: TabDocument = {
      ...base,
      tracks: [
        {
          ...base.tracks[0],
          instrument: { ...base.tracks[0].instrument, capo: 1.5 },
        },
      ],
    };
    expect(midiOf(frac)).toEqual([]);
  });

  it('a capo on a NON-first track shifts only that track', () => {
    // GIVEN capo 3 on the fixture's SECOND track,
    const base = buildFixtureDocument();
    const doc: TabDocument = {
      ...base,
      tracks: [
        base.tracks[0],
        {
          ...base.tracks[1],
          instrument: { ...base.tracks[1].instrument, capo: 3 },
        },
      ],
    };
    const withCapo = buildTimeline(doc, {
      metronomeEnabled: false,
      includedTrackIds: new Set(doc.tracks.map((t) => t.id)),
      activeTrackId: null,
    })
      .events.filter((e) => e.kind === 'note')
      .map((e) => ({ trackId: e.trackId, midi: e.midi }));
    const without = buildTimeline(base, {
      metronomeEnabled: false,
      includedTrackIds: new Set(doc.tracks.map((t) => t.id)),
      activeTrackId: null,
    })
      .events.filter((e) => e.kind === 'note')
      .map((e) => ({ trackId: e.trackId, midi: e.midi }));
    // THEN the first track's pitches are untouched and the second
    // track's every ride +3 (per-track by construction, pinned).
    for (let i = 0; i < without.length; i++) {
      const shift = withCapo[i].trackId === doc.tracks[1].id ? 3 : 0;
      expect(withCapo[i].midi).toBe(without[i].midi + shift);
    }
  });
});

/**
 * P5.13 pins (06 §P5.13): the per-instrument synth voice rides the
 * event stream. The tuning/capo pitch path is UNTOUCHED by this lane
 * (the pins above stay green unmodified); what lands here is the
 * wiring — profile by instrument id, gauge falloff by SOUNDING pitch,
 * paired-course shimmer on the upper string only, the banjo drone
 * variant — plus the pins that prove the seams (generic fallback,
 * capo-into-falloff).
 */
describe('buildTimeline — P5.13 per-instrument synth voices', () => {
  function build(doc: TabDocument, trackIds?: ReadonlySet<string>) {
    return buildTimeline(doc, {
      metronomeEnabled: false,
      includedTrackIds: trackIds ?? new Set(doc.tracks.map((t) => t.id)),
      activeTrackId: null,
    });
  }

  function notesOf(doc: TabDocument): ScheduledNoteEvent[] {
    return noteEvents(build(doc).events);
  }

  it('attaches the track instrument profile to every note event', () => {
    // GIVEN the two-track fixture (guitar g1 + bass b1):
    const notes = notesOf(buildFixtureDocument());

    // THEN every note carries a resolved voice, keyed by its track's
    // registry id (the lookup is by instrument ref, the same seam the
    // tuning/capo path reads):
    expect(notes.length).toBeGreaterThan(0);
    for (const event of notes) {
      expect(event.voice).toBeDefined();
      expect(event.voice?.profileId).toBe(
        event.trackId === 'g1' ? 'guitar' : 'bass',
      );
    }
  });

  it('resolves each voice exactly as the profile module prescribes', () => {
    // GIVEN the mandolin + banjo fixtures and the pure resolution
    // functions (their own pins live in instrumentProfiles.test.ts).
    // The event carries no string index, so the expected contexts are
    // the fixture's notes in document order (the stable sort keeps
    // same-onset members in order):
    const mandolinExpected = [
      { timeSec: 0, midi: 55, isUpperCourseString: false, isDrone: false }, // 4th course lower
      { timeSec: 0, midi: 55, isUpperCourseString: true, isDrone: false }, // 4th course upper
      { timeSec: 0.5, midi: 62, isUpperCourseString: false, isDrone: false }, // 3rd course lower
    ];
    const banjoExpected = [
      { timeSec: 0, midi: 50, isUpperCourseString: false, isDrone: false }, // 4th course lower (D3)
      { timeSec: 0.5, midi: 67, isUpperCourseString: false, isDrone: true }, // the drone (g4)
      { timeSec: 1, midi: 55, isUpperCourseString: true, isDrone: false }, // 3rd string (course upper)
      { timeSec: 1.5, midi: 67, isUpperCourseString: false, isDrone: false }, // 1st string fret 5
    ];

    // WHEN the timeline resolves the notes,
    const mandolinNotes = noteEvents(
      build(buildSingleTrackDocument(mandolinTrack())).events,
    );
    const banjoNotes = noteEvents(
      build(buildSingleTrackDocument(banjoTrack())).events,
    );

    // THEN every event's voice equals resolveNoteVoice for its note's
    // context (the timeline adds no parameters of its own — the
    // wiring is pure, and the course/drone detection lands on the
    // right strings):
    expect(mandolinNotes).toHaveLength(mandolinExpected.length);
    for (const [index, expected] of mandolinExpected.entries()) {
      const event = mandolinNotes[index];
      expect(event.timeSec).toBe(expected.timeSec);
      expect(event.voice).toEqual(
        resolveNoteVoice(profileForInstrumentId('mandolin'), expected),
      );
    }
    expect(banjoNotes).toHaveLength(banjoExpected.length);
    for (const [index, expected] of banjoExpected.entries()) {
      const event = banjoNotes[index];
      expect(event.timeSec).toBe(expected.timeSec);
      expect(event.voice).toEqual(
        resolveNoteVoice(profileForInstrumentId('banjo'), expected),
      );
    }
  });

  it('orders the gauge falloff within a track: low string rings longer + darker', () => {
    // GIVEN a guitar with two open strings two octaves apart (E2 vs
    // E4 — the thinnest/thickest ends of the neck):
    const document = buildSingleTrackDocument({
      id: 'g1',
      name: 'Guitar',
      instrument: {
        kind: 'fretted',
        instrumentId: 'guitar',
        tuning: { strings: [40, 45, 50, 55, 59, 64] },
      },
      connected: true,
      measures: [
        {
          clef: 'tab',
          voices: [
            {
              notes: [
                {
                  string: 0,
                  fret: 0,
                  duration: { base: 'quarter', dots: 0, triplet: false },
                  onset: 0,
                },
                {
                  string: 5,
                  fret: 0,
                  duration: { base: 'quarter', dots: 0, triplet: false },
                  onset: 4,
                },
              ],
            },
          ],
        },
      ],
    });
    const [low, high] = notesOf(document);

    // THEN the low (thicker) string's voice rings longer (higher
    // damping) and darker (more burst smoothing) than the high one:
    expect(low?.voice?.loopDamping).toBeGreaterThan(
      high?.voice?.loopDamping as number,
    );
    expect(low?.voice?.burstSmooth).toBeGreaterThan(
      high?.voice?.burstSmooth as number,
    );
  });

  it('shimmers the mandolin course: the UPPER string detuned + attack-offset, the lower clean', () => {
    // GIVEN the mandolin fixture (the low G course as a chord stack —
    // both strings at MIDI 55, one onset):
    const notes = notesOf(buildSingleTrackDocument(mandolinTrack()));
    const pair = notes.filter(
      (event) => event.timeSec === 0 && event.midi === 55,
    );
    expect(pair).toHaveLength(2);
    // (string order within the onset is document order: lower first)
    const [lower, upper] = pair;

    // THEN the lower string is clean and the upper carries the
    // profile's shimmer (7 cents + the 4 ms attack offset on top of
    // the 2 ms base):
    expect(lower?.voice?.frequencyDetuneCents).toBe(0);
    expect(lower?.voice?.attackSec).toBeCloseTo(0.002, 10);
    expect(upper?.voice?.frequencyDetuneCents).toBe(7);
    expect(upper?.voice?.attackSec).toBeCloseTo(0.006, 10);
  });

  it('keeps the banjo courses unshimmered (the recorded design decision)', () => {
    // GIVEN the banjo fixture (Open G: courses exist for display/entry
    // — the metallic character comes from brightness + resonance):
    const notes = notesOf(buildSingleTrackDocument(banjoTrack()));
    const courseUpper = notes.find(
      (event) => event.timeSec === 1 && event.midi === 55,
    );

    // THEN the course-upper string carries no detune and no attack
    // offset (the profile defines neither):
    expect(courseUpper?.voice?.frequencyDetuneCents).toBe(0);
    expect(courseUpper?.voice?.attackSec).toBeCloseTo(0.0015, 10);
  });

  it('quiets and darkens the drone; the long string at the same pitch stays clean', () => {
    // GIVEN the banjo fixture: the open drone (g4 = 67) and the 1st
    // string at fret 5 (D4 + 5 = G4 — the SAME sounding pitch, the
    // notes §8 drone equivalence):
    const notes = notesOf(buildSingleTrackDocument(banjoTrack()));
    const drone = notes.find((event) => event.timeSec === 0.5);
    const longString = notes.find((event) => event.timeSec === 1.5);
    expect(drone?.midi).toBe(67);
    expect(longString?.midi).toBe(67);

    // THEN the drone fires at HALF the gain of the identical-pitch
    // long string (the quiet accent), and its voice is darker +
    // shorter-ringing than the long string's at the same MIDI:
    expect(drone?.gain).toBeCloseTo(0.82 * 0.5, 10);
    expect(longString?.gain).toBeCloseTo(0.82, 10);
    expect(drone?.voice?.burstSmooth).toBeGreaterThan(
      longString?.voice?.burstSmooth as number,
    );
    expect(drone?.voice?.loopDamping).toBeLessThan(
      longString?.voice?.loopDamping as number,
    );
  });

  it('folds a POISONED drone gain to the finite generic fold (no NaN in the timeline)', async () => {
    // GIVEN a profile path handing the timeline a poisoned banjo
    // profile — the table itself is CLOSED (own-property lookup,
    // review round), so the seam a future document-derived profile
    // path would open is mocked at the module boundary: the voice
    // resolution degrades the profile wholesale, and the event-gain
    // fold must degrade WITH it instead of NaN'ing the raw field
    // read the old timeline carried (P5.13 review round 2 — the
    // trust-asymmetry fix):
    const poisonedBanjo: InstrumentSynthProfile = {
      ...profileForInstrumentId('banjo'),
      drone: {
        gainScale: Number.NaN,
        smoothAdjust: 0.3,
        dampingAdjust: -0.0004,
      },
    };
    vi.doMock('./instrumentProfiles', async (importOriginal) => {
      const actual =
        await importOriginal<typeof import('./instrumentProfiles')>();
      return {
        ...actual,
        profileForInstrumentId: (instrumentId: string) =>
          instrumentId === 'banjo'
            ? poisonedBanjo
            : actual.profileForInstrumentId(instrumentId),
      };
    });
    vi.resetModules();
    const { buildTimeline: buildTimelineWithMockedProfiles } =
      await import('./timeline');

    // WHEN the banjo fixture builds its timeline,
    const timeline = buildTimelineWithMockedProfiles(
      buildSingleTrackDocument(banjoTrack()),
      {
        metronomeEnabled: false,
        includedTrackIds: new Set(['ban1']),
        activeTrackId: null,
      },
    );
    const drone = noteEvents(timeline.events).find(
      (event) => event.timeSec === 0.5,
    );

    // THEN the drone note's gain is FINITE and rides the generic
    // fold (1 — the degraded profile carries no drone variant), the
    // voice degrades to the generic parameters, and NO event in the
    // timeline carries a non-finite gain:
    expect(drone?.gain).toBeCloseTo(0.82, 10);
    try {
      expect(drone?.voice?.profileId).toBe(GENERIC_PROFILE.id);
      for (const event of timeline.events) {
        if (event.kind === 'note') {
          expect(Number.isFinite(event.gain)).toBe(true);
        }
      }
    } finally {
      // Restore the module registry (the mock must not ride any
      // later dynamic import) even when an assertion fails.
      vi.doUnmock('./instrumentProfiles');
      vi.resetModules();
    }
  });

  it('falls back to the generic profile for unknown instrument ids', () => {
    // GIVEN a track whose instrument id the table has never seen (a
    // P5.15 custom instrument):
    const document = buildSingleTrackDocument({
      id: 'c1',
      name: 'Custom',
      instrument: {
        kind: 'fretted',
        instrumentId: 'my-custom-instrument',
        tuning: { strings: [40, 45, 50, 55, 59, 64] },
      },
      connected: true,
      measures: [
        {
          clef: 'tab',
          voices: [
            {
              notes: [
                {
                  string: 5,
                  fret: 0,
                  duration: { base: 'quarter', dots: 0, triplet: false },
                  onset: 0,
                },
              ],
            },
          ],
        },
      ],
    });

    // THEN every voice lands on the generic fallback — playback never
    // dies over an instrument the table has not seen:
    for (const event of notesOf(document)) {
      expect(event.voice?.profileId).toBe(GENERIC_PROFILE.id);
    }
  });

  it('rides the capo into the gauge falloff (the SOUNDING pitch, not the open string)', () => {
    // GIVEN the fixture guitar with capo 2 (every open string rides +2
    // semitones — the capo pitch path is untouched by this lane):
    const base = buildFixtureDocument();
    const capoDoc: TabDocument = {
      ...base,
      tracks: [
        {
          ...base.tracks[0],
          instrument: { ...base.tracks[0].instrument, capo: 2 },
        },
      ],
    };
    const openTop = notesOf(base).find(
      (event) => event.trackId === 'g1' && event.midi === 64,
    );
    const capoTop = notesOf(capoDoc).find(
      (event) => event.trackId === 'g1' && event.midi === 66,
    );

    // THEN the capo'd note (sounding two semitones higher) resolves
    // like a THINNER string: shorter ring (lower damping) and brighter
    // (LESS smoothing) than its open-string self:
    expect(openTop?.voice?.loopDamping).toBeGreaterThan(
      capoTop?.voice?.loopDamping as number,
    );
    expect(openTop?.voice?.burstSmooth).toBeGreaterThan(
      capoTop?.voice?.burstSmooth as number,
    );
  });
});
