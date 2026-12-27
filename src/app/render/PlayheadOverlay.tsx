/**
 * Playhead overlay (P4.2) — the position indicator ticking along with
 * the playing audio (owner request: "a position indicator ticking
 * along in time with the playing audio... only present/visible while
 * actively playing").
 *
 * MOUNT CONTRACT: the parent (EditorCanvas) renders this component
 * ONLY while the transport reports playing — while stopped, NO
 * element exists in the DOM. The owner's visibility gate is
 * structural (the component is not mounted), not a CSS class.
 *
 * PERFORMANCE CONTRACT (the owner's design): the score NEVER
 * re-renders for the playhead. This component paints ONE absolutely
 * positioned element; a requestAnimationFrame loop moves it via
 * `transform` only, reading the controller's playhead time directly
 * (no store round-trip, no React/Preact state per frame — the rAF
 * loop is the only writer). The geometry lookup (playheadMapping.ts)
 * is rebuilt ONLY when the layout or the document changes — never
 * per frame. The loop is cancelled on unmount (stop / route change),
 * so no frame outlives its mount.
 *
 * COORDINATES: the element lives inside the canvas wrapper
 * (.canvas-scroll — its position:relative is the containing block,
 * playback.css). The effect measures the score svg's origin inside
 * the wrapper ONCE per (layout, zoom) change; both boxes scroll
 * together (the wrapper rides the scrolling zone), so the rect delta
 * is scroll-independent. Per frame the loop writes
 * `translate3d(origin + geometry * zoom)` — content units scale by
 * the zoom factor (FR-3.4.3: zoom scales, never re-layouts) and the
 * element's height rides the CURRENT system's staff band (a system
 * jump changes it; the band change is the only non-transform write,
 * and it lands only on the jump frame).
 *
 * DEGRADATION: when the mapping yields no geometry for the current
 * time (the short-track edge — the visible track is shorter than the
 * song and the playhead ran past the last laid-out measure), the
 * element hides (visibility) rather than freezing at the score's end
 * — the useSafeLayout honest-degradation posture. Initial CSS is
 * visibility:hidden so the element never flashes at the origin
 * before the first frame resolves.
 *
 * AUTO-SCROLL (P4 follow-up; owner: "the playhead line works but the
 * canvas doesn't follow it"): the same rAF loop feeds the playhead
 * box (content px) + the scroller's live viewport state to the pure
 * resolveAutoScroll() helper (./autoScroll.ts) and assigns the
 * returned scroll offsets INSTANTLY — a smooth scroll restarted
 * every frame would fight the previous animation (see autoScroll.ts).
 * The scroller is the wrapper's .canvas-zone ancestor (found via
 * closest(), so an intermediate wrapper cannot break the anchor);
 * a missing or hidden zone degrades to "the line ticks, nothing
 * scrolls" — the print path sets .canvas-zone display:none, whose
 * zero client size makes the helper return null (no scroll writes).
 * The sticky ruler needs no special handling: the svg-origin
 * measurement already carries its in-flow height, and the 32px lead
 * margin exceeds its 20px lid, so a vertically anchored band clears
 * the ruler.
 */

import type { RefObject } from 'preact';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import type { LaidOutDocument } from '../../core/layout/types';
import { AUTO_SCROLL_LEAD_MARGIN_PX, resolveAutoScroll } from './autoScroll';
import {
  buildPlayheadMapping,
  resolvePlayheadGeometry,
  type PlayheadMeasureTiming,
} from './playheadMapping';

export interface PlayheadOverlayProps {
  readonly layout: LaidOutDocument;
  /** Measure timings (playback's buildMeasureTimings output — a
   *  structural fit for PlayheadMeasureTiming; EditorCanvas memoizes
   *  them per document, so the lookup rebuilds on document change
   *  only). */
  readonly timings: readonly PlayheadMeasureTiming[];
  /** The score's scale factor (the same zoom TabScore scales by —
   *  content units × zoom = wrapper pixels). */
  readonly zoom: number;
  /** The canvas wrapper (.canvas-scroll) — the overlay's containing
   *  block and the anchor for the score svg's origin measurement. */
  readonly containerRef: RefObject<HTMLDivElement>;
  /** The controller's time accessor (null = stopped → hide). The
   *  rAF effect keys on it — the caller must keep the identity
   *  STABLE (a fresh closure per render would tear the loop down and
   *  rebuild it on every canvas re-render). */
  readonly getPlayheadSec: () => number | null;
}

