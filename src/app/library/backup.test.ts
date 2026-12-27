/**
 * Backup envelope tests (P2.9; FR-1.2.4 + 03 §Backup/restore).
 */

import { describe, expect, it } from 'vitest';
import { testDocument } from '../sync/fakes';
import type { TabDocument } from '../../core/model/types';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  BackupParseError,
  IMPORTED_TITLE_SUFFIX,
  MAX_BACKUP_FILE_BYTES,
  MAX_BACKUP_SONGS,
  buildBackupEnvelope,
  parseBackupEnvelope,
  planRestore,
  serializeBackupEnvelope,
  type BackupAccountProvenance,
  type BackupSongEntry,
} from './backup';
import { MAX_TITLE_LENGTH } from './validation';

const ACCOUNT: BackupAccountProvenance = {
  username: 'sync-tester',
  displayName: 'Sync Tester',
  email: 'sync-tester@example.com',
  exportedAt: '2026-01-15T00:00:00.000Z',
};

function entry(overrides: Partial<BackupSongEntry> = {}): BackupSongEntry {
  return {
    title: 'Song A',
    artist: null,
    album: null,
    document: testDocument(),
    ...overrides,
  };
}

function envelopeText(songs: readonly BackupSongEntry[]): string {
  return serializeBackupEnvelope(buildBackupEnvelope(ACCOUNT, songs));
}

