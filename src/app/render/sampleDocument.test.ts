import { describe, expect, it } from 'vitest';
import { buildSampleDocument } from './sampleDocument';
import { layoutTrack } from '../../core/layout/layoutTrack';

describe('sampleDocument — dev fixture lays out cleanly', () => {
  const document = buildSampleDocument();

  it('is deterministic (same JSON every build)', () => {
    expect(JSON.stringify(buildSampleDocument())).toBe(
      JSON.stringify(document),
    );
  });

  it('lays out every track without throwing', () => {
    for (const track of document.tracks) {
      const layout = layoutTrack(track, document.timeSignatures);
      expect(layout.systems.length).toBeGreaterThan(0);
      expect(layout.height).toBeGreaterThan(0);
    }
  });

  it('guitar track forces system breaks (16 measures)', () => {
    const guitar = document.tracks[0];
    const layout = layoutTrack(guitar, document.timeSignatures);
    expect(layout.systems.length).toBeGreaterThan(1);
    // Only the opening system is flagged opening (FR-12.7.2):
    expect(layout.systems.filter((s) => s.isOpening)).toHaveLength(1);
  });

  it('banjo track puts the drone on the bottom line', () => {
    const banjo = document.tracks[1];
    const layout = layoutTrack(banjo, document.timeSignatures);
    const bottom = layout.stringLines[layout.stringLines.length - 1];
    expect(bottom.isDrone).toBe(true);
    expect(bottom.stringIndex).toBe(4);
  });

  it('mandolin track groups its 8 strings into 4 courses', () => {
    const mandolin = document.tracks[2];
    const layout = layoutTrack(mandolin, document.timeSignatures);
    expect(layout.stringLines).toHaveLength(8);
    const courseIndices = new Set(
      layout.stringLines.map((line) => line.courseIndex),
    );
    expect(courseIndices.has(null)).toBe(false);
    expect([...courseIndices].filter((c) => c !== null)).toHaveLength(4);
  });
});
