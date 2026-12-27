/**
 * New-song builder (P1.11 "create song"; FR-3.1.1 minimal scope).
 *
 * P1 has no library (that is P2.9), so "create song" ships in its
 * honest minimum: a NEW empty working song — one guitar track on the
 * registry's default preset, four empty 4/4 measures at 120 BPM.
 * No title/instrument picker dialog (FR-3.1.1's full flow lands with
 * the P2 library); the title is the fixed placeholder below and the
 * instrument is the registry default, looked up through
 * `getDefaultPreset` so the builder never duplicates tuning data.
 *
 * The song survives a reload through the P1.8 cache: the boot path
 * in main.tsx keys on the `currentSongId` meta pointer, and the
 * store's songId subscription persists that pointer on every swap.
 */

import { getDefaultPreset } from '../../core/instruments/registry';
import type { TabDocument, Track } from '../../core/model/types';

export const NEW_SONG_TITLE = 'Untitled song';

/** True when the document carries at least one note anywhere. Drives
 *  the New Song confirm-on-swap guard (chunk-5 review): swapping out
 *  a NON-empty working song must never be one stray click — P1 has no
 *  library yet, so a replaced song cannot be reopened from the UI. */
export function documentHasNotes(document: TabDocument): boolean {
  return document.tracks.some((track) =>
    track.measures.some((measure) =>
      measure.voices.some((voice) => voice.notes.length > 0),
    ),
  );
}

/** Empty measures a new song starts with — enough click targets to
 *  place notes immediately (FR-3.2.1) without faking content. */
export const NEW_SONG_MEASURE_COUNT = 4;

const NEW_SONG_TEMPO_BPM = 120;

export interface NewSong {
  /** Fresh client-generated id (03 Song.id — SY-6 posture). */
  readonly id: string;
  readonly title: string;
  readonly document: TabDocument;
}

export function buildNewSong(): NewSong {
  const preset = getDefaultPreset('guitar');
  if (!preset) {
    // Loud, not silent: the registry is module-loaded with the v1
    // built-ins (registry.ts), so this can only fire if someone
    // removed the guitar definition.
    throw new Error(
      'buildNewSong: the guitar instrument definition is missing its default preset',
    );
  }
  const id = crypto.randomUUID();
  const track: Track = {
    id: 'new-song-guitar',
    name: `Guitar (${preset.name})`,
    instrument: {
      kind: 'fretted',
      instrumentId: 'guitar',
      tuning: preset.tuning,
    },
    connected: true,
    measures: Array.from({ length: NEW_SONG_MEASURE_COUNT }, () => ({
      clef: 'tab' as const,
      voices: [{ notes: [] }],
    })),
  };
  const document: TabDocument = {
    tempo: [{ measureIndex: 0, bpm: NEW_SONG_TEMPO_BPM }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    tracks: [track],
  };
  return { id, title: NEW_SONG_TITLE, document };
}
