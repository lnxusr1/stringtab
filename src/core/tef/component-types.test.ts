/**
 * CI-safe pins for the non-note v3 component type table. The
 * end-to-end import proof (Glory files) lives in
 * import-symbol-components.test.ts, gated on the local-only fixtures.
 */
import { describe, expect, it } from 'vitest';
import {
  V3_COMPONENT_KINDS,
  V3_NON_NOTE_COMPONENT_TYPES,
} from './tables';

const CORPUS_ATTESTED = [
  0x33, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3d, 0x75, 0x78, 0x7d, 0x7e, 0xb6,
  0xb7, 0xbd, 0xbe, 0xfd, 0xfe,
] as const;

describe('non-note component types', () => {
  it('treats 0xf5 (chord-position / special symbol) as non-note', () => {
    // Owner-verified 2026-12-27 (Glory To His Name .tef + TablEdit
    // screenshot): the fret field is a symbol id, NOT a fret. Before
    // the pin these components decoded as phantom fret-20 notes.
    expect(V3_NON_NOTE_COMPONENT_TYPES.has(0xf5)).toBe(true);
    expect(V3_COMPONENT_KINDS[0xf5]).toBe('v3-symbol');
  });

  it('keeps every corpus-attested type in the set', () => {
    for (const type of CORPUS_ATTESTED) {
      expect(V3_NON_NOTE_COMPONENT_TYPES.has(type), `0x${type.toString(16)}`).toBe(
        true,
      );
    }
  });
});