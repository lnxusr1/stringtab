/**
 * TEF v3 serializer unit tests (P2.7; 04 ER-1..ER-4).
 *
 * Byte-level layout assertions against the corpus-verified constants
 * (tef-format-notes.md §2/§10/§12 + the 2026-12-21 corpus scan), the
 * ER-3 new-song path, the ER-2 determinism pin, and the boundary
 * errors (TefSerializeError — the format cannot carry the document).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildNewSong } from '../../app/state/newSong';
import type { NoteDuration } from '../model/duration';
import type { Note, TabDocument } from '../model/types';
import { parseTef } from './index';
import { hasCorpusFixture } from './testCorpus';
import {
  serializeTefV3,
  TEF_V3_SERIALIZER_VERSION,
  type TefExportMetadata,
} from './serializer';
import { buildExportBundle, sanitizeTefFilename } from './export-bundle';
import { TefSerializeError } from './types';
import type { Song } from '../model/types';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');

function load(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, file)));
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

/** A minimal one-track document for layout assertions. */
function minimalDocument(overrides?: {
  measures?: number;
  notes?: Note[];
}): TabDocument {
  const measureCount = overrides?.measures ?? 2;
  return {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    tracks: [
      {
        id: 'test-track',
        name: 'Test Guitar',
        instrument: {
          kind: 'fretted',
          instrumentId: 'guitar',
          tuning: { strings: [40, 45, 50, 55, 59, 64] },
        },
        connected: true,
        measures: Array.from({ length: measureCount }, (_, m) => ({
          clef: 'tab' as const,
          voices: [{ notes: m === 0 ? (overrides?.notes ?? []) : [] }],
        })),
      },
    ],
  };
}

const MINIMAL_METADATA: TefExportMetadata = {
  title: 'unit-test-song',
  author: 'StringTab P2.7',
};

/** A fabricated extras-bag entry (the corpus cannot exercise every
 *  merge path — these pin the ones it cannot). */
function fabricatedEntry(
  kind: string,
  region: string,
  bytes: Uint8Array,
  detail?: Record<string, string | number | boolean>,
) {
  return {
    kind,
    byteOffset: 0,
    byteLength: bytes.byteLength,
    bytes: Buffer.from(bytes).toString('hex'),
    region,
    ...(detail !== undefined ? { detail } : {}),
    comment: 'test fabrication',
  };
}

/** Read a LE16-length-including-terminator short string at an offset
 *  (the writer/reader quirk the P2.6 parser replicates). */
function shortStringAt(bytes: Uint8Array, offset: number): string {
  const length = bytes[offset] | (bytes[offset + 1] << 8);
  // length INCLUDES the terminator — the content is length − 1 bytes.
  return String.fromCharCode(...bytes.slice(offset + 2, offset + 1 + length));
}

describe('header layout (notes §2/§12)', () => {
  const result = serializeTefV3({
    document: minimalDocument(),
    metadata: MINIMAL_METADATA,
  });
  const bytes = result.bytes;

  it('writes the tbed magic at offset 56 (the §6 export-target pin)', () => {
    expect(String.fromCharCode(...bytes.slice(56, 60))).toBe('tbed');
  });

  it('writes the canonical preamble with the document BPM', () => {
    expect(bytes[3]).toBe(3); // major version
    expect(bytes[6] | (bytes[7] << 8)).toBe(120); // initial BPM
    expect(bytes[28]).toBe(0x01);
    expect(bytes[29]).toBe(0x03); // the corpus marker
    for (let i = 16; i < 24; i++) {
      expect(bytes[i]).toBe(0);
    }
  });

  it('writes the header constants (202-205) and the @230 field', () => {
    expect(bytes[202]).toBe(4);
    expect(bytes[203]).toBe(0);
    expect(bytes[204]).toBe(4);
    expect(bytes[205]).toBe(0x0a);
    expect(bytes[230]).toBe(2); // corpus: LE16 2 in every Family A file
    expect(bytes[231]).toBe(0);
  });

  it('points @60 at the component array and fills the section table', () => {
    const componentsOffset = readU32(bytes, 60);
    expect(componentsOffset).toBeGreaterThan(256);
    // The component array ends with the LE32 -1 footer.
    expect(readU32(bytes, bytes.length - 4)).toBe(0xffffffff);
    // Section table: textFieldsStart, then the string offsets, measures,
    // tracks, print metadata — all strictly after the header.
    expect(readU32(bytes, 64)).toBe(256);
    const measures = readU32(bytes, 92);
    const tracks = readU32(bytes, 96);
    const print = readU32(bytes, 100);
    expect(tracks).toBeGreaterThan(measures);
    expect(print).toBeGreaterThan(tracks);
    expect(componentsOffset).toBeGreaterThan(print);
    // Absent sections are 0.
    expect(readU32(bytes, 84)).toBe(0); // text events
    expect(readU32(bytes, 88)).toBe(0); // chord definitions
    expect(readU32(bytes, 128)).toBe(0); // reading list
    expect(readU32(bytes, 132)).toBe(0); // url
    expect(readU32(bytes, 140)).toBe(0); // copyright
  });

  it('re-imports the canonical output cleanly (no warnings, no carries)', () => {
    const reimported = parseTef(bytes);
    expect(result.warnings).toEqual([]);
    expect(result.carriedExtras).toEqual([]);
    expect(reimported.metadata.magic).toBe('tbed');
    expect(reimported.document.tempo).toEqual([{ measureIndex: 0, bpm: 120 }]);
  });
});

