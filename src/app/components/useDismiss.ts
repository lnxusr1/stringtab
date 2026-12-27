/**
 * Popover dismissal (chunk-3 review — hoisted from ContextMenu's
 * inline effect so the toolbar Measure popup gets the same behaviour).
 *
 * Closes on outside pointerdown (CAPTURE phase — the decision must
 * happen before delegated handlers retarget anything) and on Escape
 * (capture + stopPropagation, so a lower keyboard layer does not also
 * act on the same keypress).
 *
 * `enabled` gates the listeners: unlike ContextMenu — which only
 * mounts while open — an always-mounted popover component must not
 * swallow Escape or outside presses while it is closed.
 *
 * `options.dismissOnOutsidePointerDown` (default true) drops the
 * outside-press listener — for INLINE FORMS nested in a still-open
 * dialog (review-round decision, recorded): a form must not be
 * dismissed by an outside press. The true draft-loss path was the
 * BACKDROP click riding the parent's listener (the parent's gate
 * disables that listener while the form is open, so backdrop clicks
 * are INERT — review round 2 corrected the rationale: clicks inside
 * the parent card never lost drafts). Dismissal is owned by the
 * form's own affordances
 * (Escape/Cancel/Submit); the PARENT's useDismiss is gated while the
 * form is open (formMode === null), so one Escape closes the form
 * only — window-level capture listeners all fire on the same keypress
 * (stopPropagation does not stop a sibling listener), which is
 * exactly why the parent must be gated rather than trusted.
 *
 * useLayoutEffect, NOT useEffect: Preact flushes passive effects via
 * afterPaint (rAF + timeout fallback), so the listeners would only
 * exist a frame AFTER the popup is visible — a fast Escape/click
 * could land in the gap and be missed (chunk-3 e2e caught exactly
 * that). Layout effects run synchronously in the commit phase, so
 * dismissal is armed before the popup can be interacted with.
 */

import { useLayoutEffect } from 'preact/hooks';
import type { RefObject } from 'preact';

/** Dismissal-shape options (see the module doc for the inline-form
 *  decision the outside-press option carries). */
export interface UseDismissOptions {
  /** Outside pointerdown dismissal; false = Escape/affordance-only
   *  (inline forms — recorded decision). Default true. */
  readonly dismissOnOutsidePointerDown?: boolean;
}

export function useDismiss(
  anchorRef: RefObject<HTMLElement>,
  onDismiss: () => void,
  enabled = true,
  options: UseDismissOptions = {},
): void {
  const dismissOnOutsidePointerDown =
    options.dismissOnOutsidePointerDown ?? true;
  useLayoutEffect(() => {
    if (!enabled) {
      return;
    }
    const onPointerDown = (event: PointerEvent | MouseEvent): void => {
      if (
        anchorRef.current &&
        !anchorRef.current.contains(event.target as Node)
      ) {
        onDismiss();
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onDismiss();
      }
    };
    if (dismissOnOutsidePointerDown) {
      window.addEventListener('pointerdown', onPointerDown, true);
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      if (dismissOnOutsidePointerDown) {
        window.removeEventListener('pointerdown', onPointerDown, true);
      }
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [anchorRef, onDismiss, enabled, dismissOnOutsidePointerDown]);
}
