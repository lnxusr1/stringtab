/**
 * P1.6 context-menu builders — unit tests (FR-3.2.1 menu contents,
 * FR-12.8.2 scope labels / shortcuts / conditions).
 *
 * OWNER REWORK lane (specs/05 FR-12.8.2 amendment): family submenus,
 * the 1-level cap, the symmetric measure block, the single Paste row
 * and the insert-note-at-cursor retirement. The re-derived pins hold
 * the NEW architecture; the owner rulings live verbatim in the pin
 * comments where they drove a decision.
 */

import { describe, expect, it } from 'vitest';
import { REST_FRET } from '../../core/model/notes';
import type { Note } from '../../core/model/types';
import type { RestInsertRefusal } from '../state/editorStore';
import {
  buildMeasureMenuItems,
  buildNoteMenuItems,
  repeatCountForAction,
  techniqueEffectForAction,
  type ContextMenuAction,
  type ContextMenuItem,
  type MeasureMenuInput,
  type NoteMenuInput,
} from './menuItems';

const QUARTER = { base: 'quarter', dots: 0, triplet: false } as const;

function noteInput(overrides: Partial<NoteMenuInput> = {}): NoteMenuInput {
  return {
    selection: { measureIndex: 0, noteIndex: 0 },
    selectedNote: { string: 0, fret: 0, duration: QUARTER },
    selectedCount: 1,
    hasClipboard: true,
    measureCount: 4,
    measureIndex: 0,
    canPasteIntoSelection: true,
    canSetDurationTo: () => true,
    tieForwardAvailable: false,
    // The shared measure block's inputs (owner rework — symmetry):
    hasChordAtPosition: false,
    hasTimeSignatureChangeAtMeasure: false,
    hasKeySignatureChangeAtMeasure: false,
    repeatMarker: null,
    textSectionIndexAtMeasure: null,
    ...overrides,
  };
}

function measureInput(
  overrides: Partial<MeasureMenuInput> = {},
): MeasureMenuInput {
  return {
    measureIndex: 1,
    measureCount: 4,
    hasClipboard: true,
    canPasteIntoMeasure: true,
    chordPosition: 0,
    hasChordAtPosition: false,
    hasTimeSignatureChangeAtMeasure: false,
    hasKeySignatureChangeAtMeasure: false,
    restInsertBlocked: null,
    repeatMarker: null,
    textSectionIndexAtMeasure: null,
    ...overrides,
  };
}

/** Every item in the tree (submenus included), depth-first — the
 *  family rows moved their rows one level deep, so the tree-walking
 *  pins (retirement, 1-level cap, paste-single) read the WHOLE tree. */
function walkItems(items: readonly ContextMenuItem[]): ContextMenuItem[] {
  return items.flatMap((item) => [
    item,
    ...(item.submenu !== undefined ? walkItems(item.submenu) : []),
  ]);
}

function itemsByAction(
  items: readonly ContextMenuItem[],
): Map<string, ContextMenuItem> {
  return new Map(
    walkItems(items)
      .filter((item) => item.action !== undefined)
      .map((item) => [item.action as string, item]),
  );
}

/** The submenu of the row carrying `label` (the family traversal —
 *  the families' rows live one level deep now). */
function submenuOf(
  items: readonly ContextMenuItem[],
  label: string,
): readonly ContextMenuItem[] {
  const row = items.find((item) => item.label === label);
  return row?.submenu ?? [];
}

/** The shared measure block's label sequence (separators read as
 *  undefined): from the 'Repeat ▸' row to the menu's end — the block
 *  is the menus' identical tail (owner rework — ONE builder). */
function measureBlockLabels(
  items: readonly ContextMenuItem[],
): (string | undefined)[] {
  const start = items.findIndex((item) => item.label === 'Repeat ▸');
  expect(start, 'the shared measure block starts at Repeat ▸').toBeGreaterThan(
    -1,
  );
  return items.slice(start).map((item) => item.label);
}

/** The items that carry a submenu, depth-first (the 1-level pin's
 *  parents). */
function submenuBearingItems(
  items: readonly ContextMenuItem[],
): ContextMenuItem[] {
  return items.flatMap((item) => [
    ...(item.submenu !== undefined ? [item] : []),
    ...submenuBearingItems(item.submenu ?? []),
  ]);
}

