#!/usr/bin/env node
/**
 * P5.13 A/B review artifact generator (P5.13 review round 2 — the
 * REGENERABLE method; "documented means regenerable").
 *
 * Renders each instrument's BEFORE (classic KS, no voice) and AFTER
 * (profiled voice) through the REAL synth module, measures the
 * fixture-faithful mandolin course pair and the banjo drone fold
 * through the real render path, writes 16-bit PCM WAVs, and prints
 * the parameter A/B table. Review artifact only — nothing here ships
 * in the app (no external assets; the engine stays WebAudio).
 *
 * Usage:
 *   npm run ab:render                  # writes /tmp/p513-ab
 *   npm run ab:render -- <outDir>      # writes <outDir> instead
 *
 * METHOD (why this script is committed, not a /tmp one-off):
 *  - it imports the SHIPPED sources, never a hand-copied port: the
 *    playback modules are TypeScript, so esbuild (the repo's existing
 *    bundler dependency — same tool tools/tef-export/build.mjs uses)
 *    bundles src/app/playback/{synth,engine,instrumentProfiles,
 *    timeline,testFixtures}.ts into a temp module at run time. The
 *    old /tmp artifact carried profiles.mjs / synth.mjs COPIES that
 *    could drift from the sources — a method that drifts is not
 *    regenerable, and a drift would silently re-measure old numbers.
 *  - the renders are deterministic (seeded PRNG, no Math.random), so
 *    one command reproduces the whole artifact bit-for-bit.
 *
 * CORRECTED MANDOLIN NUMBERS (P5.13 review round 2 — the sign-off's
 * finding, now regenerated fixture-faithfully): the course-pair
 * measurement rides the FIXTURE (mandolinTrack()'s low G course,
 * MIDI 55) through the REAL render path — the timeline's event gain
 * (0.82: default dynamics × master 1.0 × no boost/duck) over
 * renderPluckedString's peak-normalized buffers, then the engine's
 * 0.85 master ride (MASTER_BUS_GAIN) through the tanh soft-clip
 * curve (buildSoftClipCurve — the curve the engine builds, not a
 * re-derived tanh). The pair peaks 1.0541 at event gain and 0.8911
 * at the destination (≈ 0.89 — under full scale, no clipping). The
 * old quoted 0.547 regenerated ONLY as the A-course (MIDI 69 — a
 * pitch outside the fixture) raw pair sum ÷ 2: the wrong pitch plus
 * an undocumented halving, and the old "~1.6 raw sum" comment was
 * never measured either — 2 × PLUCK_PEAK = 1.6 holds only for two
 * IDENTICAL renders (the shimmer removed); the 7-cent + 4 ms pair
 * partially cancels (measured: 1.0938 at MIDI 69, 1.2855 at 55).
 * The ×0.5 pre-write scaling is GONE: the artifact writes the
 * destination-faithful mix (post-limit, inside full scale).
 *
 * BANJO DRONE FOLD (the review round's verified deltas, kept): the
 * drone pair renders at the drone's open pitch (g4 = 67) — the drone
 * variant's voice through the folded gainScale (the timeline folds
 * it into the event gain; the DSP renders peak-normalized, so the
 * fold is what makes the pair demonstrate anything) against the same
 * pitch on a long string. Measured: −6.02 dB peak / −6.07 dB RMS.
 * The peak delta is exactly 20·log10(gainScale) — both renders
 * peak-normalize to PLUCK_PEAK — and the RMS delta additionally
 * carries the drone's damping/smoothing adjustments.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Artifact defaults — the committed location is /tmp (the script is
 *  the committed half of the regenerable method). */
const OUTPUT_DIR = process.argv[2] ?? '/tmp/p513-ab';
/** Sample rate of the artifact renders (the old artifact's
 *  convention; the engine renders at the context's rate). */
const SAMPLE_RATE = 44100;
/** Solo render length (s) — long enough to hear the decay
 *  difference between the profiled voices. */
const SOLO_DURATION_SEC = 2.0;

// Representative pitches come FROM the profile table at render time
// (P5.13 sign-off round follow-up): every solo's pitch IS that
// profile's gaugeReferenceMidi — a hand-maintained twin would repeat
// the PROFILE_IDS drift lesson (a new profile silently missing from
// the artifact). The modules load asynchronously (esbuild bundle),
// so this stays a derivation inside the render functions, not a
// top-level constant.

