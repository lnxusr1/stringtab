import { describe, expect, it } from 'vitest';
import {
  isDocumentValid,
  isSongValid,
  validateDocument,
  validateSong,
  type ValidationIssue,
} from './validate';
import type { Note, Song, TabDocument, Track } from './types';

const QUARTER: Note['duration'] = { base: 'quarter', dots: 0, triplet: false };

function guitarTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: 'track-1',
    name: 'Guitar',
    instrument: {
      kind: 'fretted',
      instrumentId: 'guitar',
      tuning: { strings: [40, 45, 50, 55, 59, 64] },
    },
    connected: true,
    measures: [
      {
        clef: 'tab',
        voices: [{ notes: [{ string: 0, fret: 0, duration: QUARTER }] }],
      },
    ],
    ...overrides,
  };
}

function validDocument(overrides: Partial<TabDocument> = {}): TabDocument {
  return {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    tracks: [guitarTrack()],
    ...overrides,
  };
}

function validSong(overrides: Partial<Song> = {}): Song {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    accountId: 'account-1',
    version: 1,
    title: 'Blackbird Riff',
    slug: 'blackbird-riff',
    createdAt: '2026-12-21T00:00:00.000Z',
    updatedAt: '2026-12-21T00:00:00.000Z',
    document: validDocument(),
    ...overrides,
  };
}

function pathsOf(issues: ValidationIssue[]): string[] {
  return issues.map((issue) => issue.path);
}

describe('validateDocument — happy path', () => {
  it('accepts a structurally sound document', () => {
    expect(validateDocument(validDocument())).toEqual([]);
    expect(isDocumentValid(validDocument())).toBe(true);
  });
});

describe('validateDocument — track and tuning checks', () => {
  it('flags an empty track list', () => {
    expect(pathsOf(validateDocument(validDocument({ tracks: [] })))).toContain(
      'tracks',
    );
  });

  it('flags duplicate track ids', () => {
    const document = validDocument({
      tracks: [guitarTrack(), guitarTrack()],
    });
    expect(pathsOf(validateDocument(document))).toContain('tracks[1].id');
  });

  it('flags empty track ids and names', () => {
    const document = validDocument({
      tracks: [guitarTrack({ id: ' ', name: '' })],
    });
    const paths = pathsOf(validateDocument(document));
    expect(paths).toContain('tracks[0].id');
    expect(paths).toContain('tracks[0].name');
  });

  it('flags an empty tuning', () => {
    const track = guitarTrack({
      instrument: {
        kind: 'fretted',
        instrumentId: 'guitar',
        tuning: { strings: [] },
      },
    });
    expect(
      pathsOf(validateDocument(validDocument({ tracks: [track] }))),
    ).toContain('tracks[0].instrument.tuning.strings');
  });

  it('flags tuning names whose length does not match strings', () => {
    const track = guitarTrack({
      instrument: {
        kind: 'fretted',
        instrumentId: 'guitar',
        tuning: { strings: [40, 45], names: ['E'] },
      },
    });
    expect(
      pathsOf(validateDocument(validDocument({ tracks: [track] }))),
    ).toContain('tracks[0].instrument.tuning.names');
  });

  it('flags a negative capo', () => {
    const track = guitarTrack({
      instrument: {
        kind: 'fretted',
        instrumentId: 'guitar',
        tuning: { strings: [40] },
        capo: -1,
      },
    });
    expect(
      pathsOf(validateDocument(validDocument({ tracks: [track] }))),
    ).toContain('tracks[0].instrument.capo');
  });

  it('flags a drone string index outside the tuning', () => {
    const track = guitarTrack({
      instrument: {
        kind: 'fretted',
        instrumentId: 'banjo',
        tuning: { strings: [50, 55, 59, 62, 67] },
        droneString: 5,
      },
    });
    expect(
      pathsOf(validateDocument(validDocument({ tracks: [track] }))),
    ).toContain('tracks[0].instrument.droneString');
  });

  it('flags a zero course count', () => {
    const track = guitarTrack({
      instrument: {
        kind: 'fretted',
        instrumentId: 'mandolin',
        tuning: { strings: [55, 55] },
        courses: 0,
      },
    });
    expect(
      pathsOf(validateDocument(validDocument({ tracks: [track] }))),
    ).toContain('tracks[0].instrument.courses');
  });
});

