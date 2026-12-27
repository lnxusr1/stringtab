/**
 * P1.12 manual-validation song authoring script.
 *
 * Generates the two regression songs under specs/fixtures/manual/ as
 * app-document JSON (03 TabDocument shape — the same shape the seed
 * song in src/app/state/seedEditorSong.ts carries). Deterministic by
 * construction: fixed pitch/rhythm data, fixed key insertion order,
 * no timestamps, no randomness — and the output runs through the
 * repo's prettier so regenerated files stay format:check-clean and
 * byte-identical. Run:
 *
 *   node tools/fixtures/author-manual-songs.mjs
 *
 * The melodies are public-domain material (see specs/fixtures/manual/
 * README.md for sources and arrangement notes). Rhythm is encoded in
 * exact 1/48-slot units so the script can PROVE every measure sums to
 * a full 4/4 grid before writing anything out (the layout engine's
 * overfull guard would catch a mistake at render time — this catches
 * it at authoring time, where it belongs).
 *
 * Slot arithmetic: a 4/4 measure holds 16 sixteenth-slots. Everything
 * below is counted in 1/48-slot units (16 slots = 48 units) so dotted
 * (×3/2) and triplet (×2/3) values stay integers:
 *   whole = 48, half = 24, quarter = 12, eighth = 6, sixteenth = 3
 *   dotted quarter = 18, triplet quarter = 8, ...
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format } from 'prettier';

const OUTPUT_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../specs/fixtures/manual',
);

/** Units per full 4/4 measure (1/48-slot arithmetic, see module doc). */
const MEASURE_UNITS = 48;

const DURATION_UNITS = {
  w: 48,
  h: 24,
  q: 12,
  e: 6,
  s: 3,
};

const BASE_BY_CODE = {
  w: 'whole',
  h: 'half',
  q: 'quarter',
  e: 'eighth',
  s: 'sixteenth',
};

/**
 * Parses a duration code ("q", "h.", "q3") into the model's
 * NoteDuration shape + its exact slot-unit cost.
 */
function parseDuration(code) {
  const baseChar = code[0];
  const units = DURATION_UNITS[baseChar];
  if (units === undefined) {
    throw new Error(`unknown duration base in code "${code}"`);
  }
  const dotted = code.includes('.');
  const triplet = code.includes('3');
  if (dotted && triplet) {
    throw new Error(`duration code "${code}" mixes dot and triplet`);
  }
  // Dotted ×3/2 and triplet ×2/3 of every base value above are still
  // integers in 1/48-slot units (that is why the unit is 48).
  const factor = dotted ? 3 : triplet ? 2 : 1;
  const dividedBy = dotted ? 2 : triplet ? 3 : 1;
  const cost = (units * factor) / dividedBy;
  if (!Number.isInteger(cost)) {
    throw new Error(`duration code "${code}" is not a whole slot count`);
  }
  return {
    duration: { base: BASE_BY_CODE[baseChar], dots: dotted ? 1 : 0, triplet },
    cost,
  };
}

/**
 * Builds one measure: [[midiPitch, durationCode], ...] → 03 Measure.
 * Throws when the notes do not fill the measure exactly — an
 * overfull/underfull measure is an authoring bug, never a fixture.
 */
function measure(notes) {
  let total = 0;
  const modelNotes = notes.map(([midi, code]) => {
    const { duration, cost } = parseDuration(code);
    total += cost;
    return { string: midi.string, fret: midi.fret, duration };
  });
  if (total !== MEASURE_UNITS) {
    throw new Error(
      `measure fills ${total}/48 units (a 4/4 measure holds exactly 48)`,
    );
  }
  return { clef: 'tab', voices: [{ notes: modelNotes }] };
}

/** Repeats a measure-list `count` times. */
function repeat(measures, count) {
  return Array.from({ length: count }, () => measures).flat();
}