describe('parseBackupEnvelope (03 envelope validation)', () => {
  it('round-trips a built envelope', () => {
    const songs = [entry({ title: 'One' }), entry({ title: 'Two' })];
    const parsed = parseBackupEnvelope(envelopeText(songs));
    expect(parsed.format).toBe(BACKUP_FORMAT);
    expect(parsed.version).toBe(BACKUP_VERSION);
    expect(parsed.account.username).toBe('sync-tester');
    expect(parsed.songs).toHaveLength(2);
    expect(parsed.songs[0].title).toBe('One');
  });

  it('rejects non-JSON with the honest message', () => {
    expect(() => parseBackupEnvelope('{not json')).toThrow(BackupParseError);
    expect(() => parseBackupEnvelope('{not json')).toThrow(/not valid JSON/);
  });

  it('rejects a foreign JSON object (wrong format)', () => {
    expect(() =>
      parseBackupEnvelope(JSON.stringify({ hello: 'world' })),
    ).toThrow(/not a StringTab backup file/);
  });

  it('rejects an unsupported version', () => {
    // Comments/copyright lane (the version ruling): the build reads
    // version 3 — a version-1 file (the pre-tags envelope) is the
    // unsupported one; the version-2 mirror gets its own pin below
    // (the bump's honest cost, recorded).
    const text = JSON.stringify({
      format: BACKUP_FORMAT,
      version: 1,
      account: ACCOUNT,
      songs: [],
    });
    expect(() => parseBackupEnvelope(text)).toThrow(/version 1/);
    expect(() => parseBackupEnvelope(text)).toThrow(/reads version 3/);
  });

  it('REFUSES a version-2 file — the comments/copyright bump is real (the ruling pin)', () => {
    // THE VERSION RULING PIN (comments/copyright lane): the parser's
    // version gate is STRICT (a mismatch is refused before the
    // entries are read) while the entry parse is LENIENT (unknown
    // keys ignored) — so additive fields WITHOUT a bump would be
    // SILENTLY dropped by an older build on restore. The bump makes
    // the refusal honest: this build (version 3) refuses the
    // version-2 envelope with the message naming both versions —
    // the tags lane's 1→2 mirror, one bump later. (An OLDER build
    // refuses THIS file the same way — the strict gate runs in both
    // directions; that half cannot be pinned here, it is the
    // ruling's recorded consequence.)
    const text = JSON.stringify({
      format: BACKUP_FORMAT,
      version: 2,
      account: ACCOUNT,
      songs: [{ title: 'X', document: testDocument() }],
    });
    expect(() => parseBackupEnvelope(text)).toThrow(/version 2/);
    expect(() => parseBackupEnvelope(text)).toThrow(/reads version 3/);
  });

  it('rejects a missing account block or songs list', () => {
    expect(() =>
      parseBackupEnvelope(
        JSON.stringify({ format: BACKUP_FORMAT, version: 3, songs: [] }),
      ),
    ).toThrow(/account provenance/);
    expect(() =>
      parseBackupEnvelope(
        JSON.stringify({ format: BACKUP_FORMAT, version: 3, account: ACCOUNT }),
      ),
    ).toThrow(/songs list/);
  });

  it('rejects entries without a usable title or document', () => {
    expect(() =>
      parseBackupEnvelope(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: 3,
          account: ACCOUNT,
          songs: [{ title: '  ', document: testDocument() }],
        }),
      ),
    ).toThrow(/no usable title/);
    expect(() =>
      parseBackupEnvelope(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: 3,
          account: ACCOUNT,
          songs: [{ title: 'X', document: { nope: true } }],
        }),
      ),
    ).toThrow(/no usable document/);
  });

  it('rejects a structurally invalid document (the cache-grade guard)', () => {
    // A document with a track whose measure index is out of range —
    // isDocumentValid rejects it; the backup must not import it.
    const broken = {
      ...testDocument(),
      tempo: [{ measureIndex: 99, bpm: 120 }],
    };
    expect(() =>
      parseBackupEnvelope(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: 3,
          account: ACCOUNT,
          songs: [{ title: 'X', document: broken }],
        }),
      ),
    ).toThrow(/invalid document/);
  });

  it('treats a validator THROW as invalid (deeply broken input)', () => {
    // The validator can THROW on deeply broken input (no tempo map:
    // `document.tempo.length` on undefined) — a throw is just
    // "invalid", never a crash of the parse (the module doc's
    // catch-branch contract).
    expect(() =>
      parseBackupEnvelope(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: 3,
          account: ACCOUNT,
          songs: [{ title: 'X', document: { tracks: [] } }],
        }),
      ),
    ).toThrow(/invalid document/);
  });

  it('degrades non-string account provenance fields to empty values', () => {
    // The account block is PROVENANCE only (03 SR-5: restore ignores
    // it for identity) — junk fields degrade to empty values, never
    // a parse failure (the songs are the payload).
    const parsed = parseBackupEnvelope(
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: 3,
        account: {
          username: 42,
          displayName: null,
          email: {},
          exportedAt: false,
        },
        songs: [],
      }),
    );
    expect(parsed.account).toEqual({
      username: '',
      displayName: null,
      email: '',
      exportedAt: '',
    });
  });

  it('normalizes artist/album to string|null and tolerates absence', () => {
    const parsed = parseBackupEnvelope(
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: 3,
        account: ACCOUNT,
        songs: [{ title: 'X', document: testDocument() }],
      }),
    );
    expect(parsed.songs[0].artist).toBeNull();
    expect(parsed.songs[0].album).toBeNull();
  });

  it('rejects a non-string artist/album', () => {
    expect(() =>
      parseBackupEnvelope(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: 3,
          account: ACCOUNT,
          songs: [{ title: 'X', artist: 42, document: testDocument() }],
        }),
      ),
    ).toThrow(/artist must be a string or null/);
  });

  it('rejects an oversized file before parsing it (the memory hazard)', () => {
    // P2.9 review item 6: the size guard fires BEFORE JSON.parse —
    // a pathological file must not drag 50+ MB into the parser.
    const oversized = 'x'.repeat(MAX_BACKUP_FILE_BYTES + 1);
    expect(() => parseBackupEnvelope(oversized)).toThrow(/too large/);
  });

  it('rejects an over-cap song count', () => {
    // The bound is a structural hazard guard (per-entry document
    // validation scales with the count) — minimal entries suffice:
    // the count check fires before any per-entry validation.
    const text = JSON.stringify({
      format: BACKUP_FORMAT,
      version: 3,
      account: ACCOUNT,
      songs: Array.from({ length: MAX_BACKUP_SONGS + 1 }, () => ({})),
    });
    expect(() => parseBackupEnvelope(text)).toThrow(
      new RegExp(`over ${MAX_BACKUP_SONGS}`),
    );
  });

  it('rejects a title over the column bound, accepts the bound itself', () => {
    const envelopeWith = (title: string): string =>
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: 3,
        account: ACCOUNT,
        songs: [{ title, document: testDocument() }],
      });

    // The server column is VARCHAR(200) (MAX_TITLE_LENGTH) — the
    // parse mirror refuses what the server would truncate/reject.
    expect(() =>
      parseBackupEnvelope(envelopeWith('x'.repeat(MAX_TITLE_LENGTH + 1))),
    ).toThrow(new RegExp(`title over ${MAX_TITLE_LENGTH} characters`));
    expect(
      parseBackupEnvelope(envelopeWith('x'.repeat(MAX_TITLE_LENGTH))).songs[0]
        .title,
    ).toHaveLength(MAX_TITLE_LENGTH);
  });

  it('trims titles like the rename path does (FR-1.2.2 parity)', () => {
    // The review footnote: restore trims titles like rename does —
    // the stored entry carries the TRIMMED title (the emptiness
    // check already trimmed; now so does the stored value).
    const parsed = parseBackupEnvelope(
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: 3,
        account: ACCOUNT,
        songs: [{ title: '  Spaced Out  ', document: testDocument() }],
      }),
    );
    expect(parsed.songs[0].title).toBe('Spaced Out');
  });
});

