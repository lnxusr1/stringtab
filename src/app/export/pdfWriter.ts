/**
 * Hand-rolled PDF assembly (P5.7; 06 §P5.7 — "a dependency-free
 * client-side PDF writer ... hand-rolled like the PNG encoder").
 *
 * WHY HAND-ROLLED: the house pattern for binary output is the P2.14
 * icon generator (tools/icons/generate-png-icons.mjs) — deterministic
 * bytes from first principles, zero dependencies. A PDF is a kind
 * file: objects at byte offsets, an xref table pointing at them, a
 * trailer naming the root. Everything this writer emits is derived
 * from its input spec alone — NO timestamps, no random ids, fixed
 * object order — so the same spec always yields the SAME bytes
 * (pinned by the unit tests; the JPEG payloads themselves are
 * browser-encoded and only deterministic per build, which is why the
 * determinism pin uses fixture bytes).
 *
 * STRUCTURE EMITTED (classic xref PDF, 1.4):
 *   1  Catalog → Pages
 *   2  Pages  → Kids/Count
 *   3  Font   → base-14 Helvetica, WinAnsiEncoding
 *   per page: Page (MediaBox pt from the page spec — Letter on the
 *   print lane, the writer itself is geometry-agnostic, Resources,
 *   Contents) +
 *             content stream (text operators + image placements) +
 *             one Image XObject per rasterised system (/DCTDecode —
 *             the JPEG bytes ride verbatim)
 *   last: Info (/Title, /Producer — no dates: determinism)
 *   xref + trailer + startxref + %%EOF
 *
 * RECORDED JUDGMENT CALLS (06 §P5.7):
 *  - Header/footer: PDF TEXT OPERATORS (base-14 Helvetica), not a
 *    rasterised header — crisp at any zoom, tiny bytes, and the
 *    notation itself stays the only raster. The character-set limit
 *    that buys this: WinAnsiEncoding covers Western European
 *    scripts (Latin-1 + the CP1252 specials); anything beyond
 *    (Cyrillic, Greek, CJK, emoji) is NOT representable and becomes
 *    '?' — see encodeWinAnsi. The notation rasterises with the
 *    page's own fonts (rasterise.ts), so only the chrome text is
 *    limited.
 *  - Right-aligned text needs advance widths: the Helvetica AFM
 *    widths for printable ASCII are embedded below (standard
 *    14-font metrics); characters outside the table fall back to
 *    556/1000 em (recorded approximation — chrome text only).
 *  - Numbers are formatted to 2 decimals, trailing zeros stripped —
 *    deterministic string output (no locale, no exponent forms).
 */

/** A rasterised JPEG payload (DCTDecode source bytes + pixel size). */
export interface PdfJpegImage {
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly bytes: Uint8Array;
}

/** Where one system image lands on the page, in POINTS. yBottomPt is
 *  the image's BOTTOM edge measured from the page's BOTTOM (the PDF
 *  user-space convention — the orchestrator flips the layout's
 *  top-down offsets). */
export interface PdfImagePlacement {
  readonly xPt: number;
  readonly yBottomPt: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly image: PdfJpegImage;
}

/** One run of chrome text. xPt is the LEFT edge for align 'left' and
 *  the RIGHT edge for align 'right' (the writer measures the string
 *  with the Helvetica width table to place it). yBaselinePt is the
 *  baseline from the page bottom. */
export interface PdfTextPlacement {
  readonly text: string;
  readonly sizePt: number;
  readonly xPt: number;
  readonly yBaselinePt: number;
  readonly align?: 'left' | 'right';
}

export interface PdfPageSpec {
  readonly images: readonly PdfImagePlacement[];
  readonly texts: readonly PdfTextPlacement[];
}

export interface PdfDocumentSpec {
  /** Song title — rides the Info dictionary (WinAnsi-escaped). */
  readonly title: string;
  readonly pageWidthPt: number;
  readonly pageHeightPt: number;
  readonly pages: readonly PdfPageSpec[];
}

