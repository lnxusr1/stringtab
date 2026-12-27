/**
 * Media-query hook (P3.6; FR-7.2 responsive).
 *
 * The phone-width gate for the chrome reflow + the touch fret pad
 * (05 Q1). useState + a matchMedia change listener: the hook re-renders
 * on breakpoint crossings; browser-only by construction (the vitest
 * env is node — the gate lives in components, never in core, and the
 * node-safe read degrades to false).
 */

import { useEffect, useState } from 'preact/hooks';

/** Live media-query boolean (re-renders on change). */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => readMatches(query));
  useEffect(() => {
    if (typeof window === 'undefined' || !('matchMedia' in window)) {
      return;
    }
    const list = window.matchMedia(query);
    const sync = (): void => setMatches(list.matches);
    sync();
    list.addEventListener('change', sync);
    return () => list.removeEventListener('change', sync);
  }, [query]);
  return matches;
}

function readMatches(query: string): boolean {
  if (typeof window === 'undefined' || !('matchMedia' in window)) {
    return false;
  }
  return window.matchMedia(query).matches;
}