describe('validateDocument — note checks', () => {
  function documentWithNote(note: Note): TabDocument {
    const track = guitarTrack({
      measures: [{ clef: 'tab', voices: [{ notes: [note] }] }],
    });
    return validDocument({ tracks: [track] });
  }

  const notePath = 'tracks[0].measures[0].voices[0].notes[0]';

  it('flags a note on a string outside the tuning', () => {
    const issues = validateDocument(
      documentWithNote({ string: 6, fret: 0, duration: QUARTER }),
    );
    expect(pathsOf(issues)).toContain(`${notePath}.string`);
  });

  it('flags a negative fret that is not the rest marker', () => {
    const issues = validateDocument(
      documentWithNote({ string: 0, fret: -2, duration: QUARTER }),
    );
    expect(pathsOf(issues)).toContain(`${notePath}.fret`);
  });

  it('gives near-miss rests (-2, -1.5) the rest-specific message (P1 review item 3)', () => {
    for (const fret of [-2, -1.5]) {
      const issues = validateDocument(
        documentWithNote({ string: 0, fret, duration: QUARTER }),
      );
      const fretIssue = issues.find(
        (issue) => issue.path === `${notePath}.fret`,
      );
      expect(fretIssue?.message).toMatch(/rests must be the integer -1/);
    }
  });

  it('flags a non-negative non-integer fret with the plain fret check', () => {
    const issues = validateDocument(
      documentWithNote({ string: 0, fret: 0.5, duration: QUARTER }),
    );
    const fretIssue = issues.find((issue) => issue.path === `${notePath}.fret`);
    expect(fretIssue?.message).toMatch(/non-negative integer/);
  });

  it('ignores the string value of rests (03 §Notes on fidelity)', () => {
    const issues = validateDocument(
      documentWithNote({ string: 99, fret: -1, duration: QUARTER }),
    );
    expect(issues).toEqual([]);
  });

  it('flags an unknown duration base', () => {
    const issues = validateDocument(
      documentWithNote({
        string: 0,
        fret: 0,
        duration: {
          base: 'breve' as Note['duration']['base'],
          dots: 0,
          triplet: false,
        },
      }),
    );
    expect(pathsOf(issues)).toContain(`${notePath}.duration.base`);
  });

  it('flags out-of-range dots', () => {
    const issues = validateDocument(
      documentWithNote({
        string: 0,
        fret: 0,
        duration: {
          base: 'quarter',
          dots: 3 as Note['duration']['dots'],
          triplet: false,
        },
      }),
    );
    expect(pathsOf(issues)).toContain(`${notePath}.duration.dots`);
  });

  it('flags out-of-range dynamics', () => {
    const issues = validateDocument(
      documentWithNote({
        string: 0,
        fret: 0,
        duration: QUARTER,
        dynamics: 9 as never,
      }),
    );
    expect(pathsOf(issues)).toContain(`${notePath}.dynamics`);
  });

  it('flags an unknown effect type', () => {
    const issues = validateDocument(
      documentWithNote({
        string: 0,
        fret: 0,
        duration: QUARTER,
        effect: { type: 'wobble' as never },
      }),
    );
    expect(pathsOf(issues)).toContain(`${notePath}.effect.type`);
  });

  it('accepts a legal bend magnitude (fraction of a whole tone, notes §11)', () => {
    const issues = validateDocument(
      documentWithNote({
        string: 0,
        fret: 0,
        duration: QUARTER,
        effect: { type: 'bend', value: 0.5 },
      }),
    );
    expect(pathsOf(issues)).not.toContain(`${notePath}.effect.value`);
  });

  it('flags a non-positive or non-finite effect value', () => {
    for (const value of [0, -0.25, Number.NaN, Number.POSITIVE_INFINITY]) {
      const issues = validateDocument(
        documentWithNote({
          string: 0,
          fret: 0,
          duration: QUARTER,
          effect: { type: 'bend', value },
        }),
      );
      expect(pathsOf(issues)).toContain(`${notePath}.effect.value`);
    }
  });

  it('flags a measure with no voices', () => {
    const track = guitarTrack({ measures: [{ clef: 'tab', voices: [] }] });
    expect(
      pathsOf(validateDocument(validDocument({ tracks: [track] }))),
    ).toContain('tracks[0].measures[0].voices');
  });
});

