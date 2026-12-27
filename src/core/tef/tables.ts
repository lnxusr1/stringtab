/**
 * TEF effect/duration/key code tables (P2.6).
 *
 * Provenance (clean-room, 06 retro decision 2026-12-20): the code→meaning
 * mappings below are format FACTS transcribed from the encoding documented
 * in specs/tef-format-notes.md §5/§10/§12 and the reference reader's enum
 * tables (read as reference documentation; no code copied). The v3 12-byte
 * component record layout they index into is pinned in notes §10:
 *
 *   [location LE32][type][b0][b1][b2][b3][b4][b5][b6]
 *   b0: duration enum (bits 0-4) + dynamics (bits 5-7)
 *   b1: effect1 (bits 0-3) + voice attributes (bits 4-5) + alterations (bits 6-7)
 *   b3: effect2 (bits 0-3) + effect3 (bits 4-7)
 *
 * SCOPE (tef-format-notes §23 + §23 AMENDMENT, owner answers 2026-12-26):
 * the effect1/2/3 tables above are the V3 (Family A) effect vocabulary.
 * The old v2 projection ("duration/dynamics/effect tables numerically
 * identical to v3", §12 — effect1 = data[4] full byte, effect2/3 =
 * data[5] nibbles) is RETRACTED for data[5] and for the non-gesture
 * data[4] values: data[5] stays UNATTRIBUTED (the owner's TablEdit shows
 * no ghost notes / let rings / slaps — the bit5⟺data[5]≠0 structural
 * signature stands), and a data[4] value outside the confirmed gesture
 * set rides unattributed in the extras bag. The v2 data[4] GESTURE byte
 * is the documented exception — see V2_GESTURE_MODEL_MAP below. The v3
 * vocabulary stays separate and attested (gt fixtures + §13 owner
 * verification + the P3.2/P5.9 pins).
 */

import type { NoteEffectType } from '../model/duration';

/**
 * effect1 codes (b1 bits 0-3, v3 ONLY — see the module doc scope note;
 * v2 decodes its gesture byte through V2_GESTURE_MODEL_MAP below,
 * §23 amendment). 0 = no effect.
 * Model-mapped entries carry the 03 `Note.effect.type` they decode to;
 * entries absent from the model union are recognized-but-unmodeled and
 * ride the extras bag (IR-1) — see EFFECT1_MODEL_MAP.
 */
export const EFFECT1_NAMES: readonly string[] = [
  'NoEffect1',
  'HammerOn',
  'PullOff',
  'Slide',
  'Choke',
  'Brush',
  'NaturalHarmonic',
  'ArtificialHarmonic',
  'PalmMute',
  'Tap',
  'Vibrato',
  'Tremolo',
  'Bend',
  'BendRelease',
  'Roll',
  'DeadNote',
];

/** effect1 code → model effect type. Codes outside this map (or outside
 *  0..15, e.g. the v2 attribute/flag bits) are NOT attributed — they land
 *  in the extras bag with the raw byte (task decision, P2.6). */
export const EFFECT1_MODEL_MAP: Readonly<Record<number, NoteEffectType>> = {
  1: 'hammer-on',
  2: 'pull-off',
  3: 'slide',
  4: 'choke',
  5: 'brush',
  6: 'natural-harmonic',
  7: 'artificial-harmonic',
  8: 'palm-mute',
  9: 'tap',
  10: 'vibrato',
  // 11 = Tremolo: TuxGuitar maps it to tremolo-picking (the "tremolo bar"
  // of FR-4.2 / 05), not a picking tremolo.
  11: 'tremolo-bar',
  12: 'bend',
  13: 'bend-release',
  14: 'roll',
  15: 'dead-note',
};

/**
 * effect2 codes (b3 bits 0-3, v3 ONLY — see the module doc scope note).
 * P5.9 (06 §P5.9): code 5 (TremUpOrDown — tremolo up/down picking)
 * now maps to the model's 'tremolo'; 6/8/9/15 are recognized
 * techniques outside the model union — they ride the extras bag
 * (FR-4.x does not list fade in/out, tremolo dive-return or
 * hide-in-notation for v1).
 */
export const EFFECT2_NAMES: readonly (string | undefined)[] = [
  'NoEffect2',
  'LetRing',
  'Slap',
  'Rasgueado',
  'GhostNote',
  'TremUpOrDown',
  'TremDiveReturn',
  'Staccato',
  'FadeIn',
  'FadeOut',
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  'HideInNotation',
];

