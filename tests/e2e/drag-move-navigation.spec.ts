/**
 * P5.4/P5.5/P5.6 e2e pins (default suite — `npm run preview`, the
 * prod build per playwright.config.ts):
 *
 *  - drag a note to an EMPTY cell: the note arrives, the vacated
 *    span is a HOLE (bare staff — no rest is minted, nothing
 *    stretches), ONE undo restores;
 *  - drag a chord stack: the stack rides as a stack (run completion —
 *    members keep their shared onset);
 *  - multi-selection drag: the WHOLE selection moves preserving
 *    relative onsets (ONE undoable operation);
 *  - invalid drop (outside the document / onto an occupied onset):
 *    SILENT snap-back — the document never changes, no toast;
 *  - the ghost preview is pinned PRESENT mid-drag (visible while
 *    the pointer moves past the threshold — the marquee
 *    mid-gesture precedent) and gone after the drop;
 *  - Left/Right step the cursor by the ruler's logical tick (the
 *    cursor marker is visible ON EMPTY cells — the edit-cursor
 *    testid; four steps land the marker on the next note's onset
 *    column);
 *  - Up/Down switch string at the same tick (the marker moves rows,
 *    the column holds; landing on a note selects it);
 *  - ctrl+Right jumps to the next note onset — across measures.
 *
 * The measuring instruments: glyph bounding boxes (the multi-note-
 * selection.spec.ts precedent — centers ride the onset column, the
 * knockouts center on the fret number) and the measure-hit boxes for
 * the staff-band rows (the string rows are the hit box's fifths —
 * lineSpacing divides the band exactly). Determinism rides the seed
 * song: m0 four quarters (strings 5,4,3,2 at onsets 0,4,8,12), m1
 * two quarters (strings 5,4 at onsets 0,4), m4 EMPTY.
 *
 * Drag gestures: pointerdown lands on the note's STRING ROW (the
 * glyph box's vertical center carries the stem and can miss the
 * glyph-hit band), sweeps past the 4px drag threshold, releases on
 * the target cell. The drag threshold and the arming rules live in
 * usePointerDrag.ts — the pins below are the gesture contract.
 */

import { expect, test } from '@playwright/test';

/** Locators are scoped to the canvas zone: the hidden PRINT score
 *  renders its own copy of every note id (the editor.spec.ts
 *  scoping precedent). */
const CANVAS_NOTE = '.canvas-zone [data-note=';
const MEASURE_NOTES = '.canvas-zone [data-measure=';
const CURSOR = '[data-testid="edit-cursor"]';
const GHOST = '[data-testid="move-ghost"]';

type Page = import('@playwright/test').Page;

async function openEditor(page: Page) {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** A glyph's bounding box or a loud failure (the playback-start
 *  precedent — a missing box is a test error, not an expectation). */
async function glyphBox(page: Page, noteId: string) {
  const box = await page.locator(`${CANVAS_NOTE}"${noteId}"]`).boundingBox();
  if (box === null) {
    throw new Error(`note ${noteId} produced no bounding box`);
  }
  return box;
}

/** The measure-hit box (the staff band's stable surface). */
async function hitBox(page: Page, measureIndex: number) {
  const box = await page
    .locator(`.canvas-zone [data-measure-hit="${measureIndex}"]`)
    .boundingBox();
  if (box === null) {
    throw new Error(`measure ${measureIndex} produced no hit box`);
  }
  return box;
}

/** A string row's y inside a measure's staff band: the band is
 *  exactly (stringCount - 1) line spacings tall, so row N sits at
 *  height * N / (lineCount - 1) — guitar: line 0 = string 5 (top),
 *  line 5 = string 0 (bottom). */
function rowY(band: { y: number; height: number }, line: number): number {
  return band.y + (band.height * line) / 5;
}

/** Center x of a glyph box (the fret number centers on the onset). */
function centerX(box: { x: number; width: number }): number {
  return box.x + box.width / 2;
}

/** Drag gesture: press at (startX, startY), travel to (endX, endY),
 *  release — the steps guarantee the 4px threshold is crossed. */
async function dragTo(
  page: Page,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
) {
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 8 });
  await page.mouse.up();
}

