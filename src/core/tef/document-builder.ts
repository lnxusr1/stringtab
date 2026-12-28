/**
 * Document assembly for TEF import (P2.6; onset posture amended for
 * the are_you_washed owner report).
 *
 * The wire is POSITIONED in both families, and the model is onset-based
 * (post-P3.6): every note carries an absolute onset slot. Import
 * therefore derives each note's onset from its decoded wire position —
 * NOT from duration-order accumulation (the P1-era posture dropped the
 * position and let layout re-derive placement from durations, which
 * misplaced pickup notes onto beat 1 and made chord stacks overflow
 * the grid guard). A pickup at position 8 in a 4/4 measure keeps onset
 * 8 (beat 3); the leading gap stays a HOLE (implicit rests are never
 * minted as rest entries — the layout renders bare staff).
 *
 * Grid conversion: v3 positions are sixteenth-grid units (16 per 4/4,
 * time-signature scaled). The model's onsets are SLOT units (the
 * layout grid): identical for simple meters (den ≤ 4), 2:1 in
 * denominator-8 compound meters. v2 positions ride a finer native grid
 * (256 units per 4/4, time-signature scaled — the parser reports it as
 * `positionGridSize`); the builder rescales by the grid ratio. A
 * measure whose wire positions do NOT all land on slot boundaries
 * (sub-slot precision the slot grid cannot express — the fine-grid
 * v2 population) keeps the legacy duration-driven placement: no
 * onsets for that measure, layout walks it cumulatively as before.
 *
 * Chord stacks: both families place simultaneous strings at one
 * position; the builder groups them into runs (an onset note plus
 * consecutive `chordMember` followers) and the width guard accounts
 * for them as ONE span per distinct onset (see buildMeasures).
 *
 * Track names: validate.ts rejects empty track names, and the corpus
 * carries several (Desperado, gt-banjo, tab-dooley track 0). Empty
 * names become a deterministic `Track <n>` fallback + a warning — the
 * file's emptiness is preserved in the import warnings, and the
 * serializer (P2.7) re-emits whatever the model carries.
 */

import { durationAsWholeNoteFraction } from '../model/duration';
import { isRest } from '../model/notes';
import type { Measure, Note } from '../model/types';
import { positionsPerMeasure, slotsPerMeasure } from './position';

/** A note's width in sixteenth-note units (the v3 native position
 *  grid; a whole note = 16). Malformed stored durations degrade to 0
 *  (the guard then refuses grouping) instead of throwing during
 *  import. */
function widthInSixteenths(note: Note): number {
  try {
    // The fraction is a RATIONAL (whole-note fractions): 1/4 for a
    // quarter → 4 sixteenths.
    const fraction = durationAsWholeNoteFraction(note.duration);
    return (fraction.numerator / fraction.denominator) * 16;
  } catch {
    return 0;
  }
}

/** A note's width in SLOT units (the model's onset grid). Same
 *  degrade-to-0 posture as {@link widthInSixteenths}. */
function widthInSlots(note: Note, slotsPerMeasureValue: number): number {
  try {
    const fraction = durationAsWholeNoteFraction(note.duration);
    return (fraction.numerator / fraction.denominator) * slotsPerMeasureValue;
  } catch {
    return 0;
  }
}

function sameDuration(a: Note, b: Note): boolean {
  return (
    a.duration.base === b.duration.base &&
    a.duration.dots === b.duration.dots &&
    a.duration.triplet === b.duration.triplet
  );
}
import type {
  ChordDefinition,
  ChordEvent,
  FrettedInstrumentRef,
  KeySignature,
  RepeatMarker,
  TabDocument,
  TempoEvent,
  TextSection,
  TimeSignature,
  Track,
} from '../model/types';

/** One decoded note placement, before grouping into measures. */
export interface DecodedNotePlacement {
  readonly measure: number;
  /** Ordering key: v3 sixteenth-grid position; v2 native position. */
  readonly position: number;
  /** Component index in the source file — stable tiebreak (chords keep
   *  file order). */
  readonly fileOrder: number;
  /** Size of the native position grid `position` is measured in.
   *  ABSENT for v3 (the builder derives positionsPerMeasure from the
   *  measure's time signature); the v2 parser sets it to the song's
   *  finer native grid (v2TsSize) — its positions do not live on the
   *  v3 grid. */
  readonly positionGridSize?: number;
  /** The model note, string index ALREADY converted to model internal
   *  order by the family parser (rests carry string 0 — ignored). */
  readonly note: Note;
}

