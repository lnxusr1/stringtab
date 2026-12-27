/**
 * P5.12 + §22 text sections — the carry reconciliation pins.
 *
 * THE DECISION (tef-format-notes §21, AMENDED by §22 — owner report
 * 2026-12-26): the §18f v2-text carry and the v3 text-event bodies
 * graduate into the DOCUMENT model (TabDocument.texts). §18f read the
 * v2 text RECORDS as an unpositioned label list ("no position bytes")
 * — true of the records, but the PLACEMENTS ride dedicated position
 * components in the component stream: v2 `0x1d` (data[3] = the texts
 * body index, location = measure + position) and v3 `0x39` (body
 * reference + measure + position). §22 decodes both into the model
 * anchors: ONE entry per reference (reference stream order), then the
 * UNREFERENCED bodies (unpositioned — the honest absence: AB's
 * "D/F#"/"Basic", OON's bodies). The serializer's single source of
 * truth is then the MODEL: the v3 text-events bodies regenerate from
 * document.texts (CANONICAL order — anchored first, stable partition)
 * AND the 0x39 components regenerate from the anchors; the bag's text
 * entries are CONSUMED — never re-emitted alongside (NO double carry).
 * Re-importing our own .tef export restores the edited text AND the
 * anchors.
 *
 * The pins below:
 *  1. the v2 carry populates the model hex-exact + the §22 anchors
 *     (the AB §18f file: 25 referenced entries on their measures +
 *     the 2 unreferenced bodies unpositioned; chord names included as
 *     TEXT — the §18f decision that chord names never become
 *     ChordEvents is unchanged);
 *  2. the export consumes the carry (no double carry) and the round
 *     trip restores the text AND the anchors — including an EDITED
 *     text; export→import→export is byte-stable on the fixture;
 *  3. the v3 bodies populate the model and the 0x39 components decode
 *     into anchors (§22 amendment to the §21 extras-only residual);
 *     a source-dangling reference never anchors + warns;
 *  4. empty bodies are legal corpus data and ride losslessly;
 *  5. the legacy fallback (texts absent — a pre-P5.12 document) still
 *     migrates the carry spans (IR-1);
 *  6. an explicit EMPTY list is preserved (the deletion must not
 *     resurrect the carry);
 *  7. the layout places positioned lines above THEIR measure (the
 *     owner report's stacked block is GONE); UNPOSITIONED sections
 *     render NOWHERE (owner decision 2026-12-26, §22e — the
 *     first-system fallback stack is removed: created-but-unplaced
 *     text is model/carry-only);
 *  8. the exact-0x1d guard CI pins (§22 review round): the anchored
 *     counts TWIW=5 / NKY=1 / OON=0 (+ the 0x9d files) — the next
 *     lower5 over-capture dies here.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TabDocument, TextSection } from '../model/types';
import { validateDocument } from '../model/validate';
import { layoutTrack } from '../layout/layoutTrack';
import type { LaidOutSystem } from '../layout/types';
import { TEXT_LINE_HEIGHT_PX } from '../layout/metrics';
import { hasCorpusFixture } from '../tef/testCorpus';
import { parseTef, type TefImportResult } from './index';
import { serializeTefV3 } from './serializer';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');

function load(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, file)));
}

function metadataForExport(
  metadata: TefImportResult['metadata'],
): Parameters<typeof serializeTefV3>[0]['metadata'] {
  return {
    title: metadata.title,
    ...(metadata.author !== undefined ? { author: metadata.author } : {}),
    ...(metadata.comments !== undefined ? { comments: metadata.comments } : {}),
    ...(metadata.notes !== undefined ? { notes: metadata.notes } : {}),
    ...(metadata.lyrics !== undefined ? { lyrics: metadata.lyrics } : {}),
  };
}

/** Strip the model-owned texts (the pre-P5.12 cache-record shape). */
function withoutTexts(document: TabDocument): TabDocument {
  const { texts: _texts, ...rest } = document;
  return rest;
}

/** The §22 AB decode: 25 referenced entries (reference stream order,
 *  measure + slot anchors from the 0x1d components) then the two
 *  unreferenced bodies (unpositioned — the honest absence). */