describe('metadata strings (LE16 length-INCLUDING-terminator quirk)', () => {
  it('encodes the length including the terminator (replicating the reader)', () => {
    const result = serializeTefV3({
      document: minimalDocument(),
      metadata: { title: 'abc' },
    });
    const bytes = result.bytes;
    // Title at 256: LE16 length = 3 chars + 1 terminator = 4.
    expect(bytes[256] | (bytes[257] << 8)).toBe(4);
    expect(String.fromCharCode(...bytes.slice(258, 261))).toBe('abc');
    expect(bytes[261]).toBe(0); // the terminator
    // The re-import reads the same title back.
    expect(parseTef(bytes).metadata.title).toBe('abc');
  });

  it('rejects a NUL inside a string field (the reader would truncate)', () => {
    expect(() =>
      serializeTefV3({
        document: minimalDocument(),
        metadata: { title: 'bad\u0000title' },
      }),
    ).toThrow(TefSerializeError);
  });

  it('emits url/copyright only when provided (and sets their table slots)', () => {
    const withUrl = serializeTefV3({
      document: minimalDocument(),
      metadata: { title: 't', url: 'https://example.com' },
    });
    expect(readU32(withUrl.bytes, 132)).not.toBe(0);
    expect(parseTef(withUrl.bytes).metadata.url).toBe('https://example.com');
    const without = serializeTefV3({
      document: minimalDocument(),
      metadata: { title: 't' },
    });
    expect(readU32(without.bytes, 132)).toBe(0);
    expect(parseTef(without.bytes).metadata.url).toBeUndefined();
  });

  it('derives the five metadata slots from the NAMED fields — url/copyright shift the write order without orphaning lyrics', () => {
    // Regression: the slots were a positional slice(0, 5) of the write
    // order — with url/copyright present, @80 pointed at url and the
    // lyrics got no slot (the sequential-read round-trip hides that;
    // the ER-1 oracle TablEdit reads via the table). Corpus-verified
    // mapping: @64..80 = title/author/comments/notes/lyrics.
    const metadata: TefExportMetadata = {
      title: 'Slot Title',
      author: 'Slot Author',
      comments: 'Slot Comments',
      notes: 'Slot Notes',
      url: 'https://example.com/song',
      copyright: 'Slot Copyright',
      lyrics: 'Slot Lyrics',
    };
    const result = serializeTefV3({
      document: minimalDocument(),
      metadata,
    });
    const bytes = result.bytes;
    expect(shortStringAt(bytes, readU32(bytes, 64))).toBe('Slot Title');
    expect(shortStringAt(bytes, readU32(bytes, 68))).toBe('Slot Author');
    expect(shortStringAt(bytes, readU32(bytes, 72))).toBe('Slot Comments');
    expect(shortStringAt(bytes, readU32(bytes, 76))).toBe('Slot Notes');
    expect(shortStringAt(bytes, readU32(bytes, 80))).toBe('Slot Lyrics');
    expect(shortStringAt(bytes, readU32(bytes, 132))).toBe(
      'https://example.com/song',
    );
    expect(shortStringAt(bytes, readU32(bytes, 140))).toBe('Slot Copyright');
    // The round-trip preserves both the shifted fields AND the lyrics.
    const reimported = parseTef(bytes);
    expect(reimported.metadata.url).toBe('https://example.com/song');
    expect(reimported.metadata.copyright).toBe('Slot Copyright');
    expect(reimported.metadata.lyrics).toBe('Slot Lyrics');
  });

  it('keeps @80 on the lyrics when no url/copyright shifts the order', () => {
    const result = serializeTefV3({
      document: minimalDocument(),
      metadata: { title: 't', lyrics: 'Only Lyrics' },
    });
    expect(shortStringAt(result.bytes, readU32(result.bytes, 80))).toBe(
      'Only Lyrics',
    );
    expect(readU32(result.bytes, 132)).toBe(0);
    expect(readU32(result.bytes, 140)).toBe(0);
  });
});

describe('measures block (key bytes — never fabricated)', () => {
  it('writes key byte 0 for every measure when the document has no keys', () => {
    const result = serializeTefV3({
      document: minimalDocument({ measures: 3 }),
      metadata: MINIMAL_METADATA,
    });
    const measuresOffset = readU32(result.bytes, 92);
    // 4-byte prefix (total + count) + 4 skipped bytes, then 8-byte
    // measures: flags, reserved, key, 0x40, denominator, numerator.
    for (let m = 0; m < 3; m++) {
      const base = measuresOffset + 8 + m * 8;
      expect(result.bytes[base + 2]).toBe(0); // key: no fabrication
      expect(result.bytes[base + 3]).toBe(0x40);
      expect(result.bytes[base + 4]).toBe(4); // denominator
      expect(result.bytes[base + 5]).toBe(4); // numerator
    }
    expect(parseTef(result.bytes).document.keySignatures).toBeUndefined();
  });

  it('encodes a key event as its signed count byte across its run', () => {
    const document = minimalDocument({ measures: 3 });
    const withKey: TabDocument = {
      ...document,
      keySignatures: [{ measureIndex: 0, key: 'G' }],
    };
    const result = serializeTefV3({
      document: withKey,
      metadata: MINIMAL_METADATA,
    });
    const measuresOffset = readU32(result.bytes, 92);
    for (let m = 0; m < 3; m++) {
      expect(result.bytes[measuresOffset + 8 + m * 8 + 2]).toBe(1); // +1 sharp
    }
    const reimported = parseTef(result.bytes);
    expect(reimported.document.keySignatures).toEqual([
      { measureIndex: 0, key: 'G' },
    ]);
  });

  it('warns that a "C" key event cannot survive (TEF 0 = no signature)', () => {
    const document: TabDocument = {
      ...minimalDocument(),
      keySignatures: [{ measureIndex: 0, key: 'C' }],
    };
    const result = serializeTefV3({
      document,
      metadata: MINIMAL_METADATA,
    });
    expect(result.warnings.some((w) => w.includes('do not survive'))).toBe(
      true,
    );
  });
});

