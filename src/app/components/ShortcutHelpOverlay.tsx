/**
 * Keyboard shortcut help overlay (P2.10; FR-7.4).
 *
 * Opens on "?" (Shift+/) anywhere outside a form field (the SAME
 * exemption as the editor's auxiliary shortcuts — FR-12.8.1), from
 * the library footer's visible button, and closes on Escape, backdrop
 * click, or the close button (the useDismiss pattern).
 *
 * The list ENUMERATES THE SHORTCUTS THAT EXIST (the task's reading —
 * no invented bindings): the editor auxiliary set
 * (useEditorKeyboardShortcuts.ts) and the menu/popover keys
 * (ContextMenu + useDismiss). The library has no dedicated keys
 * (standard form navigation applies) — that absence needed no note
 * in the dialog (owner review: the trailing note was removed). When
 * a shortcut lands, it lands HERE too — the overlay is the map.
 */

import { useEffect, useRef } from 'preact/hooks';
import { useDismiss } from './useDismiss';
import { isFormTarget } from './useEditorKeyboardShortcuts';
import {
  shortcutHelpStore,
  useShortcutHelpState,
} from '../state/shortcutHelpStore';

interface ShortcutRow {
  readonly keys: readonly string[];
  readonly action: string;
}

const EDITING_SHORTCUTS: readonly ShortcutRow[] = [
  { keys: ['Ctrl/Cmd', 'Z'], action: 'Undo' },
  { keys: ['Ctrl', 'Shift', 'Z'], action: 'Redo' },
  { keys: ['Ctrl/Cmd', 'Y'], action: 'Redo' },
  { keys: ['Ctrl/Cmd', 'X'], action: 'Cut selection' },
  { keys: ['Ctrl/Cmd', 'C'], action: 'Copy selection' },
  { keys: ['Ctrl/Cmd', 'V'], action: 'Paste at selection' },
  { keys: ['Delete', 'Backspace'], action: 'Delete selected note' },
  { keys: ['←', '→'], action: 'Cursor: previous / next tick (cell grid)' },
  { keys: ['↑', '↓'], action: 'Switch string at the cursor’s tick' },
  { keys: ['Ctrl/Cmd', '←', '→'], action: 'Previous / next note onset' },
  {
    keys: ['Shift', 'arrows'],
    action: 'Extend the selection while walking',
  },
  { keys: ['Home', 'End'], action: 'First / last note of the track' },
  {
    keys: ['PageUp', 'PageDown'],
    action: 'First note of previous / next measure',
  },
  { keys: ['0–9'], action: 'Set the selected note’s fret' },
  { keys: ['Esc'], action: 'Clear the selection' },
];

const MENU_SHORTCUTS: readonly ShortcutRow[] = [
  { keys: ['Right-click'], action: 'Open the note context menu' },
  { keys: ['Esc'], action: 'Close the context menu / popovers' },
];

const APP_SHORTCUTS: readonly ShortcutRow[] = [
  { keys: ['?'], action: 'Open this help' },
  { keys: ['Esc'], action: 'Close overlays and dialogs' },
];

function ShortcutTable({
  title,
  rows,
}: {
  readonly title: string;
  readonly rows: readonly ShortcutRow[];
}) {
  return (
    <section class="shortcut-help-section">
      <h3>{title}</h3>
      <table>
        <tbody>
          {rows.map((row) => (
            <tr key={`${title}-${row.action}`}>
              <td class="shortcut-help-keys">
                {row.keys.map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </td>
              <td>{row.action}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function ShortcutHelpOverlay() {
  const help = useShortcutHelpState();
  const cardRef = useRef<HTMLDivElement>(null);
  useDismiss(cardRef, () => help.setOpen(false), help.open);

  // The "?" trigger — global, form-target exempt (FR-12.8.1).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== '?' || isFormTarget(event.target)) {
        return;
      }
      event.preventDefault();
      shortcutHelpStore.getState().setOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (!help.open) {
    return null;
  }

  return (
    <div
      class="settings-backdrop"
      data-testid="shortcut-help-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
    >
      <div class="settings-card shortcut-help-card" ref={cardRef}>
        <h2 class="settings-title">Keyboard shortcuts</h2>
        <ShortcutTable title="Editing" rows={EDITING_SHORTCUTS} />
        <ShortcutTable title="Menus" rows={MENU_SHORTCUTS} />
        <ShortcutTable title="App" rows={APP_SHORTCUTS} />
        <div class="settings-actions">
          <button
            type="button"
            data-testid="shortcut-help-close"
            onClick={() => help.setOpen(false)}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