export interface DecodedTrack {
  readonly id: string;
  /** Track name exactly as written (may be empty — the builder applies
   *  the deterministic fallback). */
  readonly name: string;
  readonly instrument: FrettedInstrumentRef;
  readonly measureCount: number;
  readonly notes: readonly DecodedNotePlacement[];
}

export interface BuildDocumentParams {
  readonly tempo: readonly TempoEvent[];
  readonly timeSignatures: readonly TimeSignature[];
  readonly keySignatures?: readonly KeySignature[];
  /** Decoded chord events (P3.3; tef-format-notes §18). Empty/absent →
   *  the document field stays absent (03 optional shape). */
  readonly chords?: readonly ChordEvent[];
  /** Decoded chord-definition catalog (P3.3). Empty/absent → absent. */
  readonly chordDefinitions?: readonly ChordDefinition[];
  /** Decoded text sections (P5.12; tef-format-notes §21): the v2
   *  texts-section entries + the v3 text-event bodies, both
   *  UNPOSITIONED. Empty/absent → the document field stays absent
   *  (03 optional shape). */
  readonly texts?: readonly TextSection[];
  /** Repeat markers derived from imported 0xb7 components
   *  (repeat-derive.ts — the conservative owner-verified rule).
   *  Empty/absent → the document field stays absent (03 optional
   *  shape). */
  readonly repeats?: readonly RepeatMarker[];
  readonly tracks: readonly DecodedTrack[];
}

export interface BuiltDocument {
  readonly document: TabDocument;
  readonly warnings: readonly string[];
}