describe('buildNoteMenuItems', () => {
  it('carries the Note scope header and scope-labeled rows', () => {
    const items = buildNoteMenuItems(noteInput());
    expect(items[0]).toMatchObject({
      kind: 'header',
      scope: 'note',
      label: 'Note',
    });
    const byAction = itemsByAction(items);
    expect(byAction.get('cut')?.scope).toBe('note');
    expect(byAction.get('delete-note')?.label).toBe('Delete note');
  });

  it('the delete-note row carries the shortcut (FR-12.8.2)', () => {
    const items = buildNoteMenuItems(noteInput());
    expect(itemsByAction(items).get('delete-note')?.shortcut).toBe('Del');
    expect(itemsByAction(items).get('cut')?.shortcut).toBe('Ctrl+X');
    expect(itemsByAction(items).get('copy')?.shortcut).toBe('Ctrl+C');
    // ONE "Paste" row in both menus — the shared block carries the
    // shortcut now (owner rework).
    expect(itemsByAction(items).get('paste')?.shortcut).toBe('Ctrl+V');
    // Review round 2a6b50e nit 1: the MEASURE-target row carries NO
    // badge — Ctrl+V pastes into the selection, not the measure end.
    expect(
      itemsByAction(buildMeasureMenuItems(measureInput())).get('paste')
        ?.shortcut,
    ).toBeUndefined();
  });

  it('names the fret flyout BY SCOPE (owner rework): the note scope is "Set fret ▸"', () => {
    const items = buildNoteMenuItems(noteInput());
    const row = itemsByAction(items).get('insert-fret');
    // The action id is stable across the rename (the canvas dispatch
    // rides it); the LABEL is scope-named.
    expect(row?.label).toBe('Set fret ▸');
    // The flyout: a grid of boxes, five numbers per row (0 = open
    // string … 24 — the v3 type-byte cap, owner report), owner
    // review: clickable numbers, no keyboard.
    expect(row?.gridColumns).toBe(5);
    expect(row?.submenu?.length).toBe(25); // 0..24 — the v3 type-byte cap
    expect(row?.submenu?.[0].label).toBe('0');
    expect(row?.submenu?.[24].label).toBe('24');
    expect(row?.submenu?.[7].action).toBe('set-fret-7');
    // The old disabled "Properties… arrive in P3" placeholder is
    // gone — nothing behind it, and P3 shipped without it.
    expect(itemsByAction(items).has('properties')).toBe(false);
  });

  it('the note menu carries the shared measure block families (owner rework — symmetry)', () => {
    const items = buildNoteMenuItems(noteInput());
    const families = items
      .filter((item) => item.kind === 'item')
      .map((item) => item.label);
    expect(families).toContain('Repeat ▸');
    expect(families).toContain('Text ▸');
    expect(families).toContain('Chord ▸');
    expect(families).toContain('Measure ▸');
    expect(families).toContain('Signature ▸');
    // The Measure ▸ family carries the insert/delete rows the old
    // foot group spread at the root (the owner's cleanup report
    // counted them twice).
    const measureFamily = submenuOf(items, 'Measure ▸');
    expect(measureFamily.map((item) => item.label)).toEqual([
      'Insert measure before',
      'Insert measure after',
      'Delete measure',
    ]);
    expect(itemsByAction(items).get('insert-measure-before')?.scope).toBe(
      'measure',
    );
  });

  it('delete measure disables on a single-measure track (Measure ▸ family)', () => {
    const byAction = itemsByAction(
      buildNoteMenuItems(noteInput({ measureCount: 1 })),
    );
    expect(byAction.get('delete-measure')?.disabled).toBe(true);
    expect(byAction.get('delete-measure')?.disabledTitle).toContain(
      'at least one measure',
    );
  });

  it('technique is a live submenu row (P3.2, FR-4.x)', () => {
    const items = buildNoteMenuItems(noteInput());
    const technique = items.find((item) => item.action === 'technique');
    expect(technique?.disabled ?? false).toBe(false);
    expect(technique?.label).toBe('Technique ▸');
    expect(technique?.submenu).toBeDefined();
  });

  it('the technique submenu is FLATTENED (1-level cap — owner ruling)', () => {
    const technique = buildNoteMenuItems(noteInput()).find(
      (item) => item.action === 'technique',
    );
    const labels = (technique?.submenu ?? []).map((item) => item.label);
    // The old Bend ▸ / Release ▸ sub-submenus are gone: their rows
    // sit HERE, family-prefixed, separator-grouped (bend magnitudes,
    // release magnitudes, simple technique rows, remove).
    expect(labels).toEqual([
      'Bend 1/4',
      'Bend 1/2',
      'Bend 3/4',
      'Bend 1',
      'Bend (unspecified magnitude)',
      undefined, // separator
      'Release 1/4',
      'Release 1/2',
      'Release 3/4',
      'Release 1',
      'Release (unspecified magnitude)',
      undefined, // separator
      'Slide',
      'Hammer-on',
      'Pull-off',
      'Tremolo bar',
      'Vibrato',
      'Natural harmonic',
      'Artificial harmonic',
      'Palm mute',
      // P5.9 (06 §P5.9) additions:
      'Ghost note',
      'Dead note',
      'Let ring',
      'Slap',
      'Tap',
      'Tremolo',
      'Staccato',
      undefined, // separator
      'Remove technique',
    ]);
  });

  it('the flattened magnitudes carry the §11 vocabulary actions', () => {
    const technique = buildNoteMenuItems(noteInput()).find(
      (item) => item.action === 'technique',
    );
    const actions = (technique?.submenu ?? [])
      .map((item) => item.action)
      .filter((action): action is ContextMenuAction => action !== undefined);
    expect(actions.slice(0, 5)).toEqual([
      'technique-bend-0.25',
      'technique-bend-0.5',
      'technique-bend-0.75',
      'technique-bend-1',
      'technique-bend-none',
    ]);
    expect(actions.slice(5, 10)).toEqual([
      'technique-release-0.25',
      'technique-release-0.5',
      'technique-release-0.75',
      'technique-release-1',
      'technique-release-none',
    ]);
  });

  it('technique rows check the note\u2019s current effect', () => {
    const bentNote: Note = {
      string: 0,
      fret: 0,
      duration: QUARTER,
      effect: { type: 'bend', value: 0.5 },
    };
    const technique = buildNoteMenuItems(
      noteInput({ selectedNote: bentNote }),
    ).find((item) => item.action === 'technique');
    const rows = itemsByAction(technique?.submenu ?? []);
    // The checked state survived the flattening (the design's
    // "checked states preserved").
    expect(rows.get('technique-bend-0.5')?.checked).toBe(true);
    expect(rows.get('technique-bend-0.25')?.checked ?? false).toBe(false);
    expect(rows.get('technique-bend-none')?.checked ?? false).toBe(false);
    expect(rows.get('technique-remove')?.disabled ?? false).toBe(false);
  });

  it('remove technique is disabled (with a condition) on a plain note', () => {
    const technique = buildNoteMenuItems(noteInput()).find(
      (item) => item.action === 'technique',
    );
    const remove = (technique?.submenu ?? []).find(
      (item) => item.action === 'technique-remove',
    );
    expect(remove?.disabled).toBe(true);
    expect(remove?.disabledTitle).toContain('no technique');
  });

  it('every technique row is condition-disabled on a rest (P3.2 review)', () => {
    // GIVEN the menu built on a rest (a rest technique would render
    // nothing and the serializer would drop it silently):
    const restInput = noteInput({
      selectedNote: { string: 0, fret: REST_FRET, duration: QUARTER },
    });

    // WHEN the menu is built,
    // THEN the Technique row itself is disabled with the reason:
    const technique = buildNoteMenuItems(restInput).find(
      (item) => item.action === 'technique',
    );
    expect(technique?.disabled).toBe(true);
    expect(technique?.disabledTitle).toBe('Rests cannot carry techniques');

    // AND EVERY row carries the same condition — the submenu is
    // FLAT now (1-level cap), so the flattened magnitudes carry the
    // guard directly (the old nested-parent defense-in-depth pin
    // re-derives to the flat tree):
    const rows = (technique?.submenu ?? []).filter(
      (item) => item.kind === 'item',
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.disabled, row.label).toBe(true);
      expect(row.disabledTitle, row.label).toBe(
        'Rests cannot carry techniques',
      );
    }
  });

  it('the note menu fret row states the rest condition (digit-refusal ticket — gate/action agreement)', () => {
    // GIVEN the menu built on a rest (setSelectedNoteFret REFUSES a
    // rest target — the digit does nothing, no undo entry; the
    // digit-entry ticket's closure):
    const restInput = noteInput({
      selectedNote: { string: 0, fret: REST_FRET, duration: QUARTER },
    });

    // WHEN the menu is built,
    // THEN the "Set fret ▸" row disables with the condition (the
    // FR-12.8.2 truth-keeping pattern: the gate states the condition
    // the action refuses on — a dead row over a rest is the shrug
    // this pattern exists to cure; the keys stay silent by nature,
    // the menu row remains the communicated surface):
    const insertFret = itemsByAction(buildNoteMenuItems(restInput)).get(
      'insert-fret',
    );
    expect(insertFret?.disabled).toBe(true);
    expect(insertFret?.disabledTitle).toBe('Rests cannot take fret numbers');

    // AND the flyout grid itself is untouched (the parent row states
    // the condition — the submenu rows stay the same vocabulary):
    expect(insertFret?.submenu?.length).toBe(25); // 0..24 — v3 cap
    // Owner report (fret 28 export trap): the flyout must NOT offer
    // numbers the v3 note type byte cannot represent:
    for (const beyond of [25, 26, 27, 28]) {
      expect(
        insertFret?.submenu?.some((item) => item.label === String(beyond)),
      ).toBe(false);
    }
  });

  it('a fretted note keeps the technique rows enabled (rest-guard control)', () => {
    // GIVEN a fretted selection (fret 5 — owner rule: fret 0 cannot
    // bend, so the open-string control lives in its own test),
    // THEN the entry + its apply rows stay enabled (the guard is
    // rest-only; the remove row's own "no technique" condition is
    // covered by its dedicated test above):
    const technique = buildNoteMenuItems(
      noteInput({
        selectedNote: {
          string: 0,
          fret: 5,
          duration: { base: 'quarter', dots: 0, triplet: false },
        },
      }),
    ).find((item) => item.action === 'technique');
    expect(technique?.disabled ?? false).toBe(false);
    const rows = (technique?.submenu ?? []).filter(
      (item) => item.kind === 'item' && item.action !== 'technique-remove',
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.disabled ?? false, row.label).toBe(false);
      expect(row.disabledTitle, row.label).toBeUndefined();
    }
  });

  it('the action resolver maps technique rows to effects (null = remove)', () => {
    expect(techniqueEffectForAction('technique-bend-0.25')).toEqual({
      type: 'bend',
      value: 0.25,
    });
    expect(techniqueEffectForAction('technique-bend-none')).toEqual({
      type: 'bend',
    });
    expect(techniqueEffectForAction('technique-release-1')).toEqual({
      type: 'bend-release',
      value: 1,
    });
    expect(techniqueEffectForAction('technique-slide')).toEqual({
      type: 'slide',
    });
    expect(techniqueEffectForAction('technique-remove')).toBeNull();
    // P5.9 vocabulary rows resolve like the FR-4.x ones.
    expect(techniqueEffectForAction('technique-ghost-note')).toEqual({
      type: 'ghost-note',
    });
    expect(techniqueEffectForAction('technique-dead-note')).toEqual({
      type: 'dead-note',
    });
    expect(techniqueEffectForAction('technique-let-ring')).toEqual({
      type: 'let-ring',
    });
    expect(techniqueEffectForAction('technique-slap')).toEqual({
      type: 'slap',
    });
    expect(techniqueEffectForAction('technique-tap')).toEqual({
      type: 'tap',
    });
    expect(techniqueEffectForAction('technique-tremolo')).toEqual({
      type: 'tremolo',
    });
    expect(techniqueEffectForAction('technique-staccato')).toEqual({
      type: 'staccato',
    });
    // Non-technique actions and submenu parents resolve to undefined.
    expect(techniqueEffectForAction('cut')).toBeUndefined();
    expect(techniqueEffectForAction('technique')).toBeUndefined();
    // P5.9 tie + rest rows are NOT effect actions.
    expect(techniqueEffectForAction('tie-insert')).toBeUndefined();
    expect(techniqueEffectForAction('tie-remove')).toBeUndefined();
    expect(techniqueEffectForAction('insert-rest')).toBeUndefined();
  });

  it('paste is disabled without clipboard or without room (note scope)', () => {
    const noClipboard = itemsByAction(
      buildNoteMenuItems(noteInput({ hasClipboard: false })),
    );
    expect(noClipboard.get('paste')?.disabled).toBe(true);
    expect(noClipboard.get('paste')?.disabledTitle).toContain('clipboard');

    const noRoom = itemsByAction(
      buildNoteMenuItems(noteInput({ canPasteIntoSelection: false })),
    );
    expect(noRoom.get('paste')?.disabled).toBe(true);
    // The disabledTitle STATES THE TARGET (owner rework: selection vs
    // measure) — the note scope names the selected note.
    expect(noRoom.get('paste')?.disabledTitle).toContain('measure');
    expect(noRoom.get('paste')?.disabledTitle).toContain('selected note');
  });

  it('duration submenu lists whole…16th with dot/triplet toggles', () => {
    const durationItem = buildNoteMenuItems(noteInput()).find(
      (item) => item.label === 'Duration ▸',
    );
    expect(durationItem?.submenu).toBeDefined();
    const submenuActions = (durationItem?.submenu ?? [])
      .map((item) => item.action)
      .filter((action): action is ContextMenuAction => action !== undefined);
    expect(submenuActions).toEqual([
      'duration-whole',
      'duration-half',
      'duration-quarter',
      'duration-eighth',
      'duration-sixteenth',
      'duration-dot',
      'duration-triplet',
    ]);
  });

  it('duration rows reflect the current note (checked) and overflow conditions', () => {
    const tripletNote: Note = {
      string: 0,
      fret: 0,
      duration: { base: 'eighth', dots: 0, triplet: true },
    };
    const items = buildNoteMenuItems(
      noteInput({
        selectedNote: tripletNote,
        canSetDurationTo: (duration) => duration.base !== 'whole',
      }),
    );
    const submenu =
      items.find((item) => item.label === 'Duration ▸')?.submenu ?? [];
    const byAction = itemsByAction(submenu);
    expect(byAction.get('duration-eighth')?.checked).toBe(true);
    expect(byAction.get('duration-triplet')?.checked).toBe(true);
    // Whole would overflow → disabled with a condition title.
    expect(byAction.get('duration-whole')?.disabled).toBe(true);
    expect(byAction.get('duration-whole')?.disabledTitle).toContain('overflow');
  });
});

