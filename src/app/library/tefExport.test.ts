/**
 * TEF export module tests (P2.8; ER-2/ER-3/ER-4 + the metadata
 * mapping that carries import fidelity across the UI boundary).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTef, serializeTefV3, TefSerializeError } from '../../core/tef';
import { testDocument } from '../sync/fakes';
import { exportAllTef, exportSongTef, dedupeBatchFilenames } from './tefExport';
import type { TefImportMeta } from './tefImportMeta';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');

function load(relative: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, relative)));
}

describe('exportSongTef (ER-2/ER-4)', () => {
  it('produces byte-identical output for the same input (ER-2)', () => {
    const input = { title: 'Song', document: testDocument() };
    const first = exportSongTef(input);
    const second = exportSongTef(input);
    expect(Buffer.from(first.bytes).equals(Buffer.from(second.bytes))).toBe(
      true,
    );
  });

  it('sanitizes the filename (ER-4)', () => {
    const exported = exportSongTef({
      title: 'Bad/Title: Here <now>',
      document: testDocument(),
    });
    // Exact ER-4 mapping: separators/punctuation → '_', trimmed, .tef.
    expect(exported.filename).toBe('Bad_Title_ Here _now.tef');
    // The invariant that matters cross-platform:
    expect(exported.filename).toMatch(/^[^/\\:*?"<>|]+\.tef$/);
  });

  it('falls back to "untitled" for an empty title', () => {
    const exported = exportSongTef({ title: '///', document: testDocument() });
    expect(exported.filename).toBe('untitled.tef');
  });

  it('attributes a serialize failure to the song (never fails anonymously)', () => {
    expect(() =>
      exportSongTef({ title: 'Bad\u0000Title', document: testDocument() }),
    ).toThrow(TefSerializeError);
    try {
      exportSongTef({ title: 'Bad\u0000Title', document: testDocument() });
    } catch (error) {
      expect((error as Error).message).toContain('Bad\u0000Title');
    }
  });
});

describe('exportSongTef metadata mapping (import fidelity)', () => {
  const importMeta: TefImportMeta = {
    extras: [],
    comments: 'tabbed by the e2e suite',
    notes: 'practice notes',
    url: 'https://example.com/song',
    copyright: 'CC0',
    lyrics: 'la la la',
  };

  it('round-trips author + header text through the serializer', () => {
    const exported = exportSongTef({
      title: 'Round Trip',
      artist: 'Tabbed by the test suite',
      document: testDocument(),
      importMeta,
    });
    const reparsed = parseTef(exported.bytes);
    expect(reparsed.metadata.author).toBe('Tabbed by the test suite');
    expect(reparsed.metadata.comments).toBe('tabbed by the e2e suite');
    expect(reparsed.metadata.notes).toBe('practice notes');
    expect(reparsed.metadata.lyrics).toBe('la la la');
  });

  it('omits an empty artist (the golden mapping: author absent)', () => {
    const exported = exportSongTef({
      title: 'No Artist',
      artist: null,
      document: testDocument(),
    });
    const reparsed = parseTef(exported.bytes);
    expect(reparsed.metadata.author).toBe('');
  });

  it('re-emits a persisted extras bag (IR-1/ER-3)', () => {
    // GIVEN a corpus file WITH an extras population (gt-guitar carries
    // 7 v3 residual spans — preamble/section-table/footer residuals):
    const parsed = parseTef(load('gt-guitar.tef'));
    expect(parsed.extras.length).toBeGreaterThan(0);

    // WHEN the bag rides an export as import meta,
    const withBag = exportSongTef({
      title: parsed.metadata.title,
      document: parsed.document,
      importMeta: { extras: parsed.extras },
    });
    const withoutBag = exportSongTef({
      title: parsed.metadata.title,
      document: parsed.document,
    });

    // THEN the bag demonstrably rode the file (the bytes differ —
    // the serializer re-emits the preserved spans), AND the result
    // still parses (all-or-nothing both ways: no corrupt output).
    expect(
      Buffer.from(withBag.bytes).equals(Buffer.from(withoutBag.bytes)),
    ).toBe(false);
    expect(() => parseTef(withBag.bytes)).not.toThrow();

    // The document itself round-trips regardless of the bag.
    const reparsed = parseTef(withBag.bytes);
    expect(reparsed.document.tracks).toHaveLength(
      parsed.document.tracks.length,
    );
  });
});

// ---------------------------------------------------------------------------
// Comments/copyright lane (owner request) — THE PRECEDENCE RULING
// (04 §header mapping, recorded): the RECORD's header text WINS the
// export; the LEGACY sidecar (tefImportMeta) speaks only when the
// record carries no value (null/absent) — sidecar-only imports keep
// their fidelity forever; after any edit the record wins.
// ---------------------------------------------------------------------------

describe('exportSongTef comments/copyright precedence (the ruling pins)', () => {
  const legacyMeta: TefImportMeta = {
    extras: [],
    comments: 'sidecar comments',
    copyright: 'sidecar copyright',
  };

  it('the RECORD value wins over the sidecar', () => {
    // GIVEN a song whose record carries header text AND a legacy
    // sidecar with different values (the post-lane import wrote the
    // record; the sidecar is the legacy fallback home):
    const exported = exportSongTef({
      title: 'Angeline',
      document: testDocument(),
      comments: 'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
      copyright: 'CC0',
      importMeta: legacyMeta,
    });

    // THEN the file carries the RECORD's values (after any edit the
    // record wins — the ruling):
    const reparsed = parseTef(exported.bytes);
    expect(reparsed.metadata.comments).toBe(
      'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
    );
    expect(reparsed.metadata.copyright).toBe('CC0');
  });

  it('falls back to the sidecar when the record carries NO value (legacy songs keep fidelity forever)', () => {
    // GIVEN a legacy song (imported before the lane): the record
    // carries no header text (null/absent), the sidecar does:
    const fromNull = exportSongTef({
      title: 'Legacy',
      document: testDocument(),
      comments: null,
      copyright: null,
      importMeta: legacyMeta,
    });
    const fromAbsent = exportSongTef({
      title: 'Legacy',
      document: testDocument(),
      importMeta: legacyMeta,
    });

    // THEN the sidecar's values ride the export (sidecar-only
    // imports keep fidelity forever — the no-migration ruling):
    for (const exported of [fromNull, fromAbsent]) {
      const reparsed = parseTef(exported.bytes);
      expect(reparsed.metadata.comments).toBe('sidecar comments');
      expect(reparsed.metadata.copyright).toBe('sidecar copyright');
    }
  });

  it('omits the field when NEITHER the record nor the sidecar carries one', () => {
    // GIVEN app-created songs (no sidecar) with no record value:
    const exported = exportSongTef({
      title: 'Fresh',
      document: testDocument(),
      comments: null,
      copyright: null,
    });

    // THEN the header fields are absent (the serializer's empty
    // shape — the parser reads them back as empty/undefined):
    const reparsed = parseTef(exported.bytes);
    expect(reparsed.metadata.comments).toBe('');
    expect(reparsed.metadata.copyright).toBeUndefined();
  });

  it('treats an empty-string record value as absent (defensive — the normalizer prevents it)', () => {
    // The write surfaces normalize ('' never reaches a record), but
    // the resolver is belt-and-braces: an empty record value falls
    // through to the sidecar like any other absence.
    const exported = exportSongTef({
      title: 'Padded',
      document: testDocument(),
      comments: '',
      importMeta: legacyMeta,
    });
    const reparsed = parseTef(exported.bytes);
    expect(reparsed.metadata.comments).toBe('sidecar comments');
  });

  it('the sidecar fallback does NOT resurrect notes/url/lyrics scope (those stay sidecar-only)', () => {
    // GIVEN the narrowed sidecar (notes/url/lyrics only — the
    // comments/copyright fields are legacy fallbacks):
    const narrowed: TefImportMeta = {
      extras: [],
      notes: 'practice notes',
      url: 'https://example.com',
      lyrics: 'la la la',
    };

    // WHEN the export runs WITHOUT record header text:
    const exported = exportSongTef({
      title: 'Narrowed',
      document: testDocument(),
      importMeta: narrowed,
    });

    // THEN the sidecar's own scope still rides (notes/url/lyrics are
    // the sidecar's native fields — the narrowing touched only
    // comments/copyright):
    const reparsed = parseTef(exported.bytes);
    expect(reparsed.metadata.notes).toBe('practice notes');
    expect(reparsed.metadata.url).toBe('https://example.com');
    expect(reparsed.metadata.lyrics).toBe('la la la');
    expect(reparsed.metadata.comments).toBe('');
  });
});

describe('exportAllTef (FR-2.2.1 batch shape)', () => {
  it('orders the bundle deterministically (slug, title fallback)', () => {
    const files = exportAllTef([
      { title: 'Zebra', document: testDocument(), sortKey: 'zebra' },
      { title: 'Alpha', document: testDocument(), sortKey: 'alpha' },
      { title: 'No Slug', document: testDocument() }, // title fallback
    ]);
    // Deterministic (ER-2): plain code-unit comparison — slugs are
    // lowercase by contract (FR-1.2.5); the title fallback keeps the
    // same rule, so 'No Slug' (uppercase N) sorts before 'alpha'.
    expect(files.map((file) => file.filename)).toEqual([
      'No Slug.tef',
      'Alpha.tef',
      'Zebra.tef',
    ]);
  });

  it('matches the core serializer byte-for-byte (same metadata mapping)', () => {
    const input = {
      title: 'Golden Shape',
      artist: 'Someone',
      document: testDocument(),
    };
    const viaUi = exportSongTef(input);
    const viaCore = serializeTefV3({
      document: input.document,
      metadata: { title: input.title, author: input.artist },
    });
    expect(Buffer.from(viaUi.bytes).equals(Buffer.from(viaCore.bytes))).toBe(
      true,
    );
  });
});

describe('dedupeBatchFilenames (review round b29c478 fix 1)', () => {
  it('colliding stems get -2/-3 suffixes inside the ER-4 character set', () => {
    expect(
      dedupeBatchFilenames(['Song.tef', 'Song.tef', 'Song.tef', 'Alpha.tef']),
    ).toEqual(['Song.tef', 'Song-2.tef', 'Song-3.tef', 'Alpha.tef']);
    expect(dedupeBatchFilenames(['a.tef', 'b.tef'])).toEqual([
      'a.tef',
      'b.tef',
    ]);
    expect(dedupeBatchFilenames([])).toEqual([]);
  });
});
