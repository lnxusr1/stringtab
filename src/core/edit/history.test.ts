import { describe, expect, it } from 'vitest';
import {
  COALESCE_WINDOW_MS,
  UNDO_STACK_MAX_ENTRIES,
  UndoHistory,
  UndoHistoryRegistry,
} from './history';
import type { Command } from './command';

/** Test double: a command that moves a shared counter, so tests can
 *  observe exactly which commands ran and which were undone. */
function counterCommand(
  counter: { value: number },
  delta = 1,
  coalesceKey?: string,
): Command {
  return {
    ...(coalesceKey !== undefined ? { coalesceKey } : {}),
    do() {
      counter.value += delta;
    },
    undo() {
      counter.value -= delta;
    },
  };
}

function fakeClock(): {
  now: () => number;
  advance: (ms: number) => void;
  /** Jump the clock BACKWARDS (negative delta — NTP correction, resume,
   *  clock set back; P1 review item 2). */
  rewind: (ms: number) => void;
} {
  let current = 0;
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
    rewind: (ms: number) => {
      current -= ms;
    },
  };
}

describe('UR-1 — command pattern: every edit is a Command with do()/undo()', () => {
  it('applies do() on execute and undoes it in order', () => {
    const counter = { value: 0 };
    const history = new UndoHistory();

    history.execute(counterCommand(counter));
    expect(counter.value).toBe(1);
    expect(history.canUndo).toBe(true);

    history.undo();
    expect(counter.value).toBe(0);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(true);
  });

  it('re-applies undone commands in original order on redo', () => {
    const counter = { value: 0 };
    const history = new UndoHistory();
    history.execute(counterCommand(counter, 1));
    history.execute(counterCommand(counter, 10));

    history.undo();
    history.undo();
    expect(counter.value).toBe(0);

    history.redo();
    expect(counter.value).toBe(1);
    history.redo();
    expect(counter.value).toBe(11);
    expect(history.canRedo).toBe(false);
  });

  it('clears the redo stack when a new command executes', () => {
    const counter = { value: 0 };
    const history = new UndoHistory();
    history.execute(counterCommand(counter));
    history.undo();
    expect(history.canRedo).toBe(true);

    history.execute(counterCommand(counter));
    expect(history.canRedo).toBe(false);
  });

  it('returns false from undo/redo on empty stacks', () => {
    const history = new UndoHistory();
    expect(history.undo()).toBe(false);
    expect(history.redo()).toBe(false);
  });
});

describe('UR-2 — stack cap: max 200 entries per song', () => {
  it('pins the UR-2 cap and window constants', () => {
    expect(UNDO_STACK_MAX_ENTRIES).toBe(200);
    expect(COALESCE_WINDOW_MS).toBe(500);
  });

  it('keeps at most 200 entries, dropping the oldest', () => {
    const counter = { value: 0 };
    const history = new UndoHistory();
    for (let i = 0; i < 250; i += 1) {
      history.execute(counterCommand(counter));
    }
    expect(history.entryCount).toBe(200);

    // Commands 1..50 were dropped; undoing all 200 leaves 50 applied.
    for (let i = 0; i < 200; i += 1) {
      expect(history.undo()).toBe(true);
    }
    expect(counter.value).toBe(50);
    expect(history.canUndo).toBe(false);
  });

  it('honours a custom cap', () => {
    const counter = { value: 0 };
    const history = new UndoHistory({ maxEntries: 3 });
    for (let i = 0; i < 5; i += 1) {
      history.execute(counterCommand(counter));
    }
    expect(history.entryCount).toBe(3);
    expect(counter.value).toBe(5);
  });
});