describe('group menu (selection-gesture lane — owner ruling)', () => {
  // Owner report (verbatim): "right-clicking any of the selected
  // notes should give a context menu for the note group (thinking
  // specifically things like copy/cut)." Label-posture ruling:
  // "(b) is fine either way" — the agent chose header count +
  // per-row counts.

  it('N=1 keeps the plain labels (header + rows)', () => {
    // GIVEN a single-note selection:
    const items = buildNoteMenuItems(noteInput());

    // THEN the header is the plain 'Note' and the clipboard/delete
    // rows carry NO counts (today's labels, unchanged):
    expect(items[0]).toMatchObject({ kind: 'header', label: 'Note' });
    const byAction = itemsByAction(items);
    expect(byAction.get('cut')?.label).toBe('Cut note');
    expect(byAction.get('copy')?.label).toBe('Copy note');
    expect(byAction.get('delete-note')?.label).toBe('Delete note');
  });

  it('N>1 speaks in counts — header size + pluralized rows', () => {
    // GIVEN a 3-note selection:
    const items = buildNoteMenuItems(noteInput({ selectedCount: 3 }));

    // THEN the header carries the size:
    expect(items[0]).toMatchObject({
      kind: 'header',
      label: 'Note — 3 selected',
    });
    // AND the clipboard/delete rows pluralize WITH the count:
    const byAction = itemsByAction(items);
    expect(byAction.get('cut')?.label).toBe('Cut 3 notes');
    expect(byAction.get('copy')?.label).toBe('Copy 3 notes');
    expect(byAction.get('delete-note')?.label).toBe('Delete 3 notes');
    // AND the rows keep their shortcuts + enablement — cut/copy/
    // delete are group-aware at the STORE (copySelection takes EVERY
    // selected note; deleteSelectedNote removes the whole set in ONE
    // undoable command), so the rows stay live:
    expect(byAction.get('cut')?.shortcut).toBe('Ctrl+X');
    expect(byAction.get('copy')?.shortcut).toBe('Ctrl+C');
    expect(byAction.get('delete-note')?.shortcut).toBe('Del');
    expect(byAction.get('cut')?.disabled).toBe(false);
    expect(byAction.get('copy')?.disabled).toBe(false);
    expect(byAction.get('delete-note')?.disabled).toBe(false);
  });

  it('the primary-only rows GATE over a group (review round 2a23cb6)', () => {
    // GIVEN a 3-note selection:
    const items = buildNoteMenuItems(noteInput({ selectedCount: 3 }));
    const byAction = itemsByAction(items);

    // THEN set-fret AND both tie rows are DISABLED with the stated
    // condition — the store actions are primary-only, so the row
    // gates instead of editing just the head (the technique
    // verdict applied consistently; review round finding):
    const fretRow = items.find((item) => item.action === 'insert-fret');
    expect(fretRow?.disabled).toBe(true);
    expect(fretRow?.disabledTitle).toBe(
      'Fret changes apply to one note at a time — select a single note',
    );
    expect(byAction.get('tie-insert')?.disabled).toBe(true);
    expect(byAction.get('tie-insert')?.disabledTitle).toBe(
      'Ties apply to one note at a time — select a single note',
    );
    expect(byAction.get('tie-remove')?.disabled).toBe(true);
    expect(byAction.get('tie-remove')?.disabledTitle).toBe(
      'Ties apply to one note at a time — select a single note',
    );

    // AND at N=1 the same rows stay live (the gate is the group,
    // not the row):
    const single = itemsByAction(buildNoteMenuItems(noteInput()));
    expect(
      buildNoteMenuItems(noteInput()).find(
        (item) => item.action === 'insert-fret',
      )?.disabled,
    ).toBe(false);
    expect(single.get('tie-remove')?.disabledTitle).not.toBe(
      'Ties apply to one note at a time — select a single note',
    );
  });

  it('the Paste row is UNCHANGED for the group', () => {
    // GIVEN a 3-note selection:
    const items = buildNoteMenuItems(noteInput({ selectedCount: 3 }));

    // THEN Paste keeps its label + badge + enablement (the owner
    // ruled the paste row: "one simple 'Paste' is good enough"):
    const paste = itemsByAction(items).get('paste');
    expect(paste?.label).toBe('Paste');
    expect(paste?.shortcut).toBe('Ctrl+V');
    expect(paste?.disabled).toBe(false);
  });

  it('the shared measure block is IDENTICAL for the group', () => {
    // GIVEN the same input at N=1 and N=3:
    const single = measureBlockLabels(buildNoteMenuItems(noteInput()));
    const group = measureBlockLabels(
      buildNoteMenuItems(noteInput({ selectedCount: 3 })),
    );

    // THEN the measure block reads IDENTICAL — the counts ride ONLY
    // the header + the note-scope rows:
    expect(group).toEqual(single);
  });

  it('Technique ▸ GATES with the condition title over a group (the store action is primary-only — the recorded verdict)', () => {
    // GIVEN a 3-note selection:
    const items = buildNoteMenuItems(noteInput({ selectedCount: 3 }));

    // THEN the technique row is disabled AND states the condition
    // (FR-12.8.2: the gated row speaks). The verdict: the store's
    // setSelectedNoteTechnique acts on the PRIMARY selection only,
    // and per-member eligibility varies inside a group (rests refuse
    // effects, open strings refuse bends) — the honest gate won over
    // making the action group-aware (recorded decision).
    const technique = items.find((item) => item.action === 'technique');
    expect(technique?.disabled).toBe(true);
    expect(technique?.disabledTitle).toBe(
      'Techniques apply to one note at a time — select a single note',
    );
  });

  it('Technique ▸ stays live over a single selection (the gate is group-only)', () => {
    // GIVEN a single-note selection:
    const items = buildNoteMenuItems(noteInput());

    // THEN the row carries NO group gate (the rest/no-selection
    // gates are unchanged):
    const technique = items.find((item) => item.action === 'technique');
    expect(technique?.disabled ?? false).toBe(false);
  });
});

