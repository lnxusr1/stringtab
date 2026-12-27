/**
 * Instrument profile pins (P5.13; 06 §P5.13).
 *
 * Three layers, all pure:
 *  1. SELECTION — the registry id maps to the intended character
 *     (guitar warm, bass round + long, ukulele bright + short, ...);
 *     unknown / custom ids land on the generic fallback.
 *  2. BOUNDS — every profile's numbers sit inside the rails the
 *     resolution clamps to AND inside synth.ts's render validation
 *     (the cross-module consistency pin: a profile that drifts past
 *     a renderer bound fails here, not in a browser).
 *  3. RESOLUTION — the gauge falloff orders low strings against high,
 *     the paired-course shimmer lands on UPPER course strings only,
 *     the drone variant darkens, and the midi contract holds.
 */

import { describe, expect, it } from 'vitest';
import {
  BURST_SMOOTH_MAX,
  COURSE_ATTACK_OFFSET_SEC_MAX,
  COURSE_DETUNE_CENTS_MAX,
  GENERIC_PROFILE,
  LOOP_DAMPING_MAX,
  LOOP_DAMPING_MIN,
  PROFILE_IDS,
  profileForInstrumentId,
  resolveDroneGainScale,
  resolveNoteVoice,
  upperCourseStringIndices,
  type DroneVariant,
  type InstrumentSynthProfile,
  type NoteVoiceContext,
} from './instrumentProfiles';
import {
  renderPluckedString,
  VOICE_BODY_RESONANCE_MAX,
  VOICE_BURST_SMOOTH_MAX,
  VOICE_DETUNE_CENTS_MAX,
} from './synth';
import { MIN_RING_SEC } from './timeline';

/** Every profile in the table (the selection pins sweep these). */
const ALL_PROFILES: readonly InstrumentSynthProfile[] = PROFILE_IDS.map(
  profileForInstrumentId,
);

