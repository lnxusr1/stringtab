/**
 * Timeline builder (P4.1; FR-6.1 — "tempo map respected; playback uses
 * each track's tuning").
 *
 * Pure document → event-stream conversion: the tempo map integrates
 * into per-measure start times, onsets resolve through the SHARED
 * editor-store normalization (one onset truth — legacy documents
 * normalize exactly like the layout does), and solo/mute collapse
 * into the audible-track set (FR-5.1's audio semantics: the P3
 * "mute = visual only" deferral pointed here).
 *
 * The result feeds the scheduler unchanged: events carry absolute
 * timeline seconds; loop regions are converted from MEASURE indexes
 * (index-space survives document edits — see types.ts).
 */

import { firstVoiceNotes } from '../../core/edit/operations';
import {
  computeSlotGrid,
  resolveMeasureTimeSignatures,
  type SlotGrid,
} from '../../core/layout/grid';
import { isRest } from '../../core/model/notes';
import {
  buildRepeatVisitSequence,
  pairRepeatMarkers,
} from '../../core/model/repeats';
import type {
  Note,
  RepeatMarker,
  TabDocument,
  TimeSignature,
  Track,
} from '../../core/model/types';
import {
  normalizeOnsets,
  TEMPO_RESET_BPM,
  type NoteSelection,
} from '../state/editorStore';
import {
  profileForInstrumentId,
  resolveDroneGainScale,
  resolveNoteVoice,
  upperCourseStringIndices,
} from './instrumentProfiles';
import { playbackGainForDynamics } from './synth';
import type {
  LoopBounds,
  MeasureTiming,
  PlaybackTimeline,
  RepeatVisit,
  ScheduledClickEvent,
  ScheduledNoteEvent,
} from './types';

/** Ring window for a plucked voice (s) — tab carries no damping
 *  marks, so the floor/ceiling bound buffer cost + polyphony, not the
 *  notation (see the module doc in types.ts). */
export const MIN_RING_SEC = 0.5;
export const MAX_RING_SEC = 2.5;

/** Master-volume clamp rails (03 carries the field; 05 pins no range). */
const MASTER_VOLUME_MIN = 0;
const MASTER_VOLUME_MAX = 2;

/** Active-track loudness boost (P4 follow-up; owner request: "when
 *  all tracks sit at the same volume, background tracks overtake the
 *  lead during playback" — and after the first fix: "still not really
 *  louder than the other tracks"). The editor's ACTIVE track — the
 *  one the user's selection addresses (editorStore.selectedTrackId) —
 *  gets this voice-gain multiplier BY DEFAULT: 1.4× ≈ +2.92 dB ≈ +3 dB
 *  (20·log10(1.4)). Paired with {@link INACTIVE_TRACK_DUCK_GAIN} on
 *  every other audible track, the RELATIVE separation baked into
 *  the VOICE GAINS is 1.4 / 0.8 = 1.75 ≈ +4.86 dB ≈ +5 dB
 *  (20·log10(1.75)) — versus the timid +2 dB solo boost this
 *  constant used to carry.
 *
 *  PRE-LIMITER TRUTH (review round #1): +4.86 dB is a bound on the
 *  timeline's voice gains ONLY — the master bus rides at 0.85
 *  (engine.ts MASTER_BUS_GAIN) and the tanh soft limiter does NOT
 *  preserve the ratio at the feature's own operating levels: the
 *  typical active voice (0.82 × 1.4 = 1.148) sits ABOVE full-scale
 *  pre-limit, and post-limit the separation compresses to ≈ +3.4 dB
 *  (active 0.976 → ≈ 0.937 vs ducked 0.558 → ≈ 0.631). The heard
 *  difference is still real — it is just not +5 dB. The compressed
 *  numbers are pinned in engine.test.ts (buildSoftClipCurve), so
 *  the next "still not louder" report gets diagnosed from truth.
 *
 *  Recorded judgment calls:
 *   - a PLAYBACK default, not a document property — the TEF model
 *     carries no such field and none was added; the split is applied
 *     by the playback lane (the engine feeds the active-track id into
 *     the timeline build) and never touches the document;
 *   - the multiplier applies AFTER the solo/mute audibility decision
 *     (the per-track loop in buildTimeline is gated on
 *     includedTrackIds): a muted track stays silent, solo still
 *     gates — the boost never resurrects a gated track;
 *   - `null` = no active track: every audible track stays at 1.0× —
 *     no boost AND no duck (ducking without a lead contrasts against
 *     nothing; it would just sit the whole mix 2 dB down). In
 *     production selectedTrackId is always a string (the store
 *     seeds it and falls back on delete), so this branch is an
 *     injection/test seam and the honest home of any surface that
 *     truly has no track (the Learn view's transport is inert today)
 *     — review nit, 2026-12-24: the comment must not imply a
 *     selection-less production surface exists;
 *   - an activeTrackId that names NO track (stale-selection seam):
 *     every audible track is then non-active and ducks — the mix
 *     sits 2 dB down rather than pretending a lead exists.
 */
