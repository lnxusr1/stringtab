/**
 * P5.7 PDF writer pins (06 §P5.7 — "unit pins for the PDF writer
 * (object/xref offsets, byte-determinism, ... no deps allowed: verify
 * by parsing your own output back (minimal reader pin))").
 *
 * The writer never decodes anything — the fixture "JPEG" is synthetic
 * bytes that ride the stream verbatim (the writer's contract is
 * byte-exact embedding, not image validity; the e2e pin carries a
 * REAL browser-encoded JPEG).
 */

import { describe, expect, it } from 'vitest';
import {
  encodeWinAnsi,
  measurePdfTextWidthPt,
  writePdfDocument,
  type PdfDocumentSpec,
  type PdfJpegImage,
  type PdfPageSpec,
} from './pdfWriter';

/** Synthetic JPEG-shaped payload (SOI ... EOI) — the writer embeds
 *  it verbatim; validity is the browser encoder's job. */
function fixtureImage(tag: number): PdfJpegImage {
  return {
    pixelWidth: 1400 + tag,
    pixelHeight: 320,
    // Distinct per tag so a misrouted stream is caught by the
    // verbatim-embedding pin.
    bytes: Uint8Array.from([0xff, 0xd8, tag, 0x7e, 0xff, 0xd9]),
  };
}

function fixturePage(tag: number): PdfPageSpec {
  return {
    images: [
      {
        xPt: 36,
        yBottomPt: 400,
        widthPt: 523.5,
        heightPt: 120,
        image: fixtureImage(tag),
      },
    ],
    texts: [
      { text: `Song ${tag}`, sizePt: 9.75, xPt: 36, yBaselinePt: 805.14 },
      {
        text: `Page ${tag} of 2`,
        sizePt: 8.25,
        xPt: 559.28,
        yBaselinePt: 41.25,
        align: 'right',
      },
    ],
  };
}

function fixtureSpec(): PdfDocumentSpec {
  return {
    title: "O'Brien's Song (Live)",
    pageWidthPt: 595.28,
    pageHeightPt: 841.89,
    pages: [fixturePage(1), fixturePage(2)],
  };
}

/** latin1 view of the output for structural parsing. */
function toLatin1(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    out += String.fromCharCode(byte);
  }
  return out;
}

