import { describe, expect, it } from 'vitest';
import {
  BEND_MAGNITUDE_VOCABULARY,
  DEFAULT_TEF_DYNAMICS,
  DYNAMICS_NAMES,
  bendMagnitudeLabel,
  durationAsWholeNoteFraction,
  durationInWholeNotes,
  fromTefDurationClass,
  isBendMagnitudeValue,
  isDynamicsCode,
  isDurationBase,
  toTefDurationClass,
  type DotCount,
  type DurationBase,
  type NoteDuration,
} from './duration';

function duration(
  base: DurationBase,
  dots: DotCount = 0,
  triplet = false,
): NoteDuration {
  return { base, dots, triplet };
}

/** Every (base, dots, triplet) combination the TEF enum encodes
 *  (notes §10 b0 bits 0-4) — the round-trip domain. */
const TEF_REPRESENTABLE_DURATIONS: readonly [NoteDuration, number][] = [
  [duration('whole'), 0],
  [duration('half', 1), 1],
  [duration('whole', 0, true), 2],
  [duration('half'), 3],
  [duration('quarter', 1), 4],
  [duration('half', 0, true), 5],
  [duration('quarter'), 6],
  [duration('eighth', 1), 7],
  [duration('quarter', 0, true), 8],
  [duration('eighth'), 9],
  [duration('sixteenth', 1), 10],
  [duration('eighth', 0, true), 11],
  [duration('sixteenth'), 12],
  [duration('thirty-second', 1), 13],
  [duration('sixteenth', 0, true), 14],
  [duration('thirty-second'), 15],
  [duration('sixty-fourth'), 18],
  [duration('half', 2), 19],
  [duration('quarter', 2), 22],
  [duration('eighth', 2), 25],
  [duration('sixteenth', 2), 28],
  [duration('whole', 1), 31],
];

describe('durationInWholeNotes (TEF semantics, notes §13 pin)', () => {
  it('maps every base note value to its whole-note fraction', () => {
    expect(durationInWholeNotes(duration('whole'))).toBe(1);
    expect(durationInWholeNotes(duration('half'))).toBe(0.5);
    expect(durationInWholeNotes(duration('quarter'))).toBe(0.25);
    expect(durationInWholeNotes(duration('eighth'))).toBe(0.125);
    expect(durationInWholeNotes(duration('sixteenth'))).toBe(0.0625);
    expect(durationInWholeNotes(duration('thirty-second'))).toBe(0.03125);
    expect(durationInWholeNotes(duration('sixty-fourth'))).toBe(0.015625);
  });

  it('applies single dots as a 3/2 multiplier', () => {
    expect(durationInWholeNotes(duration('quarter', 1))).toBe(0.375);
    expect(durationInWholeNotes(duration('half', 1))).toBe(0.75);
    expect(durationInWholeNotes(duration('whole', 1))).toBe(1.5);
    expect(durationInWholeNotes(duration('eighth', 1))).toBe(0.1875);
    expect(durationInWholeNotes(duration('sixteenth', 1))).toBe(0.09375);
  });

  it('applies double dots as a 7/4 multiplier', () => {
    expect(durationInWholeNotes(duration('quarter', 2))).toBe(0.4375);
    expect(durationInWholeNotes(duration('eighth', 2))).toBe(0.21875);
    expect(durationInWholeNotes(duration('half', 2))).toBe(0.875);
    expect(durationInWholeNotes(duration('sixteenth', 2))).toBe(0.109375);
  });

  it('applies triplets as a 2/3 multiplier', () => {
    expect(durationInWholeNotes(duration('whole', 0, true))).toBeCloseTo(2 / 3);
    expect(durationInWholeNotes(duration('half', 0, true))).toBeCloseTo(1 / 3);
    expect(durationInWholeNotes(duration('quarter', 0, true))).toBeCloseTo(
      1 / 6,
    );
    expect(durationInWholeNotes(duration('eighth', 0, true))).toBeCloseTo(
      1 / 12,
    );
    expect(durationInWholeNotes(duration('sixteenth', 0, true))).toBeCloseTo(
      1 / 24,
    );
  });

  it('combines dots and triplets exactly (fraction form)', () => {
    // Dotted quarter triplet = 1/4 × 3/2 × 2/3 = 1/4 (exact, reduced).
    expect(durationAsWholeNoteFraction(duration('quarter', 1, true))).toEqual({
      numerator: 1,
      denominator: 4,
    });
    // Dotted quarter = 3/8 exact — no float drift for layout math (P1.4).
    expect(durationAsWholeNoteFraction(duration('quarter', 1))).toEqual({
      numerator: 3,
      denominator: 8,
    });
    // Double-dotted quarter = 7/16.
    expect(durationAsWholeNoteFraction(duration('quarter', 2))).toEqual({
      numerator: 7,
      denominator: 16,
    });
  });
});

