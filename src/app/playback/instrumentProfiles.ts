/**
 * Per-instrument synth profiles (P5.13; 06 §P5.13 — "make the music
 * sound more like the instrument it represents").
 *
 * Pure data + pure resolution — no WebAudio, no DOM: each built-in
 * instrument id maps onto an {@link InstrumentSynthProfile} (decay /
 * excitation brightness / body resonance / attack, plus the
 * paired-course and drone variants), and {@link resolveNoteVoice}
 * folds the profile + the note's context (sounding pitch, course
 * position, drone position) into the numeric voice parameters the
 * Karplus-Strong voice consumes (synth.ts) and the engine caches.
 *
 * WHY A PROFILE TABLE AND NOT REGISTRY DATA: the registry (core/
 * instruments) describes the instrument's IDENTITY (tunings, courses,
 * display); the synth profile describes its SOUND. The two change on
 * different axes (a new preset changes tuning; a new sound character
 * changes tone), and 03 keeps the TEF model sound-free — playback-only
 * parameters live here, in the playback lane, and are never persisted.
 *
 * TWO HONESTY GUARDS (P5.13 review round): the table lookup is
 * OWN-PROPERTY ONLY — Object.hasOwn, because a plain `PROFILES[id]`
 * lookup walks the prototype chain ('__proto__' resolves to
 * Object.prototype, truthy, so a `??` fallback never fires, and the
 * garbage flows into the voice as NaN arithmetic). And
 * {@link resolveNoteVoice} degrades a POISONED profile (any
 * non-finite field the resolution touches) to the GENERIC
 * parameters — a forged document degrades the sound, it never
 * emits NaN into the scheduler.
 *
 * RAILS ENFORCED SYMMETRICALLY (P5.13 review round 2): the review
 * round's one-sided Math.min was a half-rail — a forged NEGATIVE
 * course detune sailed through it, and the course attack offset had
 * no resolution bound at all (a forged offset ≥ the ring window
 * detonated the renderer's validation inside the scheduler timer —
 * the exact posture the poison guard exists to prevent). Both rails
 * now clamp in BOTH directions at resolution (detune [−MAX, +MAX],
 * offset [0, MAX]) — the ENFORCE pick, consistent with the module
 * contract, recorded over an honest "table-bound-only" comment.
 *
 * DRONE-GAIN POSTURE (P5.13 review round 2): the timeline folds the
 * drone gain scale into the event gain through
 * {@link resolveDroneGainScale} — the SAME poison-checked resolution
 * the voice rides. The old raw field read trusted the profile that
 * resolveNoteVoice degrades wholesale; a future document-derived
 * profile path would have degraded the voice but NaN'd the gain.
 *
 * THE PIN-BITE ANECDOTE, STATED PRECISELY (P5.13 review round 2):
 * the lane report's "9 tests red" inversion anecdote was imprecise —
 * 5 tests redden for the literal courseAttackOffsetSec-only
 * inversion; 9 redden only when the inversion ALSO poisons
 * drone-less profiles. The count described the second mutation, not
 * the first; this note corrects the record where the note can still
 * be edited (the commit message that carried the anecdote cannot).
 *
 * THE A/B ARTIFACT IS REGENERABLE (P5.13 review round 2): the
 * profile table's audible evidence lives in the lane report, and the
 * generator is committed — `npm run ab:render`
 * (tools/playback/render-ab.mjs) bundles THESE sources with esbuild
 * and re-renders every WAV pair + the parameter table in one command
 * ("documented means regenerable"). Its mandolin course-pair
 * measurement is FIXTURE-FAITHFUL (the G course, MIDI 55, through
 * the real render path): the pair peaks 1.054 at event gain and
 * ≈ 0.89 post master-ride + limiter at the destination. The old
 * quoted 0.547 regenerated ONLY as the A-course (MIDI 69 — a pitch
 * outside the fixture) raw pair sum ÷ 2: the wrong pitch plus an
 * undocumented halving. The old "~1.6 raw sum" comment was never
 * measured either — 2 × PLUCK_PEAK holds only for two IDENTICAL
 * renders, i.e. with the shimmer removed.
 *
 * THE FOUR KNOBS (all pinned in synth.ts's voice validation):
 *  - loopDamping: per-loop amplitude retention — the DECAY LENGTH.
 *    Higher rings longer (bass/fiddle), lower rings shorter
 *    (banjo/ukulele). The classic KS anchor is 0.9932 (synth.ts);
 *    every profile's value is a deliberate step from it.
 *  - burstSmooth: one-pole smoothing of the noise burst (the PLUCK
 *    excitation). 0 = white noise (maximum high-harmonic content —
 *    bright/metallic); higher = a darker, rounder excitation (bass
 *    "rounder + lower harmonics", fiddle "no pluck sparkle").
 *    Measured decoupled from decay (the late-window ring rate is the
 *    damping's job — the burst shapes WHAT rings, not HOW LONG).
 *  - bodyResonance(Hz): a gentle fixed-frequency 2-pole peak in the
 *    output path — the instrument's body/head coloration (Helmholtz-
 *    style). Fixed frequency is the HONEST model: a real body
 *    resonance boosts the range around it and leaves high notes
 *    alone (a 110 Hz guitar body peak does not touch an E6).
 *  - attackSec: the ramp-IN at the buffer start. Near zero = a pluck
 *    transient; longer = a softer swell. The fiddle's 45 ms ramp is
 *    the bowed-attack approximation — see the fiddle profile's
 *    LIMITATION note.
 *
 * PER-STRING GAUGE FALLOFF: thicker (lower) strings ring longer and
 * darker than thin (higher) ones. Each profile carries a reference
 * MIDI + per-octave rates; {@link resolveNoteVoice} scales damping
 * and brightness by the note's SOUNDING pitch (open + capo + fret —
 * a capo'd note sounds thinner than its open string, so it falls off
 * the same way; judgment recorded on the function).
 *
 * PAIRED-COURSE SHIMMER (mandolin): the two strings of a course are
 * physically separate — real players hear them beat slightly. The
 * profile detunes the UPPER string of each course a few cents and
 * offsets its attack by a few ms: two near-identical plucks that
 * shimmer instead of summing flat. The mandolin is the table's ONLY
 * shimmer profile since the roster lane (owner decision, 06 ledger)
 * dropped the 12-string guitar — the dobro carries six SINGLE
 * strings (no courses to shimmer) and takes its metallic character
 * from brightness + body resonance instead (the banjo posture).
 * Course pairing is derived from the ref's course COUNT by
 * consecutive pairing of the non-drone strings — the layout's
 * deriveConsecutiveCourseGrouping convention (core/layout/strings.ts),
 * re-implemented here in degrade-don't-die posture (a count that does
 * not fit yields NO shimmer, never a throw — playback drops nothing
 * over a suspicious ref).
 *
 * DRONE STRINGS (banjo): the drone is a quiet, dark accent — the
 * profile's drone variant scales its gain down and darkens its
 * excitation; the timeline folds the gain scale into the event gain
 * (the rendered buffers are peak-normalized, so level lives in the
 * gain, not the DSP).
 *
 * THE FIDDLE / KS LIMITATION (recorded, 06 §P5.13): Karplus-Strong is
 * a PLUCKED-string model — a noise burst into a damped delay line.
 * A bowed string is driven CONTINUOUSLY (bow pressure + slip), which
 * KS cannot represent. The fiddle profile therefore approximates the
 * character a pluck CAN carry: the longest decay (sustain), the
 * darkest excitation (no pluck sparkle), and a slow attack ramp (the
 * bowed swell). It is an approximation, not a bow — the owner's ear
 * is the pin, and a true bowed voice is a different synth, not a
 * profile tweak.
 */

