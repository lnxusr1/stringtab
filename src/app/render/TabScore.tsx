/**
 * Tab score SVG root (P1.5; 02 §Tech stack — SVG for score layout,
 * DOM for chrome; placed in src/app per 02 §Directory layout — NOT in
 * src/core, which stays DOM-free).
 *
 * The renderer is a dumb painter: every coordinate comes from the
 * layout engine (src/core/layout). Zoom is a pure scale transform —
 * see zoom.ts for the documented decision (scale, never re-layout, so
 * zoom cannot cause reflow: FR-3.4.3).
 */

import type { LaidOutDocument } from '../../core/layout/types';
import type { KeySignature, Tuning } from '../../core/model/types';
import { computeZoomedSize } from './zoom';
import { DEFAULT_PALETTE, type Palette } from './palette';
import { SystemView } from './SystemView';

export interface TabScoreProps {
  readonly layout: LaidOutDocument;
  /** The track's tuning — supplies tuning letters for the opening
   *  system header (FR-12.7.2). */
  readonly tuning: Tuning;
  /** Uniform scale factor (FR-3.4.3). Default 1. */
  readonly zoom?: number;
  /** The hovered grid cell (placement preview box). */
  readonly hoverCell?: {
    readonly measureIndex: number;
    readonly slotOffset: number;
    readonly stringIndex: number;
  } | null;
  readonly palette?: Palette;
  /** Content-x of the grid-snapped mouse indicator line (owner
   *  review, mockup .cursorline): a 1px accent line showing where on
   *  the ruler the pointer sits, to help note placement. Null hides. */
  readonly cursorLineX?: number | null;
  /** Accessible name for the score region. */
  readonly label?: string;
  /** P1.6 editing mode: renders per-measure transparent hit rects
   *  (data-measure-hit) so empty-slot clicks have a stable target.
   *  Default off — the P1.5 dev demo stays non-interactive. */
  readonly interactive?: boolean;
  /** `data-note` id (`m<i>n<j>`) of the selected note (FR-12.8);
   *  null/undefined = no highlight. */
  readonly selectedNoteId?: string | null;
  /** P3.4 (FR-3.1.2): song-wide key-signature events — SystemView
   *  paints the mid-song change markers from them. Optional: the
   *  P1.5 dev demo passes none. */
  readonly keySignatureEvents?: readonly KeySignature[];
  /** FR-8.1.4 (P3.6): the track's capo — the opening system's header
   *  annotates it (the P0.2f convention, notes §11). Optional;
   *  0/null = no annotation. */
  readonly capoFret?: number | null;
}

export function TabScore({
  layout,
  tuning,
  zoom = 1,
  palette = DEFAULT_PALETTE,
  cursorLineX = null,
  label = 'Tablature',
  interactive = false,
  selectedNoteId = null,
  keySignatureEvents,
  capoFret,
  hoverCell = null,
}: TabScoreProps) {
  const size = computeZoomedSize(layout, zoom);
  return (
    <svg
      data-testid="score-svg"
      width={size.width}
      height={size.height}
      viewBox={size.viewBox}
      role="img"
      aria-label={label}
      style={{ display: 'block', userSelect: 'none' }}
    >
      {layout.systems.map((system) => (
        <SystemView
          key={system.index}
          system={system}
          layout={layout}
          tuning={tuning}
          palette={palette}
          interactive={interactive}
          selectedNoteId={selectedNoteId}
          keySignatureEvents={keySignatureEvents}
          capoFret={capoFret}
          hoverCell={
            hoverCell !== null &&
            system.measures.some(
              (measure) => measure.measureIndex === hoverCell.measureIndex,
            )
              ? hoverCell
              : null
          }
        />
      ))}
      {cursorLineX !== null && (
        <line
          data-testid="cursor-line"
          x1={cursorLineX}
          y1={0}
          x2={cursorLineX}
          y2={layout.height}
          stroke={palette.accent}
          strokeOpacity={0.65}
          strokeWidth={1}
          pointerEvents="none"
        />
      )}
    </svg>
  );
}