describe('track blocks (tuning bytes per the 96−byte−capo convention)', () => {
  it('encodes standard E in tab-line order (string 1 first)', () => {
    const result = serializeTefV3({
      document: minimalDocument(),
      metadata: MINIMAL_METADATA,
    });
    const tracksOffset = readU32(result.bytes, 96);
    const blockStart = tracksOffset + 4; // max size + count prefix
    // Tuning at block[20..25]: E4 B3 G3 D3 A2 E2 = 20 25 29 2e 33 38
    // (the gt-guitar pattern — tab-line order, low strings last).
    const tuning = Array.from(
      result.bytes.slice(blockStart + 20, blockStart + 26),
    );
    expect(tuning).toEqual([0x20, 0x25, 0x29, 0x2e, 0x33, 0x38]);
  });

  it('applies the capo term (byte = 96 − open pitch − capo)', () => {
    const document = minimalDocument();
    const withCapo: TabDocument = {
      ...document,
      tracks: [
        {
          ...document.tracks[0],
          instrument: {
            ...document.tracks[0].instrument,
            capo: 2,
          },
        },
      ],
    };
    const result = serializeTefV3({
      document: withCapo,
      metadata: MINIMAL_METADATA,
    });
    const tracksOffset = readU32(result.bytes, 96);
    const blockStart = tracksOffset + 4;
    expect(result.bytes[blockStart + 12]).toBe(2); // capo field
    // Every tuning byte shifts −2 vs the no-capo encoding (gt-guitar-
    // capo pattern, notes §10).
    const tuning = Array.from(
      result.bytes.slice(blockStart + 20, blockStart + 26),
    );
    expect(tuning).toEqual([0x1e, 0x23, 0x27, 0x2c, 0x31, 0x36]);
    const reimported = parseTef(result.bytes);
    expect(reimported.document.tracks[0].instrument.capo).toBe(2);
    // Open pitches recover standard E (the model stores true pitches).
    expect(reimported.document.tracks[0].instrument.tuning.strings).toEqual([
      40, 45, 50, 55, 59, 64,
    ]);
  });

  it('rejects a track name longer than the 36-byte name field', () => {
    const document = minimalDocument();
    const longName: TabDocument = {
      ...document,
      tracks: [{ ...document.tracks[0], name: 'x'.repeat(37) }],
    };
    expect(() =>
      serializeTefV3({ document: longName, metadata: MINIMAL_METADATA }),
    ).toThrow(TefSerializeError);
  });

  it('rejects a NUL inside the track name (the block is NUL-terminated — silent truncation is not an option)', () => {
    // Regression: "Bad\u0000Name" used to serialize + re-import as "Bad"
    // (the track block is NUL-terminated like every short string, but
    // buildTrackBlock never ran the NUL guard).
    const document = minimalDocument();
    const badName: TabDocument = {
      ...document,
      tracks: [{ ...document.tracks[0], name: 'Bad\u0000Name' }],
    };
    expect(() =>
      serializeTefV3({ document: badName, metadata: MINIMAL_METADATA }),
    ).toThrow(TefSerializeError);
  });
});

describe('component records', () => {
  it('encodes a note: fret+1 type, duration class + dynamics, location grid', () => {
    const note: Note = {
      string: 0, // internal 0 = 6th string = tef index 5
      fret: 5,
      duration: { base: 'quarter', dots: 0, triplet: false },
      dynamics: 2,
    };
    const result = serializeTefV3({
      document: minimalDocument({ notes: [note] }),
      metadata: MINIMAL_METADATA,
    });
    const componentsOffset = readU32(result.bytes, 60);
    // Record: [location LE32][type][b0]...
    // 6 strings: valuePerPosition = 192; measure 0 position 0 string tef 5
    // → location = 0 + 0 + 5*8 = 40 (the gt-stringmap pattern).
    expect(readU32(result.bytes, componentsOffset)).toBe(40);
    expect(result.bytes[componentsOffset + 4]).toBe(6); // fret 5 + 1
    expect(result.bytes[componentsOffset + 5]).toBe(
      (2 << 5) | 6, // dynamics 2 + quarter class 6 (the gt pattern)
    );
  });

  it('encodes rests as 0x33 components (string field carries track routing)', () => {
    const rest: Note = {
      string: 0,
      fret: -1,
      duration: { base: 'quarter', dots: 0, triplet: false },
    };
    const result = serializeTefV3({
      document: minimalDocument({ notes: [rest] }),
      metadata: MINIMAL_METADATA,
    });
    const componentsOffset = readU32(result.bytes, 60);
    expect(result.bytes[componentsOffset + 4]).toBe(0x33);
    // Track 0, internal string 0 = tef index 5 (6 strings) → location
    // 5*8 = 40. The decoder ignores the rest's string field for the
    // model, but it routes the record across tracks — see placement.ts.
    expect(readU32(result.bytes, componentsOffset)).toBe(40);
    const reimported = parseTef(result.bytes);
    const notes = reimported.document.tracks[0].measures[0].voices[0].notes;
    expect(notes).toHaveLength(1);
    expect(notes[0].fret).toBe(-1);
    expect(notes[0].string).toBe(0);
  });

  it('encodes tempo changes as 0xfe components at their measure', () => {
    const document: TabDocument = {
      ...minimalDocument({ measures: 3 }),
      tempo: [
        { measureIndex: 0, bpm: 120 },
        { measureIndex: 2, bpm: 90 },
      ],
    };
    const result = serializeTefV3({
      document,
      metadata: MINIMAL_METADATA,
    });
    const reimported = parseTef(result.bytes);
    expect(reimported.document.tempo).toEqual([
      { measureIndex: 0, bpm: 120 },
      { measureIndex: 2, bpm: 90 },
    ]);
  });
});