// ============================================================================
// Library-tags lane (05 FR-1.2 amendment) — envelope version 2 carries
// the tag list. Round-trip + version-bump pins (the task's "backup
// envelope round-trip with tags + version bump" line).
// ============================================================================

describe('parseBackupEnvelope — tags (envelope version 2)', () => {
  it('ROUND-TRIPS a built envelope WITH tags (the version-bump pin)', () => {
    // GIVEN an envelope built from songs carrying tags:
    const songs = [
      entry({ title: 'Tagged', tags: ['rock', 'jazz'] }),
      entry({ title: 'Untagged' }),
    ];

    // WHEN the envelope is serialized and parsed back:
    const parsed = parseBackupEnvelope(envelopeText(songs));

    // THEN the version is the build's AND the tags survive the
    // round trip (the whole point of the 1→2 bump — and the field
    // RIDES the comments/copyright lane's 2→3 bump too: a version
    // is a ceiling on the shape, not a reset of it):
    expect(parsed.version).toBe(BACKUP_VERSION);
    expect(parsed.songs[0].tags).toEqual(['rock', 'jazz']);
    expect(parsed.songs[1].tags).toEqual([]);
  });

  it('normalizes tags on parse (trim / drop empties / dedupe)', () => {
    // GIVEN a file whose tags are messy (padding, blanks, dupes):
    const text = JSON.stringify({
      format: BACKUP_FORMAT,
      version: 3,
      account: ACCOUNT,
      songs: [
        {
          title: 'Tagged',
          tags: ['  rock  ', 'rock', '', 'jazz'],
          document: testDocument(),
        },
      ],
    });

    // WHEN parsed:
    const parsed = parseBackupEnvelope(text);

    // THEN the stored list is the normalized one (the same rule the
    // song record applies on write):
    expect(parsed.songs[0].tags).toEqual(['rock', 'jazz']);
  });

  it('rejects a non-array tags field with the honest message', () => {
    const text = JSON.stringify({
      format: BACKUP_FORMAT,
      version: 3,
      account: ACCOUNT,
      songs: [{ title: 'X', tags: 'rock', document: testDocument() }],
    });
    expect(() => parseBackupEnvelope(text)).toThrow(/tags must be an array/);
  });

  it('rejects a non-string member inside tags', () => {
    const text = JSON.stringify({
      format: BACKUP_FORMAT,
      version: 3,
      account: ACCOUNT,
      songs: [{ title: 'X', tags: ['rock', 42], document: testDocument() }],
    });
    expect(() => parseBackupEnvelope(text)).toThrow(/tags must be an array/);
  });

  it('a version-1 file (no tags field) is REFUSED — the bump is real', () => {
    // A version-1 reader would silently drop every tag; the honest
    // mirror refuses it (the message names the version this build
    // reads). Pinned separately from the generic version pin below.
    const text = JSON.stringify({
      format: BACKUP_FORMAT,
      version: 1,
      account: ACCOUNT,
      songs: [{ title: 'X', tags: ['rock'], document: testDocument() }],
    });
    expect(() => parseBackupEnvelope(text)).toThrow(/version 1/);
  });
});

// ============================================================================
// Comments/copyright lane (owner request) — envelope version 3 carries
// the songs' `comments`/`copyright` fields. THE VERSION RULING (the
// task's "bump iff strict" test, recorded in backup.ts): the parser's
// version gate is STRICT, the entry parse is LENIENT — additive fields
// without a bump would be SILENTLY dropped by an older build, so the
// bump makes the refusal honest. Pins: the round trip, the parse
// normalization (the record's trim/empty-absent rule), the honest
// non-string error, and the version-2 refusal (above — the ruling
// pin).
// ============================================================================