describe('toTefDurationClass / fromTefDurationClass (pinned enum, notes §10)', () => {
  it('encodes each representable duration to its pinned TEF class value', () => {
    for (const [value, code] of TEF_REPRESENTABLE_DURATIONS) {
      expect(toTefDurationClass(value)).toBe(code);
    }
  });

  it('decodes each pinned TEF class value back to its duration', () => {
    for (const [value, code] of TEF_REPRESENTABLE_DURATIONS) {
      expect(fromTefDurationClass(code)).toEqual(value);
    }
  });

  it('round-trips every representable duration through the TEF enum', () => {
    for (const value of TEF_REPRESENTABLE_DURATIONS.map(([d]) => d)) {
      const code = toTefDurationClass(value);
      expect(code).toBeDefined();
      expect(fromTefDurationClass(code as number)).toEqual(value);
    }
  });

  it('returns undefined for combinations the TEF enum cannot encode', () => {
    // No enum value exists for these (notes §10): the codec must use the
    // extras bag (IR-1) or reject — never degrade silently.
    expect(toTefDurationClass(duration('whole', 2))).toBeUndefined();
    expect(
      toTefDurationClass(duration('thirty-second', 0, true)),
    ).toBeUndefined();
    expect(toTefDurationClass(duration('sixty-fourth', 1))).toBeUndefined();
  });

  it('returns undefined for unknown or out-of-range class codes', () => {
    expect(fromTefDurationClass(16)).toBeUndefined();
    expect(fromTefDurationClass(99)).toBeUndefined();
    expect(fromTefDurationClass(-1)).toBeUndefined();
  });
});

describe('duration base guard', () => {
  it('accepts the seven TEF base values', () => {
    for (const base of [
      'whole',
      'half',
      'quarter',
      'eighth',
      'sixteenth',
      'thirty-second',
      'sixty-fourth',
    ] as const) {
      expect(isDurationBase(base)).toBe(true);
    }
  });

  it('rejects unknown base values', () => {
    expect(isDurationBase('breve')).toBe(false);
    expect(isDurationBase('')).toBe(false);
  });
});

describe('M1 guard — malformed stored durations (P3.5 review)', () => {
  // The API stores documents as opaque JSON (02), so a stored duration
  // can be ANY shape. The pre-fix code computed NaN for a bare number
  // and gcd(NaN, NaN) recursed until the stack died (server viewer .tef
  // 500 + learn-view white screen). The guard must throw a NAMED
  // RangeError instead — every malformed shape below used to hang or
  // stack-overflow.
  const MALFORMED_DURATIONS: [string, unknown][] = [
    ['a bare number (the reported shape)', 1],
    ['a bare string', 'quarter'],
    ['null', null],
    ['undefined', undefined],
    ['missing dots', { base: 'quarter', triplet: false }],
    ['missing base', { dots: 0, triplet: false }],
    ['unknown base', { base: 'breve', dots: 0, triplet: false }],
    [
      'an object base (JSON can store one)',
      { base: { evil: true }, dots: 0, triplet: false },
    ],
    [
      'non-finite dots (NaN)',
      { base: 'quarter', dots: Number.NaN, triplet: false },
    ],
    [
      'non-finite dots (Infinity)',
      { base: 'quarter', dots: Number.POSITIVE_INFINITY, triplet: false },
    ],
    ['fractional dots', { base: 'quarter', dots: 0.5, triplet: false }],
    ['negative dots', { base: 'quarter', dots: -1, triplet: false }],
    [
      'dots that overflow the arithmetic',
      { base: 'whole', dots: 1075, triplet: false },
    ],
  ];

  for (const [label, malformed] of MALFORMED_DURATIONS) {
    it(`refuses ${label} with a named RangeError (no stack overflow)`, () => {
      const poisoned = malformed as NoteDuration;

      expect(() => durationAsWholeNoteFraction(poisoned)).toThrow(RangeError);
      expect(() => durationAsWholeNoteFraction(poisoned)).toThrow(
        /duration is not representable/,
      );
      // The layout-facing funnel throws the same named error.
      expect(() => durationInWholeNotes(poisoned)).toThrow(RangeError);
    });
  }

  it('still accepts every well-formed duration (the guard is not a wall)', () => {
    for (const [value] of TEF_REPRESENTABLE_DURATIONS) {
      expect(() => durationAsWholeNoteFraction(value)).not.toThrow();
    }
  });
});