/** MIDI pitch → note-name string (error messages only). */
function pitchName(midi) {
  const NAMES = [
    'C',
    'C#',
    'D',
    'Eb',
    'E',
    'F',
    'F#',
    'G',
    'Ab',
    'A',
    'Bb',
    'B',
  ];
  return `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

/**
 * Shifts every pitch of a pitch-measure list by `semitones`. The
 * fret maps below are keyed by the RESULTING pitches, so a transposed
 * section must run through this before fret assignment.
 */
function transposePitches(measures, semitones) {
  return measures.map((m) => m.map(([midi, code]) => [midi + semitones, code]));
}

/**
 * Authors one track from pitch-per-measure sections.
 *
 * A section = { fretMap, measures: [[pitch, code], ...] }. Each
 * measure's pitches map through the section's fretMap; the result is
 * validated against the 4/4 grid.
 */
function buildTrack({ trackId, trackName, instrument, connected, sections }) {
  const tuning = instrument.tuning;
  const measures = [];
  for (const section of sections) {
    for (const pitchMeasure of section.measures) {
      measures.push(
        measure(
          pitchMeasure.map(([midi, code]) => {
            const placement = section.fretMap[midi];
            if (placement === undefined) {
              throw new Error(
                `${trackName}: pitch ${pitchName(midi)} (${midi}) is not in the fret map`,
              );
            }
            // Authoring-time pitch round-trip (chunk-5 review): the
            // placement must decode back to the melody pitch on the
            // model's string order (low→high, types.ts). A fret map
            // written for a different string order ships as corrupted
            // pitches without this check — that is exactly how it
            // happened once already.
            const decodedPitch = tuning.strings[placement[0]] + placement[1];
            if (decodedPitch !== midi) {
              throw new Error(
                `${trackName}: fret map places ${pitchName(midi)} (${midi}) at ` +
                  `string ${placement[0]} fret ${placement[1]}, which decodes to ` +
                  `${pitchName(decodedPitch)} (${decodedPitch})`,
              );
            }
            return [{ string: placement[0], fret: placement[1] }, code];
          }),
        ),
      );
    }
  }
  return {
    id: trackId,
    name: trackName,
    instrument,
    connected,
    measures,
  };
}

// ---------------------------------------------------------------------------
// Song 1 — guitar: "Ode to Joy" (L. van Beethoven, public domain).
// ---------------------------------------------------------------------------

/** Guitar Standard E: internal strings low→high [E2 A2 D3 G3 B3 E4]. */
const GUITAR_STANDARD_E = {
  strings: [40, 45, 50, 55, 59, 64],
  names: ['E', 'A', 'D', 'G', 'B', 'E'],
};

/** C-major melody positions — [model string index, fret]. String index
 *  follows the model's LOW→HIGH order (types.ts: 0 = low E2 … 5 = high
 *  E4) — NOT high→low, which is how the first version of this map
 *  corrupted every measure it touched. First position. */
const GUITAR_FRET_MAP_C = {
  60: [4, 1], // C4 — B string, 1st fret
  62: [4, 3], // D4 — B string, 3rd fret
  64: [5, 0], // E4 — open high E
  65: [5, 1], // F4 — high E, 1st fret
  67: [5, 3], // G4 — high E, 3rd fret
};

/** F-major positions for the transposed middle section (+5 semitones). */
const GUITAR_FRET_MAP_F = {
  65: [5, 1], // F4 — high E, 1st fret
  67: [5, 3], // G4 — high E, 3rd fret
  69: [5, 5], // A4 — high E, 5th fret
  70: [5, 6], // Bb4 — high E, 6th fret
  72: [5, 8], // C5 — high E, 8th fret
};

// The 8-bar period (two 4-bar phrases). Phrase 1 ends open (dominant
// feel: E h D q D q), phrase 2 ends closed (E h D q C q — tonic).
const ODE_PERIOD_MEASURES = [
  [
    [64, 'q'],
    [64, 'q'],
    [65, 'q'],
    [67, 'q'],
  ], // E E F G
  [
    [67, 'q'],
    [65, 'q'],
    [64, 'q'],
    [62, 'q'],
  ], // G F E D
  [
    [60, 'q'],
    [60, 'q'],
    [62, 'q'],
    [64, 'q'],
  ], // C C D E
  [
    [64, 'h'],
    [62, 'q'],
    [62, 'q'],
  ], // E(h) D(q) D(q) — open ending
  [
    [64, 'q'],
    [64, 'q'],
    [65, 'q'],
    [67, 'q'],
  ], // E E F G
  [
    [67, 'q'],
    [65, 'q'],
    [64, 'q'],
    [62, 'q'],
  ], // G F E D
  [
    [60, 'q'],
    [60, 'q'],
    [62, 'q'],
    [64, 'q'],
  ], // C C D E
  [
    [64, 'h'],
    [62, 'q'],
    [60, 'q'],
  ], // E(h) D(q) C(q) — closed ending
];

// The period with the CLOSED ending substituted into phrase 1 is not
// used; instead each 8-bar period is stated whole (open m4, closed
// m8). The transposed section reuses the same shape via its fret map.
const ODE_SECTION_C = {
  fretMap: GUITAR_FRET_MAP_C,
  measures: ODE_PERIOD_MEASURES,
};
const ODE_SECTION_F = {
  fretMap: GUITAR_FRET_MAP_F,
  measures: transposePitches(ODE_PERIOD_MEASURES, 5),
};

const odeToJoyDocument = {
  tempo: [{ measureIndex: 0, bpm: 112 }],
  timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
  keySignatures: [
    { measureIndex: 0, key: 'C major' },
    { measureIndex: 16, key: 'F major' },
    { measureIndex: 32, key: 'C major' },
  ],
  tracks: [
    buildTrack({
      trackId: 'ode-to-joy-guitar',
      trackName: 'Guitar (Standard E)',
      instrument: {
        kind: 'fretted',
        instrumentId: 'guitar',
        tuning: GUITAR_STANDARD_E,
      },
      connected: true,
      sections: [
        ODE_SECTION_C, // mm 1-8
        ODE_SECTION_C, // mm 9-16
        ODE_SECTION_F, // mm 17-24 (transposed up a fourth)
        ODE_SECTION_F, // mm 25-32
        ODE_SECTION_C, // mm 33-40
        ODE_SECTION_C, // mm 41-48
        ODE_SECTION_C, // mm 49-56
        ODE_SECTION_C, // mm 57-64
      ],
    }),
  ],
};

const odeToJoyFixture = {
  id: 'manual-validation-guitar-0001',
  title: 'Ode to Joy (Solo Guitar)',
  document: odeToJoyDocument,
};

// ---------------------------------------------------------------------------
// Song 2 — mandolin: "Mary Had a Little Lamb" (traditional, PD).
// ---------------------------------------------------------------------------

/** Mandolin Standard GDAE: course-ordered strings
 *  [G3 G3 D4 D4 A4 A4 E5 E5] (registry pin — see src/core/instruments/
 *  mandolin.ts). Internal 0 = 4th course (G), 6 = 1st course (E). */
const MANDOLIN_STANDARD_GDAE = {
  strings: [55, 55, 62, 62, 69, 69, 76, 76],
  names: ['G', 'G', 'D', 'D', 'A', 'A', 'E', 'E'],
};

/** C-major melody positions: all on the G and D courses (low frets).
 *  [model string index, fret] — course-ordered, index 0 = LOWER G
 *  course (mandolin.ts; pitches need not ascend per types.ts). */
const MANDOLIN_FRET_MAP_C = {
  60: [0, 5], // C4 — 5th fret, G course (G3 + 5 = C4; +3 would be Bb3)
  62: [2, 0], // D4 — open D course
  64: [2, 2], // E4 — 2nd fret, D course
  67: [2, 5], // G4 — 5th fret, D course
};

/** F-major positions for the transposed middle section (+5 semitones). */
const MANDOLIN_FRET_MAP_F = {
  65: [2, 3], // F4 — 3rd fret, D course
  67: [2, 5], // G4
  69: [4, 0], // A4 — open A course
  72: [4, 3], // C5 — 3rd fret, A course (A4 + 3 = C5; +2 would be B4)
};

// The 4-bar period: "Mary had a little lamb" — every statement ends
// on the G-course-free shape E(q) G(q) G(h) except the final one,
// which resolves to the tonic (E q G q C h).
const MARY_PERIOD_MEASURES = [
  [
    [64, 'q'],
    [62, 'q'],
    [60, 'q'],
    [62, 'q'],
  ], // E D C D
  [
    [64, 'q'],
    [64, 'q'],
    [64, 'h'],
  ], // E(q) E(q) E(h)
  [
    [62, 'q'],
    [62, 'q'],
    [62, 'h'],
  ], // D(q) D(q) D(h)
  [
    [64, 'q'],
    [67, 'q'],
    [67, 'h'],
  ], // E(q) G(q) G(h)
];

const MARY_FINAL_MEASURES = [
  MARY_PERIOD_MEASURES[0],
  MARY_PERIOD_MEASURES[1],
  MARY_PERIOD_MEASURES[2],
  [
    [64, 'q'],
    [67, 'q'],
    [60, 'h'],
  ], // E(q) G(q) C(h) — tonic resolution
];

const maryLambDocument = {
  tempo: [{ measureIndex: 0, bpm: 104 }],
  timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
  keySignatures: [
    { measureIndex: 0, key: 'C major' },
    { measureIndex: 16, key: 'F major' },
    { measureIndex: 28, key: 'C major' },
  ],
  tracks: [
    buildTrack({
      trackId: 'mary-lamb-mandolin',
      trackName: 'Mandolin (Standard GDAE)',
      instrument: {
        kind: 'fretted',
        instrumentId: 'mandolin',
        tuning: MANDOLIN_STANDARD_GDAE,
        courses: 4,
      },
      connected: true,
      sections: [
        {
          fretMap: MANDOLIN_FRET_MAP_C,
          measures: repeat(MARY_PERIOD_MEASURES, 4),
        }, // mm 1-16
        {
          fretMap: MANDOLIN_FRET_MAP_F,
          measures: repeat(transposePitches(MARY_PERIOD_MEASURES, 5), 3),
        }, // mm 17-28
        {
          fretMap: MANDOLIN_FRET_MAP_C,
          measures: repeat(MARY_PERIOD_MEASURES, 7),
        }, // mm 29-56
        { fretMap: MANDOLIN_FRET_MAP_C, measures: MARY_FINAL_MEASURES }, // mm 57-60
      ],
    }),
  ],
};

const maryLambFixture = {
  id: 'manual-validation-mandolin-0001',
  title: 'Mary Had a Little Lamb (Mandolin)',
  document: maryLambDocument,
};

// ---------------------------------------------------------------------------
// Emit
// ---------------------------------------------------------------------------

function countNotes(document) {
  return document.tracks.reduce(
    (total, track) =>
      total +
      track.measures.reduce(
        (measureTotal, m) => measureTotal + m.voices[0].notes.length,
        0,
      ),
    0,
  );
}

function durationSeconds(document) {
  const beats = document.tracks[0].measures.length * 4; // 4/4
  return (beats * 60) / document.tempo[0].bpm;
}

async function emit(fileName, fixture) {
  const measures = fixture.document.tracks[0].measures.length;
  const notes = countNotes(fixture.document);
  const seconds = durationSeconds(fixture.document);
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  console.log(
    `${fileName}: ${measures} measures, ${notes} notes, ` +
      `${fixture.document.tempo[0].bpm} BPM = ` +
      `${minutes}:${String(rest).padStart(2, '0')}`,
  );
  // Format through the repo's own prettier so regenerated files are
  // byte-identical to a `prettier -w` run (format:check gate).
  const json = await format(JSON.stringify(fixture, null, 2), {
    parser: 'json',
  });
  writeFileSync(resolve(OUTPUT_DIR, fileName), json, 'utf8');
}

await mkdirSync(OUTPUT_DIR, { recursive: true });
await emit('ode-to-joy-guitar.json', odeToJoyFixture);
await emit('mary-lamb-mandolin.json', maryLambFixture);
console.log('Manual-validation fixtures written to specs/fixtures/manual/.');
