/**
 * Document/song validation helpers (P1.1, 03 §Domain model).
 *
 * Structural checks only — the model module stays independent of the
 * instrument registry (registry-level cross-checks, e.g. "is this tuning
 * a known preset", live in `src/core/instruments/`). Pure TS, no DOM.
 */

import {
  isBendMagnitudeValue,
  isDynamicsCode,
  isDurationBase,
  isNoteEffectType,
  type NoteDuration,
} from './duration';
import { isRest } from './notes';
import { MAX_REPEAT_COUNT } from './repeats';
import type { Note, Song, TabDocument, Track } from './types';
import { isValidSlug } from '../util/slug';

export interface ValidationIssue {
  /** Dotted path to the offending value, e.g. "tracks[0].measures[2].voices[0].notes[1].fret". */
  readonly path: string;
  readonly message: string;
}

function isPowerOfTwo(value: number): boolean {
  return Number.isInteger(value) && value > 0 && (value & (value - 1)) === 0;
}

/**
 * Sixteenth-grid positions per measure — the unit of `ChordEvent.position`
 * (FR-11.1 beat position). Mirrors core/tef/position.ts's
 * positionsPerMeasure (notes §6 pin: 16 sixteenths per 4/4, scaled by
 * the time signature). The model layer stays dependency-free, so the
 * one-line formula is duplicated here with the cross-reference rather
 * than importing the layout/tef modules (they depend on the model, not
 * the reverse). The NOTE slot grid (layout/grid.ts) is a finer unit in
 * compound meters and deliberately NOT used here.
 */
function chordPositionsPerMeasure(
  numerator: number,
  denominator: number,
): number {
  return Math.max(1, Math.trunc((16 * numerator) / denominator));
}

/**
 * Onset slots per measure — the unit of `TextSection.slotOffset`
 * (§22). Mirrors core/tef/position.ts's slotsPerMeasure (the model
 * layer stays dependency-free: the one-line formula is duplicated
 * here with the cross-reference, the house convention for the
 * model/tef boundary). Denominator ≤ 4 → the sixteenth; ≥ 8 → the
 * denominator note.
 */
function textSlotsPerMeasure(numerator: number, denominator: number): number {
  const slotDenominator = denominator <= 4 ? 16 : denominator;
  return Math.max(1, Math.round((numerator / denominator) * slotDenominator));
}

/** Effective time signature at `measureIndex` (last event at or before
 *  the measure wins; 4/4 default — same semantics as the layout
 *  engine's resolveMeasureTimeSignatures, 03 authoritative-source
 *  rule). */
function effectiveTimeSignatureAt(
  events: readonly {
    measureIndex: number;
    numerator: number;
    denominator: number;
  }[],
  measureIndex: number,
): { numerator: number; denominator: number } {
  let current = { numerator: 4, denominator: 4 };
  for (const event of [...events].sort(
    (a, b) => a.measureIndex - b.measureIndex,
  )) {
    if (event.measureIndex <= measureIndex) {
      current = event;
    }
  }
  return current;
}

/**
 * Upper-bound check for document-level event indices (P1 review item 6):
 * a tempo/time/key/chord event at `measureIndex` beyond the last measure
 * of ANY track references a measure that does not exist. The bound is the
 * MAXIMUM measure count across tracks — document-level events span the
 * whole song, so the longest track defines the valid range. Judgment
 * call: `measureIndex === maxMeasureCount` is also flagged (index N in an
 * N-measure document points past the last measure).
 */
function validateMeasureIndexUpperBound(
  measureIndex: number,
  maxMeasureCount: number,
  basePath: string,
  issues: ValidationIssue[],
): void {
  if (
    Number.isInteger(measureIndex) &&
    measureIndex >= 0 &&
    measureIndex >= maxMeasureCount
  ) {
    issues.push({
      path: `${basePath}.measureIndex`,
      message: `measureIndex ${measureIndex} exceeds the document's ${maxMeasureCount} measure(s)`,
    });
  }
}