describe('profileForInstrumentId — selection per registry id', () => {
  it('maps every built-in instrument id onto its profile', () => {
    // GIVEN the seven built-in registry ids (P5.13/P5.14 set, the
    // roster lane's dobro swap included — still seven):
    const ids = [
      'guitar',
      'bass',
      'ukulele',
      'mandolin',
      'banjo',
      'fiddle',
      'dobro',
    ];

    // WHEN each is looked up,
    // THEN the profile id round-trips (the table is keyed by the
    // registry id — the timeline's lookup contract):
    for (const id of ids) {
      expect(profileForInstrumentId(id).id).toBe(id);
    }
  });

  it('lands unknown and custom ids on the GENERIC fallback', () => {
    // GIVEN ids the table has never seen (a P5.15 custom instrument,
    // a typo, the empty string):
    // WHEN looked up,
    // THEN every one resolves to the generic profile — playback
    // never dies over an unknown instrument:
    for (const id of ['my-custom-instrument', '', 'guitar2', 'GUITAR']) {
      expect(profileForInstrumentId(id)).toBe(GENERIC_PROFILE);
    }
  });

  it('lands the RETIRED 12-string id on the GENERIC fallback (the roster swap degrades saved songs, never kills them)', () => {
    // GIVEN the roster lane dropped the 12-string from the registry
    // (owner decision, 06 ledger): a saved song/track still carrying
    // the id must not die in playback — the table lookup degrades it
    // to the generic profile exactly like any unknown/custom id
    // (the track's CAPTURED tuning carries the rendering; this is
    // the sound half of the degradation):
    expect(profileForInstrumentId('twelve-string')).toBe(GENERIC_PROFILE);
  });

  it('lands PROTOTYPE-CHAIN ids on the GENERIC fallback (own-property lookup)', () => {
    // GIVEN ids that are NOT table keys but resolve through
    // Object.prototype — '__proto__' is the killer (a plain
    // `PROFILES[id] ?? ...` lookup hands back Object.prototype:
    // truthy, so the ?? never fires, and the garbage flows into
    // resolveNoteVoice as NaN arithmetic detonating in the scheduler
    // timer); 'constructor' / 'toString' hand back inherited
    // functions on the same walk:
    // WHEN looked up,
    // THEN every one is the generic profile (Object.hasOwn keeps the
    // lookup to the table's OWN keys — P5.13 review round):
    for (const id of [
      '__proto__',
      'constructor',
      'toString',
      'valueOf',
      'hasOwnProperty',
    ]) {
      expect(profileForInstrumentId(id)).toBe(GENERIC_PROFILE);
    }
  });

  it('guitar is the WARM anchor: classic decay, rounded excitation', () => {
    // GIVEN the guitar profile:
    const guitar = profileForInstrumentId('guitar');

    // THEN its decay is the classic KS anchor (the app's signature
    // pluck — warmth reads as a touch darker than bare KS, not a
    // different instrument) and its excitation is rounded off white:
    expect(guitar.loopDamping).toBeCloseTo(0.9932, 10);
    expect(guitar.burstSmooth).toBeGreaterThan(0);
    expect(guitar.burstSmooth).toBeLessThan(0.5);
  });

  it('bass is ROUNDER and LONGER than guitar (lower harmonics)', () => {
    // GIVEN the bass profile against guitar:
    const bass = profileForInstrumentId('bass');
    const guitar = profileForInstrumentId('guitar');

    // THEN bass rings longer (higher damping) and its excitation is
    // darker (more burst smoothing — the "rounder + lower harmonics"
    // half of the task line):
    expect(bass.loopDamping).toBeGreaterThan(guitar.loopDamping);
    expect(bass.burstSmooth).toBeGreaterThan(guitar.burstSmooth);
  });

  it('ukulele is BRIGHTER and SHORTER than guitar', () => {
    // GIVEN the ukulele profile against guitar:
    const uke = profileForInstrumentId('ukulele');
    const guitar = profileForInstrumentId('guitar');

    // THEN uke rings shorter (lower damping — the small dry body)
    // and its excitation is brighter (less smoothing):
    expect(uke.loopDamping).toBeLessThan(guitar.loopDamping);
    expect(uke.burstSmooth).toBeLessThan(guitar.burstSmooth);
  });

  it('banjo is METALLIC: brightest excitation, shortest ring, drone variant', () => {
    // GIVEN the banjo profile:
    const banjo = profileForInstrumentId('banjo');

    // THEN its excitation is white (maximum sparkle — the metallic
    // half), its ring is the shortest of the set (the fast dry
    // decay), and it carries the drone variant (the banjo's real
    // signature — the courses do NOT shimmer, recorded decision):
    expect(banjo.burstSmooth).toBe(0);
    expect(banjo.loopDamping).toBeLessThan(
      profileForInstrumentId('ukulele').loopDamping,
    );
    expect(banjo.drone).toBeDefined();
    expect(banjo.courseDetuneCents).toBeUndefined();
  });

  it("mandolin carries the paired-course SHIMMER (the table's only shimmer profile since the roster swap)", () => {
    // GIVEN the mandolin profile — the 12-string carried the same
    // shimmer until the roster lane dropped it (owner decision, 06
    // ledger; the mechanism stays, the second rider is gone):
    const mandolin = profileForInstrumentId('mandolin');

    // THEN it detunes the upper course string a few cents and
    // offsets its attack (the two strings of a course are separate
    // strings — they must not sum flat):
    expect(mandolin.courseDetuneCents).toBeGreaterThan(0);
    expect(mandolin.courseDetuneCents).toBeLessThanOrEqual(
      COURSE_DETUNE_CENTS_MAX,
    );
    expect(mandolin.courseAttackOffsetSec).toBeGreaterThan(0);
    expect(mandolin.courseAttackOffsetSec).toBeLessThanOrEqual(
      COURSE_ATTACK_OFFSET_SEC_MAX,
    );
  });

  it('dobro is METALLIC and SHORT-ish — no shimmer, no drone (six single strings)', () => {
    // GIVEN the dobro profile (the roster lane's resonator character):
    const dobro = profileForInstrumentId('dobro');

    // THEN the excitation is bright/metallic (near-white — the
    // banjo keeps the white-noise crown at 0), the ring is short-ish
    // (clearly shorter than the guitar's), and the six SINGLE strings
    // carry no course shimmer and no drone variant (the character
    // rides brightness + body resonance alone — the banjo posture):
    expect(dobro.burstSmooth).toBeGreaterThan(0);
    expect(dobro.burstSmooth).toBeLessThan(0.25);
    expect(dobro.loopDamping).toBeLessThan(
      profileForInstrumentId('guitar').loopDamping,
    );
    expect(dobro.courseDetuneCents).toBeUndefined();
    expect(dobro.courseAttackOffsetSec).toBeUndefined();
    expect(dobro.drone).toBeUndefined();
  });

  it('fiddle is the SUSTAINED, least-plucky profile (the KS approximation)', () => {
    // GIVEN the fiddle profile:
    const fiddle = profileForInstrumentId('fiddle');

    // THEN it has the LONGEST decay of the set (sustain), a slow
    // attack ramp (the bowed swell — the LIMITATION note: KS is a
    // pluck; this approximates, it does not bow), and a dark
    // excitation (no pluck sparkle):
    for (const profile of ALL_PROFILES) {
      expect(fiddle.loopDamping).toBeGreaterThanOrEqual(profile.loopDamping);
    }
    expect(fiddle.attackSec).toBeGreaterThan(0.02);
    for (const profile of ALL_PROFILES) {
      if (profile.id === 'bass') {
        continue; // bass is darker on purpose (rounder)
      }
      expect(fiddle.burstSmooth).toBeGreaterThanOrEqual(profile.burstSmooth);
    }
  });
});