describe('TEF dynamics (notes §10, b0 bits 5-7)', () => {
  it('names the eight dynamics codes 0=fff .. 7=ppp', () => {
    expect(DYNAMICS_NAMES).toEqual([
      'fff',
      'ff',
      'f',
      'mf',
      'mp',
      'p',
      'pp',
      'ppp',
    ]);
  });

  it('pins the writer default observed in the gt fixtures (2 = F)', () => {
    expect(DEFAULT_TEF_DYNAMICS).toBe(2);
    expect(DYNAMICS_NAMES[DEFAULT_TEF_DYNAMICS]).toBe('f');
  });

  it('validates the 0..7 integer range', () => {
    for (let code = 0; code <= 7; code += 1) {
      expect(isDynamicsCode(code)).toBe(true);
    }
    expect(isDynamicsCode(8)).toBe(false);
    expect(isDynamicsCode(-1)).toBe(false);
    expect(isDynamicsCode(2.5)).toBe(false);
  });
});

describe('bend magnitude vocabulary (P3.2, FR-4.1/FR-12.6.3, notes §11)', () => {
  it('pins the TablEdit whole-tone fraction vocabulary with labels', () => {
    // §11: "1/4 bend" = push up 25% = quarter tone; the vocabulary
    // FR-12.6.3 prints is 1/4, 1/2, 3/4, 1.
    expect(BEND_MAGNITUDE_VOCABULARY).toEqual([
      { label: '1/4', value: 0.25 },
      { label: '1/2', value: 0.5 },
      { label: '3/4', value: 0.75 },
      { label: '1', value: 1 },
    ]);
  });

  it('labels every vocabulary value and nothing else', () => {
    expect(bendMagnitudeLabel(0.25)).toBe('1/4');
    expect(bendMagnitudeLabel(0.5)).toBe('1/2');
    expect(bendMagnitudeLabel(0.75)).toBe('3/4');
    expect(bendMagnitudeLabel(1)).toBe('1');
    // Off-vocabulary values get NO label — the renderer draws the
    // glyph direction-only rather than inventing notation.
    expect(bendMagnitudeLabel(0.3)).toBeUndefined();
    expect(bendMagnitudeLabel(2)).toBeUndefined();
  });

  it('accepts any finite positive magnitude (the vocabulary is a UI table, not a wall)', () => {
    // FR-12.6.3's "…" keeps the vocabulary open: 1/8, 5/4 etc. are
    // legal model values even though the menu does not offer them.
    expect(isBendMagnitudeValue(0.125)).toBe(true);
    expect(isBendMagnitudeValue(1.25)).toBe(true);
    expect(isBendMagnitudeValue(0)).toBe(false);
    expect(isBendMagnitudeValue(-0.5)).toBe(false);
    expect(isBendMagnitudeValue(Number.NaN)).toBe(false);
    expect(isBendMagnitudeValue(Number.POSITIVE_INFINITY)).toBe(false);
  });
});