/** Helvetica AFM advance widths (per 1000 em), printable ASCII
 *  32-126 — the standard 14-font metrics. Embedded so right-aligned
 *  chrome text lands exactly without any font parsing. */
const HELVETICA_WIDTHS_MILLIEM: Readonly<Record<number, number>> = {
  32: 278,
  33: 278,
  34: 355,
  35: 556,
  36: 556,
  37: 889,
  38: 667,
  39: 191,
  40: 333,
  41: 333,
  42: 389,
  43: 584,
  44: 278,
  45: 333,
  46: 278,
  47: 278,
  48: 556,
  49: 556,
  50: 556,
  51: 556,
  52: 556,
  53: 556,
  54: 556,
  55: 556,
  56: 556,
  57: 556,
  58: 278,
  59: 278,
  60: 584,
  61: 584,
  62: 584,
  63: 556,
  64: 1015,
  65: 667,
  66: 667,
  67: 722,
  68: 722,
  69: 667,
  70: 611,
  71: 778,
  72: 722,
  73: 278,
  74: 500,
  75: 667,
  76: 556,
  77: 833,
  78: 722,
  79: 778,
  80: 667,
  81: 778,
  82: 722,
  83: 667,
  84: 611,
  85: 722,
  86: 667,
  87: 944,
  88: 667,
  89: 667,
  90: 611,
  91: 278,
  92: 278,
  93: 278,
  94: 469,
  95: 556,
  96: 333,
  97: 556,
  98: 556,
  99: 500,
  100: 556,
  101: 556,
  102: 278,
  103: 556,
  104: 556,
  105: 222,
  106: 222,
  107: 500,
  108: 222,
  109: 833,
  110: 556,
  111: 556,
  112: 556,
  113: 556,
  114: 333,
  115: 500,
  116: 278,
  117: 556,
  118: 500,
  119: 722,
  120: 500,
  121: 500,
  122: 500,
  123: 334,
  124: 260,
  125: 334,
  126: 584,
};

/** Fallback advance for characters outside the embedded table
 *  (recorded approximation — see the module doc). */
const FALLBACK_WIDTH_MILLIEM = 556;

/** The advance width of `text` at `sizePt` in points — exported so
 *  the right-alignment arithmetic is pinnable. */
export function measurePdfTextWidthPt(text: string, sizePt: number): number {
  let milliEm = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    milliEm += HELVETICA_WIDTHS_MILLIEM[code] ?? FALLBACK_WIDTH_MILLIEM;
  }
  return (milliEm / 1000) * sizePt;
}

/** CP1252 specials outside the Latin-1 block (WinAnsi's extras). */
const WINANSI_SPECIALS: ReadonlyMap<string, number> = new Map([
  ['€', 0x80],
  ['‚', 0x82],
  ['ƒ', 0x83],
  ['„', 0x84],
  ['…', 0x85],
  ['†', 0x86],
  ['‡', 0x87],
  ['ˆ', 0x88],
  ['‰', 0x89],
  ['Š', 0x8a],
  ['‹', 0x8b],
  ['Œ', 0x8c],
  ['Ž', 0x8e],
  ['‘', 0x91],
  ['’', 0x92],
  ['“', 0x93],
  ['”', 0x94],
  ['•', 0x95],
  ['–', 0x96],
  ['—', 0x97],
  ['˜', 0x98],
  ['™', 0x99],
  ['š', 0x9a],
  ['›', 0x9b],
  ['œ', 0x9c],
  ['ž', 0x9e],
  ['Ÿ', 0x9f],
]);

/**
 * Encode a JS string as WinAnsi (CP1252) bytes for a PDF literal
 * string. THE CHARACTER-SET LIMIT (recorded, 06 §P5.7): base-14
 * Helvetica + WinAnsiEncoding covers Western European scripts —
 * Latin-1 plus the CP1252 specials above. Everything else (Cyrillic,
 * Greek, CJK, emoji, C1 controls) has NO WinAnsi representation and
 * degrades to '?' rather than corrupting the byte stream.
 */