export const ACTIVE_TRACK_GAIN_MULTIPLIER = 1.4;

/** Inactive-track duck (P4 follow-up; pairs with
 *  {@link ACTIVE_TRACK_GAIN_MULTIPLIER}): every AUDIBLE non-active
 *  track takes 0.8× ≈ −1.94 dB ≈ −2 dB (20·log10(0.8)) during
 *  playback. The duck is the other half of the loudness separation:
 *  lifting the lead alone (the old +2 dB boost) barely moved the
 *  needle because the background tracks kept summing at full level —
 *  pushing them down 2 dB while the lead rises 3 dB opens ~+4.86 dB
 *  of relative headroom IN THE VOICE GAINS (pre-limiter — the
 *  limiter compresses the split at operating levels; post-limit
 *  ≈ +3.4 dB at the 0.85 master ride, see the constant above),
 *  which is what makes the active track READ as louder. The audibility gate still runs FIRST (muted / off-solo
 *  tracks stay silent — the duck never resurrects them), and with no
 *  active track NOTHING ducks (see the constant above). */
export const INACTIVE_TRACK_DUCK_GAIN = 0.8;

export interface TimelineOptions {
  /** Metronome clicks on the beat grid (FR-6.2). */
  readonly metronomeEnabled: boolean;
  /** Audible track ids (solo/mute already collapsed — see
   *  {@link audibleTrackIds}). */
  readonly includedTrackIds: ReadonlySet<string>;
  /** The ACTIVE track's id (the track the selection addresses) —
   *  its notes take {@link ACTIVE_TRACK_GAIN_MULTIPLIER}, every other
   *  audible track takes {@link INACTIVE_TRACK_DUCK_GAIN}; null = no
   *  boost AND no duck anywhere. */
  readonly activeTrackId: string | null;
}

/** The per-track playback gain multiplier — the ACTIVE/non-active
 *  split. Called ONLY for tracks that passed the solo/mute
 *  audibility gate (buildTimeline's includedTrackIds check runs
 *  first): the boost and the duck never resurrect a gated track.
 *  null activeTrackId = no selection → 1.0 for everyone (ducking
 *  without a lead would just sit the mix down); a stale id names no
 *  track → every audible track is non-active and ducks. */
function trackVoiceGainMultiplier(
  trackId: string,
  activeTrackId: string | null,
): number {
  if (activeTrackId === null) {
    return 1;
  }
  return trackId === activeTrackId
    ? ACTIVE_TRACK_GAIN_MULTIPLIER
    : INACTIVE_TRACK_DUCK_GAIN;
}

/**
 * FR-5.1 audio semantics: a track sounds when it is NOT muted and,
 * when any track is soloed, IS soloed (the standard mix rule — the
 * sidebar's S/M buttons feed exactly this set).
 */
export function audibleTrackIds(
  document: TabDocument,
  soloTrackIds: ReadonlySet<string>,
  mutedTrackIds: ReadonlySet<string>,
): ReadonlySet<string> {
  const audible = new Set<string>();
  for (const track of document.tracks) {
    const muted = mutedTrackIds.has(track.id);
    const offSolo = soloTrackIds.size > 0 && !soloTrackIds.has(track.id);
    if (!muted && !offSolo) {
      audible.add(track.id);
    }
  }
  return audible;
}