import type { PlaybackVoiceParams } from './types';

/** A banjo drone-string variant: quieter + darker than the long
 *  strings (FR-8.2.2's drone is an accent, not a voice). */
export interface DroneVariant {
  /** Multiplier on the drone note's playback gain (0..1]. */
  readonly gainScale: number;
  /** Added to the resolved burst smoothing (darker excitation). */
  readonly smoothAdjust: number;
  /** Added to the resolved loop damping (typically negative — the
   *  thin high drone string also falls off the gauge curve faster). */
  readonly dampingAdjust: number;
}

/** One instrument's sound character — the P5.13 profile table entry.
 *  All fields are PLAIN NUMBERS on purpose: the table is data, the
 *  resolution is pure, and the tests pin the numbers directly. */
export interface InstrumentSynthProfile {
  readonly id: string;
  /** Human label (report/diagnostics only — never rendered). */
  readonly label: string;
  /** Base per-loop damping (decay length); the gauge falloff shifts
   *  it per octave before clamping to [LOOP_DAMPING_MIN, MAX]. */
  readonly loopDamping: number;
  /** Base burst smoothing (0 = white/bright .. higher = darker). */
  readonly burstSmooth: number;
  /** Body/head resonance peak center (Hz; < Nyquist at render). */
  readonly bodyResonanceHz: number;
  /** Body resonance amount (0..1 → pole radius; see synth.ts). */
  readonly bodyResonance: number;
  /** Attack ramp (s); 0 = instant pluck transient. */
  readonly attackSec: number;
  /** Paired-course shimmer: cents on the UPPER string of each course
   *  (absent = no shimmer — guitar/bass/ukulele/fiddle/banjo). */
  readonly courseDetuneCents?: number;
  /** Paired-course shimmer: extra attack seconds on the upper string
   *  (the two strings never strike at the same instant). */
  readonly courseAttackOffsetSec?: number;
  /** Drone variant (banjo only). */
  readonly drone?: DroneVariant;
  /** The pitch the gauge falloff measures from (mid-range of the
   *  instrument — judgment, documented per profile). */
  readonly gaugeReferenceMidi: number;
  /** Damping delta per octave ABOVE the reference (negative: higher
   *  notes ring shorter — thin strings, and KS decay already scales
   *  ~1/f; this is the instrument-specific tilt on top). */
  readonly decayPerOctave: number;
  /** Brightness delta per octave above the reference (positive:
   *  higher strings are brighter — the smoothing DROPS per octave). */
  readonly brightnessPerOctave: number;
}