export const EFFECT2_MODEL_MAP: Readonly<Record<number, NoteEffectType>> = {
  1: 'let-ring',
  2: 'slap',
  3: 'rasgueado',
  4: 'ghost-note',
  // 5 = TremUpOrDown: tremolo picking (re-articulation), NOT the
  // whammy tremolo-bar (effect1 code 11) — P5.9 vocabulary split.
  5: 'tremolo',
  7: 'staccato',
};

/**
 * effect3 codes (b3 bits 4-7, v3 ONLY — see the module doc scope note).
 * The reference table stops at 11 (Variation); 12..15 are unattributed
 * and ride the extras bag.
 */
export const EFFECT3_NAMES: readonly (string | undefined)[] = [
  'NoEffect3',
  'HammerOn',
  'PullOff',
  'Roll',
  'Choke',
  'Brush',
  'NaturalHarmonic',
  'ArtificialHarmonic',
  'LetRing',
  'GhostNote',
  'DeadNote',
  'Variation',
];

export const EFFECT3_MODEL_MAP: Readonly<Record<number, NoteEffectType>> = {
  1: 'hammer-on',
  2: 'pull-off',
  3: 'roll',
  4: 'choke',
  5: 'brush',
  6: 'natural-harmonic',
  7: 'artificial-harmonic',
  8: 'let-ring',
  9: 'ghost-note',
  10: 'dead-note',
};

/**
 * v2 (Family B) data[4] GESTURE byte → model technique (§23 amendment,
 * owner answer 2026-12-26: "in that song in Tabledit I see hammer-ons
 * and pull-offs but I don't see any ghost notes, let rings, or slaps.
 * On the last measure of the Banjo Solo there is a slide from 4 to 2
 * and then a brush across the strings with the top string also
 * hammering-on with that brush stroke.").
 *
 * The retired census's AB data[4] histogram was exactly
 * {0x01×21, 0x02×4, 0x03×2, 0x05×1} — and the owner's description
 * names those four gesture families (hammer-on, pull-off, slide,
 * brush) in this file. The values live in the SAME code space as the
 * v3 effect1 table for the gesture families (EFFECT1_NAMES:
 * HammerOn=1, PullOff=2, Slide=3, Brush=5) — the v2 writer's gesture
 * byte and the v3 effect1 slot share the gesture codes; the v2→v3
 * serializer re-encodes them natively through EFFECT1_MODEL_MAP.
 *
 * GESTURE SEMANTICS (the owner's spot-check measure, AB m37, pinned
 * in v2-golden.test.ts): hammer-on/pull-off target = the FOLLOWING
 * note on the SAME string at ANY interval (AB's own spot-check
 * instance is 0→2 — the reviewer's "fret+1 target" test was too
 * narrow and is refuted by the owner's bytes); slide = the carrier
 * slides to the following same-string note at a DIFFERENT fret (the
 * owner's "slide from 4 to 2"); brush = the strum/brush mark on the
 * stack (the P5.9 disposition reads a strum as the chord stack).
 *
 * The decode attributes the gesture UNCONDITIONALLY on the byte (the
 * byte is the writer's statement; the layout degrades a link with no
 * joinable target to its documented letter-only marker — v1 corner).
 * Values OUTSIDE this set stay unattributed (extras bag): the owner
 * confirmed the four gesture families, nothing else — tab-dooley's
 * 0x0f×272 / 0x04 / 0x0c, the NKY/OON/TWIW/wildwoodflower high-bit
 * populations and the rest are writer-dialect metadata with no
 * oracle (§23e posture: record-and-park).
 */
export const V2_GESTURE_MODEL_MAP: Readonly<Record<number, NoteEffectType>> = {
  1: 'hammer-on',
  2: 'pull-off',
  3: 'slide',
  5: 'brush',
};

/**
 * Key-signature byte → key name (circle of fifths).
 *
 * The v3 per-measure key byte is a signed count: positive = sharps,
 * negative = flats (reference reader comment: "+ is sharps, - is flats").
 * 0 = no key signature — the importer emits NO KeySignature event for it
 * (03: absent = no key set, FR-3.1.2); it never fabricates a "C" event.
 */
const SHARP_KEYS: readonly string[] = [
  'C',
  'G',
  'D',
  'A',
  'E',
  'B',
  'F#',
  'C#',
];
const FLAT_KEYS: readonly string[] = [
  'C',
  'F',
  'Bb',
  'Eb',
  'Ab',
  'Db',
  'Gb',
  'Cb',
];

