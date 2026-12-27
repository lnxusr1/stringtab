/**
 * TEF import module tests (P2.8; FR-2.1.x + IR-3 error surface).
 *
 * The happy path parses a REAL corpus file; the error path parses the
 * COMMITTED malformed fixtures (the same files the e2e feeds the UI —
 * errors.test.ts pins their contract, this file pins the UI-facing
 * mapping: message + byte offset + region + expandable details).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  deriveTitleFromFilename,
  describeFileReadFailure,
  describeImportFailure,
  describeNonTefFile,
  describeOversizeFile,
  isTefFilename,
  MAX_TEF_IMPORT_FILE_BYTES,
  parseTefImport,
  type TefImportIntake,
} from './tefImport';
import { TefFormatError } from '../../core/tef';
import { hasCorpusFixture, availableCorpus } from '../../core/tef/testCorpus';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');

function load(relative: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, relative)));
}

describe('isTefFilename (FR-2.1.1 gate)', () => {
  it.each([
    ['song.tef', true],
    ['SONG.TEF', true],
    ['song.Tef', true],
    ['song.tef.txt', false],
    ['song', false],
    ['.tef', true], // stem-only name: the parser is the truth
  ])('%s → %s', (name, expected) => {
    expect(isTefFilename(name)).toBe(expected);
  });
});

describe('deriveTitleFromFilename (FR-2.1.2)', () => {
  it.each([
    ['WhenTheRoll.tef', 'WhenTheRoll'],
    ['  spaced name .tef', 'spaced name'], // stem trimmed
    ['Ban-AngelineBaker-Bas.tef', 'Ban-AngelineBaker-Bas'],
    ['.tef', 'Untitled song'], // empty stem → the placeholder
    ['   .tef', 'Untitled song'],
  ])('%s → %s', (filename, expected) => {
    expect(deriveTitleFromFilename(filename)).toBe(expected);
  });

  it('clamps to the title bound (the server column)', () => {
    const long = `${'x'.repeat(300)}.tef`;
    expect(deriveTitleFromFilename(long)).toHaveLength(200);
  });
});

describe('parseTefImport happy path (corpus)', () => {
  it('parses gt-guitar into a document + the stem title', () => {
    const outcome = parseTefImport('gt-guitar.tef', load('gt-guitar.tef'));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) {
      return;
    }
    expect(outcome.title).toBe('gt-guitar');
    expect(outcome.document.tracks).toHaveLength(1);
    // The parser is the truth for the header fields: gt-guitar's
    // attribution text rides the COMMENTS field (author empty).
    expect(outcome.result.metadata.author).toBe('');
    expect(outcome.result.metadata.comments.length).toBeGreaterThan(0);
    expect(outcome.result.warnings).toBeDefined();
  });

  it.skipIf(
    !hasCorpusFixture('tab-dooley-17278-3949181452012.tef'),
  )('parses a Family B file (tab-dooley) — both families tolerated', () => {
    const outcome = parseTefImport(
      'tab-dooley-17278-3949181452012.tef',
      load('tab-dooley-17278-3949181452012.tef'),
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) {
      return;
    }
    expect(outcome.result.metadata.family).toBe('B');
  });
});

describe('parseTefImport error path (IR-3 committed fixtures)', () => {
  it.each([
    'malformed-empty.tef',
    'malformed-truncated-header.tef',
    'malformed-truncated-measures.tef',
    'malformed-garbage.tef',
  ])('%s → user-facing failure with offset + region + details', (name) => {
    const outcome = parseTefImport(name, load(`malformed/${name}`));
    expect(outcome.ok).toBe(false);
    if (outcome.ok) {
      return;
    }
    // FR-2.1.3: the message names the file; the details carry the
    // IR-3 location (offset + region) in the expandable.
    expect(outcome.message).toContain(name);
    expect(outcome.byteOffset).not.toBeNull();
    expect(outcome.region).not.toBeNull();
    expect(outcome.details.join('\n')).toContain(String(outcome.byteOffset));
    // All-or-nothing: no document rides a failure.
    expect('document' in outcome).toBe(false);
  });
});

describe('describeImportFailure', () => {
  it('maps a TefFormatError natively (offset + region preserved)', () => {
    const failure = describeImportFailure(
      'x.tef',
      new TefFormatError('broken', 42, 'track 1, measure 2'),
    );
    expect(failure.ok).toBe(false);
    if (failure.ok) {
      return;
    }
    expect(failure.message).toContain('x.tef');
    expect(failure.message).toContain('broken');
    expect(failure.byteOffset).toBe(42);
    expect(failure.region).toBe('track 1, measure 2');
  });

  it('maps an unknown error honestly (no invented location)', () => {
    const failure = describeImportFailure('x.tef', new Error('read failed'));
    expect(failure.ok).toBe(false);
    if (failure.ok) {
      return;
    }
    expect(failure.message).toContain('read failed');
    expect(failure.byteOffset).toBeNull();
    expect(failure.region).toBeNull();
  });
});

describe('describeNonTefFile', () => {
  it('names the file + the expectation', () => {
    const failure = describeNonTefFile('notes.txt');
    expect(failure.ok).toBe(false);
    expect(failure.message).toContain('notes.txt');
    expect(failure.message).toContain('.tef');
  });
});

describe('read-failure intake (P2.14 review item 1)', () => {
  it('the size bound is generous over the whole committed corpus', () => {
    // GIVEN every committed .tef sample:
    const corpusFiles = availableCorpus([
      'gt-guitar.tef',
      'gt-banjo.tef',
      'WhenTheRoll.tef',
      'tab-dooley-17278-3949181452012.tef',
    ]);
    const largest = Math.max(...corpusFiles.map((file) => load(file).length));

    // THEN the pre-read bound has orders of magnitude of headroom —
    // it is a structural hazard guard (the restore bound's rationale),
    // not a business rule that could reject a real file.
    expect(largest).toBeLessThan(MAX_TEF_IMPORT_FILE_BYTES / 100);
  });

  it('describeOversizeFile states the bound + that nothing was read', () => {
    // WHEN the oversize reason is composed,
    const reason = describeOversizeFile();

    // THEN it names the megabyte bound and the pre-read posture:
    expect(reason).toContain(`${MAX_TEF_IMPORT_FILE_BYTES / (1024 * 1024)} MB`);
    expect(reason).toContain('not supported');
    expect(reason).toContain('was not read');
  });

  it('describeFileReadFailure maps a read rejection to the IR-3 row shape', () => {
    // GIVEN a File API rejection reason (cloud placeholder posture):
    const failure = describeFileReadFailure(
      'placeholder.tef',
      'The cloud file is not available offline.',
    );

    // THEN the row names the file + the reason, carries NO invented
    // location (nothing was parsed), and states the batch posture:
    expect(failure.ok).toBe(false);
    expect(failure.message).toContain('placeholder.tef');
    expect(failure.message).toContain('could not be read');
    expect(failure.message).toContain('not available offline');
    expect(failure.byteOffset).toBeNull();
    expect(failure.region).toBeNull();
    expect(failure.details.join(' ')).toContain('rest of the batch');
  });

  it('the intake union carries bytes OR a read error (never both shapes silently)', () => {
    // GIVEN the two intake shapes the view produces:
    const withBytes: TefImportIntake = {
      name: 'a.tef',
      bytes: new Uint8Array([1, 2, 3]),
    };
    const withReadError: TefImportIntake = {
      name: 'b.tef',
      readError: 'permission denied',
    };

    // THEN the discriminating property is present on exactly one arm
    // (the store's `'readError' in file` branch depends on it):
    expect('readError' in withBytes).toBe(false);
    expect('readError' in withReadError).toBe(true);
  });
});