function isIsoDate(value: string): boolean {
  return !Number.isNaN(Date.parse(value));
}

function validateDuration(
  duration: NoteDuration,
  path: string,
  issues: ValidationIssue[],
): void {
  if (!isDurationBase(duration.base)) {
    issues.push({
      path: `${path}.base`,
      message: `unknown duration base "${duration.base}"`,
    });
  }
  if (![0, 1, 2].includes(duration.dots)) {
    issues.push({ path: `${path}.dots`, message: `dots must be 0, 1 or 2` });
  }
  if (typeof duration.triplet !== 'boolean') {
    issues.push({
      path: `${path}.triplet`,
      message: 'triplet must be a boolean',
    });
  }
}

function validateNote(
  note: Note,
  stringCount: number,
  path: string,
  issues: ValidationIssue[],
): void {
  // A rest ignores its string value (03 §Notes on fidelity), so the
  // string-range check applies to fretted notes only. A rest is exactly
  // `fret === -1` (notes.ts isRest); every other negative fret is a
  // near-miss rest (-2, -1.5, …) and gets the rest-specific message.
  // Non-negative non-integers (2.5) get the plain fret check. Every
  // branch below is reachable (P1 review item 3 — the old `else if`
  // under isRest could never fire).
  if (!isRest(note)) {
    if (note.fret < 0) {
      issues.push({
        path: `${path}.fret`,
        message: `fret ${note.fret} is not a valid rest: rests must be the integer -1; all other frets must be non-negative integers`,
      });
    } else if (!Number.isInteger(note.fret)) {
      issues.push({
        path: `${path}.fret`,
        message: `fret ${note.fret} must be a non-negative integer`,
      });
    }
    if (
      !Number.isInteger(note.string) ||
      note.string < 0 ||
      note.string >= stringCount
    ) {
      issues.push({
        path: `${path}.string`,
        message: `string index ${note.string} outside 0..${stringCount - 1}`,
      });
    }
  }
  validateDuration(note.duration, `${path}.duration`, issues);
  if (note.tie !== undefined) {
    if (
      typeof note.tie.starts !== 'boolean' ||
      typeof note.tie.stops !== 'boolean'
    ) {
      issues.push({
        path: `${path}.tie`,
        message: 'tie flags must be booleans',
      });
    } else if (note.tie.starts && note.tie.stops) {
      // A single note cannot both start and stop a tie (P1 review
      // item 5) — that is either two ties collapsed or a data error.
      issues.push({
        path: `${path}.tie`,
        message: 'a note cannot both start and stop a tie',
      });
    }
  }
  if (note.dynamics !== undefined && !isDynamicsCode(note.dynamics)) {
    issues.push({
      path: `${path}.dynamics`,
      message: `dynamics ${note.dynamics} outside TEF range 0..7`,
    });
  }
  if (note.effect !== undefined) {
    if (!isNoteEffectType(note.effect.type)) {
      issues.push({
        path: `${path}.effect.type`,
        message: `unknown effect type "${note.effect.type}"`,
      });
    }
    // P3.2 (FR-4.1): the effect value is the bend magnitude — a
    // fraction of a whole tone (notes §11). Permissive by design: any
    // technique may carry a value in the model shape (03 `Note.effect`
    // is generic); only the bend/release renderers consume it. The
    // check is the boundary: finite and > 0, never NaN/negative.
    if (
      note.effect.value !== undefined &&
      !isBendMagnitudeValue(note.effect.value)
    ) {
      issues.push({
        path: `${path}.effect.value`,
        message: `effect value ${note.effect.value} must be a finite number > 0 (bend magnitude = fraction of a whole tone, notes §11)`,
      });
    }
  }
}