/** Resolution clamps — the profile table may propose anything; the
 *  resolved voice parameters stay inside these rails (and inside
 *  synth.ts's validation bounds, cross-pinned in the test). */
export const LOOP_DAMPING_MIN = 0.97;
export const LOOP_DAMPING_MAX = 0.9995;
export const BURST_SMOOTH_MAX = 0.95;
/** Clamped AT RESOLUTION, SYMMETRICALLY (P5.13 review round 2 — the
 *  old one-sided Math.min let a forged NEGATIVE detune through, and
 *  the offset had no resolution bound at all: a forged offset ≥ the
 *  ring window detonated the scheduler's render validation). Detune
 *  clamps to [−MAX, +MAX] and the attack offset to [0, MAX] in
 *  resolveNoteVoice — the header's "stay inside these rails" promise
 *  is enforced in both directions, not just proposed; cross-pinned
 *  against synth.ts's ±VOICE_DETUNE_CENTS_MAX in the test. */
export const COURSE_DETUNE_CENTS_MAX = 50;
export const COURSE_ATTACK_OFFSET_SEC_MAX = 0.02;

/** The fallback profile: unknown / CUSTOM instrument ids (P5.15 lets
 *  users mint instruments the table has never seen) land here — a
 *  warm, neutral pluck close to the classic anchor. Judgment: a
 *  custom instrument's tuning is known but its CHARACTER is not;
 *  the classic KS sound is the app's signature and the honest
 *  default. */
export const GENERIC_PROFILE: InstrumentSynthProfile = {
  id: 'generic',
  label: 'Generic plucked (fallback)',
  loopDamping: 0.9932,
  burstSmooth: 0.15,
  bodyResonanceHz: 120,
  bodyResonance: 0.25,
  attackSec: 0.003,
  gaugeReferenceMidi: 57,
  decayPerOctave: -0.0003,
  brightnessPerOctave: 0.07,
};

/** The profile table, keyed by registry instrument id. Values are
 *  judgment calls with the reasoning inline (the lane report carries
 *  the full A/B table + the audible-difference notes — and
 *  `npm run ab:render` REGENERATES the artifact from these exact
 *  sources: tools/playback/render-ab.mjs). */