describe('parseBackupEnvelope — comments/copyright (envelope version 3)', () => {
  it('ROUND-TRIPS a built envelope WITH comments/copyright (the ruling pin)', () => {
    // GIVEN an envelope built from songs carrying the header text:
    const songs = [
      entry({
        title: 'Angeline',
        comments: 'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
        copyright: 'CC0',
      }),
      entry({ title: 'No Header Text' }),
    ];

    // WHEN the envelope is serialized and parsed back:
    const parsed = parseBackupEnvelope(envelopeText(songs));

    // THEN the version is the bumped one AND the fields survive the
    // round trip (the whole point of the bump):
    expect(parsed.version).toBe(BACKUP_VERSION);
    expect(parsed.songs[0].comments).toBe(
      'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
    );
    expect(parsed.songs[0].copyright).toBe('CC0');
    // The field-less song degrades to "no record value" (null — the
    // record's absent rule; a version-2 file never carries them):
    expect(parsed.songs[1].comments).toBeNull();
    expect(parsed.songs[1].copyright).toBeNull();
  });

  it('normalizes the fields on parse (trim; empty = absent — the record rule)', () => {
    // GIVEN a file whose header text is messy (padding, whitespace):
    const text = JSON.stringify({
      format: BACKUP_FORMAT,
      version: 3,
      account: ACCOUNT,
      songs: [
        {
          title: 'X',
          comments: '  padded comments  ',
          copyright: '   ',
          document: testDocument(),
        },
      ],
    });

    // WHEN parsed:
    const parsed = parseBackupEnvelope(text);

    // THEN the stored values are the normalized ones (the same rule
    // the song record applies on write — library/tags.ts):
    expect(parsed.songs[0].comments).toBe('padded comments');
    expect(parsed.songs[0].copyright).toBeNull();
  });

  it('rejects a non-string comments/copyright with the honest message', () => {
    expect(() =>
      parseBackupEnvelope(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: 3,
          account: ACCOUNT,
          songs: [{ title: 'X', comments: 42, document: testDocument() }],
        }),
      ),
    ).toThrow(/comments must be a string or null/);
    expect(() =>
      parseBackupEnvelope(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: 3,
          account: ACCOUNT,
          songs: [{ title: 'X', copyright: {}, document: testDocument() }],
        }),
      ),
    ).toThrow(/copyright must be a string or null/);
  });
});

// ============================================================================
// Artist lane (05 FR-1.2 amendment) — ENVELOPE VERDICT: the entries
// ALREADY carried artist/album (03's entry shape — the parse/plan pins
// above prove the read side), so the lane's new edit surface makes the
// round trip worth pinning EXPLICITLY. NO version bump: the envelope
// shape is untouched (the "no bump without need" rule — the fields
// were always there, nothing now writes them for the first time).
// ============================================================================

describe('parseBackupEnvelope — artist/album round trip (no bump)', () => {
  it('ROUND-TRIPS a built envelope carrying artist/album', () => {
    // GIVEN an envelope built from songs carrying the metadata:
    const songs = [
      entry({ title: 'Attributed', artist: 'The Eagles', album: 'Desperado' }),
      entry({ title: 'Unattributed' }),
    ];

    // WHEN the envelope is serialized and parsed back:
    const parsed = parseBackupEnvelope(envelopeText(songs));

    // THEN the version is UNCHANGED (the bump belongs to tags only)
    // AND the metadata survives the round trip:
    expect(parsed.version).toBe(BACKUP_VERSION);
    expect(parsed.songs[0].artist).toBe('The Eagles');
    expect(parsed.songs[0].album).toBe('Desperado');
    // The absent-metadata song degrades to unattributed (SR-4):
    expect(parsed.songs[1].artist).toBeNull();
    expect(parsed.songs[1].album).toBeNull();
  });
});

describe('serializeBackupEnvelope', () => {
  it('produces stable, pretty-printed JSON', () => {
    const text = serializeBackupEnvelope(buildBackupEnvelope(ACCOUNT, []));
    expect(text).toContain('"format": "stringtab-backup"');
    expect(text.split('\n').length).toBeGreaterThan(1);
  });
});