function validateTrack(
  track: Track,
  index: number,
  issues: ValidationIssue[],
): void {
  const basePath = `tracks[${index}]`;
  if (track.id.trim() === '') {
    issues.push({
      path: `${basePath}.id`,
      message: 'track id must not be empty',
    });
  }
  if (track.name.trim() === '') {
    issues.push({
      path: `${basePath}.name`,
      message: 'track name must not be empty',
    });
  }
  const instrument = track.instrument;
  if (instrument.kind !== 'fretted') {
    issues.push({
      path: `${basePath}.instrument.kind`,
      message: `instrument kind "${instrument.kind}" is out of v1 scope (fretted only)`,
    });
  }
  if (instrument.instrumentId.trim() === '') {
    issues.push({
      path: `${basePath}.instrument.instrumentId`,
      message: 'instrumentId must not be empty',
    });
  }
  const strings = instrument.tuning.strings;
  if (strings.length === 0) {
    issues.push({
      path: `${basePath}.instrument.tuning.strings`,
      message: 'tuning must have at least one string',
    });
  }
  if (
    instrument.tuning.names !== undefined &&
    instrument.tuning.names.length !== strings.length
  ) {
    issues.push({
      path: `${basePath}.instrument.tuning.names`,
      message: 'tuning names length must match strings length',
    });
  }
  if (
    instrument.capo !== undefined &&
    (!Number.isInteger(instrument.capo) || instrument.capo < 0)
  ) {
    issues.push({
      path: `${basePath}.instrument.capo`,
      message: 'capo must be a non-negative integer',
    });
  }
  if (
    instrument.droneString !== undefined &&
    (!Number.isInteger(instrument.droneString) ||
      instrument.droneString < 0 ||
      instrument.droneString >= strings.length)
  ) {
    issues.push({
      path: `${basePath}.instrument.droneString`,
      message: 'droneString index outside the tuning',
    });
  }
  if (
    instrument.courses !== undefined &&
    (!Number.isInteger(instrument.courses) || instrument.courses < 1)
  ) {
    issues.push({
      path: `${basePath}.instrument.courses`,
      message: 'courses must be a positive integer',
    });
  }

  track.measures.forEach((measure, measureIndex) => {
    const measurePath = `${basePath}.measures[${measureIndex}]`;
    if (!['treble', 'tab', 'none'].includes(measure.clef)) {
      issues.push({
        path: `${measurePath}.clef`,
        message: `unknown clef "${measure.clef}"`,
      });
    }
    if (measure.voices.length === 0) {
      issues.push({
        path: `${measurePath}.voices`,
        message:
          'measure must have at least one voice (v1: single voice per measure)',
      });
    }
    measure.voices.forEach((voice, voiceIndex) => {
      voice.notes.forEach((note, noteIndex) => {
        // P1 review item 5: stopping a tie on the FIRST note of a voice
        // is nonsense — no note precedes it to tie from. (A `starts: true`
        // on the last note is not flagged: cross-voice ties are out of
        // v1 scope.)
        if (noteIndex === 0 && note.tie?.stops === true) {
          issues.push({
            path: `${measurePath}.voices[${voiceIndex}].notes[0].tie`,
            message:
              'the first note of a voice cannot stop a tie — no note precedes it',
          });
        }
        validateNote(
          note,
          strings.length,
          `${measurePath}.voices[${voiceIndex}].notes[${noteIndex}]`,
          issues,
        );
      });
    });
  });
}

/**
 * Validate a tab document (03 `TabDocument`). Returns one issue per
 * violation with a dotted path; an empty list means the document is
 * structurally sound.
 */