const PROFILES: Readonly<Record<string, InstrumentSynthProfile>> = {
  guitar: {
    id: 'guitar',
    label: 'Guitar (warm)',
    // The classic anchor itself — the app's signature pluck — with a
    // slightly rounded excitation (0.25 vs white) and a modest low
    // body peak: "warm" reads as a touch darker than bare KS, not a
    // different instrument.
    loopDamping: 0.9932,
    burstSmooth: 0.25,
    bodyResonanceHz: 110,
    bodyResonance: 0.35,
    attackSec: 0.003,
    gaugeReferenceMidi: 55, // G3 — mid fingerboard
    decayPerOctave: -0.0003,
    brightnessPerOctave: 0.08,
  },
  bass: {
    id: 'bass',
    label: 'Bass (round, long)',
    // Rounder + longer + lower harmonics (the task line): the LONGEST
    // ring of the plucked set minus the fiddle, a DARK excitation
    // (0.65 — the rounder half), and a strong body peak sitting
    // inside the playing range (E1..G2 ≈ 41..98 Hz; 85 Hz lands on
    // the low strings' fundamentals where a real bass body works).
    loopDamping: 0.9965,
    burstSmooth: 0.65,
    bodyResonanceHz: 85,
    bodyResonance: 0.5,
    attackSec: 0.004,
    gaugeReferenceMidi: 33, // A1 — mid bass range
    // Thick strings everywhere: the least per-octave tilt of the set
    // (the gauge difference between a B and a G string is smaller
    // relative to the whole neck than guitar's).
    decayPerOctave: -0.00015,
    brightnessPerOctave: 0.04,
  },
  ukulele: {
    id: 'ukulele',
    label: 'Ukulele (bright, short)',
    // Brighter + shorter (the task line): near-white excitation
    // (0.08 — nylon still carries sparkle), a SHORT ring (the small
    // body + light strings dry out fast), light body peak.
    loopDamping: 0.9908,
    burstSmooth: 0.08,
    bodyResonanceHz: 220,
    bodyResonance: 0.3,
    attackSec: 0.002,
    gaugeReferenceMidi: 64, // E4 — mid reentrant range (gCEA)
    decayPerOctave: -0.0004,
    brightnessPerOctave: 0.1,
  },
  mandolin: {
    id: 'mandolin',
    label: 'Mandolin (paired-course shimmer)',
    // The shimmer is the instrument: courses detuned a few cents
    // + attack-offset so the pair beats (7 cents ≈ the manual
    // players' tune-the-course-apart habit — audible shimmer, still
    // one pitch to the ear). Bright excitation, medium-short ring.
    // No drone (the mandolin has none).
    loopDamping: 0.9925,
    burstSmooth: 0.1,
    bodyResonanceHz: 280,
    bodyResonance: 0.35,
    attackSec: 0.002,
    courseDetuneCents: 7,
    courseAttackOffsetSec: 0.004,
    gaugeReferenceMidi: 69, // A4 — mid course
    decayPerOctave: -0.00035,
    brightnessPerOctave: 0.09,
  },
  banjo: {
    id: 'banjo',
    label: 'Banjo (metallic, bright, short)',
    // Metallic/bright + short decay (the task line): the SHORTEST
    // ring of the set, WHITE excitation (maximum sparkle), and a
    // strong high body peak (420 Hz — the head/resonator coloration
    // that reads metallic). The banjo's courses are a display/entry
    // convention (FR-8.2.1), NOT a playing shimmer — the metallic
    // character comes from brightness + resonance, so NO course
    // detune (recorded design decision; the 5th-string drone below
    // is the banjo's real signature).
    loopDamping: 0.9902,
    burstSmooth: 0,
    bodyResonanceHz: 420,
    bodyResonance: 0.45,
    attackSec: 0.0015,
    drone: {
      // Quieter + darker (the task line): half gain, +0.30 smoothing,
      // and a touch shorter — the drone accents, it does not lead.
      gainScale: 0.5,
      smoothAdjust: 0.3,
      dampingAdjust: -0.0004,
    },
    gaugeReferenceMidi: 59, // B3 — mid long-string range
    decayPerOctave: -0.00045,
    brightnessPerOctave: 0.12,
  },
  fiddle: {
    id: 'fiddle',
    label: 'Fiddle (sustained KS approximation)',
    // LIMITATION (06 §P5.13, recorded): KS is a PLUCKED model — a
    // bowed string is driven continuously and KS cannot represent
    // that. This profile is the closest HONEST approximation a pluck
    // can carry: the LONGEST decay (sustain), the darkest excitation
    // of the plucked set except bass (no pluck sparkle — a bow never
    // strikes), and a 45 ms attack ramp (the bowed swell instead of
    // a transient). It is NOT a bow: no bow-pressure noise, no
    // continuous excitation. A true bowed voice is a different synth,
    // not a profile tweak.
    loopDamping: 0.9978,
    burstSmooth: 0.55,
    bodyResonanceHz: 450, // the violin body mode region
    bodyResonance: 0.25,
    attackSec: 0.045,
    gaugeReferenceMidi: 67, // G4 — mid of the GDAE neck
    decayPerOctave: -0.0002, // sustain across the whole neck
    brightnessPerOctave: 0.05,
  },
  dobro: {
    id: 'dobro',
    label: 'Dobro (metallic resonator)',
    // The resonator character (roster lane, owner decision): BRIGHT /
    // METALLIC excitation (0.05 — near-white; the banjo keeps the
    // white-noise crown at 0) and a SHORT-ish ring (between the
    // banjo's 0.9902 and the ukulele's 0.9908 — the metal cone dries
    // fast, though the tone bar's sustain runs longer than the numbers
    // suggest: KS is a pluck model, recorded limitation in the same
    // spirit as the fiddle's). The coloration is the CONE: a higher
    // body peak than the banjo's head (480 vs 420 Hz — the aluminum/
    // brass resonator reads brighter than a banjo head), same strong
    // amount. Six SINGLE strings: no course shimmer, no drone — the
    // character rides brightness + resonance alone (the banjo
    // posture). Gauge reference D3 (50) — the middle of the D-centric
    // open tunings (D2..D4).
    loopDamping: 0.9905,
    burstSmooth: 0.05,
    bodyResonanceHz: 480,
    bodyResonance: 0.45,
    attackSec: 0.002,
    gaugeReferenceMidi: 50,
    decayPerOctave: -0.0004,
    brightnessPerOctave: 0.1,
  },
};