describe('profile table — parameter sanity bounds', () => {
  it('keeps every damping inside the resolution rails and (0, 1)', () => {
    // GIVEN every profile (+ the generic fallback):
    // WHEN its damping is checked,
    // THEN it sits inside the clamp rails (which sit strictly inside
    // the renderer's (0, 1) validity bound — a profile can never
    // resolve to a dead or non-decaying string):
    for (const profile of [...ALL_PROFILES, GENERIC_PROFILE]) {
      expect(profile.loopDamping).toBeGreaterThan(LOOP_DAMPING_MIN);
      expect(profile.loopDamping).toBeLessThan(LOOP_DAMPING_MAX);
      expect(profile.loopDamping).toBeGreaterThan(0);
      expect(profile.loopDamping).toBeLessThan(1);
    }
  });

  it('keeps every excitation tilt and attack inside the renderer rails', () => {
    // GIVEN every profile:
    // WHEN burst smoothing and attack are checked,
    // THEN burst sits inside [0, synth's validated max] and the
    // attack is far below the ring floor (a note can always outlast
    // its own attack — MIN_RING_SEC is the timeline's floor):
    for (const profile of [...ALL_PROFILES, GENERIC_PROFILE]) {
      expect(profile.burstSmooth).toBeGreaterThanOrEqual(0);
      expect(profile.burstSmooth).toBeLessThanOrEqual(
        Math.min(BURST_SMOOTH_MAX, VOICE_BURST_SMOOTH_MAX),
      );
      expect(profile.attackSec).toBeGreaterThanOrEqual(0);
      expect(profile.attackSec).toBeLessThan(MIN_RING_SEC / 2);
      // The attack + the WORST-LEGITIMATE course offset still cannot
      // outlast the ring floor (the resolution clamps a forged offset
      // to COURSE_ATTACK_OFFSET_SEC_MAX — the forged case is pinned in
      // the resolution pins below):
      expect(
        profile.attackSec + (profile.courseAttackOffsetSec ?? 0),
      ).toBeLessThan(MIN_RING_SEC);
    }
  });

  it('keeps body resonance gentle: valid frequency, bounded amount', () => {
    // GIVEN every profile:
    // WHEN the body resonance is checked,
    // THEN the center sits in the audible-low region (a real body
    // resonance never lives near Nyquist) and the amount is inside
    // the renderer's [0, 1] bound:
    for (const profile of [...ALL_PROFILES, GENERIC_PROFILE]) {
      expect(profile.bodyResonanceHz).toBeGreaterThan(0);
      expect(profile.bodyResonanceHz).toBeLessThan(2000);
      expect(profile.bodyResonance).toBeGreaterThanOrEqual(0);
      expect(profile.bodyResonance).toBeLessThanOrEqual(
        VOICE_BODY_RESONANCE_MAX,
      );
    }
  });

  it('keeps the gauge-falloff rates sane (sign + magnitude)', () => {
    // GIVEN every profile:
    // WHEN the falloff rates are checked,
    // THEN decay-per-octave is NEGATIVE (higher notes ring shorter —
    // thin strings) and brightness-per-octave POSITIVE (higher
    // strings are brighter), both small enough that a full-neck walk
    // (±5 octaves) stays inside the clamp rails:
    for (const profile of [...ALL_PROFILES, GENERIC_PROFILE]) {
      expect(profile.decayPerOctave).toBeLessThan(0);
      expect(profile.brightnessPerOctave).toBeGreaterThan(0);
      expect(Math.abs(profile.decayPerOctave) * 5).toBeLessThan(
        LOOP_DAMPING_MAX - LOOP_DAMPING_MIN,
      );
      expect(profile.brightnessPerOctave * 5).toBeLessThan(BURST_SMOOTH_MAX);
      expect(profile.gaugeReferenceMidi).toBeGreaterThanOrEqual(0);
      expect(profile.gaugeReferenceMidi).toBeLessThanOrEqual(127);
    }
  });

  it('keeps the resolution rails cross-pinned against the synth validation bounds', () => {
    // GIVEN the profile module's resolution rails and synth.ts's
    // render-validation constants — the claim "cross-pinned against
    // synth validation" must be TRUE (mutating either side reddens a
    // pin, P5.13 review round):
    // THEN the profile rails sit inside the renderer's bounds: burst
    // under the validated max, the damping rails strictly inside the
    // renderer's (0, 1) validity bound (loopDamping <= 0 || >= 1
    // throws), and the course detune inside the renderer's ±1 octave:
    expect(BURST_SMOOTH_MAX).toBeLessThanOrEqual(VOICE_BURST_SMOOTH_MAX);
    expect(LOOP_DAMPING_MIN).toBeGreaterThan(0);
    expect(LOOP_DAMPING_MAX).toBeLessThan(1);
    expect(COURSE_DETUNE_CENTS_MAX).toBeLessThanOrEqual(VOICE_DETUNE_CENTS_MAX);
  });

  it('keeps the drone variant a quiet accent (0 < gain ≤ 1)', () => {
    // GIVEN every profile with a drone variant:
    // WHEN the variant is checked,
    // THEN the gain scale quiets the drone without silencing it and
    // the darkness adjustment stays inside the burst rail:
    for (const profile of ALL_PROFILES) {
      if (profile.drone === undefined) {
        continue;
      }
      expect(profile.drone.gainScale).toBeGreaterThan(0);
      expect(profile.drone.gainScale).toBeLessThanOrEqual(1);
      expect(profile.drone.smoothAdjust).toBeGreaterThan(0);
      expect(profile.drone.smoothAdjust).toBeLessThanOrEqual(BURST_SMOOTH_MAX);
    }
  });
});