const AB_EXPECTED_TEXTS: readonly TextSection[] = [
  { text: 'Kickoff', measureIndex: 0, slotOffset: 0 },
  { text: '1st A Part', measureIndex: 2, slotOffset: 0 },
  { text: 'G', measureIndex: 5, slotOffset: 0 },
  { text: 'D', measureIndex: 6, slotOffset: 0 },
  { text: 'A', measureIndex: 8, slotOffset: 8 },
  { text: 'D', measureIndex: 9, slotOffset: 0 },
  { text: '2nd A Part', measureIndex: 10, slotOffset: 0 },
  { text: 'G', measureIndex: 13, slotOffset: 0 },
  { text: 'D', measureIndex: 14, slotOffset: 0 },
  { text: 'A', measureIndex: 16, slotOffset: 8 },
  { text: 'D', measureIndex: 17, slotOffset: 0 },
  { text: '1st B Part', measureIndex: 18, slotOffset: 0 },
  { text: 'G', measureIndex: 21, slotOffset: 0 },
  { text: 'D', measureIndex: 22, slotOffset: 0 },
  { text: 'A', measureIndex: 24, slotOffset: 8 },
  { text: 'D', measureIndex: 25, slotOffset: 0 },
  { text: '2nd B Part', measureIndex: 26, slotOffset: 0 },
  { text: 'G', measureIndex: 29, slotOffset: 0 },
  { text: 'D', measureIndex: 30, slotOffset: 0 },
  { text: 'A', measureIndex: 32, slotOffset: 8 },
  { text: 'D', measureIndex: 33, slotOffset: 0 },
  { text: 'Ending', measureIndex: 34, slotOffset: 0 },
  { text: 'G', measureIndex: 36, slotOffset: 8 },
  { text: 'A', measureIndex: 37, slotOffset: 0 },
  { text: 'D', measureIndex: 37, slotOffset: 8 },
  { text: 'D/F#' },
  { text: 'Basic' },
];

