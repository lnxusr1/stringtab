/**
 * Corpus sweep test (P2.6): every corpus file + gt fixture + synthetic
 * fixture decodes without crashing, and the decode counts are PINNED.
 *
 * The pins come from the 2026-12-21 verified run cross-checked against
 * the reference oracle dump (notes §12 counts; model-vs-oracle deltas
 * documented: percussion-track notes ride the extras bag, rest
 * components decode into the model). Changing a pin is a deliberate
 * act — update it in the same commit as the decode change, with the
 * reason in the commit message.
 *
 * P3.3 (2026-12-21) amended the chord-bearing pins: decoded chord
 * components (named def + zero tail) leave the extras bag for the
 * model (tef-format-notes §18c), so the chord-file extras counts
 * dropped by exactly their decoded-component counts — Are You Washed
 * −17, Blackberry −7, There Is Power −16, leaning −34, unclouded_day
 * −55, TWIW −1, synthetic-v2 −1. NKY/OON are unchanged: their whole
 * chord population references UNNAMED defs and rides the carry path.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTef } from './index';
import {
  availableCorpus,
  hasCorpusFixture,
} from './testCorpus';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');
const SYNTHETIC = join(CORPUS, 'synthetic');

interface Pin {
  family: 'A' | 'B';
  magic: string | null;
  tracks: number;
  measures: number;
  notes: number;
  extras: number;
  warnings: number;
  bpm: number;
  title: string;
}

// file -> pinned decode (verified run, 2026-12-21).
const PINS: Record<string, Pin> = {
  'Are You Washed In The Blood Beginner Banjo.tef': {
    family: 'B',
    magic: null,
    tracks: 1,
    measures: 34,
    notes: 263,
    extras: 332,
    warnings: 2,
    bpm: 220,
    title: 'Are You Washed In The Blood Beginner Banjo',
  },
  'Arkansas Traveler.tef': {
    family: 'B',
    magic: null,
    tracks: 3,
    measures: 25,
    notes: 401,
    extras: 165,
    warnings: 2,
    bpm: 220,
    title: 'Arkansas Traveler',
  },
  'Ban-AmazingGrace.tef': {
    family: 'B',
    magic: null,
    tracks: 2,
    measures: 17,
    notes: 311,
    extras: 151,
    warnings: 2,
    bpm: 90,
    title: 'Amazing Grace',
  },
  'Ban-AngelineBaker-Bas.tef': {
    family: 'B',
    magic: null,
    tracks: 2,
    measures: 38,
    notes: 518,
    extras: 243,
    warnings: 3,
    bpm: 220,
    title: 'Angeline The Baker',
  },
  'Ban-BattleHymnRepublic-Mel.tef': {
    family: 'B',
    magic: null,
    tracks: 2,
    measures: 33,
    notes: 451,
    extras: 242,
    warnings: 2,
    bpm: 210,
    title: 'Battle Hymn of the Republic',
  },
  'Ban-LeaningEverlastingArmsBU.tef': {
    family: 'B',
    magic: null,
    tracks: 2,
    measures: 34,
    notes: 487,
    extras: 266,
    warnings: 2,
    bpm: 215,
    title: 'Leaning On The Everlasting Arms',
  },
  'Blackberry Blossom-1.tef': {
    family: 'A',
    magic: 'tbed',
    tracks: 1,
    measures: 16,
    notes: 122,
    extras: 58,
    warnings: 0,
    bpm: 110,
    title: 'Blackberry Blossom.tef',
  },
  'Desperado.tef': {
    family: 'A',
    magic: 'tbed',
    tracks: 1,
    measures: 24,
    notes: 114,
    extras: 79,
    warnings: 1,
    bpm: 40,
    title: 'Desperado',
  },
  'Glory To His Name - C Position .tef': {
    family: 'A',
    magic: 'debt',
    tracks: 1,
    measures: 34,
    notes: 227,
    extras: 56,
    warnings: 0,
    bpm: 120,
    title: 'Glory To His Name - C Position ',
  },
  'Man-NoPowerInTheWater.tef': {
    family: 'B',
    magic: null,
    tracks: 2,
    measures: 10,
    notes: 145,
    extras: 73,
    warnings: 3,
    bpm: 200,
    title: "There's No Power In The Water",
  },
  'Nobody Knows You.tef': {
    family: 'B',
    magic: null,
    tracks: 3,
    measures: 102,
    notes: 1853,
    extras: 3236,
    warnings: 1,
    bpm: 100,
    title: "Nobody Knows You When You're Down And Out",
  },
  'Out Of Nowhere.tef': {
    family: 'B',
    magic: null,
    tracks: 3,
    measures: 105,
    notes: 1826,
    extras: 3285,
    warnings: 2,
    bpm: 110,
    title: 'Out Of Nowhere',
  },
  'The World Is Waiting.tef': {
    family: 'B',
    magic: null,
    tracks: 6,
    measures: 206,
    notes: 2815,
    extras: 5279,
    warnings: 2,
    bpm: 220,
    title: 'The World Is Waiting For The Sunrise',
  },
  'There Is Power In The Blood Beginner Banjo.tef': {
    family: 'A',
    magic: 'debt',
    tracks: 1,
    measures: 33,
    notes: 250,
    extras: 315,
    warnings: 0,
    bpm: 200,
    title: 'There Is Power In The Blood Beginner Banjo',
  },
  'WhenTheRoll.tef': {
    family: 'A',
    magic: 'tbed',
    tracks: 4,
    measures: 39,
    notes: 1049,
    extras: 265,
    warnings: 1,
    bpm: 120,
    title: 'When the Roll is Called Up Yonder',
  },
  'gt-banjo.tef': {
    family: 'A',
    magic: 'tbed',
    tracks: 1,
    measures: 2,
    notes: 5,
    extras: 7,
    warnings: 1,
    bpm: 120,
    title: 'gt-banjo.tef',
  },
  'gt-guitar-capo.tef': {
    family: 'A',
    magic: 'tbed',
    tracks: 1,
    measures: 2,
    notes: 9,
    extras: 7,
    warnings: 0,
    bpm: 120,
    title: 'gt-guitar.tef',
  },
  'gt-guitar.tef': {
    family: 'A',
    magic: 'tbed',
    tracks: 1,
    measures: 2,
    notes: 9,
    extras: 7,
    warnings: 0,
    bpm: 120,
    title: 'gt-guitar.tef',
  },
  'gt-stringmap.tef': {
    family: 'A',
    magic: 'tbed',
    tracks: 1,
    measures: 2,
    notes: 2,
    extras: 7,
    warnings: 1,
    bpm: 120,
    title: 'gt-stringmap.tef',
  },
  'leaning_on_the_everlasting_arms.tef': {
    family: 'A',
    magic: 'tbed',
    tracks: 2,
    measures: 35,
    notes: 371,
    extras: 85,
    warnings: 0,
    bpm: 120,
    title: 'Leaning On The Everlasting Arms',
  },
  'mountain_music.tef': {
    family: 'A',
    magic: 'tbed',
    tracks: 1,
    measures: 24,
    notes: 74,
    extras: 7,
    warnings: 0,
    bpm: 110,
    title: 'mountain_music.tef',
  },
  'tab-dooley-17278-3949181452012.tef': {
    family: 'B',
    magic: null,
    tracks: 4,
    measures: 38,
    notes: 967,
    extras: 389,
    warnings: 3,
    bpm: 260,
    title: 'Dooley',
  },
  'unclouded_day.tef': {
    family: 'A',
    magic: 'tbed',
    tracks: 3,
    measures: 71,
    notes: 1109,
    extras: 11,
    warnings: 0,
    bpm: 120,
    title: 'The Unclouded Day',
  },
  'wildwoodflower.tef': {
    family: 'B',
    magic: null,
    tracks: 3,
    measures: 40,
    notes: 700,
    extras: 447,
    warnings: 2,
    bpm: 250,
    title: 'Wildwood Flower',
  },
  // The OWNER's file (accidentally deleted in d0dd5a4 as a stray
  // un-pinned artifact, restored from git history — it MUST stay in
  // the corpus and stays pinned like its siblings). Family A (tbed):
  // 5 tracks / 65 measures, all 4/4, 120 bpm — the multi-track
  // pickup + chord-stack evidence the import fix was built on:
  // - the 'melody' tracks (Banjo/Guitar) carry a BEAT-3 PICKUP: m0
  //   holds only two notes at sixteenth positions 8/12 (beats 3/4) —
  //   the implicit leading rests are HOLES (bare staff; never minted
  //   rest entries), and the onsets must survive the import;
  // - Banjo (Lead)/Banjo (alt) m1: nine eighths at positions
  //   0,2,2,4,6,8,10,12,14 — a CHORD STACK (two eighths share
  //   position 2) that the sequential width guard used to count as 18
  //   slots (the overfull throw the owner reported as "malformed");
  // - Guitar (Rhythm) m1+: the strum 0(quarter), 4(3-note stack),
  //   8(HALF), 12(3-note stack) — the beat-3 half overlaps the
  //   beat-4 chord on other strings (TablEdit polyphony; the onset
  //   model's span clamping absorbs it — tef-format-notes §20).
  // 1702 notes / 323 extras / 0 warnings; techniques pinned below.
  'are_you_washed.tef': {
    family: 'A',
    magic: 'tbed',
    tracks: 5,
    measures: 65,
    notes: 1702,
    extras: 323,
    warnings: 0,
    bpm: 120,
    title: 'Are You Washed In the Blood',
  },
  'synthetic/synthetic-techniques-v2.tef': {
    family: 'B',
    magic: null,
    tracks: 1,
    measures: 2,
    notes: 13,
    extras: 18,
    warnings: 1,
    bpm: 120,
    title: 'synthetic-techniques-v2',
  },
  'synthetic/synthetic-techniques-v3.tef': {
    family: 'A',
    magic: 'tbed',
    tracks: 1,
    measures: 4,
    notes: 15,
    extras: 13,
    warnings: 0,
    bpm: 120,
    title: 'synthetic-techniques-v3',
  },
  // P3.3 purpose-built chord fixtures (grid-legal sparse notes + the
  // chord construct matrix; see build-synthetic.mjs). The technique
  // fixtures' dense voices are parse/round-trip material only — they
  // overflow the 4/4 grid and never rendered (recorded residual).
  'synthetic/synthetic-chords-v3.tef': {
    family: 'A',
    magic: 'tbed',
    tracks: 1,
    measures: 4,
    notes: 6,
    extras: 10,
    warnings: 0,
    bpm: 120,
    title: 'synthetic-chords-v3',
  },
  'synthetic/synthetic-chords-v2.tef': {
    family: 'B',
    magic: null,
    tracks: 1,
    measures: 2,
    notes: 2,
    extras: 5,
    warnings: 0,
    bpm: 120,
    title: 'synthetic-chords-v2',
  },
  // P3.4 purpose-built multi-track fixture (grid-legal mixed
  // instruments: guitar + mandolin + banjo; see
  // tools/tef-fixtures/build-multitrack-fixture.mjs). The corpus's
  // multi-track samples are ALL polyphonic (§18e — the overfull guard
  // fails loud by design), so the render/edit/re-export half of the
  // P3.4 exit criterion runs on this fixture; the corpus decode half
  // stays pinned above (tab-dooley 4 tracks, leaning 2, WhenTheRoll 4).
  // 33 notes per track × 3 tracks = 99; the 9 extras are the parser's
  // structural diagnostics (preamble/section-table/track-fields/
  // print-meta), same population as every v3 fixture.
  'synthetic/synthetic-multitrack-v3.tef': {
    family: 'A',
    magic: 'tbed',
    tracks: 3,
    measures: 8,
    notes: 99,
    extras: 9,
    warnings: 0,
    bpm: 120,
    title: 'synthetic-multitrack-v3',
  },
  'will_the_circle_demo.tef': {
    family: 'A',
    magic: 'tbed',
    tracks: 2,
    measures: 17,
    notes: 247,
    extras: 39,
    warnings: 0,
    bpm: 140,
    title: 'Will The Circle Be Unbroken',
  },
};

function load(relative: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, relative)));
}

function countNotes(document: {
  tracks: readonly {
    measures: readonly { voices: readonly { notes: readonly unknown[] }[] }[];
  }[];
}): number {
  return document.tracks.reduce(
    (sum, track) =>
      sum +
      track.measures.reduce(
        (measureSum, measure) => measureSum + measure.voices[0].notes.length,
        0,
      ),
    0,
  );
}

/** git check-ignore -q: exit 0 = the path is ignored, nonzero = not.
 *  The inventory filter's authority — gitignore semantics, so no
 *  fixture metadata ever leaks into this committed test. */
