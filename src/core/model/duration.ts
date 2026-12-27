/**
 * TEF-semantic note durations (P1.1; 03 duration model aligned per
 * specs/tef-format-notes.md §6 "align the 03 duration model").
 *
 * The in-memory model expresses durations TEF-semantically — a base note
 * value, a dot count, and a triplet flag — so import→export round-trips
 * without loss. The TEF file encodes the same fact as a 5-bit class enum
 * (plus 3-bit dynamics in the same byte); the enum table below is the
 * pinned decode (notes §10). The codec boundary (P2.6/P2.7) converts at
 * the edge; the model never stores the raw enum.
 */

/** Base note values, whole-note denominators: whole=1, half=2, … 64th=64. */
export type DurationBase =
  | 'whole'
  | 'half'
  | 'quarter'
  | 'eighth'
  | 'sixteenth'
  | 'thirty-second'
  | 'sixty-fourth';

/** Number of dots added to the base value (0 = none, 2 = double dot). */
export type DotCount = 0 | 1 | 2;

/**
 * A duration in TEF semantics: base value + dots + triplet flag.
 * Triplets are a first-class flag (not a separate base) because the TEF
 * enum encodes them as class values (e.g. 2 = whole triplet).
 */
export interface NoteDuration {
  readonly base: DurationBase;
  readonly dots: DotCount;
  readonly triplet: boolean;
}

export const DURATION_BASES: readonly DurationBase[] = [
  'whole',
  'half',
  'quarter',
  'eighth',
  'sixteenth',
  'thirty-second',
  'sixty-fourth',
];

const BASE_WHOLE_NOTE_DENOMINATOR: Record<DurationBase, number> = {
  whole: 1,
  half: 2,
  quarter: 4,
  eighth: 8,
  sixteenth: 16,
  'thirty-second': 32,
  'sixty-fourth': 64,
};

export function isDurationBase(value: string): value is DurationBase {
  return (DURATION_BASES as readonly string[]).includes(value);
}

/** Exact rational as whole-note fraction (e.g. dotted quarter = 3/8). */
export interface Fraction {
  readonly numerator: number;
  readonly denominator: number;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** JSON-safe rendering for the guard's error message (a hostile
 *  document can carry ANY shape — Object.prototype.toString never
 *  throws where String() could). */
function describeDurationField(value: unknown): string {
  return typeof value === 'object' && value !== null
    ? Object.prototype.toString.call(value)
    : String(value);
}

/**
 * M1 guard (P3.5 review): the API stores documents as opaque JSON (02),
 * so a stored duration can be ANY shape — a bare number `duration: 1`
 * arrives here with `dots === undefined`, and the pre-guard arithmetic
 * produced NaN, which sent {@link gcd} into infinite recursion (stack
 * overflow: the server viewer .tef 500'd, and the learn view
 * white-screened on the shared link). The model's contract is a
 * well-formed {@link NoteDuration}; anything else is refused HERE —
 * the one funnel every consumer (layout, serializer placement) passes
 * through — with a RangeError the serializer wraps into its
 * TefSerializeError vocabulary (a named refusal, never a stack death).
 */
function assertRepresentableDuration(duration: NoteDuration): void {
  const candidate = duration as Partial<NoteDuration> | null | undefined;
  const base = candidate?.base;
  const dots = candidate?.dots;
  if (
    !isDurationBase(base as DurationBase) ||
    typeof dots !== 'number' ||
    !Number.isInteger(dots) ||
    dots < 0
  ) {
    throw new RangeError(
      `duration is not representable: base ${describeDurationField(base)}, ` +
        `dots ${describeDurationField(dots)}`,
    );
  }
}

/**
 * Duration as an exact fraction of a whole note.
 *
 * Dots accumulate: d dots multiply by (2^(d+1) − 1) / 2^d (1 dot = ×3/2,
 * 2 dots = ×7/4); triplets take two notes in the space of three (×2/3).
 * Kept exact (numerator/denominator) so layout arithmetic (P1.4) never
 * drifts on float error.
 *
 * @throws RangeError when the duration is not representable — malformed
 *   stored shapes (M1 guard) or dot counts that overflow the arithmetic
 *   (e.g. 1075 dots → Infinity). Callers that serve untrusted documents
 *   (the serializer) translate this into their own error vocabulary.
 */