describe.skipIf(!hasCorpusFixture('Ban-AngelineBaker-Bas.tef'))(
  'P5.12 v2-text carry → document model (§18f graduation + §22 anchors)',
  () => {
  it('the AB corpus file populates texts hex-exact with the §22 measure anchors', () => {
    const result = parseTef(load('Ban-AngelineBaker-Bas.tef'));
    // The §18f byte investigation + the §22 position recovery, as
    // MODEL data: the four chord names + the seven section labels
    // graduate as text sections (§18f: chord names stay TEXT — no
    // ChordEvents), anchored at their 0x1d component's measure +
    // slot; the two bodies the file never references (D/F#, Basic)
    // stay unpositioned (the honest absence — §22d).
    expect(result.document.texts).toEqual(AB_EXPECTED_TEXTS);
    expect(result.document.chords).toBeUndefined();
    // The carry STILL rides the import bag (the source record — the
    // §18c chord-def precedent); the serializer consumes it.
    const carry = result.extras.filter((e) => e.kind === 'v2-text');
    expect(carry).toHaveLength(11);
    // The 0x1d population re-kinds to v2-text-position (§22): 25
    // references, all in range.
    const refs = result.extras.filter((e) => e.kind === 'v2-text-position');
    expect(refs).toHaveLength(25);
    for (const entry of refs) {
      expect(entry.detail?.referenceIndex).toBeLessThan(11);
    }
  });

  it('export consumes the carry: one body per text, no double carry', () => {
    const first = parseTef(load('Ban-AngelineBaker-Bas.tef'));
    const exported = serializeTefV3({
      document: first.document,
      metadata: metadataForExport(first.metadata),
      extras: first.extras,
    });
    // The v2 carry never rides the carry channel.
    expect(exported.carriedExtras.some((e) => e.kind === 'v2-text')).toBe(
      false,
    );
    // The §22 position components never ride either (the anchor set
    // regenerates from the model).
    expect(
      exported.carriedExtras.some((e) => e.kind === 'v2-text-position'),
    ).toBe(false);
    // The re-imported file carries EXACTLY the model's texts as
    // bodies — not the model's texts PLUS the migrated carry (the
    // double-carry shape this lane forbids).
    const second = parseTef(exported.bytes);
    expect(second.document.texts).toEqual(first.document.texts);
    expect(
      second.extras.filter((e) => e.kind === 'v3-text-event-body'),
    ).toHaveLength(first.document.texts?.length ?? 0);
    // The consumption is REPORTED, not silent (IR-1 spirit).
    expect(
      exported.warnings.some((w) =>
        w.includes("document model's text section"),
      ),
    ).toBe(true);
  });

  it('export → import → export is byte-stable on the fixture (§22 pin)', () => {
    const first = parseTef(load('Ban-AngelineBaker-Bas.tef'));
    const exported = serializeTefV3({
      document: first.document,
      metadata: metadataForExport(first.metadata),
      extras: first.extras,
    });
    const second = parseTef(exported.bytes);
    const secondExport = serializeTefV3({
      document: second.document,
      metadata: metadataForExport(second.metadata),
      extras: second.extras,
    });
    expect(secondExport.bytes).toEqual(exported.bytes);
    // The regenerated 0x39 reference stream reproduces the canonical
    // order (anchored first, stable partition).
    const refs = second.extras.filter((e) => e.kind === 'v3-text-event');
    expect(refs).toHaveLength(25);
    const referenceIndexes = refs
      .map((entry) => entry.detail?.referenceIndex)
      .filter((value): value is number => typeof value === 'number');
    expect([...referenceIndexes].sort((a, b) => a - b)).toEqual(
      referenceIndexes,
    );
  });

  it('re-importing our own export restores an EDITED text + its anchor (the round-trip pin)', () => {
    const first = parseTef(load('Ban-AngelineBaker-Bas.tef'));
    // The user edits the "Kickoff" label — the model is the contract,
    // not the stale source bytes.
    const kickoffIndex = first.document.texts!.findIndex(
      (section) => section.text === 'Kickoff',
    );
    const edited: TabDocument = {
      ...first.document,
      texts: first.document.texts!.map((section, index) =>
        index === kickoffIndex ? { ...section, text: 'Kickoff!' } : section,
      ),
    };
    const exported = serializeTefV3({
      document: edited,
      metadata: metadataForExport(first.metadata),
      extras: first.extras,
    });
    const second = parseTef(exported.bytes);
    // The edited text wins AND the anchor survives the round trip
    // (the §22 amendment: positions ride the regenerated 0x39s).
    expect(second.document.texts?.[kickoffIndex]).toEqual({
      text: 'Kickoff!',
      measureIndex: 0,
      slotOffset: 0,
    });
    // The stale carry did NOT resurrect (no double carry): the file
    // holds one body per text, the edited one wins.
    expect(
      second.extras.filter((e) => e.kind === 'v3-text-event-body'),
    ).toHaveLength(edited.texts!.length);
    expect(
      second.extras
        .filter((e) => e.kind === 'v3-text-event-body')
        .some((e) => e.detail?.text === 'Kickoff!'),
    ).toBe(true);
    // Idempotent after the first pass (the RT-1 posture).
    const secondExport = serializeTefV3({
      document: second.document,
      metadata: metadataForExport(second.metadata),
      extras: second.extras,
    });
    expect(secondExport.bytes).toEqual(exported.bytes);
  });

  it('an explicit empty list is preserved — deletion never resurrects the carry', () => {
    const first = parseTef(load('Ban-AngelineBaker-Bas.tef'));
    // The user deleted every text line: the store keeps the EXPLICIT
    // empty list (collapsing it to absent would re-arm the legacy
    // carry path).
    const emptied: TabDocument = { ...first.document, texts: [] };
    const exported = serializeTefV3({
      document: emptied,
      metadata: metadataForExport(first.metadata),
      extras: first.extras,
    });
    const second = parseTef(exported.bytes);
    expect(second.document.texts ?? []).toHaveLength(0);
    expect(
      second.extras.filter((e) => e.kind === 'v3-text-event-body'),
    ).toHaveLength(0);
  });
});