/** Bundle the SHIPPED playback sources into one temp ESM module and
 *  import it. The temp dir dies with the run — the artifact is the
 *  WAVs + the printed table, never the bundle. */
async function importPlaybackModules() {
  const result = await build({
    stdin: {
      contents: `
        export { renderPluckedString, midiToFrequency, PLUCK_PEAK } from './src/app/playback/synth.ts';
        export { buildSoftClipCurve, MASTER_BUS_GAIN } from './src/app/playback/engine.ts';
        export {
          profileForInstrumentId,
          resolveNoteVoice,
          resolveDroneGainScale,
          PROFILE_IDS,
        } from './src/app/playback/instrumentProfiles.ts';
        export { buildTimeline } from './src/app/playback/timeline.ts';
        export { buildSingleTrackDocument, mandolinTrack, banjoTrack } from './src/app/playback/testFixtures.ts';
      `,
      resolveDir: repoRoot,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    write: false,
    logLevel: 'silent',
  });
  const bundleDir = mkdtempSync(join(tmpdir(), 'p513-ab-bundle-'));
  const bundleFile = join(bundleDir, 'playback-modules.mjs');
  try {
    writeFileSync(bundleFile, result.outputFiles[0].text);
    return await import(pathToFileURL(bundleFile).href);
  } finally {
    rmSync(bundleDir, { recursive: true, force: true });
  }
}

/** Peak + RMS of a sample array (the fold measurements below). */
function measure(samples) {
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const magnitude = Math.abs(samples[i]);
    if (magnitude > peak) peak = magnitude;
    sumSq += samples[i] * samples[i];
  }
  return { peak, rms: Math.sqrt(sumSq / samples.length) };
}

function dB(ratio) {
  return 20 * Math.log10(ratio);
}

/** WebAudio WaveShaper semantics for the engine's curve over [-1, 1]
 *  (the same approximation engine.test.ts's post-limit pin uses):
 *  inputs beyond the range clamp to the endpoint samples, in-range
 *  inputs linearly interpolate between the stored samples. The
 *  installed curve (buildSoftClipCurve) is the truth, not a
 *  re-derived tanh. */
function applySoftClipAt(curve, input) {
  if (input >= 1) {
    return curve[curve.length - 1];
  }
  if (input <= -1) {
    return curve[0];
  }
  const position = ((input + 1) / 2) * (curve.length - 1);
  const lowerIndex = Math.floor(position);
  const fraction = position - lowerIndex;
  return (
    curve[lowerIndex] + (curve[lowerIndex + 1] - curve[lowerIndex]) * fraction
  );
}

function writeWav(path, samples, sampleRate) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i += 1) {
    // Hard clamp as a backstop — every artifact render is inside
    // full scale by construction (peak-normalized solos at 0.8; the
    // course pair post-limit at ≈ 0.89).
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  writeFileSync(path, buf);
}

/** The solo BEFORE/AFTER pairs: one render per instrument at its
 *  representative pitch — BEFORE the classic KS voice (no voice
 *  params), AFTER the profiled voice resolved exactly as the
 *  timeline resolves it (mid-neck, no course/drone context). */
function renderSoloPairs(modules, outDir) {
  const {
    renderPluckedString,
    midiToFrequency,
    profileForInstrumentId,
    resolveNoteVoice,
    PROFILE_IDS,
  } = modules;
  const rows = [];
  for (const id of PROFILE_IDS) {
    const profile = profileForInstrumentId(id);
    const midi = profile.gaugeReferenceMidi;
    const freq = midiToFrequency(midi);
    const before = renderPluckedString({
      frequencyHz: freq,
      sampleRate: SAMPLE_RATE,
      durationSec: SOLO_DURATION_SEC,
    });
    const voice = resolveNoteVoice(profile, {
      midi,
      isUpperCourseString: false,
      isDrone: false,
    });
    const after = renderPluckedString({
      frequencyHz: freq,
      sampleRate: SAMPLE_RATE,
      durationSec: SOLO_DURATION_SEC,
      voice,
    });
    writeWav(join(outDir, `${id}-before.wav`), before, SAMPLE_RATE);
    writeWav(join(outDir, `${id}-after.wav`), after, SAMPLE_RATE);
    rows.push({ id, profile, voice });
  }
  return rows;
}