describe('documented divergences (tef-format-notes.md §16e)', () => {
  it('rests do not carry dynamics through the round-trip (parser contract)', () => {
    // The P2.6 rest-component decode reads duration only — a rest with
    // dynamics in the model loses them on export (documented in
    // tef-format-notes.md §16; the generator avoids rest dynamics).
    const rest: Note = {
      string: 0,
      fret: -1,
      duration: { base: 'quarter', dots: 0, triplet: false },
      dynamics: 5,
    };
    const result = serializeTefV3({
      document: minimalDocument({ notes: [rest] }),
      metadata: MINIMAL_METADATA,
    });
    const reimported = parseTef(result.bytes);
    const reimportedRest =
      reimported.document.tracks[0].measures[0].voices[0].notes[0];
    expect(reimportedRest.fret).toBe(-1);
    expect(reimportedRest.dynamics).toBeUndefined();
  });

  it('defaults absent dynamics to the writer convention (2) — documented divergence', () => {
    // The gt fixtures' writer default is dynamics 2 ('F'); a note
    // without dynamics exports with 2 and re-imports WITH it — the
    // model divergence is documented (tef-format-notes.md §16), not a
    // bug: TEF carries dynamics in every record's duration byte.
    const note: Note = {
      string: 0,
      fret: 3,
      duration: { base: 'quarter', dots: 0, triplet: false },
    };
    const result = serializeTefV3({
      document: minimalDocument({ notes: [note] }),
      metadata: MINIMAL_METADATA,
    });
    const componentsOffset = readU32(result.bytes, 60);
    expect((result.bytes[componentsOffset + 5] >> 5) & 0x07).toBe(2);
    const reimported = parseTef(result.bytes);
    expect(
      reimported.document.tracks[0].measures[0].voices[0].notes[0].dynamics,
    ).toBe(2);
  });
});