describe('buildMeasureMenuItems', () => {
  it('carries the Measure scope header + the cell-scope preamble', () => {
    const items = buildMeasureMenuItems(measureInput());
    expect(items[0]).toMatchObject({
      kind: 'header',
      scope: 'measure',
      label: 'Measure',
    });
    // The cell-scope flyout — NAMED BY SCOPE after the rework (owner
    // rework): "Insert note ▸" PLACES at the clicked cell.
    const row = itemsByAction(items).get('insert-fret');
    expect(row?.label).toBe('Insert note ▸');
    expect(row?.scope).toBe('measure');
    expect(row?.gridColumns).toBe(5);
    expect(row?.submenu?.length).toBe(25); // 0..24 — the v3 type-byte cap
    // The cell-scope insert rows: the flyout + Insert rest.
    expect(itemsByAction(items).get('insert-rest')?.label).toBe('Insert rest');
    // The Measure ▸ family carries the insert/delete rows.
    expect(submenuOf(items, 'Measure ▸').length).toBe(3);
  });

  // P5.9 (06 §P5.9) + OWNER REPORT fix: the explicit rest rides the
  // cell menu. The row enables whenever the operation is possible —
  // a free cell OR a truncatable covered cell — and states the
  // refusal per planner condition otherwise (FR-12.8.2).
  it('carries the insert-rest row: enabled on free AND covered cells, refusal titles otherwise', () => {
    const bare = itemsByAction(buildMeasureMenuItems(measureInput())).get(
      'insert-rest',
    );
    expect(bare).toBeDefined();
    expect(bare?.label).toBe('Insert rest');
    expect(bare?.scope).toBe('measure');
    expect(bare?.disabled ?? false).toBe(false);

    // OWNER REPORT fix: a COVERED cell is no longer a refusal — the
    // covering run truncates at the clicked onset and the rest inserts
    // at it. The planner returns null (the row opens) for BOTH cell
    // kinds, so the covered-cell row is enabled like the bare one.
    const covered = itemsByAction(
      buildMeasureMenuItems(measureInput({ restInsertBlocked: null })),
    ).get('insert-rest');
    expect(covered?.disabled ?? false).toBe(false);
    // The old "rests cannot split one" title is SUPERSEDED — a rest
    // now DOES split a note, by truncation (owner semantics report:
    // and it splits a REST too — covering-run truncation applies to
    // every element kind).
    expect(covered?.disabledTitle).toBeUndefined();

    // The refusal matrix (the planner's conditions, FR-12.8.2 wording).
    // The 'rest-at-cell' member is DEAD (owner semantics report —
    // superseded by truncation): a rest-covered cell truncates the
    // covering rest exactly like a note-covered cell truncates the
    // note, so it is no longer a refusal the row can state.
    const refusalTitles: Array<[RestInsertRefusal, RegExp]> = [
      ['occupied-onset', /note or rest already starts/i],
      ['no-room', /no room/i],
      ['unrepresentable-span', /cannot be notated/i],
    ];
    for (const [blocked, titlePattern] of refusalTitles) {
      const row = itemsByAction(
        buildMeasureMenuItems(measureInput({ restInsertBlocked: blocked })),
      ).get('insert-rest');
      expect(row?.disabled).toBe(true);
      expect(row?.disabledTitle).toMatch(titlePattern);
    }
  });

  it('delete-measure states its condition when the track holds one measure', () => {
    const byAction = itemsByAction(
      buildMeasureMenuItems(measureInput({ measureCount: 1 })),
    );
    const deleteMeasure = byAction.get('delete-measure');
    expect(deleteMeasure?.disabled).toBe(true);
    expect(deleteMeasure?.disabledTitle).toContain('at least one measure');
  });

  // P5.11 (06 §P5.11): the Repeat ▸ family — measure scope, anchored
  // at the right-clicked measure (FR-12.8.2 condition wording). The
  // old count FLYOUT flattened into the family's rows (1-level cap).
  it('the Repeat ▸ family states its conditions and the count rows gate on the end marker', () => {
    // GIVEN a measure with NO repeat marker:
    const bare = buildMeasureMenuItems(measureInput());
    const byAction = itemsByAction(bare);
    const family = submenuOf(bare, 'Repeat ▸');

    // WHEN we inspect the rows,
    // THEN both insert rows are live and the remove row states its
    // condition (no marker here):
    expect(byAction.get('repeat-insert-start')?.label).toBe('Start here');
    expect(byAction.get('repeat-insert-start')?.disabled ?? false).toBe(false);
    expect(byAction.get('repeat-insert-end')?.label).toBe('End here');
    expect(byAction.get('repeat-insert-end')?.disabled ?? false).toBe(false);
    expect(byAction.get('repeat-remove')?.disabled).toBe(true);
    expect(byAction.get('repeat-remove')?.disabledTitle).toContain(
      'No repeat marker',
    );

    // AND the count rows FLATTENED into the family (no "Repeat count
    // ▸" parent survives — 1-level cap), gating on the measure
    // carrying an END marker (the count rides the closing bar line):
    expect(
      family.find((item) => item.label === 'Repeat count ▸'),
    ).toBeUndefined();
    expect(
      family
        .filter((item) => item.action !== undefined)
        .map((item) => item.label)
        .filter((label) => label !== undefined && /x$/.test(label)),
    ).toEqual(['1x', '2x', '3x', '4x']);
    for (const countRow of family.filter((item) =>
      /^([1-4])x$/.test(item.label ?? ''),
    )) {
      expect(countRow.disabled, countRow.label).toBe(true);
      expect(countRow.disabledTitle, countRow.label).toContain('END bar line');
    }

    // GIVEN a measure carrying a START marker:
    const withStart = itemsByAction(
      buildMeasureMenuItems(
        measureInput({ repeatMarker: { measureIndex: 1, kind: 'start' } }),
      ),
    );
    // THEN the start row disables (same kind — idempotent toggle) and
    // the end row + remove stay live:
    expect(withStart.get('repeat-insert-start')?.disabled).toBe(true);
    expect(withStart.get('repeat-insert-start')?.disabledTitle).toContain(
      'already opens',
    );
    expect(withStart.get('repeat-insert-end')?.disabled ?? false).toBe(false);
    expect(withStart.get('repeat-remove')?.disabled ?? false).toBe(false);

    // GIVEN a measure carrying an END marker with count 3:
    const withEnd = buildMeasureMenuItems(
      measureInput({
        repeatMarker: { measureIndex: 1, kind: 'end', count: 3 },
      }),
    );
    const countRows = itemsByAction(withEnd);
    // THEN the count rows go live and the CURRENT count is checked:
    expect(countRows.get('repeat-count-3')?.disabled ?? false).toBe(false);
    expect(countRows.get('repeat-count-3')?.checked).toBe(true);
    expect(countRows.get('repeat-count-2')?.checked).toBe(false);
  });

  it('repeatCountForAction resolves only the vocabulary flyout rows', () => {
    expect(repeatCountForAction('repeat-count-3')).toBe(3);
    // Off-vocabulary counts (the model accepts any >= 1, the MENU
    // caps at 4) and unrelated actions resolve to null:
    expect(repeatCountForAction('repeat-count-9')).toBeNull();
    expect(repeatCountForAction('cut')).toBeNull();
  });

  // P5.12 (06 §P5.12): the Text ▸ family — measure scope, the section
  // anchors at the right-clicked measure (FR-12.8.2 condition wording;
  // the §18e first-wins precedent for the edit/remove target).
  it('the Text ▸ family states its conditions: insert live, edit/remove gate on a measure-anchored line', () => {
    // GIVEN a measure with NO measure-anchored text line:
    const bare = itemsByAction(buildMeasureMenuItems(measureInput()));

    // WHEN we inspect the rows,
    // THEN the insert row is always live and the edit/remove rows
    // state their condition (no text line here):
    expect(bare.get('text-insert')?.disabled ?? false).toBe(false);
    expect(bare.get('text-edit')?.disabled).toBe(true);
    expect(bare.get('text-edit')?.disabledTitle).toContain(
      'No text line at this measure',
    );
    expect(bare.get('text-remove')?.disabled).toBe(true);
    expect(bare.get('text-remove')?.disabledTitle).toContain(
      'No text line at this measure',
    );

    // GIVEN a measure carrying a measure-anchored text line:
    const withText = itemsByAction(
      buildMeasureMenuItems(measureInput({ textSectionIndexAtMeasure: 2 })),
    );
    // THEN the edit/remove rows go live (the insert row stays live —
    // several lines may share one measure):
    expect(withText.get('text-insert')?.disabled ?? false).toBe(false);
    expect(withText.get('text-edit')?.disabled ?? false).toBe(false);
    expect(withText.get('text-remove')?.disabled ?? false).toBe(false);
  });

  it('the single Paste row (measure scope) states the target + refusals', () => {
    const items = buildMeasureMenuItems(measureInput());
    const byAction = itemsByAction(items);
    const paste = byAction.get('paste');
    expect(paste?.label).toBe('Paste');
    expect(paste?.disabled ?? false).toBe(false);

    const noClipboard = itemsByAction(
      buildMeasureMenuItems(measureInput({ hasClipboard: false })),
    );
    expect(noClipboard.get('paste')?.disabled).toBe(true);
    expect(noClipboard.get('paste')?.disabledTitle).toContain('clipboard');

    const noRoom = itemsByAction(
      buildMeasureMenuItems(measureInput({ canPasteIntoMeasure: false })),
    );
    expect(noRoom.get('paste')?.disabled).toBe(true);
    // The disabledTitle STATES THE TARGET (owner rework): the cell
    // scope names the right-clicked measure.
    expect(noRoom.get('paste')?.disabledTitle).toContain(
      'right-clicked measure',
    );
  });

  // P3.3 chord rows (FR-11.1 entry; FR-12.8.2 condition wording).
  it('the Chord ▸ family: insert always enabled; edit/remove state their condition', () => {
    const empty = itemsByAction(buildMeasureMenuItems(measureInput()));
    expect(empty.get('chord-insert')?.disabled ?? false).toBe(false);
    expect(empty.get('chord-edit')?.disabled).toBe(true);
    expect(empty.get('chord-edit')?.disabledTitle).toContain(
      'No chord at this position',
    );
    expect(empty.get('chord-remove')?.disabled).toBe(true);
    expect(empty.get('chord-remove')?.disabledTitle).toContain(
      'No chord at this position',
    );

    const occupied = itemsByAction(
      buildMeasureMenuItems(measureInput({ hasChordAtPosition: true })),
    );
    expect(occupied.get('chord-edit')?.disabled ?? false).toBe(false);
    expect(occupied.get('chord-remove')?.disabled ?? false).toBe(false);
  });

  // P3.4 song-structure rows (FR-3.1.2; FR-12.8.2 condition wording) —
  // the Signature ▸ family is FLAT (the design): ts-change / remove /
  // key / remove.
  it('the Signature ▸ family is flat; each remove row states its condition', () => {
    const family = submenuOf(
      buildMeasureMenuItems(measureInput()),
      'Signature ▸',
    );
    expect(family.map((item) => item.label)).toEqual([
      'Time signature at this measure…',
      'Remove time-signature change',
      'Key signature at this measure…',
      'Remove key-signature change',
    ]);

    const empty = itemsByAction(buildMeasureMenuItems(measureInput()));
    expect(empty.get('ts-change')?.disabled ?? false).toBe(false);
    expect(empty.get('key-change')?.disabled ?? false).toBe(false);
    // No change event at the measure: the remove rows state so.
    expect(empty.get('ts-change-remove')?.disabled).toBe(true);
    expect(empty.get('ts-change-remove')?.disabledTitle).toContain(
      'No time-signature change',
    );
    expect(empty.get('key-change-remove')?.disabled).toBe(true);
    expect(empty.get('key-change-remove')?.disabledTitle).toContain(
      'No key-signature change',
    );

    // The events anchored at the measure: BOTH remove rows go live.
    const withChanges = itemsByAction(
      buildMeasureMenuItems(
        measureInput({
          measureIndex: 2,
          hasTimeSignatureChangeAtMeasure: true,
          hasKeySignatureChangeAtMeasure: true,
        }),
      ),
    );
    expect(withChanges.get('ts-change-remove')?.disabled ?? false).toBe(false);
    expect(withChanges.get('key-change-remove')?.disabled ?? false).toBe(false);
  });

  it('the opening signature (measure 0) refuses ts removal with its condition', () => {
    // Measure 0 always carries an event (the opening signature), but
    // the serializer requires the first event there — removal is
    // refused and the row states why (FR-12.8.2). The KEY event has
    // no such immutability (the store action removes it at ANY
    // measure — the family's key-remove row goes live at 0 too).
    const items = itemsByAction(
      buildMeasureMenuItems(
        measureInput({
          measureIndex: 0,
          hasTimeSignatureChangeAtMeasure: true,
          hasKeySignatureChangeAtMeasure: true,
        }),
      ),
    );
    expect(items.get('ts-change-remove')?.disabled).toBe(true);
    expect(items.get('ts-change-remove')?.disabledTitle).toContain(
      'opening signature',
    );
    expect(items.get('key-change-remove')?.disabled ?? false).toBe(false);
  });
});