export function validateDocument(document: TabDocument): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const maxMeasureCount = document.tracks.reduce(
    (max, track) => Math.max(max, track.measures.length),
    0,
  );

  if (document.tempo.length === 0) {
    issues.push({
      path: 'tempo',
      message: 'tempo map must have at least one entry (initial BPM)',
    });
  }
  document.tempo.forEach((event, index) => {
    if (!Number.isInteger(event.measureIndex) || event.measureIndex < 0) {
      issues.push({
        path: `tempo[${index}].measureIndex`,
        message: 'tempo measureIndex must be a non-negative integer',
      });
    }
    validateMeasureIndexUpperBound(
      event.measureIndex,
      maxMeasureCount,
      `tempo[${index}]`,
      issues,
    );
    if (!Number.isFinite(event.bpm) || event.bpm <= 0) {
      issues.push({ path: `tempo[${index}].bpm`, message: 'bpm must be > 0' });
    }
  });

  document.timeSignatures.forEach((signature, index) => {
    const basePath = `timeSignatures[${index}]`;
    if (
      !Number.isInteger(signature.measureIndex) ||
      signature.measureIndex < 0
    ) {
      issues.push({
        path: `${basePath}.measureIndex`,
        message: 'measureIndex must be a non-negative integer',
      });
    }
    validateMeasureIndexUpperBound(
      signature.measureIndex,
      maxMeasureCount,
      basePath,
      issues,
    );
    if (!Number.isInteger(signature.numerator) || signature.numerator < 1) {
      issues.push({
        path: `${basePath}.numerator`,
        message: 'numerator must be a positive integer',
      });
    }
    if (!isPowerOfTwo(signature.denominator)) {
      issues.push({
        path: `${basePath}.denominator`,
        message: 'denominator must be a power of two',
      });
    }
  });

  document.keySignatures?.forEach((signature, index) => {
    if (
      !Number.isInteger(signature.measureIndex) ||
      signature.measureIndex < 0
    ) {
      issues.push({
        path: `keySignatures[${index}].measureIndex`,
        message: 'measureIndex must be a non-negative integer',
      });
    }
    validateMeasureIndexUpperBound(
      signature.measureIndex,
      maxMeasureCount,
      `keySignatures[${index}]`,
      issues,
    );
    if (signature.key.trim() === '') {
      issues.push({
        path: `keySignatures[${index}].key`,
        message: 'key must not be empty',
      });
    }
  });

  const existingTrackIds = new Set(document.tracks.map((track) => track.id));
  document.chords?.forEach((chord, index) => {
    if (!Number.isInteger(chord.measureIndex) || chord.measureIndex < 0) {
      issues.push({
        path: `chords[${index}].measureIndex`,
        message: 'measureIndex must be a non-negative integer',
      });
    }
    validateMeasureIndexUpperBound(
      chord.measureIndex,
      maxMeasureCount,
      `chords[${index}]`,
      issues,
    );
    if (chord.symbol.trim() === '') {
      issues.push({
        path: `chords[${index}].symbol`,
        message: 'chord symbol must not be empty',
      });
    }
    // P3.3 (FR-11.1): the beat position is a sixteenth-grid index
    // within the measure's time signature.
    const measureSignature = effectiveTimeSignatureAt(
      document.timeSignatures,
      chord.measureIndex,
    );
    if (
      !Number.isInteger(chord.position) ||
      chord.position < 0 ||
      chord.position >=
        chordPositionsPerMeasure(
          measureSignature.numerator,
          measureSignature.denominator,
        )
    ) {
      issues.push({
        path: `chords[${index}].position`,
        message: `position ${chord.position} is outside the measure's sixteenth grid`,
      });
    }
    if (chord.trackId !== undefined && !existingTrackIds.has(chord.trackId)) {
      issues.push({
        path: `chords[${index}].trackId`,
        message: `trackId "${chord.trackId}" does not name a track of the document`,
      });
    }
  });

  // P5.11 (06 §P5.11): repeat markers — shape checks only. Pairing is
  // NOT validated: an unpaired/interleaved marker is a legitimate
  // MID-EDIT state (the user opens a region before closing it) and the
  // pairing helper ignores what it cannot pair (repeats.ts contract) —
  // the glyph still renders, playback simply does not expand. The
  // bounds are the CARRY ENCODING's (P5.11 follow-up — the
  // truncation-lie closure): the serializer's canonical carry entry is
  // [kind][measureIndex LE16][count], so a count above 255 would
  // export a TRUNCATED byte (300 rides a byte saying 44) and a
  // measureIndex above 65535 would truncate the same way. The menu
  // vocabulary caps at 4, but the model bound is what the encoder can
  // write without lying. (The measureIndex bound is theoretical — the
  // document upper-bound rule below fires first for any document that
  // small — but it is the same lie, closed the same way.)
  const repeatKindsSeen = new Set<string>();
  document.repeats?.forEach((marker, index) => {
    const basePath = `repeats[${index}]`;
    if (!Number.isInteger(marker.measureIndex) || marker.measureIndex < 0) {
      issues.push({
        path: `${basePath}.measureIndex`,
        message: 'measureIndex must be a non-negative integer',
      });
    }
    if (Number.isInteger(marker.measureIndex) && marker.measureIndex > 0xffff) {
      issues.push({
        path: `${basePath}.measureIndex`,
        message: `measureIndex ${marker.measureIndex} exceeds the carry encoding's LE16 bound (65535)`,
      });
    }
    validateMeasureIndexUpperBound(
      marker.measureIndex,
      maxMeasureCount,
      basePath,
      issues,
    );
    if (marker.kind !== 'start' && marker.kind !== 'end') {
      issues.push({
        path: `${basePath}.kind`,
        message: `kind must be "start" or "end" (got ${String(marker.kind)})`,
      });
    }
    if (marker.count !== undefined) {
      if (
        !Number.isInteger(marker.count) ||
        marker.count < 1 ||
        marker.count > MAX_REPEAT_COUNT
      ) {
        issues.push({
          path: `${basePath}.count`,
          message: `count must be an integer in 1..${MAX_REPEAT_COUNT} (got ${String(marker.count)})`,
        });
      }
    }
    // At most one marker per (measureIndex, kind) — the model
    // contract (a measure may carry a start AND an end: the
    // one-measure repeat region).
    const slot = `${marker.measureIndex}:${String(marker.kind)}`;
    if (repeatKindsSeen.has(slot)) {
      issues.push({
        path: `${basePath}.measureIndex`,
        message: `duplicate ${String(marker.kind)} repeat marker at measure ${marker.measureIndex}`,
      });
    }
    repeatKindsSeen.add(slot);
  });

  // P5.12 (06 §P5.12): text sections — shape checks only. EMPTY text
  // is legal (the v3 corpus carries empty text-event bodies —
  // Blackberry Blossom; the UI's empty-commit deletes a line, but
  // imported empties ride losslessly). The NUL check mirrors the
  // serializer's assertNoNul: a TEF short string is NUL-terminated, so
  // an embedded NUL would truncate on re-read — the model refuses it
  // at the validation boundary instead of letting the serializer throw
  // on export (the v2 carry's length-delimited records CAN carry a
  // NUL byte; the corpus carries none). measureIndex follows the
  // document-event upper-bound rule (song-wide list — the longest
  // track defines the range); NO uniqueness constraint — several
  // lines may anchor at one measure (the carry is a label LIST).
  document.texts?.forEach((section, index) => {
    const basePath = `texts[${index}]`;
    if (typeof section.text !== 'string') {
      issues.push({
        path: `${basePath}.text`,
        message: 'text must be a string (empty is legal)',
      });
    } else if (section.text.includes('\u0000')) {
      issues.push({
        path: `${basePath}.text`,
        message:
          'text contains a NUL byte — TEF short strings are NUL-terminated; the export would truncate it',
      });
    }
    if (section.measureIndex !== undefined) {
      if (!Number.isInteger(section.measureIndex) || section.measureIndex < 0) {
        issues.push({
          path: `${basePath}.measureIndex`,
          message: 'measureIndex must be a non-negative integer',
        });
      } else {
        validateMeasureIndexUpperBound(
          section.measureIndex,
          maxMeasureCount,
          basePath,
          issues,
        );
      }
    }
    // §22: the within-measure slot offset rides the anchor measure's
    // slot grid (the layout's onset currency) — the chord-position
    // precedent, on the slot grid rather than the sixteenth grid.
    if (section.slotOffset !== undefined) {
      const slotSignature = effectiveTimeSignatureAt(
        document.timeSignatures,
        section.measureIndex ?? 0,
      );
      if (
        !Number.isInteger(section.slotOffset) ||
        section.slotOffset < 0 ||
        section.slotOffset >=
          textSlotsPerMeasure(
            slotSignature.numerator,
            slotSignature.denominator,
          )
      ) {
        issues.push({
          path: `${basePath}.slotOffset`,
          message: `slotOffset ${section.slotOffset} is outside the measure's slot grid`,
        });
      }
    }
  });

  // P3.3: the chord-definition catalog (TEF chord-defs section data —
  // tef-format-notes §18). Empty names are LEGAL here (unnamed defs are
  // real file data — NKY/OON/TWIW); only ChordEvent.symbol is
  // non-empty-enforced. Frets cap at the v3 note-fret bound (24): the
  // app's fret vocabulary cannot address higher, and no corpus def
  // exceeds 9.
  document.chordDefinitions?.forEach((definition, index) => {
    if (typeof definition.name !== 'string') {
      issues.push({
        path: `chordDefinitions[${index}].name`,
        message: 'name must be a string (empty = name-only shape, legal)',
      });
    }
    definition.frets?.forEach((fret, stringIndex) => {
      if (fret === null) {
        return;
      }
      if (!Number.isInteger(fret) || fret < 0 || fret > 24) {
        issues.push({
          path: `chordDefinitions[${index}].frets[${stringIndex}]`,
          message: `fret ${fret} is not null and not an integer in 0..24`,
        });
      }
    });
  });

  if (
    document.masterVolume !== undefined &&
    !Number.isFinite(document.masterVolume)
  ) {
    issues.push({
      path: 'masterVolume',
      message: 'masterVolume must be a finite number',
    });
  }

  if (document.tracks.length === 0) {
    issues.push({
      path: 'tracks',
      message: 'document must have at least one track',
    });
  }
  const trackIds = new Set<string>();
  document.tracks.forEach((track, index) => {
    validateTrack(track, index, issues);
    if (trackIds.has(track.id)) {
      issues.push({
        path: `tracks[${index}].id`,
        message: `duplicate track id "${track.id}"`,
      });
    }
    trackIds.add(track.id);
  });

  return issues;
}

export function isDocumentValid(document: TabDocument): boolean {
  return validateDocument(document).length === 0;
}

/**
 * Validate a song (03 `Song`): identity fields + the embedded document.
 */
export function validateSong(song: Song): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const field of ['id', 'accountId', 'title', 'slug'] as const) {
    if (song[field].trim() === '') {
      issues.push({ path: field, message: `${field} must not be empty` });
    }
  }
  if (!isValidSlug(song.slug)) {
    issues.push({
      path: 'slug',
      message: 'slug must be 3-64 chars of [a-z0-9_-] (FR-1.2.5)',
    });
  }
  if (!Number.isInteger(song.version) || song.version < 1) {
    issues.push({
      path: 'version',
      message: 'version must be a positive integer',
    });
  }
  if (!isIsoDate(song.createdAt)) {
    issues.push({ path: 'createdAt', message: 'createdAt is not ISO-8601' });
  }
  if (!isIsoDate(song.updatedAt)) {
    issues.push({ path: 'updatedAt', message: 'updatedAt is not ISO-8601' });
  }
  issues.push(...validateDocument(song.document));
  return issues;
}

export function isSongValid(song: Song): boolean {
  return validateSong(song).length === 0;
}
