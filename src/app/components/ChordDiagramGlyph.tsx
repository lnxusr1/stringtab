/**
 * Chord diagram glyph painter (P3.3; FR-11.2).
 *
 * Renders the PURE geometry from core/chords/diagram.ts as SVG: the
 * fret grid, dots, open (O) / muted (X) markers above the nut, and the
 * name label. Colors route through `currentColor` — the sidebar (or
 * any future read-only surface, FR-11.3) sets the color via CSS, the
 * glyph stays theme-agnostic like the palette-driven score layers.
 */

import {
  DIAGRAM_DOT_RADIUS_PX,
  computeChordDiagramGlyph,
} from '../../core/chords/diagram';
import type { ChordShape } from '../../core/chords/library';

/** Padding around the grid (markers/dots can sit on the edges). */
const GLYPH_PADDING_PX = 6;
/** Space for the name label below the grid. */
const LABEL_HEIGHT_PX = 15;

export function ChordDiagramGlyph({ shape }: { shape: ChordShape }) {
  const glyph = computeChordDiagramGlyph(shape);
  const width = glyph.width + GLYPH_PADDING_PX * 2;
  const height = glyph.height + LABEL_HEIGHT_PX;
  return (
    <svg
      class="chord-diagram-glyph"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${shape.name} chord diagram`}
    >
      <g transform={`translate(${GLYPH_PADDING_PX}, 0)`}>
        {/* Above-nut markers: X = muted string, O = open string. */}
        {glyph.topMarkers.map((marker, i) =>
          marker.kind === 'muted' ? (
            <g
              key={`marker-${i}`}
              stroke="currentColor"
              strokeWidth={1.4}
              fill="none"
            >
              <line x1={marker.x - 3} y1={3} x2={marker.x + 3} y2={9} />
              <line x1={marker.x + 3} y1={3} x2={marker.x - 3} y2={9} />
            </g>
          ) : (
            <circle
              key={`marker-${i}`}
              cx={marker.x}
              cy={6}
              r={3}
              stroke="currentColor"
              strokeWidth={1.4}
              fill="none"
            />
          ),
        )}
        {/* Nut (thick) when the window starts at fret 1. */}
        {glyph.nutY !== null ? (
          <line
            x1={0}
            y1={glyph.nutY}
            x2={glyph.width}
            y2={glyph.nutY}
            stroke="currentColor"
            strokeWidth={2.5}
          />
        ) : null}
        {/* Fret rows. */}
        {glyph.fretRowYs.map((y, i) => (
          <line
            key={`fret-${i}`}
            x1={0}
            y1={y}
            x2={glyph.width}
            y2={y}
            stroke="currentColor"
            strokeWidth={0.8}
            opacity={0.7}
          />
        ))}
        {/* String lines. */}
        {glyph.stringXs.map((x, i) => (
          <line
            key={`string-${i}`}
            x1={x}
            y1={glyph.fretRowYs[0]}
            x2={x}
            y2={glyph.fretRowYs[glyph.fretRowYs.length - 1]}
            stroke="currentColor"
            strokeWidth={0.8}
            opacity={0.7}
          />
        ))}
        {/* Finger dots. */}
        {glyph.dots.map((dot, i) => (
          <circle
            key={`dot-${i}`}
            cx={dot.x}
            cy={dot.y}
            r={DIAGRAM_DOT_RADIUS_PX}
            fill="currentColor"
          />
        ))}
      </g>
      <text
        x={width / 2}
        y={height - 3}
        fontSize={11}
        fill="currentColor"
        textAnchor="middle"
      >
        {shape.name}
      </text>
    </svg>
  );
}