describe('open-string bend guard (owner review)', () => {
  it('disables the flattened bend/release rows on a fret-0 selection', () => {
    const openNote: Note = {
      string: 0,
      fret: 0,
      duration: { base: 'quarter', dots: 0, triplet: false },
    };
    const input = noteInput({ selectedNote: openNote });
    const items = buildNoteMenuItems(input);
    const technique = items.find((item) => item.label === 'Technique ▸');
    const rows = technique?.submenu ?? [];
    // The magnitudes carry the open-string condition IN PLACE (the
    // old "Bend ▸"/"Release ▸" parents flattened into these rows):
    for (const label of [
      'Bend 1/4',
      'Bend 1/2',
      'Bend 1',
      'Release 1/4',
      'Release 1',
    ]) {
      const row = rows.find((item) => item.label === label);
      expect(row?.disabled, label).toBe(true);
      expect(row?.disabledTitle, label).toBe('An open string cannot bend');
    }
    // The simple technique rows stay live (open strings carry
    // vibrato, palm mute, … — the parent must not blanket-disable).
    const slide = rows.find((item) => item.label === 'Slide');
    expect(slide?.disabled ?? false).toBe(false);
    // A fretted selection keeps the magnitudes live.
    const fretted = noteInput({
      selectedNote: { ...openNote, fret: 5 },
    });
    const frettedRows =
      buildNoteMenuItems(fretted).find((i) => i.label === 'Technique ▸')
        ?.submenu ?? [];
    expect(
      frettedRows.find((row) => row.label === 'Bend 1/4')?.disabled ?? false,
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// P5.9 (06 §P5.9): tie entry rows — ties are a model construct
// (Note.tie), NOT an effect, so they sit beside the technique submenu.
// ---------------------------------------------------------------------------

describe('P5.9 tie rows (06 §P5.9)', () => {
  const tiedNote: Note = {
    string: 0,
    fret: 5,
    duration: QUARTER,
    tie: { starts: true, stops: false },
  };

  it('tie-insert states the generalized successor condition (no lie about WHY)', () => {
    const withoutTarget = itemsByAction(
      buildNoteMenuItems(noteInput({ tieForwardAvailable: false })),
    );
    const insert = withoutTarget.get('tie-insert');
    expect(insert?.disabled).toBe(true);
    // P5.9 review round: the title covers EVERY ineligible shape — no
    // successor, a rest successor, a tied successor, or a wrong
    // pitch/string. The old one named only the pitch mismatch.
    expect(insert?.disabledTitle).toBe(
      'Tie needs a same-pitch same-string successor that carries no tie',
    );

    const withTarget = itemsByAction(
      buildNoteMenuItems(
        noteInput({
          tieForwardAvailable: true,
          selectedNote: { string: 0, fret: 5, duration: QUARTER },
        }),
      ),
    );
    expect(withTarget.get('tie-insert')?.disabled ?? false).toBe(false);
  });

  it('tie-insert is disabled on a note that already carries a tie', () => {
    const row = itemsByAction(
      buildNoteMenuItems(
        noteInput({ tieForwardAvailable: true, selectedNote: tiedNote }),
      ),
    ).get('tie-insert');
    expect(row?.disabled).toBe(true);
    expect(row?.disabledTitle).toBe('The note already carries a tie');
  });

  it('tie-remove enables only on a note that carries a tie', () => {
    const plain = itemsByAction(buildNoteMenuItems(noteInput()));
    expect(plain.get('tie-remove')?.disabled).toBe(true);
    expect(plain.get('tie-remove')?.disabledTitle).toContain('no tie');

    const tied = itemsByAction(
      buildNoteMenuItems(noteInput({ selectedNote: tiedNote })),
    );
    expect(tied.get('tie-remove')?.disabled ?? false).toBe(false);
  });

  it('the tie rows state the rest condition (a tie joins two notes)', () => {
    const restMenu = itemsByAction(
      buildNoteMenuItems(
        noteInput({
          selectedNote: { string: 0, fret: REST_FRET, duration: QUARTER },
          tieForwardAvailable: true,
        }),
      ),
    );
    expect(restMenu.get('tie-insert')?.disabled).toBe(true);
    expect(restMenu.get('tie-insert')?.disabledTitle).toBe(
      'Rests cannot carry ties',
    );
  });
});

// ---------------------------------------------------------------------------
// The owner-rework architecture pins (specs/05 FR-12.8.2 amendment):
// the 1-level cap, the symmetric measure block, the single Paste row
// and the retired insert-note-at-cursor vocabulary.
// ---------------------------------------------------------------------------

describe('owner rework architecture pins (05 FR-12.8.2 amendment)', () => {
  // OWNER RULING (verbatim): "I'm okay with nesting 1 level deep is
  // fine. If we're going more than 1 level we need to confirm."
  it('NO item with a submenu anywhere in either built menu contains an item with a submenu (the 1-level rule)', () => {
    const menus = [
      buildNoteMenuItems(noteInput()),
      buildMeasureMenuItems(measureInput()),
    ];
    for (const menu of menus) {
      const parents = submenuBearingItems(menu);
      expect(parents.length, 'the menus must carry submenus').toBeGreaterThan(
        0,
      );
      for (const parent of parents) {
        for (const child of parent.submenu ?? []) {
          expect(
            child.submenu,
            `"${parent.label}" opens "${child.label}" — that is the ONLY submenu level (owner ruling: 1 level deep is fine; more needs confirmation)`,
          ).toBeUndefined();
        }
      }
    }
  });

  it('both menus\u2019 measure-block label sequences are IDENTICAL (the symmetry builder)', () => {
    // The shared measure block (Repeat ▸ / Text ▸ / Chord ▸ /
    // Measure ▸ / Signature ▸ + separator + Paste) is ONE builder
    // (measureBlockRows) — the unit pin holds the sequences equal.
    // MUTATION WITNESS: dropping a row from ONE scope's builder (or
    // reordering the families) reddens this pin — the sequences
    // include separators (undefined labels), so ANY structural drift
    // in the block trips it.
    const noteBlock = measureBlockLabels(buildNoteMenuItems(noteInput()));
    const measureBlock = measureBlockLabels(
      buildMeasureMenuItems(measureInput()),
    );
    expect(noteBlock).toEqual(measureBlock);
    expect(noteBlock).toEqual([
      'Repeat ▸',
      'Text ▸',
      'Chord ▸',
      'Measure ▸',
      'Signature ▸',
      undefined, // separator
      'Paste',
    ]);
  });

  // OWNER RULING (verbatim): "we don't need two paste button with
  // different descriptions, one simple 'Paste' is good enough."
  it('ONE "Paste" row per menu — "Paste into measure" is retired', () => {
    const menus = [
      buildNoteMenuItems(noteInput()),
      buildMeasureMenuItems(measureInput()),
    ];
    for (const menu of menus) {
      const tree = walkItems(menu);
      const pasteRows = tree.filter((item) => item.action === 'paste');
      expect(pasteRows.length).toBe(1);
      expect(pasteRows[0].label).toBe('Paste');
      // The retired row + action are gone from the tree (the action
      // id left the union — the string check proves no row smuggles
      // it back in).
      expect(
        tree.some((item) => String(item.action ?? '') === 'paste-into-measure'),
      ).toBe(false);
      expect(tree.some((item) => item.label === 'Paste into measure')).toBe(
        false,
      );
    }
  });

  it('the insert-note-at-cursor vocabulary is RETIRED from both menus', () => {
    // Owner report: "Do we need a 'Insert note at cursor...' in the
    // context menu if the cursor is going to move to where we click?
    // that seems unnecessary and uninituitive." — the row, its action
    // family AND the cursor-gate input retired; the cell-scope flyout
    // ("Insert note ▸") already places at the clicked cell.
    for (const menu of [
      buildNoteMenuItems(noteInput()),
      buildMeasureMenuItems(measureInput()),
    ]) {
      const tree = walkItems(menu);
      expect(
        tree.some((item) => item.action?.startsWith('insert-note-at-cursor')),
        'no insert-note-at-cursor row survives',
      ).toBe(false);
      expect(tree.some((item) => item.label === 'Insert note at cursor…')).toBe(
        false,
      );
    }
  });

  it('the scope delta holds: note ops are note-scope, cell adds Insert note ▸ + Insert rest', () => {
    const note = buildNoteMenuItems(noteInput());
    const measure = buildMeasureMenuItems(measureInput());
    // The note scope adds the note ops:
    for (const label of [
      'Set fret ▸',
      'Cut note',
      'Copy note',
      'Delete note',
    ]) {
      expect(
        note.some((item) => item.label === label),
        `the note menu carries "${label}"`,
      ).toBe(true);
    }
    expect(note.some((item) => item.label === 'Duration ▸')).toBe(true);
    expect(note.some((item) => item.label === 'Technique ▸')).toBe(true);
    expect(note.some((item) => item.label === 'Tie to next note')).toBe(true);
    // Cut/Copy remain NOTE scope (the design's ruling):
    expect(itemsByAction(note).get('cut')?.scope).toBe('note');
    expect(itemsByAction(note).get('copy')?.scope).toBe('note');
    // The cell scope adds Insert note ▸ + Insert rest:
    expect(measure.some((item) => item.label === 'Insert note ▸')).toBe(true);
    expect(measure.some((item) => item.label === 'Insert rest')).toBe(true);
    // …and NOT the note ops:
    expect(measure.some((item) => item.label === 'Set fret ▸')).toBe(false);
    expect(itemsByAction(measure).has('cut')).toBe(false);
    expect(itemsByAction(measure).has('copy')).toBe(false);
  });
});