/**
 * The tempo map resolved per measure: start seconds (integrated),
 * length, beats (= numerator; the beat is the 1/denominator note —
 * the grid.ts convention, correct for compound meters too).
 *
 * Measure count = the LONGEST track (tracks may diverge — insert-
 * measure is per-track); a track with fewer measures simply emits
 * fewer events. Empty document → empty timings.
 *
 * P5.11 (06 §P5.11): the table is VISIT-AWARE — a measure replayed
 * by a paired repeat region carries its per-pass windows in `visits`
 * and its `startSec` is the FIRST visit's start. A document without
 * repeats produces EXACTLY the pre-P5.11 table (one visit per
 * measure, sequential integration — the visit walk degenerates to the
 * plain measure order).
 */
export function buildMeasureTimings(document: TabDocument): MeasureTiming[] {
  const measureCount = document.tracks.reduce(
    (max, track) => Math.max(max, track.measures.length),
    0,
  );
  if (measureCount === 0) {
    return [];
  }

  const signatures = resolveMeasureTimeSignatures(
    document.timeSignatures,
    measureCount,
  );

  // One visit's worth of notation timing per measure (tempo map +
  // grid) — the visit walk and the table share these numbers.
  const notation: MeasureNotationTiming[] = [];
  for (let m = 0; m < measureCount; m += 1) {
    notation.push(measureNotationTiming(document, signatures, m));
  }

  const walk = computeRepeatVisitWalk(
    measureCount,
    notation.map((entry) => entry.durationSec),
    document.repeats,
  );

  // Per-measure visit lists (time-ordered by construction: the walk
  // visits measures in order).
  const visitsByMeasure = new Map<number, RepeatVisit[]>();
  for (const [visitIndex, measure] of walk.sequence.entries()) {
    const list = visitsByMeasure.get(measure) ?? [];
    list.push({
      startSec: walk.startSecByVisit[visitIndex],
      durationSec: notation[measure].durationSec,
    });
    visitsByMeasure.set(measure, list);
  }

  const timings: MeasureTiming[] = [];
  for (let m = 0; m < measureCount; m += 1) {
    const measureVisits = visitsByMeasure.get(m) ?? [];
    timings.push({
      measureIndex: m,
      // The FIRST visit's start — the window the transport start and
      // the flat consumers address (recorded contract).
      startSec: measureVisits.length > 0 ? measureVisits[0].startSec : 0,
      durationSec: notation[m].durationSec,
      beats: notation[m].beats,
      beatSec: notation[m].beatSec,
      // >1 visits = a revisited measure; the flat case keeps the
      // pre-P5.11 shape (no field) exactly.
      ...(measureVisits.length > 1
        ? { visits: Object.freeze(measureVisits) }
        : {}),
    });
  }
  return timings;
}

/** One measure's notation timing (the tempo map + grid resolved). */
interface MeasureNotationTiming {
  readonly durationSec: number;
  readonly beats: number;
  readonly beatSec: number;
}

function measureNotationTiming(
  document: TabDocument,
  signatures: readonly TimeSignature[],
  measureIndex: number,
): MeasureNotationTiming {
  const bpm = tempoBpmAt(document, measureIndex);
  const grid = computeSlotGrid(signatures[measureIndex]);
  const secondsPerWholeNote = (4 * 60) / bpm;
  const slotSec =
    (grid.slotWholeNoteFraction.numerator /
      grid.slotWholeNoteFraction.denominator) *
    secondsPerWholeNote;
  const beatSec = grid.slotsPerBeat * slotSec;
  const beats = grid.numerator;
  return { durationSec: beats * beatSec, beats, beatSec };
}

/**
 * The expanded visit walk (P5.11): the measure sequence in playback
 * order (repeats expanded per pass count — core/model/repeats.ts owns
 * the pairing/sequence math) + each visit's start second. ONE walk
 * feeds the timing table AND the event stream, so notes, clicks and
 * the duration total cannot disagree about where a pass lands.
 *
 * A document without repeats degenerates to the plain measure order
 * with sequential starts — the pre-P5.11 timeline, bit for bit.
 */