describe('merge paths the corpus cannot exercise (fabricated spans)', () => {
  // The corpus carries no rest components with unmodeled bytes (b1..b6
  // zero) and no tempo-change components at all (§16e) — the merge
  // paths exist for losslessness on files that DO carry them, so they
  // are pinned here with fabricated entries instead.

  it('re-emits unmodeled rest bytes via the rest merge path', () => {
    const rest: Note = {
      string: 0,
      fret: -1,
      duration: { base: 'quarter', dots: 0, triplet: false },
    };
    // A rest record with fabricated unmodeled bytes (b1..b6 nonzero).
    const restSpan = new Uint8Array(12);
    restSpan.set([0, 0, 0, 0], 0); // location 0 (track 0, measure 0, pos 0)
    restSpan[4] = 0x33;
    restSpan[5] = 6; // quarter class, dynamics 0
    restSpan.set([0x11, 0x22, 0x33, 0x44, 0x55, 0x66], 6);
    const result = serializeTefV3({
      document: minimalDocument({ notes: [rest] }),
      metadata: MINIMAL_METADATA,
      extras: [
        fabricatedEntry(
          'v3-rest-unmodeled',
          'track 0, measure 0, position 0',
          restSpan,
          { durationCode: 6 },
        ),
      ],
    });
    expect(result.carriedExtras).toEqual([]);
    const reimported = parseTef(result.bytes);
    // The rest decodes AND its unmodeled bytes survive.
    const notes = reimported.document.tracks[0].measures[0].voices[0].notes;
    expect(notes[0].fret).toBe(-1);
    const restExtras = reimported.extras.filter(
      (entry) => entry.kind === 'v3-rest-unmodeled',
    );
    expect(restExtras).toHaveLength(1);
    expect(restExtras[0].bytes.slice(12)).toBe(
      Buffer.from([0x11, 0x22, 0x33, 0x44, 0x55, 0x66]).toString('hex'),
    );
  });

  it('re-emits rallentando/tempo extras via the tempo merge path', () => {
    const document: TabDocument = {
      ...minimalDocument({ measures: 3 }),
      tempo: [
        { measureIndex: 0, bpm: 120 },
        { measureIndex: 2, bpm: 90 },
      ],
    };
    // A tempo-change record with a fabricated rallentando byte.
    const tempoSpan = new Uint8Array(12);
    tempoSpan.set([0, 0, 0, 0], 0);
    tempoSpan[4] = 0xfe;
    tempoSpan[5] = 90 & 0xff;
    tempoSpan[6] = (90 >> 8) & 0xff;
    tempoSpan[7] = 0x03; // rallentando
    tempoSpan.set([0, 0, 0, 0], 8);
    const result = serializeTefV3({
      document,
      metadata: MINIMAL_METADATA,
      extras: [
        fabricatedEntry(
          'v3-tempo-change-extra',
          'track 0, measure 2, position 0',
          tempoSpan,
          { bpm: 90, rallentando: 3 },
        ),
      ],
    });
    expect(result.carriedExtras).toEqual([]);
    const reimported = parseTef(result.bytes);
    expect(reimported.document.tempo).toEqual([
      { measureIndex: 0, bpm: 120 },
      { measureIndex: 2, bpm: 90 },
    ]);
    const tempoExtras = reimported.extras.filter(
      (entry) => entry.kind === 'v3-tempo-change-extra',
    );
    expect(tempoExtras).toHaveLength(1);
    expect(tempoExtras[0].detail?.rallentando).toBe(3);
  });

  it.skipIf(!hasCorpusFixture('leaning_on_the_everlasting_arms.tef'))(
    'matches track-fields spans by name when the counts diverge',
    () => {
    // Two-track source, one-track document (the leaning deletion case):
    // the index alignment fails, the name path must find track 0's
    // entry — AND the removed track's entry must ride as carry + warn
    // (IR-1: preserve, never lose silently — it matched no track).
    const imported = parseTef(load('leaning_on_the_everlasting_arms.tef'));
    expect(imported.document.tracks).toHaveLength(2);
    const singleTrack: TabDocument = {
      ...imported.document,
      tracks: [imported.document.tracks[0]],
    };
    const result = serializeTefV3({
      document: singleTrack,
      metadata: {
        title: imported.metadata.title,
        author: imported.metadata.author,
        comments: imported.metadata.comments,
        notes: imported.metadata.notes,
        lyrics: imported.metadata.lyrics,
      },
      extras: imported.extras,
    });
    const reimported = parseTef(result.bytes);
    expect(reimported.document.tracks).toHaveLength(1);
    // Track 0's non-model fields came from its (name-matched) span.
    expect(reimported.document.tracks[0].instrument.tuning.strings).toEqual(
      imported.document.tracks[0].instrument.tuning.strings,
    );
    const trackFields = reimported.extras.filter(
      (entry) => entry.kind === 'v3-track-fields',
    );
    expect(trackFields).toHaveLength(1);
    // The deleted track's fields entry: carried hex-exact + warned.
    const carriedTrackFields = result.carriedExtras.filter(
      (entry) => entry.kind === 'v3-track-fields',
    );
    expect(carriedTrackFields).toHaveLength(1);
    expect(carriedTrackFields[0].detail?.name).toBe(
      imported.document.tracks[1].name,
    );
    expect(
      result.warnings.some((warning) => warning.includes('v3-track-fields')),
    ).toBe(true);
  });

  it('realigns track-fields by name when equal counts are reordered', () => {
    // Regression: equal counts assumed untouched track order (the
    // parser emits one entry per track in file order). A reordered
    // document must re-align by NAME — positional alignment would
    // merge each track's fields into the wrong track block.
    const trackFieldsSpan = (name: string, pan: number): Uint8Array => {
      const span = new Uint8Array(68);
      const nameBytes = new TextEncoder().encode(name);
      span.set(nameBytes, 32);
      span[32 + nameBytes.byteLength] = 0;
      span[17] = pan; // the non-model byte that proves the alignment
      return span;
    };
    const base = minimalDocument();
    const alpha = { ...base.tracks[0], name: 'Alpha' };
    const beta = { ...base.tracks[0], id: 'beta-track', name: 'Beta' };
    const document: TabDocument = { ...base, tracks: [beta, alpha] };
    const result = serializeTefV3({
      document,
      metadata: MINIMAL_METADATA,
      extras: [
        fabricatedEntry(
          'v3-track-fields',
          'track 0 ("Alpha")',
          trackFieldsSpan('Alpha', 0x11),
          { name: 'Alpha' },
        ),
        fabricatedEntry(
          'v3-track-fields',
          'track 1 ("Beta")',
          trackFieldsSpan('Beta', 0x22),
          { name: 'Beta' },
        ),
      ],
    });
    expect(result.carriedExtras).toHaveLength(0);
    const reimported = parseTef(result.bytes);
    const trackFields = reimported.extras.filter(
      (entry) => entry.kind === 'v3-track-fields',
    );
    // File track 0 is Beta — it must carry Beta's span (pan 0x22),
    // not Alpha's (positional would have merged 0x11 in there).
    expect(trackFields.map((entry) => entry.detail?.name)).toEqual([
      'Beta',
      'Alpha',
    ]);
    expect(trackFields.map((entry) => entry.detail?.pan)).toEqual([0x22, 0x11]);
  });

  it('warns once when v2 time-signature-change components are dropped (the §16b decision)', () => {
    // The model carries the signature data (timeSignatures) — the raw
    // v2 component is redundant (DROP, §16b) — but the drop must be
    // REPORTED, not silent, and pinned.
    const result = serializeTefV3({
      document: minimalDocument(),
      metadata: MINIMAL_METADATA,
      extras: [
        fabricatedEntry(
          'v2-time-signature-change',
          'component 3, track 0',
          new Uint8Array(12),
        ),
      ],
    });
    expect(result.carriedExtras).toHaveLength(0); // drop ≠ carry
    expect(
      result.warnings.filter((warning) =>
        warning.includes('time-signature-change'),
      ),
    ).toHaveLength(1);
    // The document is unaffected: the signature still serializes.
    expect(parseTef(result.bytes).document.timeSignatures).toEqual([
      { measureIndex: 0, numerator: 4, denominator: 4 },
    ]);
  });

  it('carries a mis-tagged rest span instead of merging it into a fret-18 note', () => {
    // A 0x33 record mis-tagged as v3-note-unmodeled: its type-low bits
    // (19) describe fret 18 — describeNoteSpan must reject it
    // structurally, or the entry would merge its rest bytes into a
    // real fret-18 note whose fields happen to line up.
    const note: Note = {
      string: 0,
      fret: 18,
      duration: { base: 'quarter', dots: 0, triplet: false },
      dynamics: 2,
    };
    const restSpan = new Uint8Array(12);
    restSpan[4] = 0x33;
    restSpan[5] = (2 << 5) | 6; // dynamics 2 + quarter class — matches
    const result = serializeTefV3({
      document: minimalDocument({ notes: [note] }),
      metadata: MINIMAL_METADATA,
      extras: [
        fabricatedEntry(
          'v3-note-unmodeled',
          'track 0, measure 0, position 0',
          restSpan,
        ),
      ],
    });
    const carried = result.carriedExtras.filter(
      (entry) => entry.kind === 'v3-note-unmodeled',
    );
    expect(carried).toHaveLength(1);
    // The note re-imports clean — no merged rest junk.
    const reimported = parseTef(result.bytes);
    expect(
      reimported.extras.filter((entry) => entry.kind === 'v3-note-unmodeled'),
    ).toHaveLength(0);
  });

  it('rejects a fret below -1 (not a rest, not a note)', () => {
    const badNote = {
      string: 0,
      fret: -2,
      duration: { base: 'quarter', dots: 0, triplet: false } as NoteDuration,
    };
    const document: TabDocument = {
      ...minimalDocument({ notes: [badNote as Note] }),
    };
    expect(() =>
      serializeTefV3({ document, metadata: MINIMAL_METADATA }),
    ).toThrow(TefSerializeError);
  });

  it('rejects a string field that overflows the LE16 length', () => {
    expect(() =>
      serializeTefV3({
        document: minimalDocument(),
        metadata: { title: 'x'.repeat(70000) },
      }),
    ).toThrow(TefSerializeError);
  });
});

