/**
 * Context menu (P1.6; FR-3.2.1, FR-12.8.2 scope-labeled rows).
 *
 * Renders the item list built by ../edit/menuItems.ts at a client
 * position. Submenus are TRUE CASCADE FLYOUTS (owner review): the
 * root list stays visible and every opened level renders as its OWN
 * side panel beside the menu — opened by HOVER on desktop (click
 * still works, for touch), positioned to account for visible screen
 * space (flips sides and clamps vertically when the viewport is
 * tight). Because each level keeps its own panel, hovering a parent
 * row never removes the row under the pointer (the single-panel
 * replace design raced hover-then-click: the clicked row vanished
 * mid-gesture).
 *
 * Flyout panels align with the ROW that opened them (owner review:
 * a panel pinned to the root's top forced an upside-down-L mouse
 * drag to reach it), and the cascade stays open while the pointer is
 * anywhere over the menu or a flyout — the 4px gap and diagonal
 * drags no longer collapse it (owner review: mouseleave-on-root
 * fired mid-travel and vanished the whole menu).
 *
 * Closes on: outside click, Escape, any action dispatch, or the
 * pointer leaving the menu+flyout union (hit-tested, gap-safe).
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ContextMenuItem, ContextMenuAction } from '../edit/menuItems';
import { useDismiss } from './useDismiss';

export interface ContextMenuProps {
  readonly x: number;
  readonly y: number;
  readonly items: readonly ContextMenuItem[];
  readonly onAction: (action: ContextMenuAction) => void;
  readonly onClose: () => void;
}

/** Viewport clamping so the menu never opens half off-screen. */
const MENU_WIDTH_PX = 240;
const MENU_HEIGHT_PX = 320;
const FLYOUT_GAP_PX = 4;
const VIEWPORT_MARGIN_PX = 8;

function clampToViewport(x: number, y: number): { x: number; y: number } {
  const width =
    typeof window === 'undefined' ? MENU_WIDTH_PX : window.innerWidth;
  const height =
    typeof window === 'undefined' ? MENU_HEIGHT_PX : window.innerHeight;
  return {
    x: Math.min(x, Math.max(0, width - MENU_WIDTH_PX)),
    y: Math.min(y, Math.max(0, height - MENU_HEIGHT_PX)),
  };
}

interface PanelBox {
  left: number;
  top: number;
}