function computeRepeatVisitWalk(
  measureCount: number,
  measureDurationSecs: readonly number[],
  repeats: readonly RepeatMarker[] | undefined,
): {
  readonly sequence: readonly number[];
  readonly startSecByVisit: readonly number[];
} {
  const sequence = buildRepeatVisitSequence(
    measureCount,
    pairRepeatMarkers(repeats, measureCount),
  );
  const startSecByVisit: number[] = new Array(sequence.length);
  let cursor = 0;
  for (const [visitIndex, measure] of sequence.entries()) {
    startSecByVisit[visitIndex] = cursor;
    cursor += measureDurationSecs[measure];
  }
  return { sequence, startSecByVisit };
}

/** The bpm in effect at a measure: the event with the greatest
 *  measureIndex <= m wins (input order irrelevant; ties keep document
 *  order); before the first event the store's default tempo stands
 *  (same fallback as currentTempoBpm). Tempo maps are tiny, so the
 *  linear scan beats an index walk in clarity at no real cost. */
function tempoBpmAt(document: TabDocument, measureIndex: number): number {
  let bpm = TEMPO_RESET_BPM;
  let latestMeasure = -1;
  for (const event of document.tempo) {
    if (
      event.measureIndex <= measureIndex &&
      event.measureIndex >= latestMeasure
    ) {
      latestMeasure = event.measureIndex;
      bpm = event.bpm;
    }
  }
  return bpm;
}

/**
 * Loop bounds (mini-spec: "current measure or the selection range").
 *
 * The editor's selection is ONE note (editorStore module doc): the
 * bounds are that note's measure. No selection → the whole song (the
 * DAW-default loop region). Range selection does not exist yet; when
 * it lands, a range maps onto startMeasure/endMeasure unchanged.
 */
export function resolveLoopBounds(
  selection: NoteSelection | null,
  measureCount: number,
): LoopBounds | null {
  if (measureCount <= 0) {
    return null;
  }
  if (selection === null) {
    return { startMeasure: 0, endMeasure: measureCount - 1 };
  }
  const measure = Math.min(
    Math.max(selection.measureIndex, 0),
    measureCount - 1,
  );
  return { startMeasure: measure, endMeasure: measure };
}

/** Loop bounds in timeline seconds; null when the timings cannot
 *  express them (empty song / inexpressible range).
 *
 * P5.11 LOOP/REPEAT CONTRACT (recorded — 06 §P5.11): region bounds
 * stay MEASURE-GRANULAR (LoopBounds is untouched) and the region's
 * seconds map onto the EXPANDED axis: start = the first visit's start
 * of the start measure, end = the LAST visit's end of the end
 * measure. Consequences:
 *  - a loop over a whole repeat region wraps its FULL expansion per
 *    cycle (a 2x region is heard twice per loop — the scheduler's
 *    pass simply covers the expanded span);
 *  - a loop over a PARTIAL overlap of a repeat region drags the
 *    intervening measures' visits along (the scheduler's pass is a
 *    single interval — it cannot express a disjoint region without
 *    swallowing the time between the region's visits). Recorded as a
 *    v1 limitation: nested/partial repeat looping is out of scope;
 *  - the scheduler itself is UNCHANGED: repeat expansion lives in
 *    the timeline's event stream, and the scheduler "walks" the
 *    expanded stream like any other (the P5.3 wrap logic untouched).
 * Without repeats the mapping is the pre-P5.11 formula exactly.
 */
export function loopBoundsToSeconds(
  timings: readonly MeasureTiming[],
  bounds: LoopBounds | null,
): { startSec: number; endSec: number } | null {
  if (bounds === null || timings.length === 0) {
    return null;
  }
  const start = Math.min(Math.max(bounds.startMeasure, 0), timings.length - 1);
  const end = Math.min(Math.max(bounds.endMeasure, 0), timings.length - 1);
  if (end < start) {
    return null;
  }
  return {
    startSec: timings[start].startSec,
    endSec: lastVisitEndSec(timings[end]),
  };
}