describe('writePdfDocument — P5.7 hand-rolled assembly', () => {
  it('is byte-deterministic for the same spec (no timestamps, no ids)', () => {
    // GIVEN the same spec twice:
    const first = writePdfDocument(fixtureSpec());
    const second = writePdfDocument(fixtureSpec());
    // THEN the bytes are identical (the writer emits no dates/ids —
    // the house determinism posture, the PNG-encoder precedent):
    expect(Array.from(second)).toEqual(Array.from(first));
  });

  it('emits the file header, the binary marker and the EOF marker', () => {
    const text = toLatin1(writePdfDocument(fixtureSpec()));
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.startsWith('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n')).toBe(true);
    expect(text.endsWith('%%EOF\n')).toBe(true);
  });

  it('parses back: xref offsets, stream lengths, Kids and trailer', () => {
    // GIVEN a written document:
    const bytes = writePdfDocument(fixtureSpec());
    const text = toLatin1(bytes);

    // WHEN we parse it back with a minimal reader,
    // THEN every xref entry points at its object's "N 0 obj" header:
    const xrefMatch = text.match(/xref\n0 (\d+)\n/);
    expect(xrefMatch).not.toBeNull();
    // The xref section header counts the FREE HEAD too — objects are
    // one fewer:
    const xrefEntryCount = Number(xrefMatch![1]);
    const objectCount = xrefEntryCount - 1;
    const xrefBody = text.slice((xrefMatch!.index ?? 0) + xrefMatch![0].length);
    const entries = xrefBody.slice(0, xrefEntryCount * 20).split('\n');
    // Entry 0 is the free head; entries 1..N are the objects:
    expect(entries[0]).toBe('0000000000 65535 f ');
    for (let n = 1; n <= objectCount; n++) {
      const [offsetText, , kind] = entries[n].split(' ');
      expect(kind).toBe('n');
      const offset = Number(offsetText);
      expect(
        text.slice(offset, offset + `${n} 0 obj`.length),
        `xref entry ${n} must point at its object header`,
      ).toBe(`${n} 0 obj`);
    }

    // The trailer names the root, the size and the startxref offset:
    expect(text).toContain(`/Size ${xrefEntryCount}`);
    expect(text).toContain('/Root 1 0 R');
    const startxrefMatch = text.match(/startxref\n(\d+)\n%%EOF\n$/);
    expect(startxrefMatch).not.toBeNull();
    expect(
      text.slice(Number(startxrefMatch![1]), Number(startxrefMatch![1]) + 4),
    ).toBe('xref');

    // The Pages tree counts the two fixture pages:
    expect(text).toContain('/Count 2');
    const kidsMatch = text.match(/\/Kids \[([^\]]*)\]/);
    expect(kidsMatch).not.toBeNull();
    expect(kidsMatch![1].match(/\d+ 0 R/g)).toHaveLength(2);

    // Dictionary hygiene: every object's << >> pairs balance, and
    // the page dictionaries carry the /Resources key (a missing key
    // once shipped a malformed Page dict — pdftoppm rejected it;
    // this pin + the artifact render are the regression net):
    const objectHeaders = [...text.matchAll(/(\d+) 0 obj\n/g)];
    for (let index = 0; index < objectHeaders.length; index++) {
      const start =
        (objectHeaders[index].index ?? 0) + objectHeaders[index][0].length;
      const end =
        index + 1 < objectHeaders.length
          ? (objectHeaders[index + 1].index ?? 0)
          : text.indexOf('xref\n');
      const body = text.slice(start, end);
      const opens = (body.match(/<</g) ?? []).length;
      const closes = (body.match(/>>/g) ?? []).length;
      expect(opens, `object ${index + 1} dict balance`).toBe(closes);
    }
    const pageObject = text.slice(
      text.indexOf('4 0 obj\n'),
      text.indexOf('5 0 obj\n'),
    );
    expect(pageObject).toContain('/Resources << /Font << /F1 3 0 R >>');
  });

  it('embeds each JPEG stream verbatim with its exact /Length', () => {
    const bytes = writePdfDocument(fixtureSpec());
    // GIVEN two pages each carrying one distinct fixture image:
    for (const tag of [1, 2]) {
      // THEN the payload rides the stream byte-for-byte:
      const needle = Uint8Array.from([0xff, 0xd8, tag, 0x7e, 0xff, 0xd9]);
      const hay = bytes;
      let found = false;
      for (let i = 0; i <= hay.length - needle.length; i++) {
        let match = true;
        for (let j = 0; j < needle.length; j++) {
          if (hay[i + j] !== needle[j]) {
            match = false;
            break;
          }
        }
        if (match) {
          found = true;
          break;
        }
      }
      expect(found, `fixture JPEG ${tag} must ride verbatim`).toBe(true);
    }
    // And every /Length matches the bytes between stream and
    // endstream (the reader's contract):
    const text = toLatin1(bytes);
    const lengthMatches = text.matchAll(/<< \/Length (\d+) >>\nstream\n/g);
    for (const match of lengthMatches) {
      const declared = Number(match[1]);
      const streamStart = (match.index ?? 0) + match[0].length;
      const streamEnd = text.indexOf('\nendstream', streamStart);
      expect(streamEnd - streamStart).toBe(declared);
    }
  });

  it('escapes literal strings and records the WinAnsi charset limit', () => {
    // GIVEN a title with the literal-string metacharacters:
    const spec = fixtureSpec();
    const withParentheses = writePdfDocument({
      ...spec,
      title: 'A (B) \\ C',
    });
    // THEN ( ) \ ride escaped:
    expect(toLatin1(withParentheses)).toContain('(A \\(B\\) \\\\ C)');

    // GIVEN a title beyond WinAnsi (CJK — no representation):
    const cjk = writePdfDocument({ ...spec, title: '曲' });
    // THEN the character degrades to '?' (the recorded limit):
    expect(toLatin1(cjk)).toContain('/Title (?)');
  });

  it('places right-aligned text with the Helvetica width table', () => {
    // GIVEN "Page 1 of 2" at 8.25pt: the AFM advances sum to
    // 5115/1000 em → 5.115 × 8.25 = 42.19875pt (P667 a556 g556
    // e556 sp278 '1'556 sp278 o556 f278 sp278 '2'556):
    expect(measurePdfTextWidthPt('Page 1 of 2', 8.25)).toBeCloseTo(42.19875, 9);
    // WHEN a right-aligned run ends at x=559.28 (the right margin):
    const spec = fixtureSpec();
    const text = toLatin1(
      writePdfDocument({
        ...spec,
        pages: [
          {
            images: [],
            texts: [
              {
                text: 'Page 1 of 2',
                sizePt: 8.25,
                xPt: 559.28,
                yBaselinePt: 41.25,
                align: 'right',
              },
            ],
          },
        ],
      }),
    );
    // THEN the baseline Td lands at 559.28 − 42.19875 = 517.08
    // (2-decimal deterministic formatting):
    expect(text).toContain('517.08 41.25 Td (Page 1 of 2) Tj');
  });
});

describe('encodeWinAnsi — the recorded character-set limit', () => {
  it('passes ASCII and the Latin-1 block through as bytes', () => {
    expect(Array.from(encodeWinAnsi('A'))).toEqual([65]);
    // Á (U+00C1) and é (U+00E9) are byte-identical in WinAnsi:
    expect(Array.from(encodeWinAnsi('Áé'))).toEqual([0xc1, 0xe9]);
  });

  it('maps the CP1252 specials to their WinAnsi bytes', () => {
    expect(Array.from(encodeWinAnsi('€'))).toEqual([0x80]);
    expect(Array.from(encodeWinAnsi('…'))).toEqual([0x85]);
    expect(Array.from(encodeWinAnsi('—'))).toEqual([0x97]);
  });

  it('degrades everything else to ? (the recorded limit)', () => {
    // Cyrillic, CJK, emoji, C1 controls: no WinAnsi representation:
    expect(Array.from(encodeWinAnsi('У'))).toEqual([0x3f]);
    expect(Array.from(encodeWinAnsi('曲'))).toEqual([0x3f]);
    expect(Array.from(encodeWinAnsi('A\nB'))).toEqual([65, 0x3f, 66]);
  });
});