export function ContextMenu({
  x,
  y,
  items,
  onAction,
  onClose,
}: ContextMenuProps) {
  // Submenu PATH: indices into the item list at each level (empty =
  // root). The builder's structure is stable while the menu is open,
  // so path indices stay valid across re-renders.
  const [submenuPath, setSubmenuPath] = useState<readonly number[]>([]);
  // Viewport-top of the row that OPENED each flyout (panels align
  // with their row, not the root's top edge).
  const [rowTops, setRowTops] = useState<readonly number[]>([]);
  const [panelBoxes, setPanelBoxes] = useState<readonly PanelBox[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  const panelRefs = useRef<(HTMLDivElement | null)[]>([]);
  const position = clampToViewport(x, y);
  // Windowed placement (owner review): the 320px height ESTIMATE used
  // to clamp the click point let a tall menu hang off a short screen
  // with nothing to scroll. Measure the rendered box and pull it
  // fully into the viewport; when it still exceeds the screen the
  // CSS max-height caps it and the internal overflow scrolls.
  const [rootBox, setRootBox] = useState<{ left: number; top: number } | null>(
    null,
  );

  // Outside click + Escape close the menu (shared useDismiss hook —
  // the menu only mounts while open, so it is always armed).
  useDismiss(ref, onClose);

  /** The item list at `depth` (0 = root), walking the path. */
  const levelItems = (depth: number): readonly ContextMenuItem[] => {
    let list = items;
    for (let i = 0; i < depth; i++) {
      list = list[submenuPath[i]]?.submenu ?? [];
    }
    return list;
  };

  /** Panel d (1-based) shows the submenu of the d-th path entry. */
  const panelSource = (depth: number): ContextMenuItem | undefined =>
    levelItems(depth - 1)[submenuPath[depth - 1]];

  useLayoutEffect(() => {
    const rect = ref.current?.getBoundingClientRect();
    if (rect === undefined) {
      return;
    }
    let left = position.x;
    if (left + rect.width > window.innerWidth - VIEWPORT_MARGIN_PX) {
      left = Math.max(
        VIEWPORT_MARGIN_PX,
        window.innerWidth - VIEWPORT_MARGIN_PX - rect.width,
      );
    }
    let top = position.y;
    if (top + rect.height > window.innerHeight - VIEWPORT_MARGIN_PX) {
      top = Math.max(
        VIEWPORT_MARGIN_PX,
        window.innerHeight - VIEWPORT_MARGIN_PX - rect.height,
      );
    }
    if (top < VIEWPORT_MARGIN_PX) {
      top = VIEWPORT_MARGIN_PX;
    }
    setRootBox({ left, top });
  }, [items, position.x, position.y]);

  // Panel placement: beside the previous panel (the menu for d=1),
  // FLIPPING sides and clamping vertically when the viewport is
  // tight (owner review: account for visible screen space). Measured
  // after paint; panels render hidden until measured.
  useLayoutEffect(() => {
    if (submenuPath.length === 0) {
      setPanelBoxes([]);
      return;
    }
    const menuRect = ref.current?.getBoundingClientRect();
    if (menuRect === undefined) {
      return;
    }
    const boxes: PanelBox[] = [];
    let prevRect: DOMRect | undefined = menuRect;
    for (let d = 1; d <= submenuPath.length; d++) {
      const el = panelRefs.current[d - 1];
      if (el === null || prevRect === undefined) {
        boxes.push({ left: -9999, top: -9999 });
        continue;
      }
      const rect = el.getBoundingClientRect();
      let left = prevRect.right + FLYOUT_GAP_PX;
      if (left + rect.width > window.innerWidth - VIEWPORT_MARGIN_PX) {
        left = prevRect.left - rect.width - FLYOUT_GAP_PX;
      }
      if (left < VIEWPORT_MARGIN_PX) {
        left = VIEWPORT_MARGIN_PX; // neither side fits: overlay
      }
      // Align with the opening ROW (owner review); clamp into the
      // viewport when the row sits too low for the panel's height.
      let top = rowTops[d - 1] ?? prevRect.top;
      if (top + rect.height > window.innerHeight - VIEWPORT_MARGIN_PX) {
        top = Math.max(
          VIEWPORT_MARGIN_PX,
          window.innerHeight - VIEWPORT_MARGIN_PX - rect.height,
        );
      }
      if (top < VIEWPORT_MARGIN_PX) {
        top = VIEWPORT_MARGIN_PX;
      }
      boxes.push({ left, top });
      prevRect = rect;
    }
    setPanelBoxes(boxes);
  }, [submenuPath, rowTops, rootBox]);

  // The cascade survives the pointer travelling between panels: keep
  // it open while the pointer is over the root OR any flyout, each
  // expanded by a slack margin so the 4px gap and shallow diagonal
  // drags never collapse the menu (owner review). Leaving the union
  // entirely drops the flyouts (root stays until click/Escape).
  useEffect(() => {
    if (submenuPath.length === 0) {
      return;
    }
    const slack = 10;
    const onMove = (event: PointerEvent): void => {
      const inside = (rect: DOMRect | undefined): boolean =>
        rect !== undefined &&
        event.clientX >= rect.left - slack &&
        event.clientX <= rect.right + slack &&
        event.clientY >= rect.top - slack &&
        event.clientY <= rect.bottom + slack;
      if (inside(ref.current?.getBoundingClientRect())) {
        return;
      }
      const panels = panelRefs.current.slice(0, submenuPath.length);
      if (
        panels.some((el) => inside(el?.getBoundingClientRect() ?? undefined))
      ) {
        return;
      }
      setSubmenuPath([]);
      setRowTops([]);
    };
    document.addEventListener('pointermove', onMove);
    return () => document.removeEventListener('pointermove', onMove);
  }, [submenuPath]);

  /** Open the flyout for the row at `path`+index unless it is the
   *  already-open parent (hover-then-click guard). */
  const openSubmenu = (
    path: readonly number[],
    index: number,
    rowTop?: number,
  ): void => {
    const child = [...path, index];
    setSubmenuPath((current) => {
      const same =
        current.length === child.length &&
        child.every((value, i) => current[i] === value);
      if (same) {
        return current;
      }
      if (rowTop !== undefined) {
        setRowTops((tops) => [...tops.slice(0, child.length - 1), rowTop]);
      }
      return child;
    });
  };

  const renderRow = (
    item: ContextMenuItem,
    index: number,
    path: readonly number[],
    gutter: boolean,
  ) => {
    if (item.kind === 'separator') {
      return <div key={index} class="menu-separator" role="separator" />;
    }
    if (item.kind === 'header') {
      return (
        <div
          key={index}
          class="menu-header"
          data-scope-header={item.scope}
          role="presentation"
        >
          {item.label}
        </div>
      );
    }
    return (
      <button
        key={index}
        type="button"
        class="menu-item"
        role="menuitem"
        data-action={item.action}
        data-scope={item.scope}
        disabled={item.disabled}
        title={item.disabledTitle}
        aria-haspopup={item.submenu ? 'true' : undefined}
        // TRUE FLYOUT: hover opens the next panel (desktop); click
        // keeps touch working. Already-open rows do nothing.
        onMouseEnter={(event) => {
          if (item.submenu) {
            openSubmenu(
              path,
              index,
              event.currentTarget.getBoundingClientRect().top,
            );
            return;
          }
          // Owner review: moving onto a row WITHOUT a submenu drops
          // the flyouts this row orphaned — hovering an unrelated
          // item never keeps a stale cascade panel on screen (the
          // timed-close alternative; instant truncation is how OS
          // menus behave and never races the pointer).
          if (submenuPath.length > path.length) {
            setSubmenuPath(submenuPath.slice(0, path.length));
            setRowTops((tops) => tops.slice(0, path.length));
          }
        }}
        onClick={(event) => {
          if (item.submenu) {
            openSubmenu(
              path,
              index,
              event.currentTarget.getBoundingClientRect().top,
            );
            return;
          }
          if (item.action) {
            onAction(item.action);
          }
        }}
      >
        {/* Fixed check gutter + own label span: labels align across
            checked/unchecked rows (owner review — the check used to
            indent only its own row, breaking the menu's column). The
            gutter renders per LEVEL: only when some row here carries
            a check (owner review: the root list has none checked, so
            it stays flush left; flyouts with checks keep it). */}
        {gutter ? (
          <span class="menu-check">{item.checked ? '✓' : ''}</span>
        ) : null}
        <span class="menu-label">{item.label}</span>
        {item.shortcut ? (
          <span class="menu-shortcut">{item.shortcut}</span>
        ) : null}
      </button>
    );
  };

  const renderList = (
    list: readonly ContextMenuItem[],
    path: readonly number[],
    columns: number | undefined,
  ) => {
    // Per-level check gutter: present only when this level has a
    // checked row (alignment stays meaningful exactly where checks
    // can appear).
    const gutter = list.some(
      (item) => item.kind === 'item' && item.checked === true,
    );
    const rows = list.map((item, index) =>
      renderRow(item, index, path, gutter),
    );
    return columns !== undefined ? (
      <div
        class="menu-grid"
        style={{ gridTemplateColumns: `repeat(${columns}, auto)` }}
      >
        {rows}
      </div>
    ) : (
      rows
    );
  };

  return (
    <div
      class="context-menu"
      ref={ref}
      style={{
        left: `${rootBox?.left ?? position.x}px`,
        top: `${rootBox?.top ?? position.y}px`,
      }}
      role="menu"
      data-testid="context-menu"
      // The menu renders INSIDE the canvas wrapper — clicks and
      // right-clicks must not bubble into the canvas handlers (they
      // would close the menu / re-target the selection mid-interaction).
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    >
      {renderList(items, [], undefined)}

      {submenuPath.map((_depth, d) => {
        const source = panelSource(d + 1);
        const box = panelBoxes[d];
        return (
          <div
            key={d}
            class="context-menu menu-flyout"
            ref={(el) => {
              panelRefs.current[d] = el;
            }}
            // Hidden until the placement effect measures it.
            style={
              box === undefined
                ? { left: '-9999px', top: '-9999px', visibility: 'hidden' }
                : { left: `${box.left}px`, top: `${box.top}px` }
            }
            role="menu"
          >
            {renderList(
              source?.submenu ?? [],
              submenuPath.slice(0, d + 1),
              source?.gridColumns,
            )}
          </div>
        );
      })}
    </div>
  );
}
