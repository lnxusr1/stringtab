/**
 * Undo history (P1.3; UR-1..3, 03 §Undo/redo).
 *
 * UR-1: command pattern — see ./command.ts.
 * UR-2: undo stack per open song, max 200 entries, coalesced for rapid
 *   typing (consecutive edits with the same coalesce key within 500 ms
 *   merge into one entry).
 * UR-3: undo state is NOT persisted across sessions (v1) — the stacks
 *   below are plain in-memory arrays; there is deliberately no
 *   serialization hook.
 *
 * "Entry" = one undo step. A coalesced group of commands counts as one
 * entry (it undoes as one step), so the 200 cap bounds user-visible
 * undo steps, not internal command objects.
 */

import type { Command } from './command';

/** UR-2: maximum undo entries kept per song. */
export const UNDO_STACK_MAX_ENTRIES = 200;

/** UR-2: coalescing window for rapid typing (ms). */
export const COALESCE_WINDOW_MS = 500;

export interface UndoHistoryOptions {
  /** Override the UR-2 cap (tests). */
  readonly maxEntries?: number;
  /** Override the UR-2 coalescing window in ms (tests). */
  readonly coalesceWindowMs?: number;
  /** Clock injection (tests use a fake clock; default Date.now). */
  readonly now?: () => number;
}

/** Undo + redo stacks for one open song (UR-2 per-song isolation). */
export class UndoHistory {
  private readonly maxEntries: number;
  private readonly coalesceWindowMs: number;
  private readonly now: () => number;

  private undoStack: Command[][] = [];
  private redoStack: Command[][] = [];
  /** Coalesce key of the top undo entry (null = no coalescing possible). */
  private lastEntryKey: string | null = null;
  /** Timestamp of the last execute() (coalescing window anchor). */
  private lastExecutedAt = 0;

  constructor(options: UndoHistoryOptions = {}) {
    this.maxEntries = options.maxEntries ?? UNDO_STACK_MAX_ENTRIES;
    this.coalesceWindowMs = options.coalesceWindowMs ?? COALESCE_WINDOW_MS;
    this.now = options.now ?? (() => Date.now());
  }

  /**
   * Apply a command and push it onto the undo stack.
   *
   * Coalescing (UR-2): when the command carries a coalesce key equal to
   * the top entry's key, the top entry exists, and the elapsed time
   * since the last execute is within [0, window], the command joins the
   * top entry instead of starting a new one. The window is anchored to
   * the LAST EXECUTE, so a continuous typist (< window between edits)
   * grows one entry indefinitely — intended per UR-2. The `delta >= 0`
   * leg rejects backwards clock jumps (NTP correction, resume from
   * sleep, clock set back): a negative delta must NEVER coalesce
   * (P1 review item 2). Executing clears the redo stack (standard redo
   * semantics).
   */
  execute(command: Command): void {
    command.do();
    this.redoStack = [];
    const now = this.now();
    const delta = now - this.lastExecutedAt;
    const canCoalesce =
      command.coalesceKey !== undefined &&
      command.coalesceKey === this.lastEntryKey &&
      this.undoStack.length > 0 &&
      delta >= 0 &&
      delta <= this.coalesceWindowMs;
    if (canCoalesce) {
      const top = this.undoStack[this.undoStack.length - 1];
      top.push(command);
    } else {
      this.undoStack.push([command]);
      if (this.undoStack.length > this.maxEntries) {
        this.undoStack.shift();
      }
      this.lastEntryKey = command.coalesceKey ?? null;
    }
    this.lastExecutedAt = now;
  }

  /**
   * Undo the top entry (all commands of a coalesced group, newest first).
   * Returns false when the undo stack is empty.
   */
  undo(): boolean {
    const entry = this.undoStack.pop();
    if (!entry) {
      return false;
    }
    for (const command of [...entry].reverse()) {
      command.undo();
    }
    this.redoStack.push(entry);
    // A fresh edit after undoing starts a new entry — never merge into
    // an entry that was just undone.
    this.lastEntryKey = null;
    return true;
  }

  /**
   * Redo the top redo-stack entry (commands re-applied in original
   * order). Returns false when the redo stack is empty.
   *
   * No cap check on the redo-side push is needed: `undoLen +
   * redoLen <= maxEntries` is an invariant (execute caps the undo stack
   * and clears redo; undo/redo only move entries between the stacks),
   * so at redo time `undoLen <= maxEntries - 1` and the push can never
   * overflow. The old defensive `shift()` here was unreachable dead
   * code (P1 review item 7) — removed rather than left untested.
   */
  redo(): boolean {
    const entry = this.redoStack.pop();
    if (!entry) {
      return false;
    }
    for (const command of entry) {
      command.do();
    }
    this.undoStack.push(entry);
    this.lastEntryKey = null;
    return true;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Number of undo entries (coalesced groups count as one). */
  get entryCount(): number {
    return this.undoStack.length;
  }

  /** Number of redo entries. */
  get redoEntryCount(): number {
    return this.redoStack.length;
  }
}

/**
 * Per-song undo stacks (UR-2: "undo stack per open song"). Stacks are
 * created lazily and dropped with the song (UR-3: nothing is persisted —
 * a fresh registry always starts empty).
 */
export class UndoHistoryRegistry {
  private readonly stacks = new Map<string, UndoHistory>();
  private readonly options: UndoHistoryOptions;

  constructor(options: UndoHistoryOptions = {}) {
    this.options = options;
  }

  /** Undo history for a song, created on first access. */
  getStack(songId: string): UndoHistory {
    let stack = this.stacks.get(songId);
    if (!stack) {
      stack = new UndoHistory(this.options);
      this.stacks.set(songId, stack);
    }
    return stack;
  }

  hasStack(songId: string): boolean {
    return this.stacks.has(songId);
  }

  /**
   * Drop a song's undo state (song closed / switched away). UR-3: this is
   * the only cleanup path — state never survives to a new session.
   */
  removeStack(songId: string): boolean {
    return this.stacks.delete(songId);
  }

  /** Song ids with a live undo stack, in creation order. */
  songIds(): string[] {
    return [...this.stacks.keys()];
  }

  /** Drop every song's undo state. */
  clear(): void {
    this.stacks.clear();
  }
}