describe('PROFILE_IDS — derived from the table itself', () => {
  it('equals the table keys in insertion order (no hand-maintained drift)', () => {
    // GIVEN the table's keys (the seven built-ins, in the order the
    // table declares them — Object.keys on string keys is
    // insertion-ordered by spec):
    const tableKeys = [
      'guitar',
      'bass',
      'ukulele',
      'mandolin',
      'banjo',
      'fiddle',
      'dobro',
    ];

    // WHEN the derived list is compared,
    // THEN it equals the table keys exactly (the module derives it
    // from Object.keys(PROFILES) — adding a profile to the table
    // shows up HERE as a failing pin instead of drifting silently
    // out of the sweep set / the A/B artifact — P5.13 review round):
    expect(PROFILE_IDS).toEqual(tableKeys);
  });

  it('round-trips every derived id through the lookup', () => {
    // GIVEN each derived id:
    // WHEN it is looked up,
    // THEN its own profile comes back (the derivation yields real
    // table keys, not junk — every sweep-set entry resolves):
    for (const id of PROFILE_IDS) {
      expect(profileForInstrumentId(id).id).toBe(id);
    }
  });
});

describe('upperCourseStringIndices — the pairing convention', () => {
  it('pairs consecutive non-drone strings for the mandolin shape', () => {
    // GIVEN 8 strings with 4 courses and no drone (the mandolin):
    // WHEN the upper strings are derived,
    // THEN every odd index is a course upper (consecutive pairing —
    // the layout's deriveConsecutiveCourseGrouping convention):
    const upper = upperCourseStringIndices(8, 4, undefined);
    expect(upper).not.toBeNull();
    expect([...(upper as Set<number>)].sort()).toEqual([1, 3, 5, 7]);
  });

  it('excludes the banjo drone from the pairing', () => {
    // GIVEN 5 strings, 2 courses, drone at index 4 (banjo Open G):
    // WHEN the upper strings are derived,
    // THEN the drone is not paired and the long strings pair
    // consecutively:
    const upper = upperCourseStringIndices(5, 2, 4);
    expect(upper).not.toBeNull();
    expect([...(upper as Set<number>)].sort()).toEqual([1, 3]);
  });

  it('returns null for no courses or a count that does not fit', () => {
    // GIVEN non-course instruments and forged/mismatched counts:
    // WHEN derived,
    // THEN null comes out (no shimmer — playback degrades, never
    // throws over a suspicious ref):
    expect(upperCourseStringIndices(6, undefined, undefined)).toBeNull();
    expect(upperCourseStringIndices(6, 0, undefined)).toBeNull();
    expect(upperCourseStringIndices(6, 2, undefined)).toBeNull(); // 6 ≠ 4
    expect(upperCourseStringIndices(5, 3, undefined)).toBeNull();
    expect(upperCourseStringIndices(5, 2, 2.5)).toBeNull(); // forged count
  });
});