export function PlayheadOverlay({
  layout,
  timings,
  zoom,
  containerRef,
  getPlayheadSec,
}: PlayheadOverlayProps) {
  const lineRef = useRef<HTMLDivElement>(null);

  // Rebuilt ONLY on layout/document change — the per-frame path
  // resolves numbers against this frozen lookup (the owner's
  // performance contract).
  const mapping = useMemo(
    () => buildPlayheadMapping(layout, timings),
    [layout, timings],
  );

  useEffect(() => {
    const container = containerRef.current;
    const line = lineRef.current;
    if (container === null || line === null) {
      return;
    }
    const svg = container.querySelector('[data-testid="score-svg"]');
    if (svg === null) {
      // The score has not painted into this wrapper yet — nothing to
      // anchor to. The mount gate (layout !== null) means TabScore
      // renders in the same commit, so this is a belt-and-braces
      // exit, not a real path.
      return;
    }
    // AUTO-SCROLL anchor: the scrolling zone around the wrapper.
    // Found structurally (closest) so the overlay does not depend on
    // being the zone's direct child; a missing zone degrades to
    // "the line ticks, nothing scrolls".
    const scroller = container.closest<HTMLElement>('.canvas-zone');
    // The score svg's origin inside the wrapper, in content pixels.
    // Measured ONCE per (layout, zoom) change (the effect deps) —
    // never per frame. Both boxes scroll together, so the viewport-
    // relative delta is scroll-independent; the sticky ruler's
    // in-flow height rides along in originY automatically.
    const containerRect = container.getBoundingClientRect();
    const svgRect = svg.getBoundingClientRect();
    const originX = svgRect.left - containerRect.left;
    const originY = svgRect.top - containerRect.top;
    // The wrapper's position inside the scroller's scrollable
    // CONTENT, in px — measured once, same scroll-independent trick:
    // the scroll terms cancel (both boxes move together).
    let wrapperContentX = 0;
    let wrapperContentY = 0;
    if (scroller !== null) {
      const zoneRect = scroller.getBoundingClientRect();
      wrapperContentX =
        containerRect.left - zoneRect.left + scroller.scrollLeft;
      wrapperContentY = containerRect.top - zoneRect.top + scroller.scrollTop;
    }

    let frameHandle = 0;
    let lastBandHeightPx = Number.NaN;
    let lastVisible: boolean | null = null;

    const step = (): void => {
      frameHandle = requestAnimationFrame(step);
      const sec = getPlayheadSec();
      const geometry =
        sec === null ? null : resolvePlayheadGeometry(mapping, sec);
      if (geometry === null) {
        if (lastVisible !== false) {
          line.style.visibility = 'hidden';
          lastVisible = false;
        }
        return;
      }
      // ONE compositor-friendly write per frame: the transform
      // carries the ticking x AND the staff band's top y (a system
      // jump moves both); the height write lands only on the jump
      // frame, when the band's pixel height changes.
      line.style.transform = `translate3d(${originX + geometry.x * zoom}px, ${
        originY + geometry.y0 * zoom
      }px, 0)`;
      const bandHeightPx = (geometry.y1 - geometry.y0) * zoom;
      if (bandHeightPx !== lastBandHeightPx) {
        line.style.height = `${bandHeightPx}px`;
        lastBandHeightPx = bandHeightPx;
      }
      if (lastVisible !== true) {
        line.style.visibility = 'visible';
        lastVisible = true;
      }
      if (scroller !== null) {
        // AUTO-SCROLL: the pure helper decides whether the playhead
        // box left the lead-margin window; the assignment is INSTANT
        // per frame (a smooth scroll restarted every frame fights
        // the previous animation — see autoScroll.ts). The viewport
        // reads are the scroll state + client size: cheap, and the
        // transform writes above are style-only (no layout flush).
        const target = resolveAutoScroll(
          {
            x: wrapperContentX + originX + geometry.x * zoom,
            y0: wrapperContentY + originY + geometry.y0 * zoom,
            y1: wrapperContentY + originY + geometry.y1 * zoom,
          },
          {
            scrollLeft: scroller.scrollLeft,
            scrollTop: scroller.scrollTop,
            clientWidth: scroller.clientWidth,
            clientHeight: scroller.clientHeight,
          },
          AUTO_SCROLL_LEAD_MARGIN_PX,
        );
        if (target !== null) {
          scroller.scrollLeft = target.scrollLeft;
          scroller.scrollTop = target.scrollTop;
        }
      }
    };
    frameHandle = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frameHandle);
  }, [containerRef, mapping, zoom, getPlayheadSec]);

  return (
    <div
      class="playhead-line"
      data-testid="playhead"
      ref={lineRef}
      aria-hidden="true"
    />
  );
}