describe('validateDocument — tie coherence (P1 review item 5)', () => {
  function documentWithNotes(notes: Note[]): TabDocument {
    const track = guitarTrack({
      measures: [{ clef: 'tab', voices: [{ notes }] }],
    });
    return validDocument({ tracks: [track] });
  }

  const notePath = 'tracks[0].measures[0].voices[0].notes[0]';

  it('rejects a note that both starts and stops a tie', () => {
    const issues = validateDocument(
      documentWithNotes([
        {
          string: 0,
          fret: 0,
          duration: QUARTER,
          tie: { starts: true, stops: true },
        },
      ]),
    );
    expect(pathsOf(issues)).toContain(`${notePath}.tie`);
  });

  it('rejects stops on the first note of a voice (nothing precedes it)', () => {
    const issues = validateDocument(
      documentWithNotes([
        {
          string: 0,
          fret: 0,
          duration: QUARTER,
          tie: { starts: false, stops: true },
        },
        { string: 0, fret: 1, duration: QUARTER },
      ]),
    );
    expect(pathsOf(issues)).toContain(`${notePath}.tie`);
  });

  it('accepts stops on a later note and starts on an earlier one', () => {
    const issues = validateDocument(
      documentWithNotes([
        {
          string: 0,
          fret: 0,
          duration: QUARTER,
          tie: { starts: true, stops: false },
        },
        {
          string: 0,
          fret: 1,
          duration: QUARTER,
          tie: { starts: false, stops: true },
        },
      ]),
    );
    expect(issues).toEqual([]);
  });
});

