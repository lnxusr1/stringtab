/**
 * Focus trap for modal dialogs (P2.14 review item 7 — the aria-modal
 * honesty fix).
 *
 * `aria-modal="true"` tells assistive technology "everything outside
 * this dialog is inert" — without a trap, Tab walks straight out of
 * the dialog into the page behind it, and the ARIA claim is a lie.
 * This hook makes it true:
 *
 *  - on activation, focus moves to the first focusable element inside
 *    the container (or the container itself — tabindex -1 — when the
 *    dialog has nothing focusable, e.g. every control disabled while
 *    busy);
 *  - Tab / Shift+Tab wrap at the container's edges (a WINDOW-level
 *    capture listener: focus can escape via a disabled control — the
 *    browser drops it to <body> — and a container-scoped listener
 *    would never see that keystroke);
 *  - on deactivation/unmount, focus returns to the element that had
 *    it before the dialog opened (the standard dialog-return
 *    contract).
 *
 * useLayoutEffect, NOT useEffect — the same reason as useDismiss:
 * Preact flushes passive effects via afterPaint, so a fast Tab could
 * land in the gap before the trap was armed.
 */

import { useLayoutEffect } from 'preact/hooks';
import type { RefObject } from 'preact';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export function useFocusTrap(
  containerRef: RefObject<HTMLElement>,
  active: boolean,
): void {
  useLayoutEffect(() => {
    if (!active) {
      return;
    }
    const container = containerRef.current;
    if (container === null) {
      return;
    }
    const previouslyFocused = document.activeElement;

    const focusableElements = (): HTMLElement[] =>
      Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));

    // Arm: focus the first focusable element, or the container itself
    // (tabindex -1, set here) when nothing is focusable.
    const first = focusableElements()[0];
    if (first !== undefined) {
      first.focus();
    } else {
      container.setAttribute('tabindex', '-1');
      container.focus();
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab') {
        return;
      }
      const focusables = focusableElements();
      const activeElement = document.activeElement;
      if (focusables.length === 0) {
        // Nothing focusable (busy freeze): keep focus on the container.
        event.preventDefault();
        container.focus();
        return;
      }
      const firstFocusable = focusables[0]!;
      const lastFocusable = focusables[focusables.length - 1]!;
      if (activeElement === null || !container.contains(activeElement)) {
        // Focus escaped (disabled-control drop, screen-reader jump):
        // pull it back to the relevant edge.
        event.preventDefault();
        (event.shiftKey ? lastFocusable : firstFocusable).focus();
        return;
      }
      if (event.shiftKey) {
        if (activeElement === firstFocusable || activeElement === container) {
          event.preventDefault();
          lastFocusable.focus();
        }
      } else if (activeElement === lastFocusable) {
        event.preventDefault();
        firstFocusable.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (previouslyFocused instanceof HTMLElement) {
        previouslyFocused.focus();
      }
    };
  }, [containerRef, active]);
}