describe('ER-2 determinism', () => {
  it('produces byte-identical output for identical input', () => {
    const document = minimalDocument({
      notes: [
        {
          string: 0,
          fret: 3,
          duration: { base: 'eighth', dots: 0, triplet: false },
          dynamics: 2,
          effect: { type: 'slide' },
        },
      ],
    });
    const params = { document, metadata: MINIMAL_METADATA };
    const first = serializeTefV3(params);
    const second = serializeTefV3(params);
    expect(Buffer.from(first.bytes)).toEqual(Buffer.from(second.bytes));
  });

  it('stamps a serializer version for the ER-2 contract', () => {
    // The version rides the result (ER-2: round-trip reports can name
    // it) — a dead export would let reports drift from the writer.
    const result = serializeTefV3({
      document: minimalDocument(),
      metadata: MINIMAL_METADATA,
    });
    expect(result.serializerVersion).toBe(TEF_V3_SERIALIZER_VERSION);
    expect(typeof TEF_V3_SERIALIZER_VERSION).toBe('string');
    expect(TEF_V3_SERIALIZER_VERSION.length).toBeGreaterThan(0);
  });
});

describe('ER-3: a fresh in-app song exports clean', () => {
  it('newSong → serialize → import equals the builder document', () => {
    const song = buildNewSong();
    const result = serializeTefV3({
      document: song.document,
      metadata: { title: song.title },
    });
    expect(result.warnings).toEqual([]);
    expect(result.carriedExtras).toEqual([]);
    const reimported = parseTef(result.bytes);
    // Track ids are app-local (the file carries no id — import mints
    // deterministic `tef-track-N`); everything else must be equal.
    const stripIds = (doc: TabDocument) => ({
      ...doc,
      tracks: doc.tracks.map((t) => ({ ...t, id: 'stripped' })),
    });
    expect(stripIds(reimported.document)).toEqual(stripIds(song.document));
    expect(reimported.metadata.title).toBe(song.title);
    expect(reimported.metadata.initialBpm).toBe(120);
  });
});

describe('P5.11: model-created repeat markers ride the carry channel (06 §P5.11)', () => {
  // The TEF findings (recorded): neither family has an ATTRIBUTED
  // native repeat token — v2's repeats section is a run of 2-byte
  // UNATTRIBUTED records (tef-format-notes §16b: clean-room rule, do
  // not invent) and v3 has no counterpart. Model-created markers
  // therefore ride the extras channel hex-exact (the §18c pattern):
  // synthetic `model-repeat` entries + the carry warning. The
  // DOCUMENT model (IDB/sync JSON) is the native round-trip home —
  // re-importing our own export does NOT restore a marker (pinned).
  function repeatDocument(): TabDocument {
    return {
      ...minimalDocument({ measures: 4 }),
      repeats: [
        { measureIndex: 1, kind: 'start' },
        { measureIndex: 3, kind: 'end', count: 2 },
      ],
    };
  }

  it('emits one hex-exact model-repeat entry per marker + the carry warning', () => {
    const result = serializeTefV3({
      document: repeatDocument(),
      metadata: MINIMAL_METADATA,
    });

    const modelRepeats = result.carriedExtras.filter(
      (entry) => entry.kind === 'model-repeat',
    );
    // Canonical encoding [kind][measureIndex LE16][count]:
    //   start@1  → 01 01 00 00
    //   end@3/2x → 02 03 00 02
    expect(modelRepeats.map((entry) => entry.bytes)).toEqual([
      '01010000',
      '02030002',
    ]);
    expect(modelRepeats[0].detail).toMatchObject({
      measureIndex: 1,
      kind: 'start',
      count: 0,
    });
    expect(modelRepeats[1].detail).toMatchObject({
      measureIndex: 3,
      kind: 'end',
      count: 2,
    });
    // The carry report names the kind (the §18c pattern):
    expect(
      result.warnings.some((warning) => warning.includes('model-repeat')),
    ).toBe(true);
  });

  it('refuses to truncate an out-of-range marker at the carry site (P5.11 review round)', () => {
    // The boundaries bound count/measureIndex, but the encoder
    // must not truncate silently if a path ever bypasses them.
    expect(() =>
      serializeTefV3({
        document: {
          ...repeatDocument(),
          repeats: [
            { measureIndex: 1, kind: 'start' },
            { measureIndex: 3, kind: 'end', count: 256 },
          ],
        },
        metadata: MINIMAL_METADATA,
      }),
    ).toThrow(TefSerializeError);
    expect(() =>
      serializeTefV3({
        document: {
          ...repeatDocument(),
          repeats: [{ measureIndex: 0x10000, kind: 'start' }],
        },
        metadata: MINIMAL_METADATA,
      }),
    ).toThrow(TefSerializeError);
  });

  it('re-importing the export does NOT restore the markers (the honest absence)', () => {
    // GIVEN the repeated document exported:
    const result = serializeTefV3({
      document: repeatDocument(),
      metadata: MINIMAL_METADATA,
    });

    // WHEN the bytes re-import,
    const reimported = parseTef(result.bytes);

    // THEN the document carries no repeats (the file has no slot —
    // recorded, honest): the markers live in the model, not the file.
    expect(reimported.document.repeats).toBeUndefined();
  });

  it('is deterministic (ER-2: same document → same carry entries)', () => {
    const first = serializeTefV3({
      document: repeatDocument(),
      metadata: MINIMAL_METADATA,
    });
    const second = serializeTefV3({
      document: repeatDocument(),
      metadata: MINIMAL_METADATA,
    });
    expect(first.carriedExtras).toEqual(second.carriedExtras);
    expect(first.warnings).toEqual(second.warnings);
  });

  it('is deterministic under a SHUFFLED marker order (the pin bites the carry sort — feeding the same order twice proves nothing)', () => {
    // GIVEN the SAME markers listed END-FIRST (a hand-edited or
    // imported document — the carry order must not depend on it):
    const shuffled = serializeTefV3({
      document: {
        ...minimalDocument({ measures: 4 }),
        repeats: [
          { measureIndex: 3, kind: 'end', count: 2 },
          { measureIndex: 1, kind: 'start' },
        ],
      },
      metadata: MINIMAL_METADATA,
    });
    const canonical = serializeTefV3({
      document: repeatDocument(),
      metadata: MINIMAL_METADATA,
    });

    // WHEN both export,
    // THEN the carry entries match byte-for-byte (the canonical
    // (measureIndex, start-first) order normalizes the list — the
    // shared compareRepeatMarkers, not document order):
    expect(shuffled.carriedExtras).toEqual(canonical.carriedExtras);
    expect(shuffled.warnings).toEqual(canonical.warnings);
  });

  it('encodes the count byte hex-exact at the ceiling (255 — the entry boundaries bound it, the LE8 slot never truncates)', () => {
    // GIVEN an end marker carrying the MAX count:
    const result = serializeTefV3({
      document: {
        ...minimalDocument({ measures: 4 }),
        repeats: [
          { measureIndex: 0, kind: 'start' },
          { measureIndex: 2, kind: 'end', count: 255 },
        ],
      },
      metadata: MINIMAL_METADATA,
    });

    // WHEN it exports,
    const modelRepeats = result.carriedExtras.filter(
      (entry) => entry.kind === 'model-repeat',
    );

    // THEN the count byte rides 0xff hex-exact (no truncation — a
    // 256 would be refused at validate/command/store before ever
    // reaching the encoder):
    expect(modelRepeats.map((entry) => entry.bytes)).toEqual([
      '01000000', // start@0 — count slot 0x00 on starts
      '020200ff', // end@2, count 255 — the LE8 byte at its ceiling
    ]);
  });

  it('a repeat-free document carries nothing extra (the ER-3 clean export stands)', () => {
    const result = serializeTefV3({
      document: minimalDocument({ measures: 4 }),
      metadata: MINIMAL_METADATA,
    });
    expect(
      result.carriedExtras.some((entry) => entry.kind === 'model-repeat'),
    ).toBe(false);
    expect(
      result.warnings.some((warning) => warning.includes('model-repeat')),
    ).toBe(false);
  });
});

