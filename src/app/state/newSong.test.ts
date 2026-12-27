/**
 * New-song builder unit tests (P1.11 "create song"; FR-3.1.1 minimal
 * scope — see ./newSong.ts module doc).
 */

import { describe, expect, it } from 'vitest';
import { getDefaultPreset } from '../../core/instruments/registry';
import { validateDocument } from '../../core/model/validate';
import {
  NEW_SONG_MEASURE_COUNT,
  NEW_SONG_TITLE,
  buildNewSong,
  documentHasNotes,
} from './newSong';
import { buildSeedEditorSong } from './seedEditorSong';

describe('buildNewSong', () => {
  it('builds a structurally valid empty 4/4 document at 120 BPM', () => {
    // GIVEN a fresh build:
    const song = buildNewSong();

    // THEN it validates cleanly, carries the placeholder title, and
    // starts as N empty measures at 4/4 / 120 BPM:
    expect(validateDocument(song.document)).toEqual([]);
    expect(song.title).toBe(NEW_SONG_TITLE);
    expect(song.document.timeSignatures[0]).toMatchObject({
      numerator: 4,
      denominator: 4,
    });
    expect(song.document.tempo[0]?.bpm).toBe(120);
    const track = song.document.tracks[0];
    expect(track.measures).toHaveLength(NEW_SONG_MEASURE_COUNT);
    const noteCount = track.measures.reduce(
      (total, measure) => total + measure.voices[0].notes.length,
      0,
    );
    expect(noteCount).toBe(0);
  });

  it('uses the registry default guitar preset — no duplicated tuning data', () => {
    // GIVEN the registry's default guitar preset:
    const preset = getDefaultPreset('guitar');

    // WHEN a new song is built,
    // THEN its track references exactly that preset's tuning:
    const track = buildNewSong().document.tracks[0];
    expect(preset).toBeDefined();
    expect(track.instrument.instrumentId).toBe('guitar');
    expect(track.instrument.tuning).toEqual(preset?.tuning);
  });

  it('generates a fresh id per song (03 Song.id)', () => {
    // GIVEN two independent builds,
    // WHEN their ids are compared,
    // THEN they differ (client-generated UUIDs, never reused):
    expect(buildNewSong().id).not.toBe(buildNewSong().id);
  });
});

describe('documentHasNotes (New Song confirm-on-swap guard)', () => {
  it('reports false for a freshly built empty song', () => {
    // GIVEN a brand-new empty document:
    const song = buildNewSong();

    // THEN it carries no notes, so a swap needs no confirmation:
    expect(documentHasNotes(song.document)).toBe(false);
  });

  it('reports true for the seed riff (a real non-empty working song)', () => {
    // GIVEN the seed song — the default working song with actual notes:
    const seed = buildSeedEditorSong();

    // THEN it counts as content, so swapping it out must confirm
    // (the 3 AM "where did my tab go" guard):
    expect(documentHasNotes(seed.document)).toBe(true);
  });
});