/** The end of a measure's LAST repeat visit (P5.11): the flat case
 *  (no `visits`) keeps the pre-P5.11 startSec + durationSec. */
function lastVisitEndSec(timing: MeasureTiming): number {
  const visits = timing.visits;
  if (visits === undefined || visits.length === 0) {
    return timing.startSec + timing.durationSec;
  }
  const last = visits[visits.length - 1];
  return last.startSec + last.durationSec;
}

/** Per-measure resolved grid + slot length (track-independent: the
 *  time-signature events are song-wide). */
interface MeasureContext {
  readonly grid: SlotGrid;
  /** Seconds per slot (the finest grid division at this measure's
   *  tempo). */
  readonly slotSec: number;
}

function buildMeasureContexts(
  document: TabDocument,
  measureCount: number,
): MeasureContext[] {
  const timings = buildMeasureTimings(document);
  const signatures = resolveMeasureTimeSignatures(
    document.timeSignatures,
    measureCount,
  );
  return timings.map((_timing, m) => {
    const grid = computeSlotGrid(signatures[m]);
    const secondsPerWholeNote = (4 * 60) / tempoBpmAt(document, m);
    const slotSec =
      (grid.slotWholeNoteFraction.numerator /
        grid.slotWholeNoteFraction.denominator) *
      secondsPerWholeNote;
    return { grid, slotSec };
  });
}

/** Notes of one measure in onset order (legacy documents normalize
 *  first — the shared helper keeps ONE onset truth). */
function measureNotesInOnsetOrder(
  track: Track,
  measureIndex: number,
  grid: SlotGrid,
): readonly Note[] {
  const raw = firstVoiceNotes(track.measures[measureIndex]);
  const normalized = normalizeOnsets(raw, grid);
  return [...normalized].sort((a, b) => (a.onset ?? 0) - (b.onset ?? 0));
}

/**
 * Build the full event stream (notes + optional clicks), sorted by
 * time. Pure — the same document + options always yield the same
 * timeline (the scheduler's determinism rests on this).
 */