describe('export-all bundle (P2.8 shape)', () => {
  function testSong(slug: string, title: string): Song {
    return {
      id: `song-${slug}`,
      accountId: 'acc',
      version: 1,
      title,
      slug,
      createdAt: '2026-12-21T00:00:00.000Z',
      updatedAt: '2026-12-21T00:00:00.000Z',
      document: minimalDocument(),
    };
  }

  it('orders the bundle deterministically by slug', () => {
    const bundle = buildExportBundle([
      { song: testSong('zebra-song', 'Zebra') },
      { song: testSong('alpha-song', 'Alpha') },
      { song: testSong('middle-song', 'Middle') },
    ]);
    expect(bundle.map((file) => file.filename)).toEqual([
      'Alpha.tef',
      'Middle.tef',
      'Zebra.tef',
    ]);
    for (const file of bundle) {
      expect(parseTef(file.bytes).metadata.title).toBe(
        file.filename.replace(/\.tef$/, ''),
      );
    }
  });

  it('sanitizes filenames (ER-4)', () => {
    expect(sanitizeTefFilename('Song: A/B \\ Test?')).toBe(
      'Song_ A_B _ Test.tef',
    );
    expect(sanitizeTefFilename('')).toBe('untitled.tef');
    expect(sanitizeTefFilename('...')).toBe('untitled.tef');
    expect(sanitizeTefFilename('C++ Riff')).toBe('C_ Riff.tef');
  });

  // P2.14 review item 9: Windows reserved device stems — `CON.tef`
  // names the console device on a Windows filesystem; the download
  // attribute cannot save the write there. Disambiguated with a
  // trailing underscore.
  it.each([
    ['CON', 'CON_.tef'],
    ['con', 'con_.tef'],
    ['Com1', 'Com1_.tef'],
    ['LPT9', 'LPT9_.tef'],
    ['nul', 'nul_.tef'],
    ['prn ', 'prn_.tef'], // trailing space trims first, then matches
    // Near-misses pass through untouched:
    ['CONE', 'CONE.tef'],
    ['CONcerto', 'CONcerto.tef'],
    ['My CON Song', 'My CON Song.tef'],
  ])('disambiguates the reserved stem %s (%s)', (title, expected) => {
    expect(sanitizeTefFilename(title)).toBe(expected);
  });

  // P2.14 review item 10: the 120-unit clip must never split a
  // surrogate pair (an astral title character at the boundary would
  // otherwise leave a lone surrogate — mojibake in the filename).
  it('clips at 120 code points without splitting surrogate pairs', () => {
    // An ASTRAL LETTER (Deseret, U+10400 — two UTF-16 units, and one
    // that SURVIVES the sanitizer: emoji would be replaced with `_`
    // before the clip ever sees them, so a \p{L} character is the
    // honest fixture for the boundary).
    const astralLetter = '\u{10400}';

    // GIVEN a title whose 120th UTF-16 unit falls INSIDE the astral
    // character (119 BMP units + the letter = 121 units, 120 code points):
    const title = `${'a'.repeat(119)}${astralLetter}`;
    const filename = sanitizeTefFilename(title);

    // THEN the clip kept the whole code point (no lone surrogate):
    expect(filename).toBe(`${'a'.repeat(119)}${astralLetter}.tef`);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(filename)).toBe(false);

    // GIVEN one code point MORE (121 code points): the clip drops the
    // overflow WHOLE — the second letter disappears, the first survives:
    const overflow = sanitizeTefFilename(`${title}${astralLetter}`);
    expect(overflow).toBe(`${'a'.repeat(119)}${astralLetter}.tef`);
    expect(Array.from(overflow.replace(/\.tef$/, ''))).toHaveLength(120);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(overflow)).toBe(false);
  });
});

