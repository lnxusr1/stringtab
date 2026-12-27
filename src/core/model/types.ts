/**
 * Core document model (03 §Domain model, P1.1).
 *
 * Pure TypeScript, zero DOM dependencies (02 §Editor core). Types mirror the
 * TEF structure so import/export round-trips are stable for untouched
 * fields; durations follow TEF semantics per the pinned decode in
 * specs/tef-format-notes.md §10/§13 (see ./duration.ts).
 */

import type { DynamicsCode, NoteDuration, NoteEffect } from './duration';

/**
 * 0-based string index. Low→high by open pitch for NON-course
 * instruments (03 §Notes on fidelity); course-ordered (lower string of
 * each course first) for course instruments — see {@link Tuning}. Do not
 * assume index order equals pitch order for course instruments.
 */
export type StringIndex = number;

/** Tab clef per 03 `Measure.clef`; v1 renders the tab clef for fretted. */
export type ClefKind = 'treble' | 'tab' | 'none';

/** ISO-8601 timestamp string (03 `createdAt` / `updatedAt`). */
export type IsoDate = string;

/**
 * Per-string tuning (03 `Tuning`): semitone (MIDI) values.
 *
 * ⚠ ORDERING INVARIANT — NOT globally monotonic for course instruments
 * (P1 review item 1; 03 carries the old "indexed low→high" wording and
 * needs the same amendment at phase-end spec sync):
 *
 * - Non-course instruments (guitar, bass, banjo GDAE variant): strings
 *   are indexed low→high by open pitch, e.g. guitar standard = E2..E4 →
 *   [40, 45, 50, 55, 59, 64]. DOCUMENTED EXCEPTION (P5.14): REENTRANT
 *   tunings break pitch monotonicity while keeping the PHYSICAL string
 *   order — standard ukulele gCEA stores [67, 60, 64, 69] (G4 sits
 *   above C4). The model stores what the instrument IS (the fidelity
 *   precedent the course instruments set); index-driven consumers
 *   (layout, playback, TEF) never sort by pitch, so reentrant
 *   non-course instruments are safe.
 * - Course instruments (mandolin, banjo Open G): strings are stored in
 *   COURSE ORDER — the lower string of each course first, courses
 *   ordered low→high. Individual pitches need NOT ascend: the mandolin
 *   octave preset stores [55, 67, 62, 74, 69, 81, 76, 88] (G3 G4 D4 D5
 *   A4 A5 E5 E6) because the pinned course pairing [[0,1],[2,3],…]
 *   forces course-ordered storage — index 1 (G4) sits ABOVE index 2
 *   (D4).
 *
 * Downstream consumers (P1.4 layout, P2.6 course expansion) MUST NOT
 * assume `strings[i] < strings[i + 1]` for course instruments — derive
 * layout from the preset's `courses`/`droneStringIndex`, never from raw
 * index order.
 */
export interface Tuning {
  /** Open-string MIDI pitches. Low→high for non-course instruments;
   *  course-ordered (lower string of each course first) for course
   *  instruments — NOT guaranteed monotonic by pitch, see the interface
   *  doc. */
  readonly strings: readonly number[];
  /** Optional display names ("E", "A", ...), same length as `strings`. */
  readonly names?: readonly string[];
}

/** Tie flags on a note (TEF encodes tie flags in the component record's
 *  b1/b2 bytes — notes §10; exact bit semantics are confirmed at P2.6, the
 *  model keeps both flags so import/export round-trips without loss). */
export interface NoteTie {
  /** This note starts a tie into the next note of the same pitch. */
  readonly starts: boolean;
  /** This note ends a tie started by the previous note. */
  readonly stops: boolean;
}

/**
 * A fretted note (03 `Note`). A rest is a Note with `fret: -1`; its
 * `string` value is ignored (03 §Notes on fidelity).
 */
