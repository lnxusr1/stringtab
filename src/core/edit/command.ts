/**
 * Command pattern (P1.3; UR-1, 03 §Undo/redo, 02 §Editor core).
 *
 * Every edit is a `Command` with `do()/undo()`. Commands are plain
 * objects/closures over the document model — the core never reaches into
 * Zustand or the UI (02 §Tech stack: "explicit undo/redo via command
 * pattern").
 */

/**
 * A single undoable edit.
 *
 * Implementations mutate (or replace) document state in `do()` and
 * restore the previous state in `undo()`; both must be total — the undo
 * stack trusts them implicitly.
 */
export interface Command {
  /** Apply the edit. */
  do(): void;
  /** Restore the pre-`do()` state. */
  undo(): void;
  /**
   * Optional coalescing key (UR-2): consecutive commands executed with
   * the same key within the coalescing window merge into a single undo
   * entry — e.g. rapid fret edits on the same note
   * (`note-fret:<track>:<measure>:<voice>:<string>`). Commands without a
   * key always start a new entry.
   */
  readonly coalesceKey?: string;
}