function buildMeasures(
  measureCount: number,
  notes: readonly DecodedNotePlacement[],
  timeSignatures: readonly TimeSignature[],
): Track['measures'] {
  /** The measure's time signature (last event at or before the
   *  measure, else the first declared). Resolved once per measure and
   *  drives BOTH grids below: the v3 native position grid
   *  (positionsPerMeasure) and the model's slot/onset grid
   *  (slotsPerMeasure — the layout/grid.ts resolution, duplicated here
   *  per the house convention for the tef boundary). */
  const signatureOf = (measureIndex: number): TimeSignature => {
    let sig = timeSignatures[0];
    for (const event of timeSignatures) {
      if (event.measureIndex <= measureIndex) {
        sig = event;
      }
    }
    return sig ?? { measureIndex: 0, numerator: 4, denominator: 4 };
  };
  const positionsOf = (measureIndex: number): number =>
    positionsPerMeasure(
      signatureOf(measureIndex).numerator,
      signatureOf(measureIndex).denominator,
    );
  const slotsOf = (measureIndex: number): number =>
    slotsPerMeasure(
      signatureOf(measureIndex).numerator,
      signatureOf(measureIndex).denominator,
    );
  /** The measure's native position grid for one placement: v3 derives
   *  it from the measure's signature; v2 carries its finer grid on the
   *  placement (positionGridSize). */
  const nativeGridOf = (placement: DecodedNotePlacement): number =>
    placement.positionGridSize ?? positionsOf(placement.measure);
  /** Onset slot for one placement: the wire position rescaled onto the
   *  measure's slot grid (identity for v3 simple meters — the corpus
   *  default; exact 2:1 for denominator-8 compound; v2 native/16 per
   *  slot in 4/4). */
  const onsetOf = (placement: DecodedNotePlacement): number =>
    Math.floor(
      (placement.position * slotsOf(placement.measure)) /
        nativeGridOf(placement),
    );
  /** The onset the measure's LAST wire position floors onto — the
   *  §16e clamp target in onset terms (the serializer clamps
   *  overflowing starts onto the last position). floor((ppm−1)·slots
   *  /ppm) equals slots−1 for den ≤ 16, but at den ≥ 32 the wire grid
   *  is COARSER than the slot grid (positionsPerMeasure truncates
   *  while slotsPerMeasure rounds — 4/32: ppm 2 < slots 4), so the
   *  floored value is the honest clamp target for every meter. */
  const lastPositionOnsetOf = (measureIndex: number): number => {
    const positions = positionsOf(measureIndex);
    return Math.floor(((positions - 1) * slotsOf(measureIndex)) / positions);
  };
  /** Whether a placement's wire position lands EXACTLY on a slot
   *  boundary AND inside the measure. The explicit `position >= 0`
   *  is load-bearing: JS negative modulo happily calls a negative
   *  multiple of the slot unit "aligned" ((-16 × 16) % 256 === -0),
   *  minting a negative onset. A tsMove-shifted v2 successor can land
   *  there (the reference keeps tsMove alive within the measure —
   *  v2.ts); a negative position is not wire corruption (the
   *  reference's own shift arithmetic produces it), so the measure
   *  takes the LEGACY duration-driven placement instead — never a
   *  negative onset (layoutTrack refuses those outright). */
  const slotAlignedOf = (placement: DecodedNotePlacement): boolean =>
    placement.position >= 0 &&
    (placement.position * slotsOf(placement.measure)) %
      nativeGridOf(placement) ===
      0;
  const byMeasure = new Map<number, DecodedNotePlacement[]>();
  for (const placement of notes) {
    const bucket = byMeasure.get(placement.measure);
    if (bucket) {
      bucket.push(placement);
    } else {
      byMeasure.set(placement.measure, [placement]);
    }
  }
  const measures: Measure[] = [];
  for (let m = 0; m < measureCount; m++) {
    const bucket = byMeasure.get(m) ?? [];
    const ordered = [...bucket].sort(
      (a, b) => a.position - b.position || a.fileOrder - b.fileOrder,
    );
    // THE FINE-GRID FALLBACK: a measure whose wire positions do not
    // ALL land on slot boundaries carries sub-slot precision the slot
    // grid cannot express (the fine-grid population — sub-slot runs:
    // 32nd/64th notes in simple meters, where a 32nd is HALF a slot
    // in 4/4 and a 64th a quarter slot; compound-meter sixteenth/
    // triplet runs at quarter- and half-slot offsets —
    // Ban-AmazingGrace's 9/8 m4/m9). Such a measure keeps the legacy
    // duration-driven placement (no onsets — layout walks it
    // cumulatively, exactly as pre-onset-import); every other measure
    // gets absolute onsets from the wire positions.
    const slotAligned = ordered.every(slotAlignedOf);
    // Chord stacks (owner directive — the mockup stacks simultaneous
    // strings on one stem): both TEF families are POSITIONED on the
    // wire, so a stack is several components sharing one position.
    // After the (position, fileOrder) sort they are consecutive — the
    // later ones become chordMember notes of the run. Onsets derive
    // from positions, so stack members share their leader's onset
    // automatically (same position → same floor).
    //
    // THE AMBIGUITY GUARD: sub-16th durations make the sixteenth-grid
    // FLOOR collide (a sixty-fourth after a quarter floors onto the
    // quarter's position) — sequential notes, not a stack. A stack is
    // therefore only inferred when NEITHER side is sub-16th wide (the
    // floor collision always involves one). MIXED durations across the
    // stack's strings ARE a stack (owner-verified 2026-12-27,
    // Ban-AmazingGrace Banjo m4: the beat-1 brush strum carries
    // dotted-quarter / dotted-quarter / sixteenth on strings 0/1/2 —
    // the old "follower repeats the leader's duration" guard flattened
    // it and the sequential sum overflowed the 9/8 grid).
    const notes = ordered.map((placement) =>
      slotAligned
        ? { ...placement.note, onset: onsetOf(placement) }
        : placement.note,
    );
    // THE OVERFULL GUARD (onset-aware): a stack of k notes at one
    // position occupies ONE span, not k spans — the sequential-width
    // sum this guard used to run counted every strum string and threw
    // legitimate chord-stacked measures (are_you_washed Banjo (Lead)
    // m1: nine eighths, two sharing position 2) out of the import.
    // Accounting per the owner onset model: ONE span per distinct
    // onset = the widest note in the stack, clamped to the gap until
    // the next distinct onset (a run sustains until the next onset;
    // layout + deriveDurations clamp overlong runs — an overlapping
    // half-note bass under a beat-4 chord is TablEdit polyphony, not a
    // grid overflow). The clamped spans telescope to ≤ the grid for
    // in-range onsets (each span ≤ the gap to the next onset; the
    // gaps sum to last−first ≤ slots) — so for non-negative onsets
    // the refusal below is UNREACHABLE by telescoping; it stays as a
    // decode-regression tripwire: should a future change ever mint an
    // out-of-range onset (the negative-position edge slotAlignedOf
    // rejects), the measure fails here at import instead of poisoning
    // the model for layoutTrack.
    let overfull: boolean;
    if (!slotAligned) {
      // Legacy fine-grid measure: the P2.6 sequential accounting
      // (sixteenth units vs the v3 position grid) — grouping only
      // ever SHRINKS a measure's width, so a measure that fits
      // sequentially is safe to group.
      const sequentialWidth = ordered.reduce(
        (total, placement) => total + widthInSixteenths(placement.note),
        0,
      );
      overfull = sequentialWidth > positionsOf(m) + 1e-9;
    } else {
      const slots = slotsOf(m);
      let spanTotal = 0;
      for (let i = 0; i < ordered.length;) {
        const onset = onsetOf(ordered[i]);
        let widestInStack = 0;
        let j = i;
        while (j < ordered.length && onsetOf(ordered[j]) === onset) {
          widestInStack = Math.max(
            widestInStack,
            widthInSlots(ordered[j].note, slots),
          );
          j++;
        }
        const nextOnset = j < ordered.length ? onsetOf(ordered[j]) : slots;
        spanTotal += Math.min(widestInStack, nextOnset - onset);
        i = j;
      }
      overfull = spanTotal > slots + 1e-9;
    }
    for (let i = 1; !overfull && i < ordered.length; i++) {
      const previous = ordered[i - 1];
      const current = ordered[i];
      // THE CLAMP GUARD: the serializer's documented overflow
      // degradation (§16e) clamps overflowing starts onto the LAST
      // WIRE POSITION — in onset terms the last position's FLOORED
      // onset, floor((ppm−1)·slots/ppm). That equals slots−1 for
      // den ≤ 16 (v3 4/4 position 15, v2 native 240, 9/8 position
      // 17), but at den ≥ 32 the wire grid is COARSER than the slot
      // grid, so the comparison targets the floored value (2/32 →
      // onset 0, not 1; 16/64 → 12, not 15). The guard compares
      // ONSETS, not native positions (the old position comparison
      // let a v2 last-slot pile group — 240 ≠ 15 — while its
      // re-imported twin refused: asymmetric). Sequential notes
      // piled at the last position are not a stack; a genuine
      // last-position stack in a source file stays sequential (the
      // recorded residual — same posture as before chords).
    //
    // OWNER REFUTATION (2026-12-27, Ban-AmazingGrace): the residual
    // is wrong for genuine source stacks — TablEdit shows TWO
    // strings sounding together at beat 9 (the last eighth) of the
    // TablEdit m2/m3/m4 (internal 1/2/3). The exclusion therefore
    // stands only until the parked fractional-onset work item
    // (the slotAlignedOf half-slot gate + export-position
    // consistency) lands; at that point this onset condition is
    // removed and the beat-9 pairs group as stacks (m4's pair
    // follows automatically once the measure reaches onset mode).
      if (
        previous.position === current.position &&
        onsetOf(current) !== lastPositionOnsetOf(m) &&
        current.note.string !== previous.note.string &&
        !isRest(previous.note) &&
        !isRest(current.note) &&
        widthInSixteenths(previous.note) >= 1 &&
        widthInSixteenths(current.note) >= 1
      ) {
        notes[i] = { ...notes[i], chordMember: true };
      }
    }
    measures.push({
      clef: 'tab',
      voices: [{ notes }],
    });
  }
  return measures;
}