describe('planRestore (03 merge/replace semantics)', () => {
  const doc: TabDocument = testDocument();
  const existing = [
    { id: 'song-1', title: 'Song A' },
    { id: 'song-2', title: 'Song B' },
  ];

  it('merge keeps the library and suffixes colliding titles', () => {
    const plan = planRestore(
      [entry({ title: 'Song A' }), entry({ title: 'Fresh' })],
      existing,
      'merge',
    );
    expect(plan.deletes).toEqual([]);
    expect(plan.imports.map((i) => i.title)).toEqual([
      `Song A${IMPORTED_TITLE_SUFFIX}`,
      'Fresh',
    ]);
  });

  it('merge applies the suffix to batch-internal collisions too', () => {
    const plan = planRestore(
      [entry({ title: 'Same' }), entry({ title: 'Same' })],
      [],
      'merge',
    );
    expect(plan.imports.map((i) => i.title)).toEqual([
      'Same',
      `Same${IMPORTED_TITLE_SUFFIX}`,
    ]);
  });

  it('never stacks suffixes — every colliding entry gets it exactly once', () => {
    // Judgment call: titles are not unique (slugs are, and the server
    // owns slug collisions), so entries colliding with EACH OTHER all
    // receive the suffix — 'X (imported) (imported)' never appears.
    const plan = planRestore(
      [entry({ title: 'X' }), entry({ title: 'X' }), entry({ title: 'X' })],
      [{ id: 's', title: 'X' }],
      'merge',
    );
    expect(plan.imports.map((i) => i.title)).toEqual([
      `X${IMPORTED_TITLE_SUFFIX}`,
      `X${IMPORTED_TITLE_SUFFIX}`,
      `X${IMPORTED_TITLE_SUFFIX}`,
    ]);
  });

  it('never stacks suffixes when the backup holds both "X" and "X (imported)" (the review probe case)', () => {
    // The P2.9 review probe: a backup containing BOTH 'X' and
    // 'X (imported)', merged into a library holding 'X'. 'X' collides
    // and reserves the suffixed title; the entry whose RAW title IS
    // that suffixed variant must never take the suffix a second time
    // ('X (imported) (imported)' is forbidden) — it keeps its raw
    // title (titles are not unique; the server owns slug collisions).
    const plan = planRestore(
      [entry({ title: 'X' }), entry({ title: `X${IMPORTED_TITLE_SUFFIX}` })],
      [{ id: 's', title: 'X' }],
      'merge',
    );
    expect(plan.imports.map((i) => i.title)).toEqual([
      `X${IMPORTED_TITLE_SUFFIX}`,
      `X${IMPORTED_TITLE_SUFFIX}`, // kept raw — NEVER stacked
    ]);
    expect(
      plan.imports.every(
        (i) =>
          !i.title.includes(`${IMPORTED_TITLE_SUFFIX}${IMPORTED_TITLE_SUFFIX}`),
      ),
      'no entry may carry a doubled suffix',
    ).toBe(true);
  });

  it('keeps a raw "X (imported)" title that does NOT collide', () => {
    // The same title family with nothing to collide with: no suffix
    // machinery fires at all (the guard above only arms on collision).
    const plan = planRestore(
      [entry({ title: `Y${IMPORTED_TITLE_SUFFIX}` })],
      [{ id: 's', title: 'Z' }],
      'merge',
    );
    expect(plan.imports.map((i) => i.title)).toEqual([
      `Y${IMPORTED_TITLE_SUFFIX}`,
    ]);
  });

  it('replace deletes everything and imports without target collisions', () => {
    const plan = planRestore(
      [entry({ title: 'Song A' }), entry({ title: 'Song B' })],
      existing,
      'replace',
    );
    expect(plan.deletes).toEqual(['song-1', 'song-2']);
    // The target library is empty post-delete: no " (imported)".
    expect(plan.imports.map((i) => i.title)).toEqual(['Song A', 'Song B']);
  });

  it('imports carry artist/album (null-normalized) and the document', () => {
    const plan = planRestore(
      [entry({ title: 'T', artist: 'The Artist', album: 'The Album' })],
      [],
      'merge',
    );
    expect(plan.imports[0]).toEqual({
      title: 'T',
      artist: 'The Artist',
      album: 'The Album',
      tags: [],
      comments: null,
      copyright: null,
      document: doc,
    });
  });

  it('imports carry comments/copyright (null-normalized — version 3)', () => {
    // Comments/copyright lane: the plan carries the header text like
    // every other song field; a version-2-era entry (no fields) rides
    // null (the record's absent rule).
    const plan = planRestore(
      [
        entry({ title: 'T', comments: 'Capo 2', copyright: 'CC0' }),
        entry({ title: 'Legacy' }),
      ],
      [],
      'merge',
    );
    expect(plan.imports[0].comments).toBe('Capo 2');
    expect(plan.imports[0].copyright).toBe('CC0');
    expect(plan.imports[1].comments).toBeNull();
    expect(plan.imports[1].copyright).toBeNull();
  });

  it('NEVER carries slugs — the server auto-derives them (FR-1.2.2)', () => {
    // The plan shape has no slug field at all; the store mints a
    // fresh UUID and omits the slug from the create (the server
    // derives with -2/-3 suffixes).
    const plan = planRestore([entry({ title: 'T' })], [], 'merge');
    expect('slug' in plan.imports[0]).toBe(false);
  });
});
