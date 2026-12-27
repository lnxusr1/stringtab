import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TIME_SIGNATURE,
  computeSlotGrid,
  noteWidthInSlots,
  resolveMeasureTimeSignatures,
  snapSlotOffsetToLevel,
  snapSlotOffsetToSlot,
} from './grid';
import {
  DOTTED_QUARTER,
  EIGHTH,
  QUARTER,
  SIXTEENTH,
  TRIPLET_QUARTER,
  WHOLE,
} from './layoutTestFixtures';
import type { TimeSignature } from '../model/types';

function ts(numerator: number, denominator: number): TimeSignature {
  return { measureIndex: 0, numerator, denominator };
}

describe('computeSlotGrid — FR-12.4.1 slot grid per time signature', () => {
  it('uses 16th-note slots for simple meters (4/4 → 16 slots)', () => {
    // GIVEN a 4/4 measure:
    // WHEN the grid is computed,
    // THEN slots are 16ths: 16 per measure, 4 per beat, 2 per subdivision.
    const grid = computeSlotGrid(ts(4, 4));
    expect(grid.slotsPerMeasure).toBe(16);
    expect(grid.slotWholeNoteFraction).toEqual({
      numerator: 1,
      denominator: 16,
    });
    expect(grid.slotsPerBeat).toBe(4);
    expect(grid.subdivisionSlots).toBe(2);
  });

  it('handles other simple meters exactly (3/4 → 12, 2/2 → 16, 5/4 → 20)', () => {
    expect(computeSlotGrid(ts(3, 4)).slotsPerMeasure).toBe(12);
    expect(computeSlotGrid(ts(2, 2)).slotsPerMeasure).toBe(16);
    expect(computeSlotGrid(ts(5, 4)).slotsPerMeasure).toBe(20);
  });

  it('uses the denominator note as slot for compound meters (6/8 → 6, 7/8 → 7)', () => {
    // 6/8: the beat (dotted quarter... v1: eighth) is the finest
    // division — slot = eighth, 6 slots, no subdivision level.
    const grid = computeSlotGrid(ts(6, 8));
    expect(grid.slotsPerMeasure).toBe(6);
    expect(computeSlotGrid(ts(7, 8)).slotsPerMeasure).toBe(7);
    expect(grid.slotWholeNoteFraction).toEqual({
      numerator: 1,
      denominator: 8,
    });
    expect(grid.slotsPerBeat).toBe(1);
    expect(grid.subdivisionSlots).toBe(0);
  });

  it.each([
    [0, 4],
    [4, 0],
    [4, 3],
    [4, 7],
    [-4, 4],
  ])('rejects invalid time signature %i/%i', (numerator, denominator) => {
    expect(() => computeSlotGrid(ts(numerator, denominator))).toThrow(
      RangeError,
    );
  });
});

describe('resolveMeasureTimeSignatures — 03 song-wide events are the source', () => {
  it('falls back to 4/4 when no event covers the measure', () => {
    const resolved = resolveMeasureTimeSignatures([], 3);
    expect(resolved).toHaveLength(3);
    expect(resolved[0]).toEqual(DEFAULT_TIME_SIGNATURE);
  });

  it('applies the last event at or before the measure', () => {
    // GIVEN events at measures 0 and 4:
    const events: TimeSignature[] = [
      { measureIndex: 4, numerator: 3, denominator: 4 },
      { measureIndex: 0, numerator: 4, denominator: 4 },
    ];
    // WHEN resolved for 6 measures,
    // THEN events apply from their measure onward (order-independent).
    const resolved = resolveMeasureTimeSignatures(events, 6);
    expect(resolved.slice(0, 4).every((t) => t.numerator === 4)).toBe(true);
    expect(resolved.slice(4).every((t) => t.numerator === 3)).toBe(true);
  });
});

describe('snap math — FR-12.4.1', () => {
  it('snaps a fractional slot offset to the nearest slot boundary', () => {
    expect(snapSlotOffsetToSlot(3.4)).toBe(3);
    expect(snapSlotOffsetToSlot(3.6)).toBe(4);
    expect(snapSlotOffsetToSlot(-1.4)).toBe(-1);
  });

  it('snaps to a coarser grid level (beat / subdivision)', () => {
    // GIVEN a 4/4 grid (4 slots per beat, 2 per subdivision):
    const grid = computeSlotGrid(ts(4, 4));
    // WHEN snapping to beats,
    // THEN offsets land on beat boundaries:
    expect(snapSlotOffsetToLevel(5.1, grid.slotsPerBeat)).toBe(4);
    expect(snapSlotOffsetToLevel(6.9, grid.slotsPerBeat)).toBe(8);
    // WHEN snapping to subdivisions (eighths),
    // THEN offsets land on subdivision boundaries:
    expect(snapSlotOffsetToLevel(2.6, grid.subdivisionSlots)).toBe(2);
    expect(snapSlotOffsetToLevel(3.4, grid.subdivisionSlots)).toBe(4);
  });

  it('rejects a non-positive-integer level', () => {
    expect(() => snapSlotOffsetToLevel(1, 0)).toThrow(RangeError);
    expect(() => snapSlotOffsetToLevel(1, 1.5)).toThrow(RangeError);
  });
});

describe('noteWidthInSlots — exact rational duration grid', () => {
  const grid = computeSlotGrid(ts(4, 4));

  it('measures plain values in slots (quarter = 4, eighth = 2, 16th = 1)', () => {
    expect(noteWidthInSlots(QUARTER, grid)).toBe(4);
    expect(noteWidthInSlots(EIGHTH, grid)).toBe(2);
    expect(noteWidthInSlots(SIXTEENTH, grid)).toBe(1);
    expect(noteWidthInSlots(WHOLE, grid)).toBe(16);
  });

  it('dotted values expand exactly (dotted quarter = 6 slots)', () => {
    expect(noteWidthInSlots(DOTTED_QUARTER, grid)).toBe(6);
  });

  it('triplets are fractional but exact (triplet quarter = 16/6 slots)', () => {
    expect(noteWidthInSlots(TRIPLET_QUARTER, grid)).toBeCloseTo(16 / 6, 10);
    // Three triplet quarters fill the space of TWO quarters (8 slots):
    expect(3 * noteWidthInSlots(TRIPLET_QUARTER, grid)).toBeCloseTo(8, 10);
  });
});