export interface Note {
  /** 0-based internal string index — low→high for non-course
   *  instruments, course-ordered for course instruments (see
   *  {@link Tuning}). */
  readonly string: StringIndex;
  /** Fret number; -1 = rest (string ignored). */
  readonly fret: number;
  /** TEF-semantic duration (03 duration model, aligned per notes §6). */
  readonly duration: NoteDuration;
  /** Tie flags for tied notes (FR-3.4.2). */
  readonly tie?: NoteTie;
  /** TEF dynamics (bits 5-7 of the duration byte; 0=fff .. 7=ppp). */
  readonly dynamics?: DynamicsCode;
  /** ABSOLUTE onset slot (owner model, post-P3.6): where the note
   *  starts on the measure's grid — timing is DERIVED from the spacing
   *  between onsets (a note sustains until the next onset, or the
   *  measure end), so deleting a note or rest re-times the neighbours
   *  instead of pulling them left or leaving a rest. Absent = legacy
   *  cumulative sequence (pre-onset cached documents render as before;
   *  every entry operation normalises a measure to onsets first). */
  readonly onset?: number;
  /** Chord member (owner directive, post-P3.6 — the mockup stacks two
   *  fret numbers on one stem): this note sounds at the SAME onset as
   *  the preceding note in its measure — a strum stop / chord stack.
   *  A run of consecutive chord members shares the preceding note's
   *  start slot and duration; the layout advances the measure cursor
   *  past the run once, and the group carries ONE stem/beam. Absent
   *  (undefined/false) = a sequential (onset) note. TEF carries these
   *  natively: both families' components are positioned, and the
   *  builder groups same-position components into runs (import),
   *  while the serializer re-emits a member at its group's position
   *  without advancing the cumulative cursor (export). */
  readonly chordMember?: boolean;
  /** Technique effect (03 `Note.effect`); bend `value` = fraction in
   *  whole-tone units (TablEdit "1/4 bend" = 0.25, notes §11). */
  readonly effect?: NoteEffect;
  /** Reserved — lyrics deferred to v2 (03 Q2). */
  readonly lyric?: string;
}

/** Ordered note sequence within a measure (03 `Voice`). */
export interface Voice {
  readonly notes: readonly Note[];
}

/** One measure (03 `Measure`): v1 is single-voice per measure (03 Q1). */
export interface Measure {
  readonly clef: ClefKind;
  readonly voices: readonly Voice[];
}

/** Fretted instrument reference on a track (03 `InstrumentRef`).
 *  Keyboard kind is a reserved extension point (02 §Instrument abstraction;
 *  piano removed in v0.11). */
export interface FrettedInstrumentRef {
  readonly kind: 'fretted';
  /** Registry key, e.g. "guitar", "banjo". */
  readonly instrumentId: string;
  readonly tuning: Tuning;
  /** Capo fret (FR-8.1.4); fret numbers stay as-written (notes §11). */
  readonly capo?: number;
  /** Number of courses for course-grouped instruments (mandolin/banjo). */
  readonly courses?: number;
  /** 0-based internal index of the banjo drone string (FR-8.2.2); excluded
   *  from course grouping. Pinned: drone = last index (notes §8/§10). */
  readonly droneString?: number;
}

export type InstrumentRef = FrettedInstrumentRef;

/** One track (03 `Track`). */
export interface Track {
  readonly id: string;
  readonly name: string;
  readonly instrument: InstrumentRef;
  /** TEF "connected" flag (03 `Track.connected`). */
  readonly connected: boolean;
  readonly measures: readonly Measure[];
}

/** Tempo map event (03 `TabDocument.tempo`): first entry = initial BPM. */
export interface TempoEvent {
  /** 0-based measure index the tempo takes effect at. */
  readonly measureIndex: number;
  /** Beats per minute, > 0. */
  readonly bpm: number;
}

/** Song-wide time-signature change event (03 `TabDocument.timeSignatures`);
 *  the effective per-measure value is computed by the layout engine (P1.4),
 *  never stored per measure (03 v0.25). */
export interface TimeSignature {
  readonly measureIndex: number;
  readonly numerator: number;
  /** Power of two (2, 4, 8, 16). */
  readonly denominator: number;
}

