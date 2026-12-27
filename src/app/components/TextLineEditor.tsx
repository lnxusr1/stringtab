/**
 * Inline text-section editor (P5.12; 06 §P5.12 — text sections in
 * the app).
 *
 * The textarea overlay a clicked text line opens AT ITS POSITION:
 * font/size matched to the rendered line (small italic muted — the
 * palette's paper color behind it so the score does not strike
 * through). THE PINNED UX CONTRACT (06 §P5.12 + the lane report):
 *  - Enter commits (Shift+Enter inserts a newline — the model's raw
 *    text may carry '\n'; the editor edits the WHOLE section);
 *  - Esc cancels (the raw text stands; no store mutation);
 *  - blur COMMITS (judgment call, pinned — and e2e-pinned in
 *    tests/e2e/text-sections.spec.ts: losing typed work to an
 *    accidental click-away is worse than committing — the commit's
 *    empty-commit-deletes rule is the only data-loss door, and it is
 *    explicit);
 *  - an empty (whitespace-only) commit DELETES the line (pinned — the
 *    simplest honest rule; the menu's Remove row is the other door).
 *
 * The component owns NO store knowledge: the canvas resolves the
 * geometry + wires the store actions (commitTextEdit / cancelTextEdit)
 * — the same boundary the ChordDialog rides.
 */

import { useEffect, useRef, useState } from 'preact/hooks';
import {
  TEXT_CHAR_WIDTH_PX,
  TEXT_FONT_SIZE_PX,
} from '../../core/layout/metrics';

/** Padding around the draft text inside the overlay (px, screen
 *  space — the border + breathing room). */
const EDITOR_PADDING_PX = 6;

export interface TextLineEditorProps {
  /** The section's RAW text (the whole section — multi-line included;
   *  the draft starts here). */
  readonly initialText: string;
  /** Screen-space anchor (the wrapper-relative px position of the
   *  line's top-left — the canvas resolves it from the layout ×
   *  zoom + the overlay origin). */
  readonly leftPx: number;
  readonly topPx: number;
  /** Screen-space width hint (the rendered line's estimated width ×
   *  zoom — the textarea grows with the draft). */
  readonly widthPx: number;
  /** Number of draft rows (the raw text's '\n'-split count — the
   *  overlay opens tall enough for the whole section). */
  readonly rows: number;
  /** Commit callback (Enter / blur) — the canvas wires
   *  commitTextEdit; the empty-commit rule lives in the store. */
  readonly onCommit: (text: string) => void;
  /** Cancel callback (Esc) — the canvas wires cancelTextEdit. */
  readonly onCancel: () => void;
}

export function TextLineEditor({
  initialText,
  leftPx,
  topPx,
  widthPx,
  rows,
  onCommit,
  onCancel,
}: TextLineEditorProps) {
  const [draft, setDraft] = useState(initialText);
  // The close guard: Esc unmounts via the store, but a browser that
  // fires blur on element removal must not ALSO commit (the store's
  // session check is the second layer — this is the first).
  const closedRef = useRef(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    ref.current?.focus();
    // Caret to the END of the draft (the browser's default for a
    // freshly-mounted value varies; the end is where an edit of an
    // existing line belongs).
    const el = ref.current;
    if (el !== null) {
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, []);

  const commit = (): void => {
    if (closedRef.current) {
      return;
    }
    closedRef.current = true;
    onCommit(draft);
  };

  const cancel = (): void => {
    if (closedRef.current) {
      return;
    }
    closedRef.current = true;
    onCancel();
  };

  const handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Enter') {
      if (event.shiftKey) {
        return; // Shift+Enter: the newline (default textarea behavior)
      }
      // IME composition: Enter confirms the conversion, it does not
      // commit the line (the textinput discipline).
      if (event.isComposing) {
        return;
      }
      event.preventDefault();
      commit();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  };

  // Width: the longer of the draft's longest line and the rendered
  // line's estimate, in screen space; the textarea grows with the
  // draft (no resize handle — the overlay is not a resizable panel).
  const longestLine = draft
    .split('\n')
    .reduce((longest, line) => Math.max(longest, line.length), 0);
  const width =
    Math.max(widthPx, longestLine * TEXT_CHAR_WIDTH_PX) + 2 * EDITOR_PADDING_PX;

  return (
    <textarea
      ref={ref}
      class="text-line-editor"
      data-testid="text-line-editor"
      value={draft}
      rows={Math.max(1, rows)}
      style={{
        left: `${leftPx}px`,
        top: `${topPx}px`,
        width: `${width}px`,
        fontSize: `${TEXT_FONT_SIZE_PX}px`,
      }}
      onInput={(event) => setDraft((event.target as HTMLTextAreaElement).value)}
      onKeyDown={handleKeyDown}
      onBlur={commit}
      aria-label="Edit text line"
    />
  );
}
