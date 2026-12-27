/**
 * Instrument-aware chord voicing for the chord dialogs (owner report
 * lane, verbatim): "the insert chords dialog isn't tied to a specific
 * instrument and should be. I have a guitar and banjo track in one of
 * my songs and when I go to the chord manager it always shows the
 * guitar chords, but the chord library in the sidebar it is
 * instrument aware."
 *
 * SOURCE OF TRUTH (FR-12.3.2): the editor's SELECTED track — the
 * track the chord rides / gets placed on (editorStore.insertChordAt
 * places on selectedTrack()). Its tuning is live-editable (the
 * instrument dropdown feeds it), so the dialogs read it from the
 * store per render — the sidebar library (FR-12.3.1) is this lane's
 * REFERENCE implementation and stays untouched; both dialogs ride
 * the identical two-step derivation:
 *
 *   1. {@link diagramTuningForTrack} — the track's DIAGRAM tuning
 *      (banjo drone omitted, mandolin courses collapsed — the
 *      chord-book conventions core/chords/library.ts pins);
 *   2. deriveShapeForTuning — re-voice every shape against it (the
 *      library's derivation; the standard guitar tuning returns the
 *      authored shape untouched — the library doc's promise).
 *
 * AUTHORING FOLLOWS THE SELECTED TRACK (owner report — SUPERSEDES the
 * recorded "authoring box stays the guitar box" decision, verbatim:
 * "the chords displaying are correct, but when I click 'Add custom
 * chord...' it goes back to the 6 guitar strings even though I had
 * the 5 string banjo selected."). The add form authors against the
 * selected track's instrument: {@link authoringReferenceForTrack} is
 * the seam — the track's instrumentId + its DIAGRAM tuning (the
 * chord-book string set: banjo drone-omitted 4 strings, mandolin
 * course-collapsed, guitar 6 — exactly what the sidebar/preview
 * diagrams render; the owner accepts those diagrams as correct, so
 * diagram-family consistency is the anchor, not the physical
 * 5-string count). Custom chords ride the same path — the merged
 * library carries each entry's authoring reference through the
 * derivation (custom-wins name collisions unchanged). Symbols are
 * instrument-agnostic (FR-11.1): derivation re-voices FRETS, never
 * the name. EDIT re-authors within the entry's own reference (recorded
 * judgment: the stored frets only make sense in their box — see
 * customChordsStore's module doc).
 *
 * MANAGER CONTEXT: ChordManagerDialog never opens standalone — its
 * only render site is inside ChordDialog (the managerOpen gate), so
 * both dialogs read the same store selector here; no prop drilling,
 * and no standalone fallback posture exists to pin.
 *
 * PURE/HOOK SPLIT: {@link diagramTuningForTrack} is pure (registry +
 * core helpers — node-testable without a DOM, the chordNeck.ts /
 * AppHeader.test.ts precedent); the hook is the store binding. The
 * vitest env is node and ships no DOM test infrastructure, so the
 * dialogs' CONSUMPTION of the derived shapes is pinned by the
 * two-track e2e (tests/e2e/chord-dialog-instrument.spec.ts) — a
 * dialog that bypassed the derivation would render the authored box
 * on a banjo track and redden the concrete-shape pins there.
 */

import { diagramTuningForInstrument } from '../../core/chords/library';
import { listInstrumentDefinitions } from '../../core/instruments/registry';
import type { Track, Tuning } from '../../core/model/types';
import type { CustomChordAuthoringRef } from '../state/customChordsStore';
import { selectedTrackOf } from '../state/editorStore';
import { useEditorStore } from '../state/useEditorStore';

/**
 * The diagram tuning for one track: its live tuning passed through
 * the chord-book conventions (banjo 5-string drone omitted, mandolin
 * courses collapsed to one column per course — the conventions
 * core/chords/library.ts pins, resolved through the registry).
 *
 * The preset lookup mirrors the sidebar's: courses ride the PRESET
 * whose tuning matches the track's exactly — a custom tuning (FR-8.1.3)
 * carries no course pairing, so nothing collapses for it (the
 * banjo drone omission still applies: it keys on the instrument +
 * string count, not the preset).
 */
export function diagramTuningForTrack(track: Track): Tuning {
  const instrumentTuning = track.instrument.tuning;
  const matchedPreset = listInstrumentDefinitions()
    .find((definition) => definition.id === track.instrument.instrumentId)
    ?.presets.find(
      (preset) =>
        preset.tuning.strings.length === instrumentTuning.strings.length &&
        preset.tuning.strings.every(
          (midi, index) => midi === instrumentTuning.strings[index],
        ),
    );
  return diagramTuningForInstrument(
    track.instrument.instrumentId,
    instrumentTuning,
    matchedPreset?.courses,
  );
}

/**
 * The authoring reference for one track: its instrumentId + the
 * chord-book tuning {@link diagramTuningForTrack} resolves — the box
 * the chord form authors against for that track (the per-instrument
 * authoring lane's seam). Same convention anchor as the diagrams:
 * the chord-book string set, not the physical string count.
 */
export function authoringReferenceForTrack(
  track: Track,
): CustomChordAuthoringRef {
  return {
    instrumentId: track.instrument.instrumentId,
    tuning: diagramTuningForTrack(track),
  };
}

/**
 * The SELECTED track's diagram tuning (the chord dialogs' source of
 * truth — FR-12.3.2). Live: every store mutation that touches the
 * selected track re-renders the subscribers (the selector returns
 * the track object — identity-stable between document edits, the
 * useEditorStore selector contract).
 */
export function useSelectedTrackDiagramTuning(): Tuning {
  const track = useEditorStore(selectedTrackOf);
  return diagramTuningForTrack(track);
}

/**
 * The SELECTED track's authoring reference (the chord form's box
 * source — the add form authors against it). Live, same selector
 * contract as {@link useSelectedTrackDiagramTuning}; its `tuning`
 * IS the track's diagram tuning, so surfaces needing both read one
 * hook.
 */
export function useSelectedTrackAuthoringReference(): CustomChordAuthoringRef {
  const track = useEditorStore(selectedTrackOf);
  return authoringReferenceForTrack(track);
}