/** Song-wide key-signature change event (03 `TabDocument.keySignatures`).
 *  `key` stays abstract (e.g. "G", "D minor") until the P3.4/P0.2e decode
 *  lands; the field exists so import round-trips "Key of ..." data (04). */
export interface KeySignature {
  readonly measureIndex: number;
  readonly key: string;
}

/** Chord symbol event (03 `TabDocument.chords`, 05 F11; decode landed
 *  P3.3 — tef-format-notes §18). 03 pins {measureIndex, symbol}; the
 *  F11/TEF decode adds the reported deltas below. */
export interface ChordEvent {
  readonly measureIndex: number;
  /** Chord name (e.g. "Am", "F#m7", "C/E"). Non-empty — validate.ts
   *  enforces it; TEF chord components referencing UNNAMED definitions
   *  never become events (they ride the extras carry path, §18c). */
  readonly symbol: string;
  /** Beat position within the measure, in sixteenth-grid units (the
   *  v3 native grid; FR-11.1). 0 = beat 1. FR-12.7.3 centers the
   *  symbol over this position. v2 imports snap here (§18b). */
  readonly position: number;
  /** The track whose chord line carries this event (delta — TEF anchors
   *  chord components to a string, which resolves to a track; §18b).
   *  Absent = song-wide: renders on every track view. */
  readonly trackId?: string;
}

/** Repeat-marker kind (P5.11; 06 §P5.11). 'start' = the repeat OPENS
 *  here (the marker's measure is the first repeated measure — the
 *  thin-thick double bar with dots faces INTO the repeated passage);
 *  'end' = the repeat CLOSES here (the marker's measure is the last
 *  repeated measure — the dots face back INTO it). */
export type RepeatMarkerKind = 'start' | 'end';

/**
 * A measure-level repeat marker (P5.11; 06 §P5.11 — repeating
 * sections).
 *
 * WHY SONG-WIDE (TabDocument.repeats, not Measure): repeats are a
 * PERFORMANCE structure spanning every track — a track-only repeat
 * would be musically meaningless, and the §19c divergence model
 * (measure ops are song-wide) makes per-track measure identity
 * fragile. The song-wide event lists (timeSignatures, keySignatures,
 * chords) are the established pattern; repeat markers follow it and
 * anchor at MEASURE granularity (0-based measure index), the same
 * addressing the ruler and the layout use.
 *
 * AT MOST ONE MARKER PER (measureIndex, kind): a measure may carry a
 * start AND an end marker (a one-measure repeat region — legal and
 * common), never two of the same kind. The store's insert actions
 * enforce it at entry; validate.ts checks the shape.
 *
 * TEF CARRY (recorded decision, P5.11): neither family has an
 * ATTRIBUTED native repeat token to map losslessly — v2's repeats
 * section is a run of 2-byte UNATTRIBUTED records (v2.ts carries them
 * hex-exact as `v2-repeat` extras; the 0x5e repeat-ending component's
 * bits are a semantic guess per the §16b clean-room rule), and v3 has
 * no counterpart at all. Model-created markers therefore ride the
 * serializer's carriedExtras channel (synthetic `model-repeat` entries,
 * hex-exact canonical encoding + warning — the §18c pattern); the
 * DOCUMENT model (IDB cache / sync JSON) is their native round-trip
 * home. Re-importing our own .tef export does NOT restore a marker —
 * recorded, honest.
 */
export interface RepeatMarker {
  /** 0-based measure index the marker anchors to (song-wide bound —
   *  validate.ts applies the document-level upper-bound rule). */
  readonly measureIndex: number;
  readonly kind: RepeatMarkerKind;
  /** Total number of passes the region plays — the count vocabulary
   *  of 06 §P5.11 ("1x/2x counts"): 1 = the barlines are notation
   *  only (the section plays ONCE), 2 = the standard repeat (the
   *  implicit default — the renderer prints no number for it), 3+ =
   *  the number prints above the end barline (TablEdit convention —
   *  a count digit beats doubling the barline pair, which would read
   *  as two separate regions). Rides END markers only (the closing
   *  instruction); absent = {@link DEFAULT_REPEAT_COUNT} (2).
   *  validate.ts + the command/store boundaries bound it to an
   *  integer in 1..255 (the serializer's carry encoding gives the
   *  count ONE byte — MAX_REPEAT_COUNT; a count beyond it would
   *  export truncated); the menu vocabulary caps at 4 (06 §P5.11 —
   *  "where the vocabulary supports them"). */
  readonly count?: number;
}

