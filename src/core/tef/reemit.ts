/**
 * Extras re-emission strategy for the P2.7 serializer.
 *
 * THE REEMIT DECISION (task-decided 2026-12-21, recorded in
 * tef-format-notes.md §16): every extras entry kind carries a reemit
 * hint. Where BOTH strategies are valid — the content is regenerable
 * from the model AND the raw span is available — the serializer prefers
 * MODEL REGENERATION over span-splicing: the document is the contract,
 * not the source file (an edited note must export as edited, never as
 * the stale source bytes). Spans contribute only what the model cannot
 * regenerate (the unmodeled bytes themselves), merged field-by-field
 * into the regenerated record; entries that cannot be placed at all
 * (stale positions, unencodable v2 constructs) are CARRIED in the
 * serialize result, hex-exact, instead of being silently dropped (IR-1
 * spirit: preserve, never lose silently).
 *
 * Strategy vocabulary:
 * - `regenerate`  — derived structure; the writer recomputes it (the
 *                   source span is redundant and would fight the new
 *                   layout: section-offset table).
 * - `splice`      — re-emit the raw span bytes verbatim at the structurally
 *                   correct place (hex-exact against the source).
 * - `merge`       — regenerate the record from the model, then patch in
 *                   the span's unmodeled bytes (model fields win).
 * - `migrate`     — v2 construct with a DECODED v3 counterpart: re-encode
 *                   into the v3 layout (text bodies, notes blob, track
 *                   fields' decoded positions).
 * - `carry`       — cannot be represented in v3 (or its placement is
 *                   stale): preserved hex-exact in the serialize result's
 *                   carriedExtras + a warning (documented loss from the
 *                   file, never from the report).
 * - `drop`        — redundant with data the model already carries (the
 *                   v2 time-signature-change components live in the
 *                   document's timeSignatures; re-emitting would
 *                   double-report).
 */

import type { NoteEffectType } from '../model/duration';
import { fromTefDurationClass } from '../model/duration';
import {
  EFFECT1_MODEL_MAP,
  EFFECT2_MODEL_MAP,
  EFFECT3_MODEL_MAP,
} from './tables';
import { TefSerializeError, type TefExtrasEntry } from './types';

export type ReemitStrategy =
  'regenerate' | 'splice' | 'merge' | 'migrate' | 'carry' | 'drop';

/** The per-kind hint table (the decision, codified). */
export const REEMIT_STRATEGY: Readonly<Record<string, ReemitStrategy>> = {
  // ---- Family A structural (v3 import) ----
  'v3-preamble': 'merge', // residual bytes spliced; BPM field from the model
  'v3-section-table': 'regenerate', // offsets shift with the new layout
  'v3-header-residual': 'splice', // 144..255 verbatim (constants validated)
  'v3-text-event-body': 'splice', // text-events section bodies verbatim (legacy path —
  //   P5.12 §21: the model owns the section when document.texts is
  //   defined; the bodies then REGENERATE from the model and the bag
  //   entries are consumed, not spliced)
  'v3-chord-definitions': 'splice', // P3.3: the section REGENERATES from the model catalog (§18c); the
  //   splice strategy remains for the no-catalog fallback (undecodable structSize).
  'v3-track-fields': 'merge', // model fields win; non-model bytes spliced
  'v3-print-footer': 'splice',
  'v3-page-header-1': 'splice',
  'v3-page-header-2': 'splice',
  'v3-reading-list-entry': 'splice',
  // ---- Family A component records (v3 import) ----
  'v3-unknown-component': 'splice', // e.g. the debt writer's 0x3e population
  'v3-chord': 'splice', // P3.3: decoded components leave the bag (model events); these are the UNDECODED remainder (§18c)
  'v3-line-break': 'splice',
  'v3-accent': 'splice',
  'v3-crescendo': 'splice',
  'v3-text-event': 'splice',
  'v3-connection': 'splice',
  'v3-scale-diagram': 'splice',
  'v3-drum-change': 'splice',
  'v3-spacing-or-grace-metadata': 'splice',
  'v3-voice-change': 'splice',
  'v3-symbol': 'splice',
  'v3-ending': 'splice',
  'v3-beam-break': 'splice',
  'v3-stem-length': 'splice',
  'v3-syncopation': 'splice',
  'v3-note-unmodeled': 'merge', // unmodeled note bytes merged into the record
  'v3-rest-unmodeled': 'merge',
  'v3-tempo-change-extra': 'merge',
  // ---- Family B (v2 import) — v2→v3 migration (notes §16) ----
  'v2-text': 'migrate', // → v3 text-events section (decoded layout). P5.12
  //   (§21): the model OWNS the text — document.texts is the single
  //   source of truth; the serializer consumes the bag entries when
  //   the model defines the section (no double carry). The legacy
  //   migration path (texts absent) re-encodes the decoded bodies.
  'v2-notes-blob': 'migrate', // → v3 metadata notes string
  'v2-track-fields': 'migrate', // midi/pan/volume → decoded v3 positions;
  //   the unattributed type/flags bytes additionally ride as carry
  'v2-note-flags': 'carry', // data[5] note bytes + non-gesture data[4]
  //   bytes + type-bit-5 flag: data[5] stays unattributed (the §23
  //   retirement stands — owner TablEdit shows no ghost/let-ring/slap;
  //   the bit5⟺data[5]≠0 signature stands), a data[4] value outside the
  //   confirmed gesture set is unattributed too, and the flag is
  //   unattributed, NOT a fret offset (§15c amendment). The data[4]
  //   GESTURE values (1/2/3/5 = h/p/slide/brush) are attributed on the
  //   model (§23 amendment) and re-encode v3-native through the effect1
  //   slot — they never reach this carry; the unattributed remainder
  //   has no v3 slot without inventing semantics and rides hex-exact.
  'v2-time-signature-change': 'drop', // redundant: the model carries it
  'v2-repeat': 'carry', // no decoded v3 counterpart (0xb7 ending is a
  //   semantic guess — clean-room rule: don't invent)
  'v2-repeat-ending': 'carry',
  'v2-percussion-track': 'carry', // IR-2: outside the fretted model; v3 has
  'v2-percussion-note': 'carry', //   no decoded percussion structure
  'v2-percussion-section': 'carry',
  'v2-rhythm-section': 'carry',
  'v2-chord': 'carry', // P3.3: decoded chord components leave the bag (model events); these are the
  'v2-chord-definition': 'carry', //   UNDECODED remainder (§18c). Definition records that align with the
  //   regenerated catalog are consumed, not carried (§18c).
  'v2-scale-diagram': 'carry',
  'v2-scale-special-syncopation': 'carry',
  'v2-voice-drum-crescendo': 'carry',
  'v2-unknown-component': 'carry', // v2-encoded bytes cannot be re-spliced
  //   into a v3 stream (the parser would misread them)
};