/** All profile ids in TABLE order (the test's parameter-sweep set +
 *  the A/B artifact's iteration order). DERIVED from the table
 *  itself (P5.13 review round): every key here is a string literal,
 *  so Object.keys is insertion-ordered BY SPEC — a hand-maintained
 *  list drifts silently when the table grows (the new profile
 *  missing from the sweep set / the A/B artifact with nothing to
 *  redden); the derived list cannot. */
export const PROFILE_IDS: readonly string[] = Object.keys(PROFILES);

/** Look up a profile by instrument id; unknown / custom ids (P5.15)
 *  land on {@link GENERIC_PROFILE} — playback never dies over an
 *  instrument the table has never seen.
 *
 *  OWN-PROPERTY ONLY (P5.13 review round): a plain
 *  `PROFILES[id] ?? GENERIC_PROFILE` lookup walks the PROTOTYPE
 *  CHAIN — id '__proto__' resolves to Object.prototype (truthy, so
 *  the ?? never fires), 'constructor' / 'toString' resolve to
 *  inherited functions, and the garbage flows into resolveNoteVoice
 *  as NaN arithmetic (uncaught in the scheduler timer). Object.hasOwn
 *  keeps the lookup to the table's OWN keys. JUDGMENT: a Map would
 *  close the same hole, but the table is data-and-documentation
 *  (every judgment call lives inline beside its numbers) — the plain
 *  object keeps that, and the lookup stays honest. */
export function profileForInstrumentId(
  instrumentId: string,
): InstrumentSynthProfile {
  return Object.hasOwn(PROFILES, instrumentId)
    ? PROFILES[instrumentId]
    : GENERIC_PROFILE;
}

/** The upper-string index of every course, derived from the ref's
 *  COURSE COUNT by consecutive pairing of the non-drone strings —
 *  the layout's deriveConsecutiveCourseGrouping convention
 *  (core/layout/strings.ts; the registry presets all store
 *  consecutive pairs, pinned). Playback posture: a count that does
 *  not fit yields null (no shimmer), never a throw — a suspicious
 *  ref degrades the sound, it never kills the song.
 *
 * @param stringCount the tuning's string count.
 * @param courses the ref's course count; undefined = no courses.
 * @param droneString the ref's drone index (excluded from pairing).
 */