function isGitIgnored(repoRelativePath: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '-q', repoRelativePath], {
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

describe('corpus sweep', () => {
  it('the corpus directory holds exactly the pinned files', () => {
    const topLevel = readdirSync(CORPUS)
      .filter((f) => f.endsWith('.tef'))
      .sort();
    const synthetic = readdirSync(SYNTHETIC)
      .filter((f) => f.endsWith('.tef'))
      .map((f) => `synthetic/${f}`)
      .sort();
    // Local-only references the repo's own ignore policy excludes AND
    // no pin covers (e.g. alices_waltz.tef — copyrighted owner
    // reference material) are not pins and not stray files:
    // git check-ignore is the authoritative filter, so no fixture
    // metadata leaks into this committed test. Ignored-but-pinned
    // fixtures (the third-party corpus) stay in the comparison.
    const all = [...topLevel, ...synthetic]
      .filter(
        (f) =>
          PINS[f] !== undefined ||
          !isGitIgnored(join('specs/fixtures/tef-samples', f)),
      )
      .sort();
    // Two-tier corpus (testCorpus.ts): a fresh clone holds only the
    // published fixtures, the owner's machine the full corpus. Either
    // way: every file on disk is pinned, and every pin whose file is on
    // disk is expected on disk.
    expect(all).toEqual(availableCorpus(Object.keys(PINS)).sort());
  });

  it.each(
    Object.entries(PINS).filter(([file]) => hasCorpusFixture(file)),
  )(
    '%s decodes without crashing and matches the pins',
    (file, pin) => {
      const result = parseTef(load(file));
      expect(result.metadata.family).toBe(pin.family);
      expect(result.metadata.magic).toBe(pin.magic);
      expect(result.document.tracks).toHaveLength(pin.tracks);
      expect(result.document.tracks[0].measures).toHaveLength(pin.measures);
      expect(countNotes(result.document)).toBe(pin.notes);
      expect(result.extras).toHaveLength(pin.extras);
      expect(result.warnings).toHaveLength(pin.warnings);
      expect(result.metadata.initialBpm).toBe(pin.bpm);
      expect(result.metadata.title).toBe(pin.title);
      // Never a silent partial import: every track carries the full
      // song-level measure list.
      for (const track of result.document.tracks) {
        expect(track.measures).toHaveLength(pin.measures);
      }
    },
  );

  it('every decode is deterministic (re-parse deep-equal)', () => {
    for (const file of availableCorpus(Object.keys(PINS))) {
      const bytes = load(file);
      expect(parseTef(bytes)).toEqual(parseTef(bytes));
    }
  });

  // P3.2 technique population pin (2026-12-21 clean-room decode).
  //
  // MEASUREMENT BASIS — do not "reconcile" these against notes §5
  // without reading this: §5's counts are the REFERENCE parser's
  // per-SLOT occurrences (effect1/effect2/effect3 counted
  // independently) over the 18 files its magic check accepted (the
  // two `debt` files fail it, §12). These pins are OUR parser's
  // per-NOTE attributions (one effect per note — first non-zero slot
  // wins, the rest ride extras) across ALL 20 files. The slide delta
  // alone proves the basis difference: §5 Slide=164 + the debt
  // files' 3 (Glory) + 12 (There Is Power) = our 179.
  //
  // §23 RETIREMENT + §23 AMENDMENT (owner answers 2026-12-26): the
  // v2 (Family B) entries LEFT this record — the §12 projection's
  // data[5]-derived attributions (let-ring/slap/rasgueado/staccato/
  // ghost/…) are RETRACTED (the owner's TablEdit shows no ghost notes,
  // let rings or slaps; the bit5⟺data[5]≠0 structural signature
  // stands). The §23 amendment RESTORED the data[4] GESTURE byte
  // (0x01 hammer-on / 0x02 pull-off / 0x03 slide / 0x05 brush — the
  // owner's answer names those four families in the report file) —
  // those counts live in V2_GESTURE_CENSUS below, NOT here. The v3
  // (Family A) pins are untouched — the v3 vocabulary is separate and
  // attested.
  const TECHNIQUE_PINS: Record<string, Record<string, number>> = {
    'Desperado.tef': { 'hammer-on': 3, 'pull-off': 12, slide: 3 },
    'Glory To His Name - C Position .tef': {
      'hammer-on': 8,
      'pull-off': 2,
      slide: 3,
    },
    'There Is Power In The Blood Beginner Banjo.tef': {
      'pull-off': 3,
      slide: 12,
    },
    'WhenTheRoll.tef': {
      'bend-release': 1,
      brush: 1,
      choke: 4,
      'dead-note': 8,
      'hammer-on': 49,
      'pull-off': 18,
      slide: 49,
    },
    'leaning_on_the_everlasting_arms.tef': {
      'hammer-on': 12,
      'pull-off': 4,
      slide: 13,
    },
    'mountain_music.tef': { 'pull-off': 1 },
    'unclouded_day.tef': { 'hammer-on': 40, 'pull-off': 6, slide: 36 },
    'will_the_circle_demo.tef': {
      'hammer-on': 5,
      'pull-off': 7,
      slide: 5,
    },
    // The owner's fixture (see the PINS analysis entry above): the
    // slide/brush population the decode attributes (12 slides + 1
    // brush across the 5 tracks). Family A (tbed) — stays.
    'are_you_washed.tef': {
      brush: 1,
      slide: 12,
    },
    'synthetic/synthetic-techniques-v3.tef': {
      'artificial-harmonic': 1,
      bend: 1,
      'bend-release': 1,
      'let-ring': 1,
      'natural-harmonic': 1,
      roll: 1,
      slap: 1,
      slide: 1,
      tap: 1,
      'tremolo-bar': 1,
      vibrato: 1,
    },
  };

  // §23 RETIRED CENSUS — the v2 (Family B) technique attributions the
  // old §12-projection decode used to mint, per file (the BEFORE side
  // of the owner-report census). The §23 amendment splits the AFTER
  // side in two: the data[4] GESTURE attributions are RESTORED
  // (V2_GESTURE_CENSUS below — the owner's answer names the four
  // gesture families), and the data[5]-derived attributions (let-ring/
  // slap/rasgueado/staccato/ghost/…) stay ZERO (pinned below). The v3
  // pins above are the attested vocabulary and stay untouched. Full
  // byte evidence + the periodicity finding + the owner's verbatim
  // answer: tef-format-notes.md §23 + §23 amendment.
  const V2_RETIRED_TECHNIQUE_CENSUS: Record<string, Record<string, number>> = {
    'Are You Washed In The Blood Beginner Banjo.tef': {
      'hammer-on': 6,
      'pull-off': 3,
      rasgueado: 3,
      slap: 46,
      slide: 14,
    },
    'Ban-AmazingGrace.tef': {
      brush: 13,
      'dead-note': 1,
      'hammer-on': 9,
      'let-ring': 29,
      'pull-off': 2,
      rasgueado: 42,
      slap: 37,
      slide: 4,
    },
    'Ban-AngelineBaker-Bas.tef': {
      brush: 1,
      'hammer-on': 21,
      'let-ring': 87,
      'pull-off': 4,
      rasgueado: 53,
      slap: 40,
      slide: 2,
    },
    'Ban-BattleHymnRepublic-Mel.tef': {
      brush: 1,
      'let-ring': 83,
      rasgueado: 58,
      slap: 61,
    },
    'Ban-LeaningEverlastingArmsBU.tef': {
      'hammer-on': 5,
      'let-ring': 84,
      'pull-off': 1,
      rasgueado: 67,
      slap: 58,
      slide: 9,
    },
    'Man-NoPowerInTheWater.tef': {
      brush: 1,
      'hammer-on': 2,
      'natural-harmonic': 23,
      'pull-off': 2,
      slide: 9,
    },
    'Nobody Knows You.tef': { 'let-ring': 38, staccato: 125 },
    'Out Of Nowhere.tef': {
      choke: 1,
      'let-ring': 14,
      'pull-off': 2,
      roll: 10,
      staccato: 164,
    },
    'The World Is Waiting.tef': {
      brush: 2,
      'let-ring': 486,
      'palm-mute': 1,
      'pull-off': 4,
      rasgueado: 1,
      roll: 1,
      slap: 3,
      staccato: 504,
    },
    'tab-dooley-17278-3949181452012.tef': {
      bend: 2,
      choke: 1,
      'dead-note': 272,
      'ghost-note': 1,
      'hammer-on': 3,
      'pull-off': 12,
      slide: 14,
    },
    'wildwoodflower.tef': {
      brush: 2,
      'hammer-on': 6,
      'let-ring': 11,
      'pull-off': 3,
      slide: 11,
    },
    'synthetic/synthetic-techniques-v2.tef': {
      'artificial-harmonic': 1,
      bend: 1,
      'bend-release': 1,
      'dead-note': 1,
      'let-ring': 1,
      'natural-harmonic': 1,
      roll: 1,
      slide: 1,
      tap: 1,
      'tremolo-bar': 1,
      vibrato: 1,
    },
  };

  // §23 AMENDMENT (owner answer 2026-12-26) — the RESTORED v2 gesture
  // census: the data[4] gesture byte (0x01 hammer-on / 0x02 pull-off /
  // 0x03 slide / 0x05 brush) attributes per file. The owner's verbatim
  // answer: "in that song in Tabledit I see hammer-ons and pull-offs
  // but I don't see any ghost notes, let rings, or slaps. On the last
  // measure of the Banjo Solo there is a slide from 4 to 2 and then a
  // brush across the strings with the top string also hammering-on
  // with that brush stroke." — the four gesture families exist in the
  // report file (AB: h21/p4/s2/b1) and the same writer dialect carries
  // them across the Ban-* lesson packs + the other gesture-bearing
  // v2 files. Files absent from this record decode zero gestures
  // (Arkansas Traveler: data[4] all zero; NKY/OON/TWIW…: their data[4]
  // populations sit OUTSIDE the confirmed gesture set — TWIW's single
  // 0x05 IS in the set and is pinned; NKY/OON's high-bit populations
  // stay unattributed).
  const V2_GESTURE_CENSUS: Record<string, Record<string, number>> = {
    'Are You Washed In The Blood Beginner Banjo.tef': {
      'hammer-on': 6,
      'pull-off': 3,
      slide: 14,
    },
    'Ban-AmazingGrace.tef': {
      brush: 13,
      'hammer-on': 9,
      'pull-off': 2,
      slide: 4,
    },
    'Ban-AngelineBaker-Bas.tef': {
      brush: 1,
      'hammer-on': 21,
      'pull-off': 4,
      slide: 2,
    },
    'Ban-BattleHymnRepublic-Mel.tef': { brush: 1 },
    'Ban-LeaningEverlastingArmsBU.tef': {
      'hammer-on': 5,
      'pull-off': 1,
      slide: 9,
    },
    'Man-NoPowerInTheWater.tef': {
      brush: 1,
      'hammer-on': 2,
      'pull-off': 2,
      slide: 9,
    },
    'The World Is Waiting.tef': { brush: 1 },
    'tab-dooley-17278-3949181452012.tef': {
      'hammer-on': 3,
      'pull-off': 12,
      slide: 14,
    },
    'wildwoodflower.tef': {
      brush: 2,
      'hammer-on': 6,
      'pull-off': 3,
      slide: 11,
    },
    'synthetic/synthetic-techniques-v2.tef': { slide: 1 },
  };

  // The §23-amended gesture vocabulary — the ONLY effect types a v2
  // (Family B) note may carry (data[4] ∈ {1,2,3,5}). Everything else
  // the old §12 projection minted stays ZERO on every v2 file: the
  // data[5]-derived family (let-ring/slap/rasgueado/staccato/… — the
  // owner's answer confirms: "I don't see any ghost notes, let rings,
  // or slaps") and the non-gesture data[4] values (tab-dooley's
  // 0x0f×272 dead-note population, 0x04/0x0c, the NKY/OON/TWIW
  // high-bit populations — no owner oracle, record-and-park §23e).
  const V2_GESTURE_TYPES: readonly string[] = [
    'hammer-on',
    'pull-off',
    'slide',
    'brush',
  ];

  it.each(
    Object.entries(TECHNIQUE_PINS).filter(([file]) =>
      hasCorpusFixture(file),
    ),
  )(
    '%s technique population matches the P3.2 pin (v3 — §23-retired v2 entries live in the census)',
    (file, expected) => {
      const result = parseTef(load(file));
      const actual: Record<string, number> = {};
      for (const track of result.document.tracks) {
        for (const measure of track.measures) {
          for (const note of measure.voices[0].notes) {
            if (note.effect !== undefined) {
              actual[note.effect.type] = (actual[note.effect.type] ?? 0) + 1;
            }
          }
        }
      }
      expect(actual).toEqual(expected);
    },
  );

  it('every v2 (Family B) file carries exactly the §23-amended gesture census — and nothing else', () => {
    // The §23-amendment AFTER side: the data[4] gesture byte attributes
    // (V2_GESTURE_CENSUS above — the owner's answer names the four
    // gesture families), and EVERYTHING the old §12 projection minted
    // from data[5] (let-ring/slap/rasgueado/staccato/…) and from the
    // non-gesture data[4] values stays ZERO (the owner's answer
    // confirms the data[5] side; the non-gesture data[4] values are
    // parked, §23e). The retired BEFORE counts live in
    // V2_RETIRED_TECHNIQUE_CENSUS (tef-format-notes §23).
    const v2Files = Object.entries(PINS)
      .filter(([file, pin]) => pin.family === 'B' && hasCorpusFixture(file))
      .map(([file]) => file);
    expect(v2Files.length).toBeGreaterThan(0);
    for (const file of v2Files) {
      const result = parseTef(load(file));
      const actual: Record<string, number> = {};
      for (const track of result.document.tracks) {
        for (const measure of track.measures) {
          for (const note of measure.voices[0].notes) {
            if (note.effect !== undefined) {
              actual[note.effect.type] = (actual[note.effect.type] ?? 0) + 1;
            }
          }
        }
      }
      // The census pin: the restored gesture counts, exactly.
      expect(actual, `${file} gesture census`).toEqual(
        V2_GESTURE_CENSUS[file] ?? {},
      );
      // The retirement that STANDS: no data[5]-derived (or
      // non-gesture data[4]) effect type on any v2 note.
      for (const type of Object.keys(actual)) {
        expect(
          V2_GESTURE_TYPES.includes(type),
          `${file} carries a non-gesture effect "${type}" — the §23 retirement of data[5] and the non-gesture data[4] values stands`,
        ).toBe(true);
      }
    }
  });

  it('the retired census record does not rot: every entry non-empty, and the restored gesture counts never exceed it', () => {
    // The BEFORE record (V2_RETIRED_TECHNIQUE_CENSUS) is the owner-
    // report census — it must stay non-empty (a silently emptied
    // record would hide the regression this lane answers). And the
    // RESTORED gesture counts must never exceed the retired record's
    // per-type counts: the restoration re-reads the same bytes the old
    // projection read — it may only recover a subset, never mint new
    // attributions (TWIW is the instructive row: retired brush ×2, the
    // second brush was a data[5] effect3 nibble — restored ×1).
    for (const [file, retired] of Object.entries(V2_RETIRED_TECHNIQUE_CENSUS)) {
      for (const [type, count] of Object.entries(retired)) {
        expect(
          count,
          `${file} retired census: ${type} must be non-empty`,
        ).toBeGreaterThan(0);
      }
      const restored = V2_GESTURE_CENSUS[file] ?? {};
      for (const [type, count] of Object.entries(restored)) {
        expect(
          count,
          `${file}: restored ${type} ×${count} exceeds the retired record`,
        ).toBeLessThanOrEqual(retired[type] ?? 0);
      }
    }
  });

  it.skipIf(!hasCorpusFixture('Ban-AngelineBaker-Bas.tef'))(
    'Ban-AngelineBaker-Bas gesture census — the owner TablEdit oracle (the report file)',
    () => {
    // OWNER QUOTES (the two answers, verbatim): the report — "on that
    // same imported song I'm seeing 'Let ring' and 'Slap' techniques
    // used that I don't see when opening the file in Tabledit…"; the
    // cross-check answer — "in that song in Tabledit I see hammer-ons
    // and pull-offs but I don't see any ghost notes, let rings, or
    // slaps. On the last measure of the Banjo Solo there is a slide
    // from 4 to 2 and then a brush across the strings with the top
    // string also hammering-on with that brush stroke." The data[4]
    // GESTURE attributions are RESTORED on exactly those four families
    // (h21/p4/s2/b1 — the retired census's data[4] histogram WAS
    // {0x01:21, 0x02:4, 0x03:2, 0x05:1}); the data[5] derivations
    // (let-ring ×87, slap ×40, rasgueado ×53) stay ZERO. The spot-
    // check measure (m37, 0-based — the last measure of the "Banjo
    // Solo" track, the file's last bar) is pinned note-by-note in
    // v2-golden.test.ts.
    const result = parseTef(load('Ban-AngelineBaker-Bas.tef'));
    const actual: Record<string, number> = {};
    for (const track of result.document.tracks) {
      for (const measure of track.measures) {
        for (const note of measure.voices[0].notes) {
          if (note.effect !== undefined) {
            actual[note.effect.type] = (actual[note.effect.type] ?? 0) + 1;
          }
        }
      }
    }
    expect(actual).toEqual({
      brush: 1,
      'hammer-on': 21,
      'pull-off': 4,
      slide: 2,
    });
    // The unattributed remainder rides the carry (the §16b posture) —
    // nothing lost: 204 notes carry data[5]/bit-5 bytes (every one of
    // them type-bit-5 — the bit5⟺data[5]≠0 signature). The 4 gesture-
    // only notes (data[4] gesture + data[5]=0 + no bit5) no longer
    // ride a carry entry: the gesture is attributed on the model and
    // re-encodes v3-native (the old 208 count included them).
    const flagEntries = result.extras.filter(
      (entry) => entry.kind === 'v2-note-flags',
    );
    expect(flagEntries).toHaveLength(204);
    expect(
      flagEntries.filter((entry) => entry.detail?.typeBit5 === true),
    ).toHaveLength(204);
    // No carry entry attributes a gesture byte any more: the data4
    // token only rides NON-gesture values (AB has none — every AB
    // data[4] is in the confirmed set).
    for (const entry of flagEntries) {
      expect(
        String(entry.detail?.unattributedNoteBytes ?? ''),
        'AB carry token',
      ).not.toContain('data4=');
    }
  });

  it('files without techniques carry no model effects', () => {
    // The technique record covers exactly the technique-bearing files
    // (v3: TECHNIQUE_PINS; v2: V2_GESTURE_CENSUS); the rest (gt
    // fixtures, Arkansas Traveler — data[4] all zero —, NKY/OON —
    // high-bit data[4] populations, Blackberry Blossom, …) must
    // decode to zero attributed effects.
    for (const file of availableCorpus(Object.keys(PINS))) {
      if (
        TECHNIQUE_PINS[file] !== undefined ||
        V2_GESTURE_CENSUS[file] !== undefined
      ) {
        continue;
      }
      const result = parseTef(load(file));
      for (const track of result.document.tracks) {
        for (const measure of track.measures) {
          for (const note of measure.voices[0].notes) {
            expect(note.effect).toBeUndefined();
          }
        }
      }
    }
  });
});
