/**
 * Preact binding for the editor store (P1.10; 02 §State).
 *
 * Thin `useSyncExternalStore` shim over the vanilla zustand store in
 * ./editorStore.ts — preact/compat provides the hook, so no react
 * package is involved anywhere in the bundle.
 *
 * Selector contract: selectors must return primitives or stable
 * references (the snapshot is compared with Object.is; returning a
 * fresh object every call would loop forever).
 */

import { useSyncExternalStore } from 'preact/compat';
import { editorStore, type EditorState } from './editorStore';

export type { EditorState };

/** Subscribe a component to a slice of the editor store. */
export function useEditorStore<T>(selector: (state: EditorState) => T): T {
  return useSyncExternalStore(editorStore.subscribe, () =>
    selector(editorStore.getState()),
  );
}