/**
 * The TEF-encodable key-signature vocabulary (P3.4; FR-3.1.2 entry).
 *
 * The circle-of-fifths tables above cover ±1..7 sharps/flats; this is
 * their deduplicated union in circle order (sharps side then flats
 * side, 'C' once). The key-entry UI offers exactly these — a key
 * outside the vocabulary has no TEF byte and would fail the serializer
 * at export (the codec stays the encodability authority; the model
 * layer does not check).
 *
 * ORDER (owner question, chord-list ordering lane — answered in
 * code): the key dropdowns render this array AS-IS, and its order IS
 * the circle of fifths — an understood order, KEPT as-is (05
 * FR-11.2 amendment). The chord lists sort alphabetically because
 * their source order is arbitrary authoring order; this list is
 * already "in some sort of understood order" and deliberately does
 * NOT take the alphabetical comparator.
 */
export const KEY_SIGNATURE_VOCABULARY: readonly string[] = [
  ...SHARP_KEYS,
  ...FLAT_KEYS.filter((key) => !SHARP_KEYS.includes(key)),
];

/**
 * Decode the v3 key-signature byte.
 *
 * @returns the key name, or `undefined` for 0 (no key) or out-of-range
 *   counts (|byte| > 7 — corrupt; the caller reports IR-3).
 */
export function keySignatureByteToName(byte: number): string | undefined {
  if (byte === 0) {
    return undefined;
  }
  if (byte > 0 && byte <= 7) {
    return SHARP_KEYS[byte];
  }
  if (byte < 0 && byte >= -7) {
    return FLAT_KEYS[-byte];
  }
  return undefined;
}

/**
 * Inverse of {@link keySignatureByteToName} for the P2.7 serializer
 * (P2.7 addition — the import half only ever needed the decode
 * direction).
 *
 * @returns the signed count byte for a key name, or `undefined` for a
 *   name outside the circle-of-fifths tables. 'C' maps to 0 — the TEF
 *   convention is "0 = no signature", so a 'C' key event does NOT
 *   survive an export round-trip (the serializer warns; 03 FR-3.1.2:
 *   absent = no key set, which is musically correct for C major).
 */
export function keySignatureNameToByte(name: string): number | undefined {
  const sharpIndex = SHARP_KEYS.indexOf(name);
  if (sharpIndex !== -1) {
    return sharpIndex; // 'C' → 0 (no-signature convention, see doc)
  }
  const flatIndex = FLAT_KEYS.indexOf(name);
  if (flatIndex > 0) {
    return -flatIndex;
  }
  return undefined;
}

/** v3 component-type bytes that are recognized non-note components
 *  (notes §10; reference reader switch). Anything else outside the
 *  note range is UNRECOGNIZED and rides the extras bag (IR-1) — the
 *  legacy `debt` writer's 0x3e population is exactly this case. */
export const V3_NON_NOTE_COMPONENT_TYPES: ReadonlySet<number> = new Set([
  0x33, // rest (decoded into the model — fret -1 — not merely skipped)
  0x35, // chord
  0x36, // line break
  0x37, // accent
  0x38, // crescendo
  0x39, // text event
  0x3d, // connection (bracket/slur line)
  0x75, // scale diagram
  0x78, // drum change
  0x7d, // spacing marker (first byte 0) / grace-note metadata (otherwise)
  0x7e, // voice change
  0xb6, // symbol
  0xb7, // ending
  0xbd, // beam break
  0xbe, // stem length
  0xf5, // chord-position / special symbol — owner-verified 2026-12-27
  // (Glory To His Name .tef + TablEdit screenshot): the fret field is a
  // symbol id, NOT a fret; TablEdit shows a symbol there, no fret number.
  // Not modeled — carried losslessly as v3-symbol extras (reemit splice).
  0xfd, // syncopation
  0xfe, // tempo change (decoded into the model tempo map)
]);

/** Kind labels for the recognized non-note v3 component types (extras). */
export const V3_COMPONENT_KINDS: Readonly<Record<number, string>> = {
  0x35: 'v3-chord',
  0x36: 'v3-line-break',
  0x37: 'v3-accent',
  0x38: 'v3-crescendo',
  0x39: 'v3-text-event',
  0x3d: 'v3-connection',
  0x75: 'v3-scale-diagram',
  0x78: 'v3-drum-change',
  0x7d: 'v3-spacing-or-grace-metadata',
  0x7e: 'v3-voice-change',
  0xb6: 'v3-symbol',
  0xb7: 'v3-ending',
  0xbd: 'v3-beam-break',
  0xbe: 'v3-stem-length',
  0xf5: 'v3-symbol',
  0xfd: 'v3-syncopation',
};