/**
 * Assemble the TabDocument from decoded tracks.
 *
 * All tracks share the song-level measure list (the TEF measures block
 * is song-level in both families), tempo map and signature events —
 * matching 03 (document-level authoritative lists).
 */
export function buildDocument(params: BuildDocumentParams): BuiltDocument {
  const warnings: string[] = [];
  const tracks: Track[] = params.tracks.map((decoded, index) => {
    let name = decoded.name;
    if (name.trim() === '') {
      name = `Track ${index + 1}`;
      warnings.push(
        `track ${index} has an empty name in the file; assigned fallback "${name}"`,
      );
    }
    return {
      id: decoded.id,
      name,
      instrument: decoded.instrument,
      // No TEF field for 03 `Track.connected` was identified during the
      // format deep-dive (notes §15 residual); imported tracks default
      // to connected.
      connected: true,
      measures: buildMeasures(
        decoded.measureCount,
        decoded.notes,
        params.timeSignatures,
      ),
    };
  });

  const document: TabDocument = {
    tempo: params.tempo,
    timeSignatures: params.timeSignatures,
    ...(params.keySignatures !== undefined
      ? { keySignatures: params.keySignatures }
      : {}),
    ...(params.chords !== undefined && params.chords.length > 0
      ? { chords: params.chords }
      : {}),
    ...(params.chordDefinitions !== undefined &&
    params.chordDefinitions.length > 0
      ? { chordDefinitions: params.chordDefinitions }
      : {}),
    ...(params.texts !== undefined && params.texts.length > 0
      ? { texts: params.texts }
      : {}),
    ...(params.repeats !== undefined && params.repeats.length > 0
      ? { repeats: params.repeats }
      : {}),
    tracks,
  };
  return { document, warnings };
}