describe('validateDocument — document-level events', () => {
  it('flags an empty tempo map', () => {
    expect(pathsOf(validateDocument(validDocument({ tempo: [] })))).toContain(
      'tempo',
    );
  });

  it('flags a non-positive bpm', () => {
    const issues = validateDocument(
      validDocument({ tempo: [{ measureIndex: 0, bpm: 0 }] }),
    );
    expect(pathsOf(issues)).toContain('tempo[0].bpm');
  });

  it('flags a time-signature denominator that is not a power of two', () => {
    const issues = validateDocument(
      validDocument({
        timeSignatures: [{ measureIndex: 0, numerator: 0, denominator: 3 }],
      }),
    );
    const paths = pathsOf(issues);
    expect(paths).toContain('timeSignatures[0].denominator');
    expect(paths).toContain('timeSignatures[0].numerator');
  });

  it('accepts ordinary time signatures (4/4, 3/4, 6/8, 2/2)', () => {
    for (const [numerator, denominator] of [
      [4, 4],
      [3, 4],
      [6, 8],
      [2, 2],
    ]) {
      expect(
        validateDocument(
          validDocument({
            timeSignatures: [{ measureIndex: 0, numerator, denominator }],
          }),
        ),
      ).toEqual([]);
    }
  });

  it('flags an empty key signature', () => {
    const issues = validateDocument(
      validDocument({ keySignatures: [{ measureIndex: 0, key: ' ' }] }),
    );
    expect(pathsOf(issues)).toContain('keySignatures[0].key');
  });

  it('flags an empty chord symbol', () => {
    const issues = validateDocument(
      validDocument({ chords: [{ measureIndex: 0, position: 0, symbol: '' }] }),
    );
    expect(pathsOf(issues)).toContain('chords[0].symbol');
  });

  // P3.3 (FR-11.1): the beat position is a sixteenth-grid index inside
  // the measure's time signature.
  it('flags a chord position outside the measure sixteenth grid', () => {
    const issues = validateDocument(
      validDocument({
        chords: [
          { measureIndex: 0, position: 16, symbol: 'G' }, // 4/4 holds 0..15
        ],
      }),
    );
    expect(pathsOf(issues)).toContain('chords[0].position');
  });

  it('flags a negative or fractional chord position', () => {
    const negative = validateDocument(
      validDocument({
        chords: [{ measureIndex: 0, position: -1, symbol: 'G' }],
      }),
    );
    expect(pathsOf(negative)).toContain('chords[0].position');
    const fractional = validateDocument(
      validDocument({
        chords: [{ measureIndex: 0, position: 1.5, symbol: 'G' }],
      }),
    );
    expect(pathsOf(fractional)).toContain('chords[0].position');
  });

  it('bounds the chord position by the measure time signature', () => {
    // 3/4 at measure 1 holds 12 sixteenths — position 12 is out, 11 is in.
    const doc = validDocument({
      timeSignatures: [
        { measureIndex: 0, numerator: 4, denominator: 4 },
        { measureIndex: 1, numerator: 3, denominator: 4 },
      ],
      chords: [
        { measureIndex: 1, position: 12, symbol: 'G' },
        { measureIndex: 1, position: 11, symbol: 'Am' },
      ],
    });
    // The 3-measure fixture track bounds measureIndex separately; the
    // position issues are what this test pins.
    const positionIssues = pathsOf(validateDocument(doc)).filter(
      (path) => path.startsWith('chords[') && path.endsWith('.position'),
    );
    expect(positionIssues).toContain('chords[0].position');
    expect(positionIssues).not.toContain('chords[1].position');
  });

  it('flags a chord trackId that names no track', () => {
    const issues = validateDocument(
      validDocument({
        chords: [
          { measureIndex: 0, position: 0, symbol: 'G', trackId: 'ghost' },
        ],
      }),
    );
    expect(pathsOf(issues)).toContain('chords[0].trackId');
  });

  it('accepts a chord trackId that names a track', () => {
    const trackId = validDocument().tracks[0].id;
    const issues = validateDocument(
      validDocument({
        chords: [{ measureIndex: 0, position: 0, symbol: 'G', trackId }],
      }),
    );
    expect(pathsOf(issues).filter((p) => p.startsWith('chords'))).toEqual([]);
  });

  // P3.3: the chord-definition catalog — empty names are legal file
  // data (NKY/OON/TWIW unnamed defs), frets cap at the v3 note-fret
  // bound (24).
  it('allows empty chord-definition names but flags out-of-range frets', () => {
    const emptyName = validateDocument(
      validDocument({
        chordDefinitions: [{ name: '', frets: [0, null, 2, null, null, null] }],
      }),
    );
    expect(pathsOf(emptyName)).toEqual([]);
    const badFret = validateDocument(
      validDocument({
        chordDefinitions: [{ name: 'X', frets: [0, 25, null] }],
      }),
    );
    expect(pathsOf(badFret)).toContain('chordDefinitions[0].frets[1]');
  });

  it('flags a non-finite master volume', () => {
    expect(
      pathsOf(validateDocument(validDocument({ masterVolume: Number.NaN }))),
    ).toContain('masterVolume');
  });

  // P1 review item 6: document-level event indices beyond the maximum
  // track measure count must not sail through.
  it('flags tempo/time/key/chord measureIndex beyond the last measure', () => {
    const issues = validateDocument(
      validDocument({
        tempo: [{ measureIndex: 5, bpm: 120 }],
        timeSignatures: [{ measureIndex: 3, numerator: 4, denominator: 4 }],
        keySignatures: [{ measureIndex: 2, key: 'G' }],
        chords: [{ measureIndex: 7, position: 0, symbol: 'G' }],
      }),
    );
    const paths = pathsOf(issues);
    expect(paths).toContain('tempo[0].measureIndex');
    expect(paths).toContain('timeSignatures[0].measureIndex');
    expect(paths).toContain('keySignatures[0].measureIndex');
    expect(paths).toContain('chords[0].measureIndex');
  });

  it('flags an event at exactly the measure count (past the last measure)', () => {
    // The document has 1 measure (valid indices: 0 only).
    const issues = validateDocument(
      validDocument({ tempo: [{ measureIndex: 1, bpm: 120 }] }),
    );
    expect(pathsOf(issues)).toContain('tempo[0].measureIndex');
  });

  it('bounds against the MAXIMUM track measure count across tracks', () => {
    const shortTrack = guitarTrack(); // 1 measure
    const longTrack = guitarTrack({
      id: 'track-2',
      measures: [
        {
          clef: 'tab',
          voices: [{ notes: [{ string: 0, fret: 0, duration: QUARTER }] }],
        },
        {
          clef: 'tab',
          voices: [{ notes: [{ string: 0, fret: 0, duration: QUARTER }] }],
        },
        {
          clef: 'tab',
          voices: [{ notes: [{ string: 0, fret: 1, duration: QUARTER }] }],
        },
      ],
    });
    const issues = validateDocument(
      validDocument({
        tracks: [shortTrack, longTrack],
        tempo: [
          { measureIndex: 0, bpm: 120 },
          { measureIndex: 2, bpm: 90 }, // within the longest track
          { measureIndex: 3, bpm: 60 }, // beyond every track
        ],
      }),
    );
    expect(pathsOf(issues)).toContain('tempo[2].measureIndex');
    expect(pathsOf(issues)).not.toContain('tempo[1].measureIndex');
  });

  it('flags every event index when no track has any measures', () => {
    const measureless = guitarTrack({ measures: [] });
    const issues = validateDocument(
      validDocument({
        tracks: [measureless],
        tempo: [{ measureIndex: 0, bpm: 120 }],
      }),
    );
    expect(pathsOf(issues)).toContain('tempo[0].measureIndex');
  });
});

