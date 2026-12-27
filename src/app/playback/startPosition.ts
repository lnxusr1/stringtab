/**
 * Transport start position (P4 follow-up; owner: "shouldn't we be
 * able to start playing for a selected position as well?").
 *
 * Pure resolution of WHERE a play press begins, consulted at start()
 * time ONLY (the controller's subscription keeps the running
 * transport's playhead — a selection move mid-play never re-anchors
 * the start; the next start re-reads the selection).
 *
 * The rules (owner design contract):
 *  1. No selection → 0 (today's behavior). A selection naming a real,
 *     non-rest note → that note's onset. A selection naming a REST →
 *     the measure's start (t0): a rest carries no pitch-onset meaning,
 *     but its span IS the position the user points at, and t0 is the
 *     closest honest anchor on the grid — 0 would teleport the
 *     transport away from the selection, and it is also where the
 *     selection's loop region starts, so start and loop stay
 *     consistent. An UNRESOLVABLE selection (stale indexes — the
 *     store sanitizes them on every structural edit, so this is a
 *     belt-and-braces path, not a UX path) degrades to 0 like "no
 *     selection" rather than throwing mid-gesture.
 *  2. Onset → seconds reuses playback's timing truth: buildMeasureTimings
 *     for the measure's t0/t1 (the integrated tempo map) and the
 *     measure's slot grid for the onset slot —
 *     startSec = t0 + (onset / slotsPerMeasure) * (t1 - t0). This is
 *     the SAME mapping buildTimeline applies to note events
 *     (onset * slotSec — slotsPerMeasure slots span exactly the
 *     measure's duration), so the anchored pass opens on the selected
 *     note's own event time.
 *  3. Loop interaction: when the loop is ARMED, the loop defines the
 *     playable region — a selection inside [loopStart, loopEnd)
 *     starts there; a selection outside the region entirely (before
 *     it, OR at/after its end) loses to the loop and starts at
 *     loopStart. (With the current one-note selection the region is
 *     always the selection's own measure, so the outside case is
 *     future-proofing — range selection / a saved region — and the
 *     scheduler's own clamp is the backstop.)
 */

import { firstVoiceNotes } from '../../core/edit/operations';
import {
  computeSlotGrid,
  resolveMeasureTimeSignatures,
} from '../../core/layout/grid';
import { isRest } from '../../core/model/notes';
import type { TabDocument } from '../../core/model/types';
import { normalizeOnsets, type NoteSelection } from '../state/editorStore';
import { buildMeasureTimings, loopBoundsToSeconds } from './timeline';
import type { LoopBounds, MeasureTiming } from './types';

export interface TransportStartSource {
  readonly document: TabDocument;
  /** The editor selection (measureIndex/noteIndex on the SELECTED
   *  track — editorStore selection semantics); null = no selection. */
  readonly selection: NoteSelection | null;
  /** The track the selection's coordinates address. */
  readonly selectedTrackId: string;
  /** The resolved loop region (measure indexes) — the SAME value the
   *  engine start input carries, so the clamp never disagrees with
   *  the region the transport actually loops. Null = whole song. */
  readonly loopBounds: LoopBounds | null;
  readonly loopEnabled: boolean;
}

/**
 * Onset slots → timeline seconds within one measure: the contract's
 * formula t0 + (onset / slotsPerMeasure) * (t1 - t0), with t1 - t0 =
 * the measure's duration. Exported so the pins can test the mapping
 * directly (and so the equivalence with the timeline's event times
 * stays honest).
 */
export function onsetSlotToSec(
  timing: MeasureTiming,
  slotsPerMeasure: number,
  onset: number,
): number {
  return timing.startSec + (onset / slotsPerMeasure) * timing.durationSec;
}

/**
 * The transport start position in timeline seconds for a play press.
 * See the module doc for the rule set (no selection → 0; note onset;
 * rest → measure start; loop-armed clamp).
 */
export function resolveTransportStartSec(source: TransportStartSource): number {
  const { document, selection, selectedTrackId, loopBounds, loopEnabled } =
    source;

  const timings = buildMeasureTimings(document);
  // ONE candidate start, resolved first, THEN the loop clamp runs
  // exactly once over it (review finding 1: the rest and no-selection
  // branches used to return BEFORE the clamp, so a future region
  // (range selection / saved regions) would skip rule 3 on those
  // paths). Under today's model the hoist is behaviour-preserving:
  // no-selection resolves to 0 (inside any whole-song region) and a
  // rest's t0 equals the region start.
  let startSec = 0;
  if (selection !== null) {
    const track = document.tracks.find(
      (candidate) => candidate.id === selectedTrackId,
    );
    const measure = track?.measures[selection.measureIndex];
    const rawNotes = measure !== undefined ? firstVoiceNotes(measure) : [];
    const rawNote = rawNotes[selection.noteIndex];
    // The timing guard is belt-and-braces and can never fire: a
    // resolved rawNote implies the measure index is in range, and
    // buildMeasureTimings covers every measure (review nit —
    // documented so no reader invents a scenario for it).
    const timing =
      rawNote !== undefined ? timings[selection.measureIndex] : undefined;
    if (rawNote !== undefined && timing !== undefined) {
      // The measure's grid (song-wide time-signature events resolve
      // per measure — the same source the timeline and the layout
      // use), and the note's onset through the SHARED normalization
      // (legacy documents normalize exactly like the layout does —
      // one onset truth, same as timeline.ts).
      const signatures = resolveMeasureTimeSignatures(
        document.timeSignatures,
        timings.length,
      );
      const grid = computeSlotGrid(signatures[selection.measureIndex]);
      const note = normalizeOnsets(rawNotes, grid)[selection.noteIndex];
      // Rule 1, rest branch (documented choice): the measure's start
      // — the rest's span IS the position the user points at.
      startSec = isRest(note)
        ? timing.startSec
        : onsetSlotToSec(
            timing,
            grid.slotsPerMeasure,
            // normalizeOnsets guarantees an onset on every note; the
            // ?? is the type-level bridge (Note.onset optional).
            note.onset ?? 0,
          );
    }
    // stale/unresolvable selection degrades to the transport start 0
    // (the store sanitizes selections on every structural edit;
    // belt-and-braces, not a UX path).
  }

  // Rule 3: the loop defines the playable region — inside it the
  // selection wins, outside it (either side) the loop wins.
  if (!loopEnabled || loopBounds === null) {
    return startSec;
  }
  const loopSecs = loopBoundsToSeconds(timings, loopBounds);
  if (loopSecs === null) {
    // Inexpressible region (empty timings) — no clamp to apply.
    return startSec;
  }
  if (startSec >= loopSecs.startSec && startSec < loopSecs.endSec) {
    return startSec;
  }
  return loopSecs.startSec;
}