describe('resolveNoteVoice — per-string gauge falloff + variants', () => {
  const guitar = profileForInstrumentId('guitar');

  it('orders low strings LONGER and DARKER than high ones', () => {
    // GIVEN the same profile at two pitches (E2 open vs E4 open —
    // two octaves apart on the same neck):
    const low = resolveNoteVoice(guitar, {
      midi: 40,
      isUpperCourseString: false,
      isDrone: false,
    });
    const high = resolveNoteVoice(guitar, {
      midi: 64,
      isUpperCourseString: false,
      isDrone: false,
    });

    // THEN the low (thicker) note rings longer (higher damping) and
    // darker (more burst smoothing) — the gauge falloff's whole
    // point:
    expect(low.loopDamping).toBeGreaterThan(high.loopDamping);
    expect(low.burstSmooth).toBeGreaterThan(high.burstSmooth);
  });

  it('clamps the falloff at the MIDI extremes instead of drifting', () => {
    // GIVEN the extremes of the model's MIDI range:
    const lowest = resolveNoteVoice(guitar, {
      midi: 0,
      isUpperCourseString: false,
      isDrone: false,
    });
    const highest = resolveNoteVoice(guitar, {
      midi: 127,
      isUpperCourseString: false,
      isDrone: false,
    });

    // THEN both stay inside the rails (a forged document can never
    // resolve a dead string or a negative brightness):
    expect(lowest.loopDamping).toBeLessThanOrEqual(LOOP_DAMPING_MAX);
    expect(lowest.loopDamping).toBeGreaterThanOrEqual(LOOP_DAMPING_MIN);
    expect(highest.loopDamping).toBeGreaterThanOrEqual(LOOP_DAMPING_MIN);
    expect(lowest.burstSmooth).toBeGreaterThanOrEqual(0);
    expect(highest.burstSmooth).toBeGreaterThanOrEqual(0);
    expect(highest.burstSmooth).toBeLessThanOrEqual(BURST_SMOOTH_MAX);
  });

  it('applies the course shimmer to the UPPER string only', () => {
    // GIVEN the mandolin profile and a course pair at one pitch:
    const mandolin = profileForInstrumentId('mandolin');
    const lower = resolveNoteVoice(mandolin, {
      midi: 55,
      isUpperCourseString: false,
      isDrone: false,
    });
    const upper = resolveNoteVoice(mandolin, {
      midi: 55,
      isUpperCourseString: true,
      isDrone: false,
    });

    // THEN the upper string carries the detune + the attack offset
    // (the shimmer), the lower string stays clean:
    expect(upper.frequencyDetuneCents).toBe(
      mandolin.courseDetuneCents as number,
    );
    expect(lower.frequencyDetuneCents).toBe(0);
    expect(upper.attackSec).toBeCloseTo(
      mandolin.attackSec + (mandolin.courseAttackOffsetSec as number),
      10,
    );
    expect(lower.attackSec).toBe(mandolin.attackSec);
  });

  it('gives non-shimmer profiles no detune even on a course string', () => {
    // GIVEN the banjo profile (courses exist for display/entry, but
    // the metallic character is NOT a shimmer — recorded decision):
    const banjo = profileForInstrumentId('banjo');
    const upper = resolveNoteVoice(banjo, {
      midi: 55,
      isUpperCourseString: true,
      isDrone: false,
    });

    // THEN the upper course string gets no detune:
    expect(upper.frequencyDetuneCents).toBe(0);
  });

  it('darkens and shortens the drone variant', () => {
    // GIVEN the banjo profile at the drone's open pitch (g4 = 67):
    const banjo = profileForInstrumentId('banjo');
    const drone = resolveNoteVoice(banjo, {
      midi: 67,
      isUpperCourseString: false,
      isDrone: true,
    });
    const longString = resolveNoteVoice(banjo, {
      midi: 67,
      isUpperCourseString: false,
      isDrone: false,
    });

    // THEN the drone is darker (more smoothing) and rings a touch
    // shorter than the same pitch on a long string:
    expect(drone.burstSmooth).toBeGreaterThan(longString.burstSmooth);
    expect(drone.loopDamping).toBeLessThan(longString.loopDamping);
  });

  it('ignores the drone context on profiles without a drone variant', () => {
    // GIVEN the guitar profile with isDrone set (a forged ref naming
    // a drone the instrument does not have):
    const voice = resolveNoteVoice(guitar, {
      midi: 55,
      isUpperCourseString: false,
      isDrone: true,
    });
    const plain = resolveNoteVoice(guitar, {
      midi: 55,
      isUpperCourseString: false,
      isDrone: false,
    });

    // THEN nothing changes (the variant applies only where the
    // profile defines one):
    expect(voice).toEqual(plain);
  });

  it('degrades a POISONED profile to the generic parameters (no NaN)', () => {
    // GIVEN forged profiles whose fields are not finite numbers
    // (hand-forged documents bypass validation — a NaN damping, a
    // string where a number belongs, a missing field, a null drone,
    // a poisoned course detune all qualify):
    const poisoned: InstrumentSynthProfile[] = [
      { ...GENERIC_PROFILE, loopDamping: Number.NaN },
      {
        ...GENERIC_PROFILE,
        burstSmooth: 'bright' as unknown as number,
      },
      { ...GENERIC_PROFILE, attackSec: Number.POSITIVE_INFINITY },
      {} as InstrumentSynthProfile, // missing every field
      { ...GENERIC_PROFILE, courseDetuneCents: Number.NaN },
      {
        ...GENERIC_PROFILE,
        drone: {
          gainScale: 0.5,
          smoothAdjust: Number.NaN,
          dampingAdjust: 0,
        },
      },
      { ...GENERIC_PROFILE, drone: null as unknown as DroneVariant },
    ];
    const contexts: NoteVoiceContext[] = [
      { midi: 55, isUpperCourseString: true, isDrone: false },
      { midi: 67, isUpperCourseString: false, isDrone: true },
    ];

    // WHEN each poisoned profile is resolved in each context,
    // THEN the voice equals the GENERIC resolution exactly (the
    // whole profile is replaced — profileId included) and carries no
    // NaN anywhere (P5.13 review round — the scheduler never sees
    // NaN arithmetic):
    for (const profile of poisoned) {
      for (const context of contexts) {
        const voice = resolveNoteVoice(profile, context);
        expect(voice).toEqual(resolveNoteVoice(GENERIC_PROFILE, context));
        for (const value of Object.values(voice)) {
          if (typeof value === 'number') {
            expect(Number.isFinite(value)).toBe(true);
          }
        }
      }
    }
  });

  it('clamps a forged course detune AT RESOLUTION (the rail promise)', () => {
    // GIVEN a forged profile proposing MORE shimmer than the rail
    // allows (finite — the poison guard passes it through):
    const forged: InstrumentSynthProfile = {
      ...profileForInstrumentId('mandolin'),
      courseDetuneCents: 500,
    };

    // WHEN an upper course string resolves,
    const voice = resolveNoteVoice(forged, {
      midi: 55,
      isUpperCourseString: true,
      isDrone: false,
    });

    // THEN the detune lands ON the rail, not past it (the module
    // header's "the resolved voice parameters stay inside these
    // rails" is enforced at resolution, P5.13 review round — and a
    // LEGITIMATE table value passes through untouched: the shimmer
    // pin above already resolves the mandolin's 7 cents):
    expect(voice.frequencyDetuneCents).toBe(COURSE_DETUNE_CENTS_MAX);
  });

  it('clamps a forged NEGATIVE course detune to the rail (symmetric enforcement)', () => {
    // GIVEN a forged profile proposing shimmer PAST the rail in the
    // NEGATIVE direction — the old one-sided Math.min waved it
    // through (Math.min(−500, 50) = −500): a half-tone-flat course
    // string is not shimmer, and past the renderer's ±1200 bound it
    // detonates the scheduler's render validation (P5.13 review
    // round 2 — the ENFORCE pick over an honest "table-bound-only"
    // comment):
    const forged: InstrumentSynthProfile = {
      ...profileForInstrumentId('mandolin'),
      courseDetuneCents: -500,
    };

    // WHEN an upper course string resolves,
    const voice = resolveNoteVoice(forged, {
      midi: 55,
      isUpperCourseString: true,
      isDrone: false,
    });

    // THEN the detune lands ON the negative rail — the clamp is
    // symmetric, the module contract enforced in both directions:
    expect(voice.frequencyDetuneCents).toBe(-COURSE_DETUNE_CENTS_MAX);
  });

  it('clamps a forged course attack offset onto the rail (the scheduler cannot detonate)', () => {
    // GIVEN forged profiles proposing an attack offset past the rail
    // in EITHER direction — the old resolution had NO bound at all,
    // and a forged offset ≥ the ring window reached
    // validateVoiceParams inside the scheduler timer (the exact
    // posture the poison guard exists to prevent):
    const mandolin = profileForInstrumentId('mandolin');
    const context: NoteVoiceContext = {
      midi: 55,
      isUpperCourseString: true,
      isDrone: false,
    };
    const overRail = resolveNoteVoice(
      { ...mandolin, courseAttackOffsetSec: 0.5 },
      context,
    );
    const underRail = resolveNoteVoice(
      { ...mandolin, courseAttackOffsetSec: -0.5 },
      context,
    );

    // THEN the offset lands ON the rail in both directions (over:
    // base + MAX; under: base — the offset is EXTRA seconds on the
    // upper string, never negative), and the resolved voice RENDERS
    // without throwing at the ring floor (the detonation path:
    // renderPluckedString's validateVoiceParams runs inside the
    // scheduler timer):
    expect(overRail.attackSec).toBeCloseTo(
      mandolin.attackSec + COURSE_ATTACK_OFFSET_SEC_MAX,
      10,
    );
    expect(underRail.attackSec).toBe(mandolin.attackSec);
    expect(() =>
      renderPluckedString({
        frequencyHz: 440,
        sampleRate: 44100,
        durationSec: MIN_RING_SEC,
        voice: overRail,
      }),
    ).not.toThrow();
  });

  it('rejects out-of-model MIDI pitches loudly', () => {
    // GIVEN non-model pitches:
    // WHEN resolved,
    // THEN a RangeError comes out (the module's own contract — the
    // timeline validates before calling, this is the backstop):
    expect(() =>
      resolveNoteVoice(guitar, {
        midi: -1,
        isUpperCourseString: false,
        isDrone: false,
      }),
    ).toThrow(RangeError);
    expect(() =>
      resolveNoteVoice(guitar, {
        midi: 128,
        isUpperCourseString: false,
        isDrone: false,
      }),
    ).toThrow(RangeError);
    expect(() =>
      resolveNoteVoice(guitar, {
        midi: 55.5,
        isUpperCourseString: false,
        isDrone: false,
      }),
    ).toThrow(RangeError);
  });
});