export function buildTimeline(
  document: TabDocument,
  options: TimelineOptions,
): PlaybackTimeline {
  const measureCount = document.tracks.reduce(
    (max, track) => Math.max(max, track.measures.length),
    0,
  );
  const measureTimings = buildMeasureTimings(document);
  const contexts = buildMeasureContexts(document, measureCount);
  // P5.11 (06 §P5.11): the EXPANDED visit walk — the same expansion
  // buildMeasureTimings applied to the timing table (one walk feeds
  // both, so events and timings cannot disagree). No repeats → the
  // plain measure order, and durationSec is the pre-P5.11 total.
  const visitWalk = computeRepeatVisitWalk(
    measureCount,
    measureTimings.map((timing) => timing.durationSec),
    document.repeats,
  );
  const durationSec = visitWalk.sequence.reduce(
    (total, measure) => total + measureTimings[measure].durationSec,
    0,
  );

  const masterVolume = Math.min(
    MASTER_VOLUME_MAX,
    Math.max(MASTER_VOLUME_MIN, document.masterVolume ?? 1),
  );
  const events: (ScheduledNoteEvent | ScheduledClickEvent)[] = [];

  for (const track of document.tracks) {
    if (!options.includedTrackIds.has(track.id)) {
      continue;
    }
    // The boost/duck split multiplies AFTER the audibility decision
    // (the gate above already dropped muted / off-solo tracks): the
    // active track leads the mix, every other audible track ducks —
    // ~+5 dB of relative separation (see the constants' dB math).
    //
    // TWO 'voice' concepts share this loop — keep them straight
    // (review round): `voiceGainMultiplier` is the TRACK-level
    // loudness split (P4: the active boost / the inactive duck — a
    // gain fact about the MIX, multiplying the event's `gain`);
    // `voice` (resolved per note below) is the SYNTH parameter set
    // (P5.13: profile + gauge falloff — a sound fact about the
    // INSTRUMENT, riding the event's `voice` field). Different
    // fields of the event, different jobs — neither substitutes for
    // the other.
    const voiceGainMultiplier = trackVoiceGainMultiplier(
      track.id,
      options.activeTrackId,
    );
    const tuning = track.instrument.tuning;
    // The capo is a TRACK-level property: read and validate it once
    // per track, not per note (review nit). A forged capo (hand-forged
    // documents bypass validate.ts) silences the track — the same
    // honest-degradation posture as the per-note guards.
    const capo = track.instrument.capo ?? 0;
    const capoValid = Number.isInteger(capo) && capo >= 0;
    // P5.13: the instrument's SOUND resolves once per track, exactly
    // like its tuning/capo: the profile by registry id (unknown /
    // custom ids → the generic fallback — playback never dies over an
    // instrument the table has not seen), the course pairing by the
    // ref's course count + drone (consecutive-pairing convention,
    // null = no shimmer on a count that does not fit), and the drone
    // index for the gain/brightness variant.
    const profile = profileForInstrumentId(track.instrument.instrumentId);
    const upperCourseStrings = upperCourseStringIndices(
      tuning.strings.length,
      track.instrument.courses,
      track.instrument.droneString,
    );
    const droneString = track.instrument.droneString;
    // P5.11: the walk visits measures in PLAYBACK order (a repeated
    // measure appears once per pass) — the note walk rides it. A
    // track with fewer measures than the document's longest simply
    // skips the visits past its tail (the divergence model).
    const notesByMeasure = new Map<number, readonly Note[]>();
    for (const [visitIndex, m] of visitWalk.sequence.entries()) {
      if (m >= track.measures.length) {
        continue;
      }
      const context = contexts[m];
      if (context === undefined) {
        continue;
      }
      // Normalize ONCE per measure — every pass of a repeat replays
      // the same normalized sequence (the normalization is
      // deterministic, so the cache cannot drift between passes).
      let notes = notesByMeasure.get(m);
      if (notes === undefined) {
        notes = measureNotesInOnsetOrder(track, m, context.grid);
        notesByMeasure.set(m, notes);
      }
      const visitStartSec = visitWalk.startSecByVisit[visitIndex];
      const capacity = context.grid.slotsPerMeasure;
      // nextOnsetSlots[i]: the next DISTINCT onset after notes[i]
      // (measure end when the run reaches the tail) — computed in one
      // reverse pass over the sorted list (chord members share an
      // onset, so runs matter).
      const nextOnsetSlots: number[] = new Array(notes.length);
      let runEnd = capacity;
      for (let i = notes.length - 1; i >= 0; i -= 1) {
        const onset = notes[i].onset ?? 0;
        const following =
          i + 1 < notes.length ? (notes[i + 1].onset ?? 0) : null;
        if (following === null || following > onset) {
          runEnd = following ?? capacity;
        }
        nextOnsetSlots[i] = runEnd;
      }

      let previous: Note | null = null;
      for (let i = 0; i < notes.length; i += 1) {
        const note = notes[i];
        const onset = note.onset ?? 0;
        const spanSec = (nextOnsetSlots[i] - onset) * context.slotSec;
        const ringSec = Math.min(Math.max(spanSec, MIN_RING_SEC), MAX_RING_SEC);

        // A tie continuation (stops) whose predecessor on the SAME
        // string starts the tie is SUPPRESSED: the starting voice
        // already rings through the tie (KS decay covers it) —
        // re-plucking at the tie point would sound like a second
        // stroke. Judgment call; cross-measure ties are invalid
        // (validation) so the same-measure lookback is complete.
        const tieContinuation =
          note.tie?.stops === true &&
          previous !== null &&
          previous.string === note.string &&
          previous.tie?.starts === true;
        previous = note;
        if (tieContinuation || isRest(note) || note.fret < 0) {
          continue;
        }

        // Sounding pitch = the track's tuning (registry preset or
        // custom — the track CARRIES the effective tuning) + the
        // track's CAPO + the as-written fret. Owner audit (2026-12-24):
        // playback HONORS the capo — a capo presses every string it
        // sits on, raising all of that track's open strings (TablEdit
        // sounds the capo'd open; written frets stack on top of it),
        // so the open transposes by the capo while the NOTATION stays
        // as-written (the P0.2f display convention is untouched) and
        // the decode stays capo-free (the file's tuning bytes ride
        // nut-relative; serializer.ts is symmetric: byte = 96 − open
        // − capo). The TEF `connected` flag is a routing artifact, not
        // an audibility gate — recorded judgment call. (capo itself
        // was read + validated once per track above — review nit.)
        const openPitch = tuning.strings[note.string];
        // A fractional open string (custom tunings can carry
        // anything — model validation checks fret integrality, not
        // tuning values) would detonate midiToFrequency and brick
        // EVERY start of the document: drop the note, keep the song
        // (P4 review #4 — same posture as the out-of-range fret).
        if (openPitch === undefined || !Number.isInteger(openPitch)) {
          continue;
        }
        if (!capoValid) {
          continue;
        }
        const midi = openPitch + capo + note.fret;
        // Non-integer midi = a FORGED fractional fret (2.5) or a NaN
        // anywhere in the sum: resolveNoteVoice's midi contract would
        // throw and the song would REFUSE to start. Drop the note,
        // keep the song (P4 review #4 posture, extended by the P5.13
        // review round — the timeline's drop condition owns this).
        if (!Number.isInteger(midi) || midi < 0 || midi > 127) {
          continue;
        }
        // P5.13: resolve this note's synth voice — the profile folded
        // with the gauge falloff (by the SOUNDING pitch, so a capo'd
        // note falls off like the thinner string it sounds as), the
        // paired-course shimmer (upper string only) and the drone
        // variant. The drone's quietness is a GAIN fact (the rendered
        // buffers are peak-normalized): it rides the event gain here,
        // the darkness rides the voice parameters. The gain fold rides
        // the SAME poison-checked resolution as the voice
        // (resolveDroneGainScale — P5.13 review round 2: the raw field
        // read trusted what the voice resolution degrades wholesale).
        const isDrone =
          droneString !== undefined && note.string === droneString;
        const voice = resolveNoteVoice(profile, {
          midi,
          isUpperCourseString: upperCourseStrings?.has(note.string) ?? false,
          isDrone,
        });
        const droneGainScale = resolveDroneGainScale(profile, isDrone);
        events.push({
          kind: 'note',
          timeSec: visitStartSec + onset * context.slotSec,
          durationSec: ringSec,
          midi,
          // Destination rail: masterVolume clamps to 0..2 and fff is
          // 1.0 post-fader, so master 2.0 + fff + the 1.4 boost bakes
          // 2.8 PRE-LIMITER — the soft limiter (engine.ts master bus)
          // catches it downstream: at the 0.85 master ride the rail
          // arrives as 2.8 × 0.85 = 2.38, past the curve's ±1 range,
          // so WebAudio clamps it to the ~0.95 endpoint (the flat
          // rail) instead of the destination's hard clip.
          // Acknowledged, not capped: masterVolume has no UI setter
          // (import-only), so the corner stays rare; timeline.test.ts
          // pins the pre-limit arithmetic.
          gain:
            playbackGainForDynamics(note.dynamics) *
            masterVolume *
            voiceGainMultiplier *
            droneGainScale,
          trackId: track.id,
          voice,
        });
      }
    }
  }

  if (options.metronomeEnabled) {
    // P5.11: clicks ride the same visit walk — a repeated measure
    // clicks again on every pass (the accent stays the measure head).
    for (const [visitIndex, m] of visitWalk.sequence.entries()) {
      const timing = measureTimings[m];
      const visitStartSec = visitWalk.startSecByVisit[visitIndex];
      for (let beat = 0; beat < timing.beats; beat += 1) {
        events.push({
          kind: 'click',
          timeSec: visitStartSec + beat * timing.beatSec,
          accent: beat === 0,
        });
      }
    }
  }

  events.sort((a, b) => a.timeSec - b.timeSec);
  return { events, durationSec, measureTimings };
}