/**
 * A document-level text section (P5.12; 06 §P5.12 — text sections in
 * the app).
 *
 * WHAT IT CARRIES: the §18f v2-text graduation — the text-section
 * entries a TEF file carries OUTSIDE the chord model (section labels,
 * prose lines, and the chord-name tokens that never become
 * ChordEvents — the §18f decision is unchanged: chord names in text
 * are NOT parsed into the chord model). The v3 text-event bodies
 * graduate here too (unpositioned — their 0x39 position components
 * stay extras; see the TEF carry note below).
 *
 * TEF CARRY (recorded decision, P5.12 + §22 amendment): the v2 text
 * RECORDS are unpositioned ([len][flag][text][00] — no position
 * bytes, §18f), but the PLACEMENTS ride dedicated position
 * components in the component stream: v2 `0x1d` (data[3] = the
 * texts-section body index, location = measure + position) and v3
 * `0x39` (reference index + measure + position) — §22. `measureIndex`
 * is therefore OPTIONAL: ABSENT only for records the FILE never
 * references (they keep the unpositioned first-system stack —
 * honest); referenced records anchor at their component's measure.
 * The import populates this list FROM the carry (hex-exact text
 * decode: the flag byte is skipped, the rest decodes UTF-8 → latin-1
 * — the carry's own decode) PLUS one entry per position reference
 * (reference stream order), then the unreferenced bodies; the
 * serializer then emits the MODEL text as the v3 text-events
 * section AND regenerates the 0x39 components from the anchors
 * (single source of truth — the raw carry spans are consumed, never
 * re-emitted alongside: NO double carry, pinned). Re-importing our
 * own .tef export restores the edited text through the v3 bodies
 * and the anchors through the regenerated 0x39 components.
 *
 * MULTI-LINE: `text` may contain '\n' — the renderer splits it into
 * stacked lines (empty segments render no line — the corpus carries
 * empty bodies, Blackberry Blossom). The textarea editor edits the
 * WHOLE section text (Shift+Enter inserts a newline).
 */
export interface TextSection {
  /** The raw text content. May contain '\n' (rendered as stacked
   *  lines); may be EMPTY (legal corpus data — the v3 text-events
   *  section carries empty bodies; an empty commit deletes the line
   *  in the UI, but imported empties ride losslessly). */
  readonly text: string;
  /** Optional 0-based measure anchor (the renderer places the lines
   *  above the system containing this measure, at the measure's grid
   *  origin plus {@link slotOffset}). ABSENT = unpositioned (stacked
   *  above the first system, document order) — reserved for records
   *  the source file never references (§22d: the honest absence,
   *  AB's "D/F#"/"Basic", OON's bodies). The store's insert action
   *  anchors at the clicked measure; carry-derived sections anchor
   *  at their position component's measure (the clean-room rule:
   *  never invent positions — and never drop carried ones). */
  readonly measureIndex?: number;
  /** Optional within-measure slot offset on the model's onset grid
   *  (the layout's slot currency — `slotsPerMeasure` units; §22d:
   *  the house conversion `floor(position × slots / nativeGrid)`).
   *  ABSENT = the measure grid origin (the user-inserted shape and
   *  the position-0 carry shape — the common corpus case). */
  readonly slotOffset?: number;
}

/** Chord diagram definition — the source file's chord catalog (TEF
 *  chord-defs section; tef-format-notes §18a). Delta to 03 (reported):
 *  03 has no def-catalog field; the built-in FR-11.2 render library is
 *  a separate asset (core/chords), NOT this. */