/** Strategy for a kind, defaulting to carry (unknown kinds are preserved,
 *  never dropped — IR-1). */
export function strategyForKind(kind: string): ReemitStrategy {
  return REEMIT_STRATEGY[kind] ?? 'carry';
}

/** Kinds whose spans may not land in the file and ride as carried extras. */
export function isCarryKind(kind: string): boolean {
  return strategyForKind(kind) === 'carry';
}

// ---------------------------------------------------------------------------
// Region parsing + span description (merge matching)
// ---------------------------------------------------------------------------

/**
 * The parser stamps component-derived extras regions as
 * `track T, measure M, position P` (optionally suffixed ` (note)`).
 * The serializer owns both sides of that format; the parse is exact.
 */
export interface ComponentRegion {
  readonly trackIndex: number;
  readonly measure: number;
  readonly position: number;
}

const COMPONENT_REGION_RE =
  /^track (\d+), measure (\d+), position (\d+)(?: \(note\))?$/;

export function parseComponentRegion(
  region: string | undefined,
): ComponentRegion | null {
  if (region === undefined) {
    return null;
  }
  const match = COMPONENT_REGION_RE.exec(region);
  if (match === null) {
    return null;
  }
  return {
    trackIndex: Number(match[1]),
    measure: Number(match[2]),
    position: Number(match[3]),
  };
}

/** What the parser would decode from a 12-byte v3 component record. */
export interface NoteSpanDescription {
  readonly fret: number;
  readonly durationClass: number;
  readonly durationBase: string;
  readonly durationDots: number;
  readonly durationTriplet: boolean;
  readonly dynamics: number;
  readonly effectType: NoteEffectType | undefined;
  readonly tieStarts: boolean;
  readonly tieStops: boolean;
  readonly hasTie: boolean;
}

/**
 * Describe a 12-byte v3 record span the way the P2.6 parser would —
 * used to MATCH merge candidates against model notes (the model alone
 * cannot tell which notes carried unmodeled bytes). Returns `null` for
 * spans that are not decodable note records (defensive: a mis-tagged
 * entry then falls through to carry instead of corrupting a merge).
 */
