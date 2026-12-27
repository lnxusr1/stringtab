/**
 * Render palette (P1.5; P3.6 themes). Colors default to the mockup's
 * dark theme tokens (mockup/index.html :root[data-theme="dark"]) — the
 * mockup fixes look and vocabulary; these are its placeholder values
 * (FR-7.3 landed in P3.6: the light set mirrors the mockup's
 * :root[data-theme="light"] tokens, its colors recorded as
 * placeholders — 05 pins none). The renderer never hardcodes colors
 * internally: everything routes through a Palette, and the score-side
 * theme follows the chrome-side themeStore via paletteForTheme.
 */

import type { ThemeName } from '../state/themeStore';

export interface Palette {
  /** Score paper (also knocks out string lines behind fret numbers). */
  readonly background: string;
  /** String/course lines, bar lines, course braces. */
  readonly line: string;
  /** Fret numbers, rests, stems/beams, ties. */
  readonly glyph: string;
  /** Ruler strip ticks. */
  readonly ruler: string;
  /** Measure numbers, ruler-adjacent chrome. */
  readonly muted: string;
  /** Strong text on the score: tuning letters + the opening time
   *  signature (mockup paints both in the bright text color). */
  readonly text: string;
  /** Selection highlight behind the selected note (P1.6, FR-12.8). */
  readonly selection: string;
  /** Accent family (mockup `--accent`): chord symbols ride it — the
   *  mockup paints chord names in the accent color, bold. */
  readonly accent: string;
}

export const DEFAULT_PALETTE: Palette = {
  background: '#111826',
  line: '#5b6b82',
  glyph: '#e3e9f2',
  ruler: '#93a0b4',
  muted: '#93a0b4',
  text: '#e8ecf3',
  selection: '#f59e0b',
  accent: '#f59e0b',
};

/** The mockup's light-theme score tokens (paper/line/fret) — the
 *  ruler/muted pair follows the light --muted, the selection the light
 *  accent (judgment: the mockup pins no selection color). */
export const LIGHT_PALETTE: Palette = {
  background: '#fbfcfe',
  line: '#93a1b3',
  glyph: '#243040',
  ruler: '#5b6b82',
  muted: '#5b6b82',
  text: '#1c2430',
  selection: '#d97706',
  accent: '#d97706',
};

/** The score-side half of the theme (chrome rides the CSS tokens). */
export function paletteForTheme(theme: ThemeName): Palette {
  return theme === 'light' ? LIGHT_PALETTE : DEFAULT_PALETTE;
}