export interface ChordDefinition {
  /** Chord name; empty = name-only shape (legal file data — NKY/OON/
   *  TWIW lesson packs; validate.ts allows it here, unlike
   *  ChordEvent.symbol). */
  readonly name: string;
  /** Per-string frets in tab-line order (string 1 first); `null` =
   *  unused string (TEF 0xff). Absent/empty = no shape data (the
   *  name-only defs the corpus writers emit — Glory/There Is Power/
   *  Are You Washed). */
  readonly frets?: readonly (number | null)[];
}

/** The editor's in-memory model (03 `TabDocument`). */
export interface TabDocument {
  /** Tempo map; first entry = initial BPM. */
  readonly tempo: readonly TempoEvent[];
  /** Song-wide time-signature change events (authoritative single source). */
  readonly timeSignatures: readonly TimeSignature[];
  /** Song-wide key-signature events; absent = no key set (FR-3.1.2). */
  readonly keySignatures?: readonly KeySignature[];
  /** Chord symbols per position (v1 — 05 F11). */
  readonly chords?: readonly ChordEvent[];
  /** Measure-level repeat markers (P5.11; 06 §P5.11) — song-wide,
   *  measure-anchored, at most one marker per (measureIndex, kind).
   *  Absent = no repeats. Pairing, playback expansion and the TEF
   *  carry posture are documented on {@link RepeatMarker}. */
  readonly repeats?: readonly RepeatMarker[];
  /** Chord diagram catalog from the source file (TEF chord-defs
   *  section; delta to 03 — tef-format-notes §18b). App-created songs
   *  carry no catalog: the serializer appends name-only defs for
   *  event symbols without one (§18c). */
  readonly chordDefinitions?: readonly ChordDefinition[];
  /** Document-level text sections (P5.12; 06 §P5.12 — the §18f
   *  v2-text graduation + the v3 text-event bodies): song-wide, in
   *  document order, measure-anchored optionally (absent = the
   *  carry's unpositioned shape). The serializer's SINGLE source of
   *  truth for the v3 text-events section — when this field is
   *  defined, the import carry spans are consumed, not re-emitted
   *  (no double carry; tef-format-notes §21). ABSENT = no text (a
   *  pre-P5.12 document — the serializer falls back to migrating the
   *  carry spans, the legacy path). An explicit EMPTY list is legal
   *  and meaningful: the store's list mutations keep it (collapsing
   *  it to absent would re-arm the legacy carry path). */
  readonly texts?: readonly TextSection[];
  readonly tracks: readonly Track[];
  readonly masterVolume?: number;
}

/** A song (03 `Song`): server-owned metadata + the editor document. */
export interface Song {
  /** Client-generated UUID at creation (03; SY-6). */
  readonly id: string;
  readonly accountId: string;
  /** Optimistic-concurrency counter (server-blessed; 03 SY-1). */
  readonly version: number;
  readonly title: string;
  /** URL-safe slug, unique per username (FR-1.2.5). */
  readonly slug: string;
  readonly artist?: string;
  readonly album?: string;
  /** Comments/copyright lane (owner request: "and I think there
   *  should be comments and perhaps copyright as well."): the TEF
   *  header text fields the reference corpus carries (the fixture
   *  probe: Ban-AngelineBaker-Bas.tef — title/comments/artist are the
   *  three NUL-terminated header fields; 04 §header mapping). Trimmed
   *  on every write surface; EMPTY = ABSENT (null, never '') — the
   *  artist's rule, verbatim. NOT part of the document model: the
   *  record carries them, the sync feed carries them, the backup
   *  envelope carries them, and the TEF export maps them to the
   *  header (record value wins; the legacy import sidecar is the
   *  fallback for sidecar-only imports — 04 precedence ruling). */
  readonly comments?: string | null;
  /** Same family as {@link Song.comments}: the TEF header copyright
   *  field (04). Trimmed; empty = absent (null, never ''). */
  readonly copyright?: string | null;
  readonly createdAt: IsoDate;
  readonly updatedAt: IsoDate;
  readonly document: TabDocument;
}