export function describeNoteSpan(span: Uint8Array): NoteSpanDescription | null {
  if (span.byteLength !== 12) {
    return null;
  }
  const type = span[4];
  // 0x33 is the rest component marker — the parser tests the FULL byte
  // (its type-low bits, 19, fall inside the note range). Reject it
  // structurally: a mis-tagged rest must fall through to carry, never
  // describe a fret-18 note that a real note entry could match.
  if (type === 0x33) {
    return null;
  }
  const typeLow = type & 0x1f;
  if (typeLow < 1 || typeLow > 25) {
    return null;
  }
  const durationClass = span[5] & 0x1f;
  const duration = fromTefDurationClass(durationClass);
  if (duration === undefined) {
    return null;
  }
  const b1 = span[6];
  const b3 = span[8];
  const effect1Code = b1 & 0x0f;
  const effect2Code = b3 & 0x0f;
  const effect3Code = (b3 >> 4) & 0x0f;
  let effectType: NoteEffectType | undefined;
  const slots: [number, Readonly<Record<number, NoteEffectType>>][] = [
    [effect1Code, EFFECT1_MODEL_MAP],
    [effect2Code, EFFECT2_MODEL_MAP],
    [effect3Code, EFFECT3_MODEL_MAP],
  ];
  for (const [code, map] of slots) {
    if (code === 0) {
      continue;
    }
    const mapped = map[code];
    if (mapped !== undefined && effectType === undefined) {
      effectType = mapped;
    }
  }
  const b6 = span[11];
  const tieFlag = (b6 & 0x20) !== 0;
  const tieDirectionBit = (b6 & 0x02) !== 0;
  return {
    fret: typeLow - 1,
    durationClass,
    durationBase: duration.base,
    durationDots: duration.dots,
    durationTriplet: duration.triplet,
    dynamics: (span[5] >> 5) & 0x07,
    effectType,
    tieStarts: tieFlag && !tieDirectionBit,
    tieStops: tieFlag && tieDirectionBit,
    hasTie: tieFlag,
  };
}

/** Duration-class description of a rest span (0x33 record). */
export function describeRestSpan(span: Uint8Array): number | null {
  if (span.byteLength !== 12 || span[4] !== 0x33) {
    return null;
  }
  const durationClass = span[5] & 0x1f;
  return fromTefDurationClass(durationClass) === undefined
    ? null
    : durationClass;
}

// ---------------------------------------------------------------------------
// Effect code helpers (model effect type → file codes)
// ---------------------------------------------------------------------------

function reverseMap(
  map: Readonly<Record<number, NoteEffectType>>,
): Map<NoteEffectType, number> {
  const reversed = new Map<NoteEffectType, number>();
  for (const key of Object.keys(map)) {
    const code = Number(key);
    const type = map[code];
    // First (lowest) code wins per type — deterministic.
    if (!reversed.has(type)) {
      reversed.set(type, code);
    }
  }
  return reversed;
}

const EFFECT1_CODE_BY_TYPE = reverseMap(EFFECT1_MODEL_MAP);
const EFFECT2_CODE_BY_TYPE = reverseMap(EFFECT2_MODEL_MAP);

/**
 * Which slot (1/2/3) the parser would have attributed an effect from,
 * given the span's codes — and whether that code maps at all. Mirrors
 * the P2.6 parser's attribution loop exactly.
 */
export function sourceAttributingSlot(
  e1: number,
  e2: number,
  e3: number,
): { slot: number; type: NoteEffectType } | null {
  const codes: [number, Readonly<Record<number, NoteEffectType>>][] = [
    [e1, EFFECT1_MODEL_MAP],
    [e2, EFFECT2_MODEL_MAP],
    [e3, EFFECT3_MODEL_MAP],
  ];
  for (let slot = 0; slot < codes.length; slot++) {
    const [code, map] = codes[slot];
    if (code === 0) {
      continue;
    }
    const mapped = map[code];
    if (mapped !== undefined) {
      return { slot: slot + 1, type: mapped };
    }
  }
  return null;
}

/** effect1 code for a model effect type (undefined for effect2-only types). */
export function effect1CodeFor(type: NoteEffectType): number | undefined {
  return EFFECT1_CODE_BY_TYPE.get(type);
}

/** effect2 code for a model effect type (undefined otherwise). */
export function effect2CodeFor(type: NoteEffectType): number | undefined {
  return EFFECT2_CODE_BY_TYPE.get(type);
}

// ---------------------------------------------------------------------------
// Byte helpers
// ---------------------------------------------------------------------------

/** Even-length, hex-only charset: parseInt would silently yield zero
 *  bytes on anything else, misplacing the span (IR-1: never corrupt).
 */
const HEX_SPAN_RE = /^(?:[0-9a-fA-F]{2})*$/;

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) {
    throw new TefSerializeError(`hex span has odd length ${hex.length}`);
  }
  if (!HEX_SPAN_RE.test(hex)) {
    throw new TefSerializeError(
      'hex span contains a non-hex character pair — the extras bag is ' +
        'corrupted (a silent zero fill would misplace the span)',
    );
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/** Split an extras bag by kind, preserving bag order within each kind. */
export function groupByKind(
  extras: readonly TefExtrasEntry[],
): Map<string, TefExtrasEntry[]> {
  const grouped = new Map<string, TefExtrasEntry[]>();
  for (const entry of extras) {
    const bucket = grouped.get(entry.kind);
    if (bucket) {
      bucket.push(entry);
    } else {
      grouped.set(entry.kind, [entry]);
    }
  }
  return grouped;
}