describe.skipIf(
  !hasCorpusFixture('WhenTheRoll.tef') ||
    !hasCorpusFixture('Blackberry Blossom-1.tef') ||
    !hasCorpusFixture('Glory To His Name - C Position .tef'),
)('P5.12 v3 text-event bodies → document model (§22 anchors)', () => {
  it('the bodies populate texts and the 0x39 components decode into anchors', () => {
    const result = parseTef(load('WhenTheRoll.tef'));
    // The positioned annotations (the §4 catalog) anchor at their
    // 0x39 component's measure + slot (§22 amendment to the §21
    // extras-only residual).
    expect(result.document.texts).toEqual([
      { text: 'Verse- G', measureIndex: 2, slotOffset: 0 },
      { text: 'Chorus- G', measureIndex: 18, slotOffset: 0 },
    ]);
    // The 0x39 components STILL ride the extras bag (the source
    // record); the model owns the decoded anchors.
    const refs = result.extras.filter((e) => e.kind === 'v3-text-event');
    expect(refs).toHaveLength(2);
    for (const entry of refs) {
      expect(entry.detail?.referenceIndex).toBeLessThan(2);
    }
  });

  it('an unedited v3 round trip keeps bodies, components and indices', () => {
    const first = parseTef(load('WhenTheRoll.tef'));
    const exported = serializeTefV3({
      document: first.document,
      metadata: metadataForExport(first.metadata),
      extras: first.extras,
    });
    const second = parseTef(exported.bytes);
    expect(second.document.texts).toEqual(first.document.texts);
    expect(
      second.extras.filter((e) => e.kind === 'v3-text-event'),
    ).toHaveLength(2);
    // Every component reference still addresses an existing body
    // (the list regenerated in model order — the unedited index map).
    for (const entry of second.extras.filter(
      (e) => e.kind === 'v3-text-event',
    )) {
      expect(entry.detail?.referenceIndex).toBeLessThan(
        second.document.texts?.length ?? 0,
      );
    }
    // Byte idempotency after the first pass.
    const secondExport = serializeTefV3({
      document: second.document,
      metadata: metadataForExport(second.metadata),
      extras: second.extras,
    });
    expect(secondExport.bytes).toEqual(exported.bytes);
  });

  it('empty bodies are legal corpus data and ride losslessly', () => {
    const result = parseTef(load('Blackberry Blossom-1.tef'));
    // The writer emits empty text-event bodies (referenced by 0x39
    // components like any other) — the model carries them; the
    // renderer draws no line for an empty segment. §22: 32 referenced
    // entries + the 2 unreferenced empties (bodies 0/1).
    expect(result.document.texts).toHaveLength(34);
    const unpositioned = result.document.texts!.filter(
      (section) => section.measureIndex === undefined,
    );
    expect(unpositioned).toHaveLength(2);
    for (const section of unpositioned) {
      expect(section.text).toBe('');
    }
    const exported = serializeTefV3({
      document: result.document,
      metadata: metadataForExport(result.metadata),
      extras: result.extras,
    });
    const second = parseTef(exported.bytes);
    expect(second.document.texts).toEqual(result.document.texts);
  });

  it('a dangling 0x39 reference (deleted lines) is consumed + warned, never spliced', () => {
    const first = parseTef(load('Glory To His Name - C Position .tef'));
    expect(first.document.texts).toHaveLength(3);
    // The user deleted the third line — the component referencing
    // body index 2 would now dangle. §22: the model owns the section,
    // so the stale spans are CONSUMED and the anchor set regenerates
    // (the guard's contract — never splice a dangling reference —
    // holds by construction).
    const trimmed: TabDocument = {
      ...first.document,
      texts: first.document.texts!.slice(0, 2),
    };
    const exported = serializeTefV3({
      document: trimmed,
      metadata: metadataForExport(first.metadata),
      extras: first.extras,
    });
    expect(exported.warnings.some((w) => w.includes('0x39 text-event'))).toBe(
      true,
    );
    // Nothing dangling rides the file: no stale component is carried
    // or spliced.
    expect(
      exported.carriedExtras.filter((e) => e.kind === 'v3-text-event'),
    ).toHaveLength(0);
    // The file itself stays self-consistent: two bodies, two live
    // components on re-import.
    const second = parseTef(exported.bytes);
    expect(second.document.texts).toHaveLength(2);
    expect(
      second.extras.filter((e) => e.kind === 'v3-text-event'),
    ).toHaveLength(2);
  });

  it('a SOURCE-dangling 0x39 reference never anchors + warns at import', () => {
    // GIVEN a byte-patched WhenTheRoll: the first 0x39 component's
    // reference index (@1895, LE16) is forged past the 2-body list end
    // — a source file whose component references a body that does not
    // exist (§22: never anchor, warn, extras-only).
    const patched = Uint8Array.from(load('WhenTheRoll.tef'));
    patched[1895] = 0x05;
    patched[1896] = 0x00;

    // WHEN the import decodes it,
    const result = parseTef(patched);

    // THEN the import warns about the source-dangling reference and the
    // dangling component anchors NOTHING: the surviving reference
    // (body 1) anchors, the two unreferenced bodies stay unpositioned.
    expect(result.warnings.some((w) => w.includes('source-dangling'))).toBe(
      true,
    );
    expect(result.document.texts).toEqual([
      { text: 'Chorus- G', measureIndex: 18, slotOffset: 0 },
      { text: 'Verse- G' },
    ]);
    // The dangling component still rides the bag (lossless source).
    expect(
      result.extras.filter((e) => e.kind === 'v3-text-event'),
    ).toHaveLength(2);
  });
});

