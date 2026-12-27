/**
 * Safe layout consumption (P3.5 residual → P3.6 unification).
 *
 * THE HONEST-DEGRADATION PATTERN, P3.5 review M1: the API stores
 * documents as opaque JSON (02), so a poisoned document (a bare-number
 * duration, an overfull measure grid, an out-of-range course grouping)
 * is storable AND loadable — `layoutTrack` is the funnel that finally
 * touches it, and it fails LOUD by design (the overfull guard exists
 * for P2.6's untrusted TEF import; the duration guard is the M1 fix).
 * An unguarded `layoutTrack` call inside a render memo turns one
 * malformed document into a white screen — on the anonymous share
 * link (M1, fixed in the P3.5 review) and, identically, on the OWNER's
 * editor: the cache's `validateDocument` gate does NOT check measure
 * fill, so an overfull-grid document passes the cache and reaches
 * EditorCanvas's layout memo unguarded (the P3.5 residual).
 *
 * This hook is the shared answer: a targeted try/catch AT THE CRASH
 * SITE (not a full validateDocument pass — the renderer tolerates many
 * validation issues, and rejecting them here would diverge from the
 * owner's editor, the M1 decision) returning a discriminated result:
 *
 *   'none'    — no visible track (a guard state, not a UX state);
 *   'ok'      — the laid-out document;
 *   'failed'  — layoutTrack threw: the caller swaps in its honest
 *               error line and hides affordances that promise more
 *               than the view can deliver (the download precedent).
 *
 * LearnView (P3.5) and EditorCanvas (P3.6) consume the SAME hook —
 * one degradation vocabulary, two surfaces. The real error goes to
 * the console for debugging; the UI gets one honest line.
 */

import { useMemo } from 'preact/hooks';
import { layoutTrack } from '../../core/layout/layoutTrack';
import type { LayoutOptions, LaidOutDocument } from '../../core/layout/types';
import type {
  ChordEvent,
  RepeatMarker,
  TextSection,
  TimeSignature,
  Track,
} from '../../core/model/types';

/** The layout memo's outcome: see the module doc. */
export type SafeLayoutResult =
  | { readonly status: 'none' }
  | { readonly status: 'ok'; readonly layout: LaidOutDocument }
  | { readonly status: 'failed'; readonly message: string };

/** The document-shaped input layoutTrack consumes (a structural
 *  subset of TabDocument — LearnView's partial ready state fits too). */
export interface SafeLayoutDocument {
  readonly timeSignatures?: readonly TimeSignature[];
  readonly chords?: readonly ChordEvent[];
  /** Song-wide repeat markers (P5.11; 06 §P5.11) — the layout emits
   *  one bar-line glyph per marker. */
  readonly repeats?: readonly RepeatMarker[];
  /** Document-level text sections (P5.12; 06 §P5.12) — the layout
   *  reserves the text band where lines anchor. */
  readonly texts?: readonly TextSection[];
}

/** The default honest line — surfaces without their own copy (the
 *  LearnView stored-data wording is share-surface-specific) get this. */
export const DEFAULT_LAYOUT_FAILURE_MESSAGE =
  'This score could not be displayed — the document data is malformed.';

/**
 * Pure layout-with-guard — the crash-site try/catch, extracted so the
 * degradation is unit-testable without a DOM (the vitest env is node).
 *
 * @throws nothing — every layoutTrack failure lands in 'failed'.
 */
export function computeSafeLayout(
  track: Track | undefined,
  document: SafeLayoutDocument | undefined,
  failureMessage: string,
  layoutOptions: LayoutOptions = {},
): SafeLayoutResult {
  if (track === undefined) {
    return { status: 'none' };
  }
  try {
    return {
      status: 'ok',
      layout: layoutTrack(
        track,
        document?.timeSignatures ?? [],
        document?.chords ?? [],
        layoutOptions,
        document?.repeats ?? [],
        document?.texts ?? [],
      ),
    };
  } catch (layoutFailure) {
    // Console carries the REAL error for debugging; the UI gets one
    // honest line (a raw model error is noise to the reader).
    console.error('useSafeLayout: layoutTrack failed', layoutFailure);
    return { status: 'failed', message: failureMessage };
  }
}

/**
 * React to a (possibly poisoned) document without ever white-screening:
 * the layout memo becomes a discriminated result the caller renders
 * honestly. Memo deps mirror the EditorCanvas decision (P1.5 review
 * item 4): layout runs ONCE per (track, time-signature events, chords)
 * — zoom is a scale transform, never a re-layout (FR-3.4.3).
 */
export function useSafeLayout(
  track: Track | undefined,
  document: SafeLayoutDocument | undefined,
  options: {
    readonly failureMessage?: string;
    /** Layout knobs (P3.6 print path: the print-width reflow). The
     *  caller must keep the object STABLE (module constant or
     *  useMemo) — it rides the memo deps. */
    readonly layoutOptions?: LayoutOptions;
  } = {},
): SafeLayoutResult {
  const failureMessage =
    options.failureMessage ?? DEFAULT_LAYOUT_FAILURE_MESSAGE;
  const layoutOptions = options.layoutOptions ?? EMPTY_LAYOUT_OPTIONS;
  // Deps are the STABLE source arrays + the options object (a fresh
  // fallback array per render would defeat the memo).
  return useMemo(
    () => computeSafeLayout(track, document, failureMessage, layoutOptions),
    [
      track,
      document?.timeSignatures,
      document?.chords,
      document?.repeats,
      document?.texts,
      layoutOptions,
    ],
  );
}

/** Stable empty options (the memo-deps hygiene above). */
const EMPTY_LAYOUT_OPTIONS: LayoutOptions = {};