describe('boundary errors (TefSerializeError)', () => {
  it('rejects documents with no tracks', () => {
    expect(() =>
      serializeTefV3({
        document: {
          tempo: [{ measureIndex: 0, bpm: 120 }],
          timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
          tracks: [],
        },
        metadata: MINIMAL_METADATA,
      }),
    ).toThrow(TefSerializeError);
  });

  it('rejects tracks with divergent measure counts', () => {
    const document = minimalDocument();
    const divergent: TabDocument = {
      ...document,
      tracks: [
        document.tracks[0],
        {
          ...document.tracks[0],
          id: 'second',
          measures: document.tracks[0].measures.slice(0, 1),
        },
      ],
    };
    expect(() =>
      serializeTefV3({ document: divergent, metadata: MINIMAL_METADATA }),
    ).toThrow(TefSerializeError);
  });

  it('rejects a tempo map that does not start at measure 0', () => {
    const document: TabDocument = {
      ...minimalDocument(),
      tempo: [{ measureIndex: 1, bpm: 120 }],
    };
    expect(() =>
      serializeTefV3({ document, metadata: MINIMAL_METADATA }),
    ).toThrow(TefSerializeError);
  });

  it('rejects an unrepresentable fret in a non-migration document', () => {
    const note: Note = {
      string: 0,
      fret: 30, // above the v3 type-byte cap (24)
      duration: { base: 'quarter', dots: 0, triplet: false },
      dynamics: 2,
    };
    expect(() =>
      serializeTefV3({
        document: minimalDocument({ notes: [note] }),
        metadata: MINIMAL_METADATA,
      }),
    ).toThrow(TefSerializeError);
  });

  it('rejects a time signature that does not start at measure 0', () => {
    const document: TabDocument = {
      ...minimalDocument(),
      timeSignatures: [{ measureIndex: 1, numerator: 4, denominator: 4 }],
    };
    expect(() =>
      serializeTefV3({ document, metadata: MINIMAL_METADATA }),
    ).toThrow(TefSerializeError);
  });

  it('rejects a key signature event past the last measure (silent loss is not an option)', () => {
    const document: TabDocument = {
      ...minimalDocument({ measures: 2 }),
      keySignatures: [{ measureIndex: 2, key: 'G' }],
    };
    expect(() =>
      serializeTefV3({ document, metadata: MINIMAL_METADATA }),
    ).toThrow(TefSerializeError);
  });

  it('rejects a time-signature event past the last measure', () => {
    const document: TabDocument = {
      ...minimalDocument({ measures: 2 }),
      timeSignatures: [
        { measureIndex: 0, numerator: 4, denominator: 4 },
        { measureIndex: 2, numerator: 3, denominator: 4 },
      ],
    };
    expect(() =>
      serializeTefV3({ document, metadata: MINIMAL_METADATA }),
    ).toThrow(TefSerializeError);
  });

  it('rejects a print footer longer than the one-byte length field (255)', () => {
    // Regression: Uint8Array.of masked a 300-byte footer length to 44 —
    // the file failed its own re-import. The writer contract: throw.
    const oversizedFooter = new Uint8Array(300).fill(0x41);
    expect(() =>
      serializeTefV3({
        document: minimalDocument(),
        metadata: MINIMAL_METADATA,
        extras: [
          fabricatedEntry('v3-print-footer', 'print metadata', oversizedFooter),
        ],
      }),
    ).toThrow(TefSerializeError);
  });

  it('rejects a hex span with invalid characters (silent zero-fill would corrupt the merge)', () => {
    expect(() =>
      serializeTefV3({
        document: minimalDocument(),
        metadata: MINIMAL_METADATA,
        extras: [
          {
            kind: 'v3-note-unmodeled',
            byteOffset: 0,
            byteLength: 6,
            bytes: 'zzzzzz',
            region: 'track 0, measure 0, position 0',
            comment: 'test fabrication',
          },
        ],
      }),
    ).toThrow(TefSerializeError);
  });

  // M1 (P3.5 review): the API stores documents as opaque JSON, so a
  // malformed duration is storable — and the server viewer .tef
  // endpoint serializes stored documents. The pre-fix path recursed
  // in gcd() until the stack died; the model guard + placement catch
  // turn every malformed shape into a NAMED TefSerializeError (the
  // CLI prints it, exits 1 — a clean refusal, not a stack overflow).
  const MALFORMED_NOTE_DURATIONS: [string, unknown][] = [
    ['a bare number', 1],
    ['missing dots', { base: 'quarter', triplet: false }],
    ['an unknown base', { base: 'crotchet', dots: 0, triplet: false }],
  ];

  for (const [label, duration] of MALFORMED_NOTE_DURATIONS) {
    it(`refuses a note duration of ${label} (M1) with a named TefSerializeError`, () => {
      const document = minimalDocument({
        notes: [{ string: 0, fret: 0, duration } as unknown as Note],
      });

      expect(() =>
        serializeTefV3({ document, metadata: MINIMAL_METADATA }),
      ).toThrow(TefSerializeError);
      expect(() =>
        serializeTefV3({ document, metadata: MINIMAL_METADATA }),
      ).toThrow(/duration is not representable/);
      // The refusal names WHERE (the CLI log carries this context).
      expect(() =>
        serializeTefV3({ document, metadata: MINIMAL_METADATA }),
      ).toThrow(/track 0, measure 0/);
    });
  }
});

describe('preamble merge (A→v3: residual bytes preserved, BPM from the model)', () => {
  it('keeps the source preamble bytes and updates only the BPM field', () => {
    const source = load('gt-guitar.tef');
    const imported = parseTef(source);
    const edited: TabDocument = {
      ...imported.document,
      tempo: [{ measureIndex: 0, bpm: 88 }],
    };
    const result = serializeTefV3({
      document: edited,
      metadata: {
        title: imported.metadata.title,
        author: imported.metadata.author,
        comments: imported.metadata.comments,
        notes: imported.metadata.notes,
        lyrics: imported.metadata.lyrics,
      },
      extras: imported.extras,
    });
    // Bytes 0..5 and 8..55: identical to the source (residual preserved).
    expect(Buffer.from(result.bytes.slice(0, 6))).toEqual(
      Buffer.from(source.slice(0, 6)),
    );
    expect(Buffer.from(result.bytes.slice(8, 56))).toEqual(
      Buffer.from(source.slice(8, 56)),
    );
    // Bytes 6..7: the model's BPM (edited), not the source's.
    expect(result.bytes[6] | (result.bytes[7] << 8)).toBe(88);
    expect(source[6] | (source[7] << 8)).toBe(120);
  });
});