test.describe('drag-move (P5.4/P5.5)', () => {
  test('a note dragged to an empty cell arrives there; the vacated span is a bare-staff hole; ONE undo', async ({
    page,
  }) => {
    // GIVEN m1's first note (string 5, onset 0) and its neighbour
    // (string 4, onset 4) — the empty half of m1 is the drop target:
    await openEditor(page);
    const leader = await glyphBox(page, 'm1n0');
    const neighbour = await glyphBox(page, 'm1n1');
    const band = await hitBox(page, 1);
    // One slot of m1's grid, derived from the two onsets (0 → 4).
    const slotWidth = (centerX(neighbour) - centerX(leader)) / 4;
    // The drop rides drawn region 8's CENTRE — which IS the tick
    // coordinate (each region straddles its onset tick by half a
    // slot on each side): centerX(leader) + 8·slotWidth, a full
    // half slot from BOTH region boundaries (the region-floor
    // mapping is dust-proof at the centre). RE-DERIVED under the
    // region origin: the old 8.5-slot coordinate was the tick-grid
    // column's centre = the BOUNDARY between drawn regions 8 and 9,
    // which the origin fix floors to 9 (dust-decided). The note
    // arrives AT the cell's onset tick.
    const targetX = centerX(leader) + 8 * slotWidth;
    const onsetX = centerX(leader) + 8 * slotWidth;
    const startY = rowY(band, 0); // string 5's row — the leader's row

    // WHEN the note is dragged to m1's empty slot 8,
    await dragTo(
      page,
      centerX(leader),
      startY,
      targetX,
      band.y + band.height / 2,
    );

    // THEN the moved note ARRIVES at the drop cell (the second
    // entry of the re-sorted measure — the survivor keeps its slot):
    const moved = await glyphBox(page, 'm1n1');
    expect(Math.abs(centerX(moved) - onsetX)).toBeLessThan(8);

    // AND the neighbour NEVER moved (timing never moves OTHER notes):
    const survivor = await glyphBox(page, 'm1n0');
    expect(Math.abs(centerX(survivor) - centerX(neighbour))).toBeLessThan(2);

    // AND the vacated span is a HOLE: no rest was minted (holes
    // render as bare staff — the measure still carries exactly its
    // two notes) and NOTHING stretched (the survivor's glyph sits at
    // its own onset, its duration untouched).
    await expect(page.locator(`${MEASURE_NOTES}"1"] .note`)).toHaveCount(2);

    // AND the ghost preview rode the drag (the highlight set at the
    // target cell) and is GONE with it:
    await expect(page.locator(GHOST)).toHaveCount(0);

    // AND ONE undo restores the pre-move document.
    await page.keyboard.press('Control+z');
    const restored = await glyphBox(page, 'm1n0');
    expect(Math.abs(centerX(restored) - centerX(leader))).toBeLessThan(2);
  });

  test('a chord stack drags as a stack — members keep their shared onset', async ({
    page,
  }) => {
    // GIVEN a stack in m1: the leader (string 5, onset 0) plus a
    // member stacked on string 3 at the SAME onset (the free-string
    // click at an occupied onset — the chord-entry flow):
    await openEditor(page);
    const leader = await glyphBox(page, 'm1n0');
    const band = await hitBox(page, 1);
    // The stack's entry (owner item 1 — clicking no longer stacks):
    // right-click the cell at the occupied onset on string 3's row
    // (off the leader's glyph — the MEASURE menu opens over ANY cell)
    // → "Insert note ▸" (the cell-scope flyout — named by scope after
    // the owner rework) → a number stacks the member carrying it.
    await page.mouse.click(centerX(leader), rowY(band, 2), {
      button: 'right',
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-fret"]').click();
    await menu.locator('[data-action="set-fret-5"]').click();
    // The stack: leader + member share the onset column (m1n1 is now
    // the member — the insertion re-indexes), the old second note
    // (onset 4) moved to m1n2.
    const member = await glyphBox(page, 'm1n1');
    const secondNote = await glyphBox(page, 'm1n2');
    expect(Math.abs(centerX(member) - centerX(leader))).toBeLessThan(2);
    const slotWidth = (centerX(secondNote) - centerX(leader)) / 4;
    const targetX = centerX(leader) + 8 * slotWidth;

    // WHEN ONLY the leader is grabbed and dragged to slot 8 (the
    // member was never selected — run completion is the rule: a
    // stack is the unit, a moved member can never strand its stack),
    await dragTo(
      page,
      centerX(leader),
      rowY(band, 0),
      targetX,
      band.y + band.height / 2,
    );

    // THEN the WHOLE stack arrived at the drop column — both members
    // STILL share one onset (the sequence re-indexed: the old second
    // note is m1n0, the stack is m1n1 + m1n2):
    const movedLeader = await glyphBox(page, 'm1n1');
    const movedMember = await glyphBox(page, 'm1n2');
    expect(Math.abs(centerX(movedLeader) - targetX)).toBeLessThan(8);
    expect(Math.abs(centerX(movedMember) - targetX)).toBeLessThan(8);
    // AND the unselected neighbour never moved (onset 4):
    const untouched = await glyphBox(page, 'm1n0');
    expect(Math.abs(centerX(untouched) - centerX(secondNote))).toBeLessThan(2);

    // AND ONE undo restores the stack at its original onset.
    await page.keyboard.press('Control+z');
    const restoredLeader = await glyphBox(page, 'm1n0');
    const restoredMember = await glyphBox(page, 'm1n1');
    expect(
      Math.abs(centerX(restoredLeader) - centerX(restoredMember)),
    ).toBeLessThan(2);
    expect(Math.abs(centerX(restoredLeader) - centerX(leader))).toBeLessThan(2);
  });

  test('a multi-selection drag moves ALL members preserving relative onsets (ONE undo)', async ({
    page,
  }) => {
    // GIVEN a ctrl+click pair in m0 (onsets 0 and 4 — relative
    // offset 4 slots):
    await openEditor(page);
    await page.locator(`${CANVAS_NOTE}"m0n0"]`).click();
    await page.locator(`${CANVAS_NOTE}"m0n1"]`).click({
      modifiers: ['Control'],
    });
    const head = await glyphBox(page, 'm0n0');
    const grabbed = await glyphBox(page, 'm0n1');

    // AND m1's empty slot 12 is the drop target (the measure carries
    // onsets 0 and 4 — 8 and 12 are bare):
    const band = await hitBox(page, 1);
    const m1Leader = await glyphBox(page, 'm1n0');
    const m1Second = await glyphBox(page, 'm1n1');
    const slotWidth = (centerX(m1Second) - centerX(m1Leader)) / 4;
    const targetX8 = centerX(m1Leader) + 8 * slotWidth;
    const targetX12 = centerX(m1Leader) + 12 * slotWidth;

    // WHEN the SECOND member of the selection is grabbed (any member
    // arms the whole set — P5.5) and dragged to m1's slot 12 (the
    // grabbed note is the anchor: absolute 4 → 28, delta +24 slots;
    // the head rides from absolute 0 to 24 = m1's slot 8),
    await dragTo(
      page,
      centerX(grabbed),
      rowY(band, 1), // string 4's row — the grabbed note's row
      targetX12,
      band.y + band.height / 2,
    );

    // THEN BOTH notes moved with their relative onset preserved:
    // the head landed at slot 8, the grabbed note at slot 12, and
    // their column distance is STILL the pre-move distance (the
    // rigid body held — 4 slots before, 4 slots after);
    const preMoveOffset = centerX(grabbed) - centerX(head);
    const landedHead = await glyphBox(page, 'm1n2');
    const landedGrabbed = await glyphBox(page, 'm1n3');
    expect(Math.abs(centerX(landedHead) - targetX8)).toBeLessThan(8);
    expect(Math.abs(centerX(landedGrabbed) - targetX12)).toBeLessThan(8);
    expect(
      Math.abs(centerX(landedGrabbed) - centerX(landedHead) - preMoveOffset),
    ).toBeLessThan(8);

    // AND m0 keeps its two unselected notes (holes behind):
    await expect(page.locator(`${MEASURE_NOTES}"0"] .note`)).toHaveCount(2);

    // AND ONE undo restores both measures (one undoable operation —
    // two entries would restore one note at a time):
    await page.keyboard.press('Control+z');
    await expect(page.locator(`${MEASURE_NOTES}"0"] .note`)).toHaveCount(4);
    await expect(page.locator(`${MEASURE_NOTES}"1"] .note`)).toHaveCount(2);
  });

  test('an invalid drop snaps back SILENTLY — outside the document', async ({
    page,
  }) => {
    // GIVEN m0's first note:
    await openEditor(page);
    const head = await glyphBox(page, 'm0n0');
    const band = await hitBox(page, 0);
    const scoreSvg = await page
      .locator('.canvas-zone [data-testid="score-svg"]')
      .boundingBox();
    if (scoreSvg === null) {
      throw new Error('the score svg produced no bounding box');
    }

    // WHEN the drag releases BEYOND the last measure (the double-bar
    // extent — no measure exists there; the owner hates noise, so no
    // toast may appear either),
    await dragTo(
      page,
      centerX(head),
      rowY(band, 0),
      scoreSvg.x + scoreSvg.width - 3,
      band.y + band.height / 2,
    );

    // THEN the document is untouched: the note sits at its original
    // cell, the measure keeps its four notes, and the app's only
    // toast surface stays silent (the owner hates noise).
    const settled = await glyphBox(page, 'm0n0');
    expect(Math.abs(centerX(settled) - centerX(head))).toBeLessThan(2);
    expect(Math.abs(settled.y - head.y)).toBeLessThan(2);
    await expect(page.locator(`${MEASURE_NOTES}"0"] .note`)).toHaveCount(4);
    await expect(page.locator('[data-testid="update-toast"]')).toHaveCount(0);
  });

  test('an invalid drop snaps back SILENTLY — onto an occupied onset', async ({
    page,
  }) => {
    // GIVEN m0n1 (onset 4) and the occupied onset at slot 8 (m0n2):
    await openEditor(page);
    const grabbed = await glyphBox(page, 'm0n1');
    const occupied = await glyphBox(page, 'm0n2');
    const band = await hitBox(page, 0);

    // WHEN the drag releases ON the occupied glyph,
    await dragTo(
      page,
      centerX(grabbed),
      rowY(band, 1),
      centerX(occupied),
      rowY(band, 2), // m0n2's own string row — the glyph itself
    );

    // THEN the move refuses (a drag is a timing move, never a
    // chord-editing gesture): the grabbed note never moved and the
    // measure is untouched.
    const settled = await glyphBox(page, 'm0n1');
    expect(Math.abs(centerX(settled) - centerX(grabbed))).toBeLessThan(2);
    await expect(page.locator(`${MEASURE_NOTES}"0"] .note`)).toHaveCount(4);
  });

  test('the ghost preview rides the drag — VISIBLE mid-gesture, gone after the drop', async ({
    page,
  }) => {
    // GIVEN m1's first note and its empty half (the arrival test's
    // geometry — the drop target is m1's empty slot 8, a VALID
    // target so the planner answers with ghosts):
    await openEditor(page);
    const leader = await glyphBox(page, 'm1n0');
    const neighbour = await glyphBox(page, 'm1n1');
    const band = await hitBox(page, 1);
    const slotWidth = (centerX(neighbour) - centerX(leader)) / 4;
    const targetX = centerX(leader) + 8 * slotWidth;

    // WHEN the drag sweeps past the threshold toward the empty cell
    // (the gesture DECOMPOSED — the pointer stays DOWN for the
    // mid-gesture check, the marquee mid-gesture precedent),
    await page.mouse.move(centerX(leader), rowY(band, 0));
    await page.mouse.down();
    await page.mouse.move(targetX, band.y + band.height / 2, { steps: 8 });

    // THEN the ghost preview is VISIBLE WHILE the pointer still
    // moves (the only prior pin was absence-after-drop — the
    // feedback's LIVENESS is now pinned directly: the highlight
    // rides the hovered target cells during the drag, not just
    // after it),
    await expect(page.locator(GHOST).first()).toBeVisible();

    await page.mouse.up();

    // AND the ghost is GONE with the drop (the note arrives; the
    // preview's job is done — the arrival test pins the landing).
    await expect(page.locator(GHOST)).toHaveCount(0);
  });
});

test.describe('keyboard navigation (P5.6)', () => {
  test('Left/Right step the cursor by the ruler tick — visible on EMPTY cells, landing on the note grid', async ({
    page,
  }) => {
    // GIVEN the cursor on m0n0's cell (the click synced it):
    await openEditor(page);
    await page.locator(`${CANVAS_NOTE}"m0n0"]`).click();
    const cursor = page.locator(CURSOR);
    await expect(cursor).toBeVisible();
    const start = await cursor.boundingBox();
    if (start === null) {
      throw new Error('the cursor marker produced no bounding box');
    }

    // WHEN ArrowRight steps ONE tick (slot 1 — an EMPTY cell),
    await page.keyboard.press('ArrowRight');

    // THEN the cursor marker is STILL visible (it may sit on bare
    // staff) and moved exactly one slot right — less than the
    // distance to the next note's onset (4 slots);
    const stepped = await cursor.boundingBox();
    if (stepped === null) {
      throw new Error('the cursor marker vanished mid-walk');
    }
    expect(stepped.x).toBeGreaterThan(start.x);
    const nextNote = await glyphBox(page, 'm0n1');
    expect(stepped.x - start.x).toBeLessThan(
      centerX(nextNote) - centerX(start),
    );

    // AND the single-note selection FOLLOWED the cursor off the note
    // (owner item 3 — stepping onto empty staff CLEARS it; nothing
    // strands on a passed note).
    await expect(page.locator(`${CANVAS_NOTE}"m0n0"]`)).not.toHaveAttribute(
      'data-selected',
      'true',
    );

    // AND three more steps (the cursor sits at slot 1 after the
    // first) land the marker on the NEXT note's onset column (the
    // ruler's logical tick IS the note grid's column — slot 4).
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    const fourSteps = await cursor.boundingBox();
    if (fourSteps === null) {
      throw new Error('the cursor marker vanished mid-walk');
    }
    expect(Math.abs(centerX(fourSteps) - centerX(nextNote))).toBeLessThan(8);
  });

  test('Up/Down switch string at the same tick — landing on a note selects it', async ({
    page,
  }) => {
    // GIVEN the cursor on m0n0 (string 5 — the TOP row, slot 0):
    await openEditor(page);
    await page.locator(`${CANVAS_NOTE}"m0n0"]`).click();
    const cursor = page.locator(CURSOR);
    const start = await cursor.boundingBox();
    if (start === null) {
      throw new Error('the cursor marker produced no bounding box');
    }

    // WHEN ArrowDown switches to string 4 at the SAME tick (an empty
    // cell there — m0n1 sits at onset 4, not 0),
    await page.keyboard.press('ArrowDown');
    const switched = await cursor.boundingBox();
    if (switched === null) {
      throw new Error('the cursor marker vanished mid-switch');
    }

    // THEN the column HOLDS and the row moved (one string row = the
    // staff band's fifth); the single-note selection CLEARED (owner
    // item 3 — the bare landing steps off the note; the follow rule).
    expect(Math.abs(centerX(switched) - centerX(start))).toBeLessThan(2);
    const band = await hitBox(page, 0);
    expect(switched.y - start.y).toBeCloseTo(band.height / 5, 0);
    await expect(page.locator(`${CANVAS_NOTE}"m0n0"]`)).not.toHaveAttribute(
      'data-selected',
      'true',
    );

    // AND landing on a note SELECTS it: a stack in m1 (string 5 +
    // string 3 at onset 0 — the member stacked via the measure
    // menu's flyout, owner item 1) — two ArrowDowns from the leader
    // walk string 5 → 4 (bare — the selection clears) → 3 (the
    // member — selected).
    const leader = await glyphBox(page, 'm1n0');
    const m1Band = await hitBox(page, 1);
    await page.mouse.click(centerX(leader), rowY(m1Band, 2), {
      button: 'right',
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-fret"]').click();
    await menu.locator('[data-action="set-fret-5"]').click();
    await page.mouse.click(centerX(leader), rowY(m1Band, 0)); // the leader
    await page.keyboard.press('ArrowDown'); // string 4 at onset 0: bare
    await page.keyboard.press('ArrowDown'); // string 3 at onset 0: the member
    await expect(page.locator(`${CANVAS_NOTE}"m1n1"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
  });

  test('ctrl+Right jumps to the next note onset — across measures', async ({
    page,
  }) => {
    // GIVEN the cursor on m0n0:
    await openEditor(page);
    await page.locator(`${CANVAS_NOTE}"m0n0"]`).click();

    // WHEN ctrl+Right runs, the jump lands on the NEXT note onset
    // (m0n1 at slot 4 — not a bare tick step);
    await page.keyboard.press('Control+ArrowRight');
    await expect(page.locator(`${CANVAS_NOTE}"m0n1"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );

    // AND it keeps hopping onsets (m0n2, m0n3),
    await page.keyboard.press('Control+ArrowRight');
    await expect(page.locator(`${CANVAS_NOTE}"m0n2"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await page.keyboard.press('Control+ArrowRight');
    await expect(page.locator(`${CANVAS_NOTE}"m0n3"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );

    // AND it crosses the bar line (m1n0 — the next measure's first
    // onset); ctrl+Left hops back.
    await page.keyboard.press('Control+ArrowRight');
    await expect(page.locator(`${CANVAS_NOTE}"m1n0"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await page.keyboard.press('Control+ArrowLeft');
    await expect(page.locator(`${CANVAS_NOTE}"m0n3"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
  });

  test('arrow-walk onto a REST selects it like any note; Delete removes it — ONE undo (owner request)', async ({
    page,
  }) => {
    // GIVEN the seed song's m1 (two quarters at onsets 0 and 4) takes
    // a rest at cell 8 (the measure menu's Insert rest row — the free
    // cell fills [8, 16) as ONE half rest at m1n2). The click rides
    // region 8's CENTRE (box fraction (8 + 0.5)/16 = 0.53125 → v =
    // 8.5): the region-floor mapping is dust-proof at the centre, a
    // full half slot from BOTH region boundaries. RE-DERIVED under
    // the region origin: the old fraction 9/16 (0.5625) was the
    // tick-grid column's centre = the BOUNDARY between drawn regions
    // 8 and 9 — float dust decides slot 8 vs 9 there (the debug
    // trail's predecessor caught the same class: the rest landed at
    // 7 and the walk missed it).
    await openEditor(page);
    const m1Hit = await hitBox(page, 1);
    await page.mouse.click(
      m1Hit.x + m1Hit.width * 0.53125,
      m1Hit.y + m1Hit.height * 0.5,
      {
        button: 'right',
      },
    );
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-rest"]').click();

    // THEN the rest exists at m1n2 AND rides the selection chrome
    // (insertRestAt's placement semantics: the inserted element
    // becomes THE selection — the renderer's data-selected highlight):
    await expect(page.locator(`${CANVAS_NOTE}"m1n2"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );

    // AND a plain click on m1n1 (onset 4, string 4) moves the
    // selection off the rest (the click is targeting — the cursor
    // lands on the note's cell):
    await page.locator(`${CANVAS_NOTE}"m1n1"]`).click();
    await expect(page.locator(`${CANVAS_NOTE}"m1n1"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );

    // WHEN four ArrowRights walk the cursor from slot 4 to the
    // rest's onset column (slots 5-7 are the middle of m1n1's span —
    // bare cells, the selection clears; slot 8 is the rest's onset
    // column, where its glyph sits),
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');

    // THEN the REST is selected like any note (the walk's landing
    // addresses it — owner request: "make sure you can select a rest
    // like any other note with the keyboard"; the note it walked off
    // is NO LONGER selected — the selection followed the cursor):
    await expect(page.locator(`${CANVAS_NOTE}"m1n2"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await expect(page.locator(`${CANVAS_NOTE}"m1n1"]`)).not.toHaveAttribute(
      'data-selected',
      'true',
    );

    // AND the cursor marker sits on the rest's onset column (the
    // chrome rides the walk like any landing). The comparison is
    // LEFT-EDGE to LEFT-EDGE: the rest glyph's box spans its whole
    // width (a half rest rides 8 slots — its box CENTER sits 4 slots
    // past the column), and the glyph carries a small optical
    // overhang left of the column, so the marker (centered on the
    // column's left edge) and the glyph box share their left edge
    // within the overhang's reach.
    const cursorBox = await page.locator(CURSOR).boundingBox();
    if (cursorBox === null) {
      throw new Error('the cursor marker vanished mid-walk');
    }
    const restBox = await glyphBox(page, 'm1n2');
    expect(Math.abs(cursorBox.x - restBox.x)).toBeLessThan(16);

    // AND Delete removes the rest via the keyboard (the delete
    // needs no rest guard — the OWNER RULE absorbs the freed cells
    // by timing),
    await page.keyboard.press('Delete');
    await expect(page.locator(`${MEASURE_NOTES}"1"] .rest`)).toHaveCount(0);

    // AND ONE undo restores it (the rest back at m1n2 — one entry,
    // however the delete re-timed the neighbours; UR-3: undo does
    // NOT roll the selection back — the post-delete fallback
    // selection (m1n1, the survivor before the rest) stands).
    await page.keyboard.press('Control+z');
    await expect(page.locator(`${MEASURE_NOTES}"1"] .rest`)).toHaveCount(1);
    await expect(page.locator(`${CANVAS_NOTE}"m1n1"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
  });

  test("banjo Up/Down walks the DISPLAY lines one at a time — the owner's drone case (FR-8.2.2)", async ({
    page,
  }) => {
    // GIVEN a banjo track (added via the UI — it becomes the selected
    // track and the canvas renders its 5 lines: the 4 course lines +
    // the bottom drone):
    await openEditor(page);
    await page.locator('[data-testid="add-track-button"]').click();
    const dialog = page.locator('[data-testid="add-track-dialog"]');
    await dialog
      .locator('[data-testid="add-track-instrument"]')
      .selectOption('banjo');
    await dialog.locator('[data-testid="add-track-confirm"]').click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page
        .locator('.canvas-zone g.system')
        .first()
        .locator('[data-string-line]'),
    ).toHaveCount(5);

    // The owner names strings BY DISPLAY LINE: his "4th string" is the
    // 4th tab line from the top (internal 0, D3) and his "5th string"
    // is the bottom drone line (internal 4, g4). The staff band splits
    // into 5 rows (4 gaps) — row N sits at height * N / 4.
    const band = await hitBox(page, 0);
    if (band === null) {
      throw new Error('the banjo measure produced no hit box');
    }
    const rowSpacing = band.height / 4; // 5 lines → 4 gaps

    // WHEN the cursor is placed on the 4th display line (an empty cell
    // there — the click TARGETS it: the cursor lands on the cell, no
    // note is created — owner item 1):
    await page.mouse.click(band.x + band.width / 2, band.y + rowSpacing * 3);
    const cursor = page.locator(CURSOR);
    await expect(cursor).toBeVisible();
    const fourthLine = await cursor.boundingBox();
    if (fourthLine === null) {
      throw new Error('the cursor marker produced no bounding box');
    }

    // AND ArrowDown is pressed — the owner's "pressing 'down' does
    // nothing" case —
    await page.keyboard.press('ArrowDown');

    // THEN the cursor lands ON the drone line (the 5th line, BELOW the
    // 4th): the column HOLDS and the row moves down exactly one line.
    const droneLine = await cursor.boundingBox();
    if (droneLine === null) {
      throw new Error('the cursor marker vanished mid-walk');
    }
    expect(Math.abs(centerX(droneLine) - centerX(fourthLine))).toBeLessThan(2);
    expect(droneLine.y - fourthLine.y).toBeCloseTo(rowSpacing, 0);

    // AND ArrowUp from the drone line returns to the line above (the
    // 4th line — the walk is symmetric, one visual line at a time).
    await page.keyboard.press('ArrowUp');
    const backToFourth = await cursor.boundingBox();
    if (backToFourth === null) {
      throw new Error('the cursor marker vanished mid-walk');
    }
    expect(Math.abs(backToFourth.y - fourthLine.y)).toBeLessThan(2);
  });
});