describe('UR-2 — typing coalescing: same key within the 500ms window merges', () => {
  it('merges rapid same-key edits into a single undo entry', () => {
    const counter = { value: 0 };
    const clock = fakeClock();
    const history = new UndoHistory({ now: clock.now });
    const key = 'note-fret:track-1:0:0:2';

    history.execute(counterCommand(counter, 1, key));
    clock.advance(300);
    history.execute(counterCommand(counter, 1, key));
    clock.advance(200); // 500ms total — still inside the window
    history.execute(counterCommand(counter, 1, key));

    expect(counter.value).toBe(3);
    expect(history.entryCount).toBe(1);

    // One undo step reverts the whole coalesced run.
    history.undo();
    expect(counter.value).toBe(0);
    expect(history.entryCount).toBe(0);

    history.redo();
    expect(counter.value).toBe(3);
    expect(history.entryCount).toBe(1);
  });

  it('starts a new entry once the window elapses', () => {
    const counter = { value: 0 };
    const clock = fakeClock();
    const history = new UndoHistory({ now: clock.now });
    const key = 'note-fret:track-1:0:0:2';

    history.execute(counterCommand(counter, 1, key));
    clock.advance(COALESCE_WINDOW_MS + 1); // 501ms — window elapsed
    history.execute(counterCommand(counter, 1, key));

    expect(history.entryCount).toBe(2);
  });

  it('treats the window boundary as inclusive (exactly 500ms merges)', () => {
    const counter = { value: 0 };
    const clock = fakeClock();
    const history = new UndoHistory({ now: clock.now });
    const key = 'k';

    history.execute(counterCommand(counter, 1, key));
    clock.advance(COALESCE_WINDOW_MS);
    history.execute(counterCommand(counter, 1, key));
    expect(history.entryCount).toBe(1);
  });

  it('anchors the window to the last execute: a continuous typist grows one entry indefinitely', () => {
    // UR-2 sliding-window semantics: the window re-anchors on EVERY
    // execute, so edits < 500ms apart keep merging forever — a long
    // typing run is one undo entry, however many keystrokes.
    const counter = { value: 0 };
    const clock = fakeClock();
    const history = new UndoHistory({ now: clock.now });
    const key = 'note-fret:track-1:0:0:2';

    history.execute(counterCommand(counter, 1, key));
    for (let i = 0; i < 20; i += 1) {
      clock.advance(COALESCE_WINDOW_MS - 100); // 400ms — always inside
      history.execute(counterCommand(counter, 1, key));
    }
    expect(history.entryCount).toBe(1);
    expect(counter.value).toBe(21);

    // One undo step still reverts the whole run.
    history.undo();
    expect(counter.value).toBe(0);
  });

  it('does NOT coalesce across a backwards clock jump (negative delta)', () => {
    // NTP correction / resume / clock set back: delta < 0 must never
    // merge, no matter how small the jump (P1 review item 2).
    const counter = { value: 0 };
    const clock = fakeClock();
    const history = new UndoHistory({ now: clock.now });
    const key = 'k';

    history.execute(counterCommand(counter, 1, key));
    clock.advance(100);
    history.execute(counterCommand(counter, 1, key)); // merged: delta 100
    expect(history.entryCount).toBe(1);

    clock.rewind(60_000); // clock jumps a minute backwards
    history.execute(counterCommand(counter, 1, key));
    expect(history.entryCount).toBe(2); // NOT merged despite the same key

    // And the backwards anchor does not poison the next forward edit:
    // delta from the rewound anchor is still positive and small.
    clock.advance(50);
    history.execute(counterCommand(counter, 1, key));
    expect(history.entryCount).toBe(2); // merges into the entry above
  });

  it('does not merge edits with different coalesce keys', () => {
    const counter = { value: 0 };
    const history = new UndoHistory();
    history.execute(counterCommand(counter, 1, 'note-a'));
    history.execute(counterCommand(counter, 1, 'note-b'));
    expect(history.entryCount).toBe(2);
  });

  it('does not merge keyless commands into the previous entry', () => {
    const counter = { value: 0 };
    const clock = fakeClock();
    const history = new UndoHistory({ now: clock.now });

    history.execute(counterCommand(counter, 1, 'k'));
    clock.advance(100);
    history.execute(counterCommand(counter, 1)); // no key
    clock.advance(100);
    history.execute(counterCommand(counter, 1, 'k')); // key, but the
    // intervening keyless command broke the run.
    expect(history.entryCount).toBe(3);
  });

  it('starts a fresh entry after an undo, even with the same key', () => {
    const counter = { value: 0 };
    const clock = fakeClock();
    const history = new UndoHistory({ now: clock.now });
    const key = 'k';

    history.execute(counterCommand(counter, 1, key));
    history.undo();
    clock.advance(100);
    history.execute(counterCommand(counter, 1, key));
    expect(history.entryCount).toBe(1);

    history.undo();
    expect(counter.value).toBe(0);
  });

  it('counts a coalesced group as one entry toward the cap', () => {
    const counter = { value: 0 };
    const clock = fakeClock();
    const history = new UndoHistory({ maxEntries: 2, now: clock.now });
    const key = 'k';

    for (let i = 0; i < 5; i += 1) {
      history.execute(counterCommand(counter, 1, key));
      clock.advance(100);
    }
    expect(history.entryCount).toBe(1);
  });
});

