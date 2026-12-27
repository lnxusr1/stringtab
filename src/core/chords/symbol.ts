/**
 * Chord symbol grammar (P3.3; 05 F11 entry validation).
 *
 * 05 does NOT pin a symbol grammar (FR-11.1 gives examples — "Am,
 * F#m7, C/E" — and stops there). This is the documented basic
 * judgment call the P3.3 brief allows ("validation: symbol grammar
 * basic per 05 if pinned" — it is not pinned, so basic it is):
 *
 *  - a root letter A–G, optionally followed by # or b;
 *  - then up to 11 characters from the chord-vocabulary set: letters
 *    (m, M, j, a, d, u, g, s — maj7/min7/dim/aug/sus/add spellings),
 *    digits (7, 9, 11, 13, 6), # + ( ) / [ ] ° ø - and nothing else;
 *  - no whitespace anywhere, total length ≤ 12. The length cap binds
 *    BEFORE the pattern's 11-suffix bound for 2-character roots
 *    ("A#" + 11 suffix = 13 total → rejected), so a bare root letter
 *    carries up to 11 suffix characters, root + accidental up to 10.
 *
 * The grammar is deliberately permissive about SUFFIX spelling (every
 * chord book spells 7ths differently) but strict about the ROOT (a
 * chord symbol that does not start with a pitch letter is a typo, not
 * a chord). Slash basses pass via the "/" in the suffix set (C/E).
 */

/** The accepted symbol shape (see the module doc for the rationale). */
export const CHORD_SYMBOL_PATTERN = /^[A-G](#|b)?[A-Za-z0-9#+/()[\]°ø-]{0,11}$/;

/** Total symbol length cap (root + accidental + suffix). */
export const CHORD_SYMBOL_MAX_LENGTH = 12;

/** Whether `symbol` is a plausible chord symbol (entry validation). */
export function isValidChordSymbol(symbol: string): boolean {
  return (
    symbol.length > 0 &&
    symbol.length <= CHORD_SYMBOL_MAX_LENGTH &&
    !/\s/.test(symbol) &&
    CHORD_SYMBOL_PATTERN.test(symbol)
  );
}