export function upperCourseStringIndices(
  stringCount: number,
  courses: number | undefined,
  droneString: number | undefined,
): ReadonlySet<number> | null {
  if (courses === undefined || !Number.isInteger(courses) || courses < 1) {
    return null;
  }
  const members: number[] = [];
  for (let index = 0; index < stringCount; index += 1) {
    if (index !== droneString) {
      members.push(index);
    }
  }
  if (members.length !== courses * 2) {
    return null;
  }
  const upper = new Set<number>();
  for (let course = 0; course < courses; course += 1) {
    upper.add(members[course * 2 + 1]);
  }
  return upper;
}

/** The per-note context {@link resolveNoteVoice} needs — everything
 *  the timeline already knows when it resolves the pitch. */
export interface NoteVoiceContext {
  /** The SOUNDING pitch (open + capo + fret) — the gauge falloff
   *  measures from here (a capo'd note sounds thinner than its open
   *  string, judgment recorded on the module). */
  readonly midi: number;
  /** The note sits on the upper string of a course pair. */
  readonly isUpperCourseString: boolean;
  /** The note sits on the instrument's drone string. */
  readonly isDrone: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** True when ANY numeric field resolveNoteVoice does arithmetic on
 *  is not a finite number (hand-forged documents bypass validation:
 *  NaN / Infinity / a missing field / a string where a number
 *  belongs / a null drone all qualify). */
function profileIsPoisoned(profile: InstrumentSynthProfile): boolean {
  const arithmeticFields = [
    profile.loopDamping,
    profile.burstSmooth,
    profile.bodyResonanceHz,
    profile.bodyResonance,
    profile.attackSec,
    profile.gaugeReferenceMidi,
    profile.decayPerOctave,
    profile.brightnessPerOctave,
  ];
  if (!arithmeticFields.every((value) => Number.isFinite(value))) {
    return true;
  }
  if (profile.drone !== undefined) {
    const drone = profile.drone;
    if (
      typeof drone !== 'object' ||
      drone === null ||
      !Number.isFinite(drone.gainScale) ||
      !Number.isFinite(drone.smoothAdjust) ||
      !Number.isFinite(drone.dampingAdjust)
    ) {
      return true;
    }
  }
  if (
    profile.courseDetuneCents !== undefined &&
    !Number.isFinite(profile.courseDetuneCents)
  ) {
    return true;
  }
  // Absent = fine (most profiles carry no course fields); present
  // but non-finite = poison.
  return (
    profile.courseAttackOffsetSec !== undefined &&
    !Number.isFinite(profile.courseAttackOffsetSec)
  );
}

/** Poison degrades to the GENERIC profile BEFORE the arithmetic
 *  (P5.13 review round): resolveNoteVoice is pure arithmetic over the
 *  profile's numbers — a poisoned profile would emit NaN voice
 *  parameters that detonate downstream (the scheduler's render).
 *  Degrade-don't-die posture (P4 review #4): ANY non-finite field the
 *  resolution touches replaces the WHOLE profile with
 *  {@link GENERIC_PROFILE} — the voice resolves to the generic
 *  parameters (profileId included), never to NaN. */
function profileForResolution(
  profile: InstrumentSynthProfile,
): InstrumentSynthProfile {
  if (profile === null || profile === undefined || profileIsPoisoned(profile)) {
    return GENERIC_PROFILE;
  }
  return profile;
}

/**
 * Resolve one note's voice parameters: profile base + per-string
 * gauge falloff (by SOUNDING midi) + paired-course shimmer + drone
 * variant, clamped into the rails. Pure — the same inputs always
 * yield the same numbers (the engine's cache rests on this). A
 * POISONED profile degrades to {@link GENERIC_PROFILE} wholesale
 * (see {@link profileForResolution}) — the arithmetic never sees a
 * non-finite field.
 *
 * @throws RangeError when the midi is not an integer 0..127 (the
 *  timeline drops such notes BEFORE calling — its drop condition
 *  carries !Number.isInteger(midi) — but this guard is the module's
 *  own contract, same posture as midiToFrequency).
 */
export function resolveNoteVoice(
  profile: InstrumentSynthProfile,
  context: NoteVoiceContext,
): PlaybackVoiceParams {
  const { midi } = context;
  if (!Number.isInteger(midi) || midi < 0 || midi > 127) {
    throw new RangeError(
      `resolveNoteVoice: ${midi} is not an integer MIDI note in 0..127`,
    );
  }

  const resolved = profileForResolution(profile);
  const octaves = (midi - resolved.gaugeReferenceMidi) / 12;
  let loopDamping = resolved.loopDamping + octaves * resolved.decayPerOctave;
  // Brighter with pitch = LESS burst smoothing per octave.
  let burstSmooth =
    resolved.burstSmooth - octaves * resolved.brightnessPerOctave;

  if (context.isDrone && resolved.drone !== undefined) {
    loopDamping += resolved.drone.dampingAdjust;
    burstSmooth += resolved.drone.smoothAdjust;
  }

  // CLAMPED AT RESOLUTION, SYMMETRICALLY (P5.13 review round 2): the
  // module header promises the resolved parameters stay inside the
  // rails — a forged profile proposing past ANY rail resolves TO the
  // rail, in BOTH directions. The old one-sided Math.min was the
  // half-truth: it capped a forged +500 cents but waved a forged
  // −500 straight through (a half-tone-flat course string is not
  // shimmer, and past the renderer's ±1200 bound it detonates the
  // scheduler's render validation), and the attack offset had NO
  // resolution bound at all — a forged offset ≥ the ring window
  // reached validateVoiceParams inside the scheduler timer, the exact
  // posture the poison guard exists to prevent. The offset's lower
  // rail is 0: it is EXTRA seconds on the upper string, never
  // negative. Legitimate table values (≤ 50 cents, ≤ 20 ms) pass
  // through untouched.
  const attackOffsetSec = context.isUpperCourseString
    ? clamp(
        resolved.courseAttackOffsetSec ?? 0,
        0,
        COURSE_ATTACK_OFFSET_SEC_MAX,
      )
    : 0;
  const attackSec = resolved.attackSec + attackOffsetSec;
  const frequencyDetuneCents = context.isUpperCourseString
    ? clamp(
        resolved.courseDetuneCents ?? 0,
        -COURSE_DETUNE_CENTS_MAX,
        COURSE_DETUNE_CENTS_MAX,
      )
    : 0;

  return {
    profileId: resolved.id,
    loopDamping: clamp(loopDamping, LOOP_DAMPING_MIN, LOOP_DAMPING_MAX),
    burstSmooth: clamp(burstSmooth, 0, BURST_SMOOTH_MAX),
    attackSec,
    bodyResonanceHz: resolved.bodyResonanceHz,
    bodyResonance: resolved.bodyResonance,
    frequencyDetuneCents,
  };
}

/**
 * The drone gain folded into a drone note's event gain — read
 * through the SAME poison-checked resolution as the voice
 * (P5.13 review round 2 — the trust-asymmetry fix): the timeline
 * used to read profile.drone.gainScale RAW while
 * {@link resolveNoteVoice} degraded a poisoned profile wholesale.
 * A future document-derived profile path would have degraded the
 * voice but NaN'd the gain (NaN × the event gain rides straight
 * into the engine). The resolution's guarantee covers this field
 * too: a poisoned profile degrades to the GENERIC profile — which
 * carries no drone variant — and the fold falls back to 1
 * (finite).
 *
 * @param profile the track's resolved profile (any posture —
 *  poisoned profiles degrade wholesale, exactly as the voice does).
 * @param isDrone whether the note sits on the instrument's drone
 *  string (false = 1, always — the fold is a drone-only fact).
 * @returns the finite gain multiplier (1 = no scaling).
 */
export function resolveDroneGainScale(
  profile: InstrumentSynthProfile,
  isDrone: boolean,
): number {
  if (!isDrone) {
    return 1;
  }
  const resolved = profileForResolution(profile);
  const drone = resolved.drone;
  // profileForResolution's poison check already guarantees a finite
  // gainScale; the finite guard is the boundary check that keeps the
  // contract local (a future resolution path cannot silently reopen
  // the NaN hole).
  return drone !== undefined && Number.isFinite(drone.gainScale)
    ? drone.gainScale
    : 1;
}