describe('resolveDroneGainScale — the drone gain rides the poison-checked resolution', () => {
  it('folds the banjo drone variant gain onto drone notes only', () => {
    // GIVEN the banjo profile (the only drone variant in the table):
    const banjo = profileForInstrumentId('banjo');

    // THEN a drone note folds the profile's gain scale and every
    // non-drone note stays at 1 (the timeline's event-gain fold):
    expect(resolveDroneGainScale(banjo, true)).toBe(0.5);
    expect(resolveDroneGainScale(banjo, false)).toBe(1);
  });

  it('returns 1 for profiles without a drone variant', () => {
    // GIVEN the guitar profile with the drone context set (a forged
    // ref naming a drone the instrument does not have):
    const guitar = profileForInstrumentId('guitar');

    // THEN the gain stays 1 (the variant applies only where the
    // profile defines one — the same posture as the voice
    // resolution):
    expect(resolveDroneGainScale(guitar, true)).toBe(1);
  });

  it('degrades a poisoned drone gain to the finite generic fold (no NaN)', () => {
    // GIVEN forged profiles whose drone gain is not finite (the
    // timeline's old RAW field read would have NaN'd the event gain
    // while resolveNoteVoice degraded the voice wholesale — the
    // trust asymmetry P5.13 review round 2 closed):
    const poisoned: InstrumentSynthProfile[] = [
      {
        ...profileForInstrumentId('banjo'),
        drone: {
          gainScale: Number.NaN,
          smoothAdjust: 0.3,
          dampingAdjust: -0.0004,
        },
      },
      {
        ...profileForInstrumentId('banjo'),
        drone: null as unknown as DroneVariant,
      },
    ];

    // WHEN the drone gain resolves,
    for (const profile of poisoned) {
      // THEN it folds to the GENERIC profile's fold — 1, finite,
      // never NaN (the whole profile degrades, voice and gain
      // together; the engine never sees NaN arithmetic):
      const gain = resolveDroneGainScale(profile, true);
      expect(Number.isFinite(gain)).toBe(true);
      expect(gain).toBe(resolveDroneGainScale(GENERIC_PROFILE, true));
      expect(gain).toBe(1);
    }
  });
});