/**
 * The FIXTURE-FAITHFUL mandolin course pair (P5.13 review round 2's
 * correction): the timeline builds the fixture document's G-course
 * chord stack (MIDI 55, one onset) and the pair rides the real
 * render path — the events' resolved voices + ring durations into
 * renderPluckedString, the events' gain onto the sum, then the
 * engine's master ride + soft-clip curve. Writes the
 * destination-faithful mix (no halving — the old artifact's ×0.5 was
 * undocumented and measured the wrong pitch) and returns the
 * measured numbers for the printed record.
 */
function renderMandolinCoursePair(modules, outDir) {
  const {
    renderPluckedString,
    midiToFrequency,
    buildSoftClipCurve,
    MASTER_BUS_GAIN,
    buildTimeline,
    buildSingleTrackDocument,
    mandolinTrack,
  } = modules;

  // The fixture's build posture (timeline.test.ts's helper): no
  // metronome, the fixture track audible, no active-track boost/duck.
  const timeline = buildTimeline(buildSingleTrackDocument(mandolinTrack()), {
    metronomeEnabled: false,
    includedTrackIds: new Set(['m1']),
    activeTrackId: null,
  });
  const pair = timeline.events.filter(
    (event) =>
      event.kind === 'note' && event.timeSec === 0 && event.midi === 55,
  );
  // Boundary check: the fixture shape changed if the G-course chord
  // stack is not two events at one onset — fail loudly rather than
  // measure the wrong thing silently.
  if (pair.length !== 2) {
    throw new Error(
      `render-ab: expected the fixture's G-course pair (2 events at t=0, MIDI 55), found ${pair.length}`,
    );
  }
  const [lower, upper] = pair;
  if (lower.gain !== upper.gain) {
    throw new Error(
      `render-ab: the chord stack's event gains diverged (${lower.gain} vs ${upper.gain})`,
    );
  }

  const renderFor = (event) =>
    renderPluckedString({
      frequencyHz: midiToFrequency(event.midi),
      sampleRate: SAMPLE_RATE,
      durationSec: event.durationSec,
      voice: event.voice,
    });
  const lowerSamples = renderFor(lower);
  const upperSamples = renderFor(upper);

  const rawSum = new Float32Array(lowerSamples.length);
  for (let i = 0; i < lowerSamples.length; i += 1) {
    rawSum[i] = lowerSamples[i] + upperSamples[i];
  }
  const rawPeak = measure(rawSum).peak;
  const atEventGainPeak = rawPeak * lower.gain;

  // The destination-faithful mix: event gain × the 0.85 master ride,
  // per-sample through the curve the engine builds.
  const curve = buildSoftClipCurve();
  const destination = new Float32Array(rawSum.length);
  for (let i = 0; i < rawSum.length; i += 1) {
    destination[i] = applySoftClipAt(
      curve,
      rawSum[i] * lower.gain * MASTER_BUS_GAIN,
    );
  }
  writeWav(join(outDir, 'mandolin-course-pair.wav'), destination, SAMPLE_RATE);
  return {
    eventGain: lower.gain,
    durationSec: lower.durationSec,
    rawPeak,
    atEventGainPeak,
    atDestinationPeak: measure(destination).peak,
  };
}

/**
 * The banjo drone fold (the review round's verified deltas, kept):
 * the drone variant's voice through the folded gainScale against the
 * same pitch (g4 = 67) on a long string. The rendered buffers are
 * peak-normalized, so WITHOUT the fold the two WAVs sit at the same
 * peak and the pair demonstrates nothing — the measured deltas below
 * are the fold's proof.
 */
