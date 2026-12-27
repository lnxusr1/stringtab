/**
 * Editor layout-health store (P3.6; the P3.5 residual's cross-chrome
 * half).
 *
 * WHY A STORE: the honest-degradation pattern hides affordances that
 * promise more than the view can deliver — LearnView hides its
 * Download .tef when its layout fails ("a song that cannot render
 * cannot promise a download either", P3.5 review M1). The EDITOR's
 * download affordance lives in a DIFFERENT chrome zone (AppHeader)
 * than the crash site (EditorCanvas's layout memo), so the failure
 * state needs a shared home. This is the shortcutHelpStore pattern:
 * a tiny vanilla zustand store, headless-testable, zero framework
 * coupling (02 §State).
 *
 * The writer is EditorCanvas (an effect syncs its layout result —
 * effects are the right place for cross-component sync, not render).
 * The reader is AppHeader (the Download .tef button hides while a
 * failure stands). On recovery (undo, song swap) the writer clears
 * the field — the affordance returns on its own.
 */

import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'preact/compat';

export interface LayoutHealthState {
  /** The current layout failure's honest line, or null when the
   *  visible track lays out (or no track is visible). */
  readonly failureMessage: string | null;
}

export const layoutHealthStore = createStore<LayoutHealthState>()(() => ({
  failureMessage: null,
}));

/** Sync the editor canvas's layout outcome into the shared state.
 *  No-op when the value is unchanged (the store contract's Object.is
 *  snapshot comparison keeps subscribers quiet). */
export function setLayoutFailure(message: string | null): void {
  if (layoutHealthStore.getState().failureMessage !== message) {
    layoutHealthStore.setState({ failureMessage: message });
  }
}

/** Subscribe a component to the layout-health slice (the
 *  useEditorStore pattern — selectors return primitives or stable
 *  references). */
export function useLayoutHealth<T>(
  selector: (state: LayoutHealthState) => T,
): T {
  return useSyncExternalStore(layoutHealthStore.subscribe, () =>
    selector(layoutHealthStore.getState()),
  );
}