export function durationAsWholeNoteFraction(duration: NoteDuration): Fraction {
  assertRepresentableDuration(duration);
  let numerator = 2 ** (duration.dots + 1) - 1;
  let denominator =
    BASE_WHOLE_NOTE_DENOMINATOR[duration.base] * 2 ** duration.dots;
  if (duration.triplet) {
    numerator *= 2;
    denominator *= 3;
  }
  // The guard above keeps the inputs sane; this belt catches the one
  // remaining overflow route (absurdly large integer dots → Infinity)
  // BEFORE gcd() — non-finite inputs recurse forever there.
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) {
    throw new RangeError(
      `duration is not representable: ${duration.dots} dots overflow the ` +
        `fraction arithmetic`,
    );
  }
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

/** Duration as a (possibly fractional) number of whole notes. */
export function durationInWholeNotes(duration: NoteDuration): number {
  const { numerator, denominator } = durationAsWholeNoteFraction(duration);
  return numerator / denominator;
}

/**
 * TEF duration class enum (notes §10, b0 bits 0-4). `undefined` means the
 * combination has no TEF enum value — the codec must preserve it via the
 * extras bag (IR-1) or reject it; it never silently degrades.
 */
const TEF_DURATION_CLASS_BY_KEY = new Map<string, number>([
  ['whole|0|false', 0],
  ['half|1|false', 1],
  ['whole|0|true', 2],
  ['half|0|false', 3],
  ['quarter|1|false', 4],
  ['half|0|true', 5],
  ['quarter|0|false', 6],
  ['eighth|1|false', 7],
  ['quarter|0|true', 8],
  ['eighth|0|false', 9],
  ['sixteenth|1|false', 10],
  ['eighth|0|true', 11],
  ['sixteenth|0|false', 12],
  ['thirty-second|1|false', 13],
  ['sixteenth|0|true', 14],
  ['thirty-second|0|false', 15],
  ['sixty-fourth|0|false', 18],
  ['half|2|false', 19],
  ['quarter|2|false', 22],
  ['eighth|2|false', 25],
  ['sixteenth|2|false', 28],
  ['whole|1|false', 31],
]);

function durationKey(duration: NoteDuration): string {
  return `${duration.base}|${duration.dots}|${duration.triplet}`;
}

/** TEF class enum for a duration, or `undefined` if not representable. */
export function toTefDurationClass(duration: NoteDuration): number | undefined {
  return TEF_DURATION_CLASS_BY_KEY.get(durationKey(duration));
}

/**
 * Inverse of {@link toTefDurationClass}: decode a TEF class enum value.
 * Returns `undefined` for unknown/out-of-range codes — the codec decides
 * (IR-1 extras bag vs IR-3 error), the model never guesses.
 */
export function fromTefDurationClass(code: number): NoteDuration | undefined {
  for (const [key, value] of TEF_DURATION_CLASS_BY_KEY) {
    if (value === code) {
      const [base, dots, triplet] = key.split('|');
      return {
        base: base as DurationBase,
        dots: Number(dots) as DotCount,
        triplet: triplet === 'true',
      };
    }
  }
  return undefined;
}

/**
 * TEF dynamics (notes §10, b0 bits 5-7): 0=fff … 7=ppp. The writer default
 * observed in the gt fixtures is 2 ('F').
 */
export type DynamicsCode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export const DYNAMICS_NAMES: readonly string[] = [
  'fff',
  'ff',
  'f',
  'mf',
  'mp',
  'p',
  'pp',
  'ppp',
];

export const DEFAULT_TEF_DYNAMICS: DynamicsCode = 2;

export function isDynamicsCode(value: number): value is DynamicsCode {
  return Number.isInteger(value) && value >= 0 && value <= 7;
}