export function encodeWinAnsi(text: string): Uint8Array {
  const out: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0x3f;
    if (code <= 0x1f) {
      // Control characters: not printable WinAnsi — same '?' bucket.
      out.push(0x3f);
      continue;
    }
    if (code <= 0x7f) {
      out.push(code);
      continue;
    }
    const special = WINANSI_SPECIALS.get(char);
    if (special !== undefined) {
      out.push(special);
      continue;
    }
    if (code >= 0xa0 && code <= 0xff) {
      // Latin-1 block == WinAnsi 0xA0-0xFF, byte-identical.
      out.push(code);
      continue;
    }
    out.push(0x3f); // '?' — the recorded limit (module doc).
  }
  return Uint8Array.from(out);
}

/** Escape PDF literal-string bytes: ( ) \ get a leading backslash. */
function escapeLiteralBytes(bytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (const byte of bytes) {
    if (byte === 0x28 || byte === 0x29 || byte === 0x5c) {
      out.push(0x5c);
    }
    out.push(byte);
  }
  return Uint8Array.from(out);
}

/** latin1-encode an ASCII/latin1 string (operators, dict keys). */
function latin1Bytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    out[i] = text.charCodeAt(i) & 0xff;
  }
  return out;
}

/** Deterministic number formatting: 2 decimals, trailing zeros
 *  stripped, no exponent forms (values here are page-scale). */