describe('P5.12 legacy fallback + app-created documents', () => {
  it.skipIf(
    !hasCorpusFixture('tab-dooley-17278-3949181452012.tef'),
  )('texts ABSENT migrates the carry spans (the pre-P5.12 cache record)', () => {
    const first = parseTef(load('tab-dooley-17278-3949181452012.tef'));
    // The legacy shape: a document hydrated from a pre-P5.12 cache
    // record — no texts field, the carry still in the bag. The old
    // migration path must keep working (IR-1: never lose silently).
    const legacy = withoutTexts(first.document);
    const exported = serializeTefV3({
      document: legacy,
      metadata: metadataForExport(first.metadata),
      extras: first.extras,
    });
    expect(
      exported.warnings.some(
        (w) => w.includes('migrated') && w.includes('v2 text'),
      ),
    ).toBe(true);
    // The legacy path migrates the CARRY bodies (10) — the §22 anchor
    // set has no model home there (the 0x1d positions ride the carry
    // channel hex-exact).
    const carriedPositions = exported.carriedExtras.filter(
      (e) => e.kind === 'v2-text-position',
    );
    expect(carriedPositions.length).toBeGreaterThan(0);
    const second = parseTef(exported.bytes);
    expect(
      second.extras.filter((e) => e.kind === 'v3-text-event-body'),
    ).toHaveLength(first.extras.filter((e) => e.kind === 'v2-text').length);
  });

  it('an app-created document exports its texts without any carry', () => {
    const document: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      texts: [
        { text: 'Intro' },
        { text: 'Verse 1\nChorus' },
        { text: 'Solo', measureIndex: 1 },
      ],
      tracks: [
        {
          id: 't0',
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
              voices: [
                {
                  notes: [
                    {
                      string: 0,
                      fret: 0,
                      duration: { base: 'whole', dots: 0, triplet: false },
                    },
                  ],
                },
              ],
            },
            {
              clef: 'tab',
              voices: [
                {
                  notes: [
                    {
                      string: 0,
                      fret: 1,
                      duration: { base: 'whole', dots: 0, triplet: false },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const exported = serializeTefV3({
      document,
      metadata: { title: 'Text test' },
    });
    const second = parseTef(exported.bytes);
    // The TEXT round-trips AND the measure ANCHOR round-trips (§22
    // amendment: the regenerated 0x39 carries the anchor — the
    // positions come from the user's insert action, never invented).
    // The canonical body order puts the anchored section first.
    expect(second.document.texts).toEqual([
      { text: 'Solo', measureIndex: 1, slotOffset: 0 },
      { text: 'Intro' },
      { text: 'Verse 1\nChorus' },
    ]);
  });
});

describe('P5.12 texts validation', () => {
  function baseDocument(): TabDocument {
    return {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      tracks: [
        {
          id: 't0',
          name: 'Guitar',
          instrument: {
            kind: 'fretted',
            instrumentId: 'guitar',
            tuning: { strings: [40, 45, 50, 55, 59, 64] },
          },
          connected: true,
          measures: [
            { clef: 'tab', voices: [{ notes: [] }] },
            { clef: 'tab', voices: [{ notes: [] }] },
          ],
        },
      ],
    };
  }

  it('empty text is legal; a NUL byte is refused (the serializer would truncate)', () => {
    const issues = validateDocument({
      ...baseDocument(),
      texts: [{ text: '' }, { text: 'ok' }],
    });
    expect(issues).toHaveLength(0);
    const nulIssues = validateDocument({
      ...baseDocument(),
      texts: [{ text: 'a\u0000b' }],
    });
    expect(nulIssues).toHaveLength(1);
    expect(nulIssues[0].path).toBe('texts[0].text');
  });

  it('a measureIndex past the last measure is flagged; absent is fine', () => {
    const issues = validateDocument({
      ...baseDocument(),
      texts: [{ text: 'ok' }, { text: 'far', measureIndex: 5 }],
    });
    expect(issues.map((issue) => issue.path)).toContain(
      'texts[1].measureIndex',
    );
    expect(
      validateDocument({ ...baseDocument(), texts: [{ text: 'ok' }] }),
    ).toHaveLength(0);
  });

  it('a slotOffset outside the measure slot grid is flagged (§22)', () => {
    // 4/4 → 16 slots: 8 is clean, 16 and -1 and 0.5 are not.
    const clean = validateDocument({
      ...baseDocument(),
      texts: [{ text: 'ok', measureIndex: 0, slotOffset: 8 }],
    });
    expect(clean).toHaveLength(0);
    const over = validateDocument({
      ...baseDocument(),
      texts: [{ text: 'ok', measureIndex: 0, slotOffset: 16 }],
    });
    expect(over.map((issue) => issue.path)).toContain('texts[0].slotOffset');
    const negative = validateDocument({
      ...baseDocument(),
      texts: [{ text: 'ok', measureIndex: 0, slotOffset: -1 }],
    });
    expect(negative.map((issue) => issue.path)).toContain(
      'texts[0].slotOffset',
    );
  });
});

describe('P5.12 the fixture text renders ABOVE the staff (§22 geometry pin)', () => {
  function allLines(systems: readonly LaidOutSystem[]) {
    return systems.flatMap((system) => system.textLines);
  }

  it.skipIf(!hasCorpusFixture('Ban-AngelineBaker-Bas.tef'))(
    'the AB corpus layout places positioned lines above THEIR measure on ONE shared row per system — the stacked block is GONE, unpositioned render NOWHERE',
    () => {
    // GIVEN the §18f/§22 corpus file (25 anchored + 2 unpositioned):
    const result = parseTef(load('Ban-AngelineBaker-Bas.tef'));

    // WHEN the track lays out with the model's texts,
    const layout = layoutTrack(
      result.document.tracks[0],
      result.document.timeSignatures,
      [],
      {},
      [],
      result.document.texts ?? [],
    );

    // THEN every rendered line sits ABOVE the staff of the system it
    // lands on (the band between the ruler and the chord band), and
    // the count is the 25 ANCHORED sections only — the two
    // unpositioned bodies ("D/F#", "Basic") render NOWHERE (owner
    // decision 2026-12-26, §22e: created-but-unplaced text is
    // model/carry-only, not a first-system stack):
    const lines = allLines(layout.systems);
    expect(lines).toHaveLength(AB_EXPECTED_TEXTS.length - 2);
    for (const system of layout.systems) {
      for (const line of system.textLines) {
        expect(line.y).toBeLessThan(system.staffTopY);
      }
    }
    expect(lines.some((line) => line.text === 'D/F#')).toBe(false);
    expect(lines.some((line) => line.text === 'Basic')).toBe(false);

    // AND the section markers do NOT stack on the opening system (the
    // owner report's stacked block): only Kickoff (m0) lives there —
    // the pre-decision shape stacked D/F# + Basic on it too.
    const opening = layout.systems[0];
    const openingTexts = opening.textLines.map((line) => line.text);
    expect(openingTexts).toEqual(['Kickoff']);
    const sectionMarker = (text: string): LaidOutSystem | undefined =>
      layout.systems.find((system) =>
        system.textLines.some((line) => line.text === text),
      );
    expect(sectionMarker('1st A Part')).not.toBe(opening);
    expect(sectionMarker('2nd A Part')).not.toBe(opening);
    expect(sectionMarker('Ending')).not.toBe(opening);

    // AND a positioned line's x sits at ITS measure's grid (+ slot
    // offset), not at a system-1 stack: '1st A Part' (m2, slot 0)
    // starts at m2's grid origin; 'A' (m8, slot 8) sits mid-measure.
    const measureByIndex = new Map(
      layout.systems.flatMap((system) =>
        system.measures.map((measure) => [measure.measureIndex, measure]),
      ),
    );
    const partLine = lines.find((line) => line.text === '1st A Part');
    const m2 = measureByIndex.get(2);
    expect(partLine).toBeDefined();
    expect(m2).toBeDefined();
    expect(partLine!.x).toBe(m2!.gridX);
    const aLine = lines.find(
      (line) => line.text === 'A' && line.measureIndex === 8,
    );
    const m8 = measureByIndex.get(8);
    expect(aLine).toBeDefined();
    expect(m8).toBeDefined();
    expect(aLine!.x).toBe(m8!.gridX + 8 * m8!.slotWidthPx);

    // THE ROW MODEL (owner ruling, §22f): every section on a system
    // shares the band's row 0 — AB carries NO '\n' sections, so every
    // system's lines sit on ONE shared baseline y (the one-row-per-
    // system proof), and the band is exactly ONE row tall wherever it
    // is reserved (the MAX row count across the system's sections ×
    // row height — never the sum; two labels on one system, e.g. A@m8
    // + D@m9, no longer stack):
    for (const system of layout.systems) {
      if (system.textLines.length === 0) {
        expect(system.textBandHeightPx).toBe(0);
        continue;
      }
      const ys = new Set(system.textLines.map((line) => line.y));
      expect(ys.size).toBe(1);
      expect(system.textBandHeightPx).toBe(TEXT_LINE_HEIGHT_PX);
    }
  });
});

describe('§22 review round — the exact-0x1d guard CI pins', () => {
  // The v2 text-position component is the EXACT type byte 0x1d (the
  // lower5===29 gate over-captured 448 corpus variants — 0x7d/0x9d/
  // 0xbd/0xfd — 435 of them with data[3] in range). These pins kill
  // the next over-capture at CI time: the anchored counts below are
  // the §22b table's exact-byte population (reconciled census, §22a.4).
  const ANCHORED_PINS: readonly [
    string,
    number, // texts-section bodies in the file
    number, // anchored model sections (ONE per reference)
    number, // v2-text-position extras (the exact-0x1d population)
    number, // model texts total (anchored + unreferenced bodies)
  ][] = [
    // [file, bodies, anchored, refs, texts] — the §22b table's exact-
    // byte population (reconciled census, §22a.4):
    ['The World Is Waiting.tef', 5, 5, 5, 5],
    ['Nobody Knows You.tef', 1, 1, 1, 1],
    ['Out Of Nowhere.tef', 2, 0, 0, 2],
    ['Arkansas Traveler.tef', 14, 128, 128, 136],
    ['Ban-BattleHymnRepublic-Mel.tef', 16, 18, 18, 24],
  ];

  it.each(ANCHORED_PINS.filter(([file]) => hasCorpusFixture(file)))(
    '%s anchors exactly the exact-0x1d population (§22b row)',
    (file, bodies, anchored, refs, texts) => {
      const result = parseTef(load(file));
      expect(result.document.texts).toHaveLength(texts);
      const anchoredSections = (result.document.texts ?? []).filter(
        (section) => section.measureIndex !== undefined,
      );
      expect(anchoredSections).toHaveLength(anchored);
      const refExtras = result.extras.filter(
        (entry) => entry.kind === 'v2-text-position',
      );
      expect(refExtras).toHaveLength(refs);
      // Every reference is the EXACT 0x1d byte (the lower5 variants
      // ride v2-unknown-component — never the text position kind).
      for (const entry of refExtras) {
        expect(entry.detail?.referenceIndex).toBeLessThan(bodies);
      }
    },
  );

  it.skipIf(!hasCorpusFixture('The World Is Waiting.tef'))(
    'the lower5-29 variants ride v2-unknown-component, losslessly',
    () => {
    // The over-capture population (448 corpus components: 0x7d/0x9d/
    // 0xbd/0xfd) lands in the unknown-component bag — IR-1 preservation,
    // never the text-position kind. TWIW carries the bulk (394× 0xbd
    // data[3]=0 at repeating positions + 0x7d/0xfd).
    const result = parseTef(load('The World Is Waiting.tef'));
    const unknown = result.extras.filter(
      (entry) => entry.kind === 'v2-unknown-component',
    );
    const variantTypes = unknown
      .map((entry) => entry.detail?.type)
      .filter((type): type is string => typeof type === 'string');
    expect(variantTypes).toContain('0xbd');
    expect(variantTypes).toContain('0x7d');
    expect(variantTypes).toContain('0xfd');
    // The corpus-wide variant population (my byte census: 448 across
    // NKY/OON/TWIW/Arkansas/BattleHymn — 435 in-range + 13 out).
    let total = 0;
    for (const file of [
      'The World Is Waiting.tef',
      'Nobody Knows You.tef',
      'Out Of Nowhere.tef',
      'Arkansas Traveler.tef',
      'Ban-BattleHymnRepublic-Mel.tef',
    ]) {
      total += parseTef(load(file)).extras.filter(
        (entry) =>
          entry.kind === 'v2-unknown-component' &&
          ['0x7d', '0x9d', '0xbd', '0xfd'].includes(String(entry.detail?.type)),
      ).length;
    }
    expect(total).toBe(448);
  });
});