/**
 * Note techniques (03 `Note.effect`). The `value` field carries magnitude
 * where the technique has one: bend / bend-release magnitude = fraction
 * in whole-tone units (TablEdit "1/4 bend" = 0.25, notes §11). The
 * vibrato/tap/artificial-harmonic entries joined at P2.6 (TEF effect1
 * codes 10/9/7 — zero corpus instances, exercised by the synthetic
 * technique fixtures, notes §5/§12); tremolo-bar covers effect1 code 11
 * (the reference maps it to tremolo-picking). Unrecognized TEF effects
 * ride the extras bag (IR-1), never this union.
 *
 * P3.2 (FR-4.1, notes §11/§15f): TEF component records carry NO bend
 * magnitude (b2 is zero corpus-wide; the reference maps effect1=Bend to
 * a fixed curve), so imported bends always arrive with `value`
 * undefined — direction-only. `value` is app-created data (the technique
 * menu's §11 vocabulary) and does NOT survive a TEF export (the
 * serializer warns; where TablEdit stores magnitudes is an open owner
 * question — tef-format-notes.md §17).
 *
 * P5.9 (06 §P5.9, TablEdit parity pass): the vocabulary grew a true
 * 'tremolo' — picking tremolo / re-articulation, TEF effect2 code 5
 * (TremUpOrDown). It is NOT 'tremolo-bar': the bar is the whammy-bar
 * event (TEF effect1 code 11, the double-arrow glyph), the tremolo is
 * the repeated-pick articulation ('trem.' band marker). The rest of
 * the P5.9 set: ghost-note, dead-note, let-ring, slap and staccato
 * have been in the union since P1.1 and tap joined at P2.6 (per
 * git log -S, P5.9 review round) — P5.9 gives them menu entry +
 * glyphs, not new fields. Tied notes are a SEPARATE model
 * construct (Note.tie, starts/stops) — not an effect.
 */
export type NoteEffectType =
  | 'bend'
  | 'bend-release'
  | 'slide'
  | 'hammer-on'
  | 'pull-off'
  | 'tremolo-bar'
  | 'tremolo'
  | 'vibrato'
  | 'tap'
  | 'dead-note'
  | 'let-ring'
  | 'staccato'
  | 'ghost-note'
  | 'palm-mute'
  | 'choke'
  | 'slap'
  | 'rasgueado'
  | 'natural-harmonic'
  | 'artificial-harmonic'
  | 'roll'
  | 'brush';

export const NOTE_EFFECT_TYPES: readonly NoteEffectType[] = [
  'bend',
  'bend-release',
  'slide',
  'hammer-on',
  'pull-off',
  'tremolo-bar',
  'tremolo',
  'vibrato',
  'tap',
  'dead-note',
  'let-ring',
  'staccato',
  'ghost-note',
  'palm-mute',
  'choke',
  'slap',
  'rasgueado',
  'natural-harmonic',
  'artificial-harmonic',
  'roll',
  'brush',
];

export interface NoteEffect {
  readonly type: NoteEffectType;
  /** Magnitude where defined (bend / bend-release = fraction of a
   *  whole tone, §11 vocabulary; undefined = direction-only glyph).
   *  Not representable in TEF — see the NoteEffectType doc. */
  readonly value?: number;
}

export function isNoteEffectType(value: string): value is NoteEffectType {
  return (NOTE_EFFECT_TYPES as readonly string[]).includes(value);
}

/**
 * Bend magnitude vocabulary (P3.2; specs/tef-format-notes.md §11 —
 * TablEdit parity): magnitudes are fractions in whole-tone units
 * ("1/4 bend" = push up 25% = quarter tone). FR-12.6.3 pins the label
 * vocabulary (1/4, 1/2, 3/4, 1, …); the "…" is deliberately open — the
 * model accepts ANY positive fraction ({@link isBendMagnitudeValue}),
 * this table only pins the labels the UI offers and the renderer
 * prints.
 */
export interface BendMagnitude {
  /** Printed ratio label (whole-tone units, FR-12.6.3). */
  readonly label: string;
  /** The magnitude as a fraction of a whole tone. */
  readonly value: number;
}

export const BEND_MAGNITUDE_VOCABULARY: readonly BendMagnitude[] = [
  { label: '1/4', value: 0.25 },
  { label: '1/2', value: 0.5 },
  { label: '3/4', value: 0.75 },
  { label: '1', value: 1 },
];

/** Whether an effect value is a legal magnitude: finite and > 0. */
export function isBendMagnitudeValue(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/**
 * The §11 label for a magnitude ("1/4", "1/2", "3/4", "1"), or
 * `undefined` for off-vocabulary values — the renderer then draws the
 * glyph WITHOUT a ratio label (direction-only) rather than inventing a
 * label. The UI only ever offers vocabulary values, so the undefined
 * branch is reachable only via hand-edited documents.
 */
export function bendMagnitudeLabel(value: number): string | undefined {
  return BEND_MAGNITUDE_VOCABULARY.find((entry) => entry.value === value)
    ?.label;
}