function formatPt(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** Concatenate byte chunks into one buffer. */
function concatBytes(
  chunks: readonly Uint8Array[],
  totalLength: number,
): Uint8Array {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * Assemble the whole PDF. Deterministic by construction: fixed object
 * order, no timestamps, no ids — the same spec yields identical bytes.
 */
export function writePdfDocument(spec: PdfDocumentSpec): Uint8Array {
  const pageCount = spec.pages.length;

  // --- object numbering (deterministic): 1 Catalog, 2 Pages,
  // 3 Font, then per page [Page, Contents, images...], Info last.
  let nextObjectNumber = 4;
  const pageObjectNumbers: number[] = [];
  const contentObjectNumbers: number[] = [];
  const imageObjectNumbersPerPage: number[][] = [];
  for (const page of spec.pages) {
    pageObjectNumbers.push(nextObjectNumber);
    contentObjectNumbers.push(nextObjectNumber + 1);
    nextObjectNumber += 2;
    const imageNumbers: number[] = [];
    for (let i = 0; i < page.images.length; i++) {
      imageNumbers.push(nextObjectNumber);
      nextObjectNumber += 1;
    }
    imageObjectNumbersPerPage.push(imageNumbers);
  }
  const infoObjectNumber = nextObjectNumber;
  const objectCount = infoObjectNumber; // numbers 1..objectCount

  const chunks: Uint8Array[] = [];
  let cursor = 0;
  const push = (bytes: Uint8Array): void => {
    chunks.push(bytes);
    cursor += bytes.length;
  };
  const pushText = (text: string): void => {
    push(latin1Bytes(text));
  };

  // --- header (+ the binary marker comment: JPEG payloads are
  // binary; the marker keeps naive tooling honest).
  pushText('%PDF-1.4\n');
  push(Uint8Array.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const objectOffsets: number[] = new Array(objectCount + 1).fill(0);

  // --- 1: Catalog
  objectOffsets[1] = cursor;
  pushText('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // --- 2: Pages
  const kids = pageObjectNumbers.map((n) => `${n} 0 R`).join(' ');
  objectOffsets[2] = cursor;
  pushText(
    `2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>\nendobj\n`,
  );

  // --- 3: Font (base-14 Helvetica, WinAnsi — the recorded choice)
  objectOffsets[3] = cursor;
  pushText(
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ' +
      '/Encoding /WinAnsiEncoding >>\nendobj\n',
  );

  // --- pages
  spec.pages.forEach((page, pageIndex) => {
    const pageObjectNumber = pageObjectNumbers[pageIndex];
    const contentObjectNumber = contentObjectNumbers[pageIndex];
    const imageNumbers = imageObjectNumbersPerPage[pageIndex];

    // Page object.
    objectOffsets[pageObjectNumber] = cursor;
    const xobjectEntries = page.images
      .map((_, i) => `/Im${i} ${imageNumbers[i]} 0 R`)
      .join(' ');
    pushText(
      `${pageObjectNumber} 0 obj\n` +
        `<< /Type /Page /Parent 2 0 R ` +
        `/MediaBox [0 0 ${formatPt(spec.pageWidthPt)} ${formatPt(spec.pageHeightPt)}] ` +
        `/Resources << /Font << /F1 3 0 R >> /XObject << ${xobjectEntries} >> >> ` +
        `/Contents ${contentObjectNumber} 0 R >>\nendobj\n`,
    );

    // Content stream: text runs, then image placements (the two
    // never overlap; the order is fixed for byte determinism).
    const streamParts: Uint8Array[] = [];
    for (const text of page.texts) {
      const align = text.align ?? 'left';
      const xPt =
        align === 'right'
          ? text.xPt - measurePdfTextWidthPt(text.text, text.sizePt)
          : text.xPt;
      streamParts.push(
        latin1Bytes(
          `BT /F1 ${formatPt(text.sizePt)} Tf ` +
            `${formatPt(xPt)} ${formatPt(text.yBaselinePt)} Td (`,
        ),
      );
      streamParts.push(escapeLiteralBytes(encodeWinAnsi(text.text)));
      streamParts.push(latin1Bytes(') Tj ET\n'));
    }
    page.images.forEach((image, i) => {
      streamParts.push(
        latin1Bytes(
          `q ${formatPt(image.widthPt)} 0 0 ${formatPt(image.heightPt)} ` +
            `${formatPt(image.xPt)} ${formatPt(image.yBottomPt)} cm ` +
            `/Im${i} Do Q\n`,
        ),
      );
    });
    const streamBytes = concatBytes(
      streamParts,
      streamParts.reduce((sum, part) => sum + part.length, 0),
    );
    objectOffsets[contentObjectNumber] = cursor;
    pushText(
      `${contentObjectNumber} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`,
    );
    push(streamBytes);
    pushText('\nendstream\nendobj\n');

    // Image XObjects (DCTDecode — the JPEG bytes ride verbatim).
    page.images.forEach((image, i) => {
      objectOffsets[imageNumbers[i]] = cursor;
      pushText(
        `${imageNumbers[i]} 0 obj\n` +
          `<< /Type /XObject /Subtype /Image /Width ${image.image.pixelWidth} ` +
          `/Height ${image.image.pixelHeight} /ColorSpace /DeviceRGB ` +
          `/BitsPerComponent 8 /Filter /DCTDecode /Length ${image.image.bytes.length} >>\nstream\n`,
      );
      push(image.image.bytes);
      pushText('\nendstream\nendobj\n');
    });
  });

  // --- Info (no dates — determinism; the title rides WinAnsi).
  objectOffsets[infoObjectNumber] = cursor;
  pushText(`${infoObjectNumber} 0 obj\n<< /Title (`);
  push(escapeLiteralBytes(encodeWinAnsi(spec.title)));
  pushText(`) /Producer (StringTab) >>\nendobj\n`);

  // --- xref + trailer + startxref + %%EOF
  const xrefOffset = cursor;
  pushText(`xref\n0 ${objectCount + 1}\n`);
  pushText('0000000000 65535 f \n');
  for (let n = 1; n <= objectCount; n++) {
    pushText(`${String(objectOffsets[n]).padStart(10, '0')} 00000 n \n`);
  }
  pushText(
    `trailer\n<< /Size ${objectCount + 1} /Root 1 0 R ` +
      `/Info ${infoObjectNumber} 0 R >>\n` +
      `startxref\n${xrefOffset}\n%%EOF\n`,
  );

  return concatBytes(chunks, cursor);
}