describe('validateDocument — repeat markers (P5.11, 06 §P5.11)', () => {
  it('accepts a well-formed marker pair with a count', () => {
    const issues = validateDocument(
      validDocument({
        repeats: [
          { measureIndex: 0, kind: 'start' },
          { measureIndex: 0, kind: 'end', count: 2 },
        ],
      }),
    );

    expect(issues).toEqual([]);
    expect(isDocumentValid(validDocument({ repeats: [] }))).toBe(true);
  });

  it('flags a marker beyond the document measure bound', () => {
    // GIVEN a 1-measure document and a marker at measure 3:
    const issues = validateDocument(
      validDocument({ repeats: [{ measureIndex: 3, kind: 'start' }] }),
    );

    // WHEN we validate,
    // THEN the upper-bound rule fires (the document-level event rule —
    // the path names the marker's measureIndex field):
    expect(
      issues.some((issue) => issue.path === 'repeats[0].measureIndex'),
    ).toBe(true);
  });

  it('flags a bad kind, a bad count and a duplicate slot', () => {
    const issues = validateDocument(
      validDocument({
        repeats: [
          { measureIndex: 0, kind: 'middle' as 'start' },
          { measureIndex: 0, kind: 'end', count: 0 },
          { measureIndex: 0, kind: 'end', count: 2 },
        ],
      }),
    );

    const paths = issues.map((issue) => issue.path);
    expect(paths).toContain('repeats[0].kind');
    expect(paths).toContain('repeats[1].count');
    // The duplicate slot (two ends at measure 0) flags on the marker.
    expect(
      paths.filter((path) => path === 'repeats[2].measureIndex'),
    ).toHaveLength(1);
  });

  it('does NOT flag unpaired markers (a legitimate mid-edit state — the pairing helper ignores them)', () => {
    const issues = validateDocument(
      validDocument({ repeats: [{ measureIndex: 0, kind: 'start' }] }),
    );

    expect(issues).toEqual([]);
  });

  it('refuses a count beyond the carry encoding (256 — the count byte is LE8) and accepts 255', () => {
    // GIVEN an end marker AT the ceiling and one OVER it:
    const issues = validateDocument(
      validDocument({
        repeats: [
          { measureIndex: 0, kind: 'end', count: 255 },
          { measureIndex: 1, kind: 'end', count: 256 },
        ],
      }),
    );

    // WHEN we validate,
    // THEN 255 is clean and 256 flags on its count field (the
    // serializer's carry count slot is ONE byte — a 300 would export
    // a truncated 44; the bound matches the encoding, not the menu
    // vocabulary of 1..4):
    expect(issues.some((issue) => issue.path === 'repeats[1].count')).toBe(
      true,
    );
    expect(issues.some((issue) => issue.path === 'repeats[0].count')).toBe(
      false,
    );
  });

  it('refuses a measureIndex beyond the carry encoding LE16 bound (65535 — theoretical, same lie)', () => {
    // GIVEN a marker at the LE16 ceiling plus one (0x10000):
    const issues = validateDocument(
      validDocument({ repeats: [{ measureIndex: 0x10000, kind: 'start' }] }),
    );

    // WHEN we validate,
    // THEN the encoding bound flags it (the LE16 measure-index slot
    // cannot represent it — the document upper-bound rule fires too,
    // both are true; the message names the encoding bound):
    expect(
      issues.some(
        (issue) =>
          issue.path === 'repeats[0].measureIndex' &&
          issue.message.includes('65535'),
      ),
    ).toBe(true);
  });
});

describe('validateSong', () => {
  it('accepts a sound song', () => {
    expect(validateSong(validSong())).toEqual([]);
    expect(isSongValid(validSong())).toBe(true);
  });

  it('flags slugs violating FR-1.2.5 (3-64 chars, [a-z0-9_-])', () => {
    expect(pathsOf(validateSong(validSong({ slug: 'ab' })))).toContain('slug');
    expect(pathsOf(validateSong(validSong({ slug: 'Has_Upper' })))).toContain(
      'slug',
    );
    expect(
      pathsOf(validateSong(validSong({ slug: 'x'.repeat(65) }))),
    ).toContain('slug');
  });

  it('accepts valid slug shapes', () => {
    expect(isSongValid(validSong({ slug: 'abc' }))).toBe(true);
    expect(isSongValid(validSong({ slug: 'dadgad-sketch_3' }))).toBe(true);
  });

  it('flags a non-positive version', () => {
    expect(pathsOf(validateSong(validSong({ version: 0 })))).toContain(
      'version',
    );
  });

  it('flags unparseable timestamps', () => {
    const paths = pathsOf(validateSong(validSong({ createdAt: 'yesterday' })));
    expect(paths).toContain('createdAt');
  });

  it('surfaces document issues with their document paths', () => {
    const song = validSong({
      document: validDocument({ tempo: [] }),
    });
    expect(pathsOf(validateSong(song))).toContain('tempo');
  });
});