describe('UR-2 — per-song isolation: one undo stack per open song', () => {
  it("keeps songs' undo state in separate stacks", () => {
    const registry = new UndoHistoryRegistry();
    const counterA = { value: 0 };
    const counterB = { value: 0 };

    registry.getStack('song-a').execute(counterCommand(counterA));
    registry.getStack('song-a').execute(counterCommand(counterA));

    const stackB = registry.getStack('song-b');
    expect(stackB.entryCount).toBe(0);
    expect(stackB.canUndo).toBe(false);
    stackB.execute(counterCommand(counterB));

    expect(registry.getStack('song-a').entryCount).toBe(2);
    expect(counterA.value).toBe(2);
    expect(counterB.value).toBe(1);

    // Undoing song A never touches song B.
    registry.getStack('song-a').undo();
    expect(counterA.value).toBe(1);
    expect(counterB.value).toBe(1);
  });

  it('creates stacks lazily and tracks which songs are open', () => {
    const registry = new UndoHistoryRegistry();
    expect(registry.hasStack('song-a')).toBe(false);

    registry.getStack('song-a');
    registry.getStack('song-b');
    expect(registry.songIds()).toEqual(['song-a', 'song-b']);
  });
});

describe('UR-2 — redo path under the cap (P1 review item 7)', () => {
  it('redoes a capped run: every redo re-applies its entry and the cap holds', () => {
    const counter = { value: 0 };
    const history = new UndoHistory({ maxEntries: 3 });
    // The cap drops the oldest entries: only commands 3, 4, 5 survive
    // (value 5 = all five applied).
    for (let i = 0; i < 5; i += 1) {
      history.execute(counterCommand(counter, 1));
    }
    expect(history.entryCount).toBe(3);

    // Undo everything the cap kept, then redo it all back.
    for (let i = 0; i < 3; i += 1) {
      expect(history.undo()).toBe(true);
    }
    expect(counter.value).toBe(2); // commands 1..2 were dropped by the cap
    expect(history.entryCount).toBe(0);
    expect(history.redoEntryCount).toBe(3);

    for (let i = 0; i < 3; i += 1) {
      expect(history.redo()).toBe(true);
    }
    expect(counter.value).toBe(5); // redo restored exactly what the cap kept
    expect(history.entryCount).toBe(3);
    expect(history.redoEntryCount).toBe(0);
    expect(history.canRedo).toBe(false);
  });

  it('never exceeds the cap across interleaved undo/redo cycles', () => {
    // Invariant: undoLen + redoLen <= maxEntries (execute caps the undo
    // stack and clears redo; undo/redo only move entries between the
    // stacks), so the redo-side push can never overflow — pin it.
    const counter = { value: 0 };
    const history = new UndoHistory({ maxEntries: 2 });

    history.execute(counterCommand(counter, 1));
    history.execute(counterCommand(counter, 1));
    history.undo(); // undo [A], redo [B]
    history.redo(); // undo [A, B], redo []
    history.undo(); // undo [A], redo [B]
    history.redo(); // undo [A, B], redo []
    expect(history.entryCount).toBe(2);

    // Empty the redo stack by undoing everything, then redo one by one:
    // the undo stack must never pass the cap and no entry may be lost.
    history.undo();
    history.undo();
    expect(history.redoEntryCount).toBe(2);
    history.redo();
    history.redo();
    expect(history.entryCount).toBe(2);
    expect(history.redoEntryCount).toBe(0);
    expect(counter.value).toBe(2);
  });
});

describe('UR-3 — undo state is NOT persisted across sessions (v1)', () => {
  it('starts empty in a fresh registry even when another had stacks', () => {
    const first = new UndoHistoryRegistry();
    first.getStack('song-a').execute(counterCommand({ value: 0 }));
    expect(first.hasStack('song-a')).toBe(true);

    // A new session constructs a new registry — no storage, no revival.
    const secondSession = new UndoHistoryRegistry();
    expect(secondSession.hasStack('song-a')).toBe(false);
    expect(secondSession.getStack('song-a').entryCount).toBe(0);
  });

  it("drops a song's undo state when the song is closed", () => {
    const registry = new UndoHistoryRegistry();
    const counter = { value: 0 };
    registry.getStack('song-a').execute(counterCommand(counter));

    expect(registry.removeStack('song-a')).toBe(true);
    expect(registry.hasStack('song-a')).toBe(false);
    expect(registry.removeStack('song-a')).toBe(false);

    // Reopening the song starts with a clean stack.
    expect(registry.getStack('song-a').entryCount).toBe(0);
    expect(counter.value).toBe(1); // state lives in the document, not undo
  });

  it("clear() drops every song's undo state", () => {
    const registry = new UndoHistoryRegistry();
    registry.getStack('song-a').execute(counterCommand({ value: 0 }));
    registry.getStack('song-b').execute(counterCommand({ value: 0 }));

    registry.clear();
    expect(registry.songIds()).toEqual([]);
  });
});