function renderBanjoDroneFold(modules, outDir) {
  const {
    renderPluckedString,
    midiToFrequency,
    profileForInstrumentId,
    resolveNoteVoice,
    resolveDroneGainScale,
  } = modules;
  const profile = profileForInstrumentId('banjo');
  const midi = 67; // g4 — the drone's open pitch
  const freq = midiToFrequency(midi);
  const drone = renderPluckedString({
    frequencyHz: freq,
    sampleRate: SAMPLE_RATE,
    durationSec: SOLO_DURATION_SEC,
    voice: resolveNoteVoice(profile, {
      midi,
      isUpperCourseString: false,
      isDrone: true,
    }),
  });
  const longString = renderPluckedString({
    frequencyHz: freq,
    sampleRate: SAMPLE_RATE,
    durationSec: SOLO_DURATION_SEC,
    voice: resolveNoteVoice(profile, {
      midi,
      isUpperCourseString: false,
      isDrone: false,
    }),
  });
  // The fold rides the SAME poison-checked resolution as the voice
  // (the tool consumes closed-table profiles only, but the posture
  // is the one the app holds — review round 2 chore).
  const droneGain = resolveDroneGainScale(profile, true);
  const droneFolded = new Float32Array(drone.length);
  for (let i = 0; i < drone.length; i += 1) {
    droneFolded[i] = drone[i] * droneGain;
  }
  writeWav(join(outDir, 'banjo-drone.wav'), droneFolded, SAMPLE_RATE);
  writeWav(
    join(outDir, 'banjo-longstring-same-pitch.wav'),
    longString,
    SAMPLE_RATE,
  );

  const droneM = measure(droneFolded);
  const longM = measure(longString);
  console.log(
    `banjo drone fold (gainScale ${droneGain}): ` +
      `peak ${droneM.peak.toFixed(3)} vs long string ${longM.peak.toFixed(3)} ` +
      `(Δ ${dB(droneM.peak / longM.peak).toFixed(2)} dB), ` +
      `RMS Δ ${dB(droneM.rms / longM.rms).toFixed(2)} dB — the drone WAV is quieter at identical MIDI`,
  );
}

/** The parameter A/B table (BEFORE = classic KS anchor constants). */
function printParameterTable(rows) {
  console.log(
    '\n=== P5.13 profile parameter table (BEFORE = classic KS) ===\n',
  );
  console.log(
    // damp shows the BASE: the solo renders AT the gauge reference,
    // where the falloff is zero by construction (review round 2
    // chore — the arrow column was tautological).
    'instrument      | damp(base)      | burst | resHz | resAmt | atk(s) | detune(c) | gaugeRef | dec/oct   | bri/oct',
  );
  for (const { id, profile, voice } of rows) {
    console.log(
      `${id.padEnd(15)} | ${profile.loopDamping.toFixed(4)}    | ` +
        `${profile.burstSmooth.toFixed(2)}    | ${String(profile.bodyResonanceHz).padStart(4)} | ` +
        `${profile.bodyResonance.toFixed(2)}    | ${profile.attackSec.toFixed(4)} | ` +
        `${String(profile.courseDetuneCents ?? '—').padStart(6)}      | ` +
        `${String(profile.gaugeReferenceMidi).padStart(5)}     | ${profile.decayPerOctave.toFixed(5)} | ` +
        `${profile.brightnessPerOctave.toFixed(2)}`,
    );
  }
}

async function main() {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const modules = await importPlaybackModules();

  const rows = renderSoloPairs(modules, OUTPUT_DIR);
  renderBanjoDroneFold(modules, OUTPUT_DIR);

  const pair = renderMandolinCoursePair(modules, OUTPUT_DIR);
  console.log(
    `mandolin course pair (FIXTURE-FAITHFUL — the G course, MIDI 55, through the real render path, ` +
      `ring window ${pair.durationSec}s):\n` +
      `  raw pair sum peak:  ${pair.rawPeak.toFixed(4)}  ` +
      `(two peak-normalized 0.8 renders 7 cents + 4 ms apart partially cancel — the old "~1.6" was ` +
      `2 × PLUCK_PEAK with the shimmer removed, never measured on the real pair)\n` +
      `  at event gain:      ${pair.atEventGainPeak.toFixed(4)}  (× ${Number(pair.eventGain.toFixed(4))} — the CORRECTED number; ` +
      `the old quoted 0.547 regenerated ONLY as the A-course MIDI 69 raw sum ÷ 2: a pitch outside ` +
      `the fixture plus an undocumented halving)\n` +
      `  at destination:     ${pair.atDestinationPeak.toFixed(4)}  ` +
      `(× ${modules.MASTER_BUS_GAIN} master ride + tanh limiter — ≈ 0.89, under full scale; ` +
      `the artifact writes THIS mix, the old ×0.5 pre-write scaling is gone)`,
  );

  printParameterTable(rows);
  console.log(
    `\nWAV pairs + fixture-faithful course pair + banjo drone fold written to ${OUTPUT_DIR}/`,
  );
}

main().catch((error) => {
  console.error(
    `render-ab: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
