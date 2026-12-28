/**
 * Sidebar chrome zone (P1.10; FR-12.3.1 collapsible sections;
 * P3.4 live track management — FR-5.1/FR-5.2, FR-12.3.2-4).
 *
 * Sections named by 05 F12.3: Tracks, Selected track, Song, Chord
 * library (collapsed by default — FR-12.3.1).
 *
 * P3.4 content (the P1 placeholders are now live):
 *  - Tracks: FR-12.3.3 add-track dialog (instrument first, tuning
 *    driven by it; the new track becomes selected) + FR-12.3.4 rows
 *    that switch the visible score (single-track view — the song
 *    keeps all tracks). Per-row: S/M solo-mute (FR-5.1 — session UI
 *    state; "mute = visual only in P3": the flag marks the row and
 *    dims the score view, audio semantics arrive with P4), inline
 *    rename, and remove with a confirm dialog (the library confirm
 *    precedent — the view owns window.confirm; the store stays
 *    DOM-free). The last track's remove row is condition-disabled
 *    (FR-12.8.2 pattern).
 *  - Selected track: FR-12.3.2 — instrument/tuning are properties of
 *    the SELECTED track, live-editable: the instrument dropdown
 *    drives the tuning dropdown (registry presets). An instrument/
 *    preset change that would orphan notes (target has fewer strings)
 *    raises the FR-8.4.2 migration prompt (keep-as-written vs
 *    discard); otherwise the change applies directly (frets stay as
 *    written — the positional posture, FR-3.3.3's withdrawn
 *    transpose rationale). Capo UX finalized in P3.6 (FR-8.1.4);
 *    the Custom tuning editor (FR-8.1.3) is not yet scheduled
 *    (P3.6 delta, reported at the P3 gate).
 *  - Song: read-only metadata summary (title, time signature, key,
 *    initial tempo, track count) + the mid-song change list (FR-
 *    3.1.2 — changes are entered from the measure context menu).
 *    Library-tags lane (owner ruling: "wouldn't hurt to allow them on
 *    the sidebar too since the song settings are present there as
 *    well"): the Song section wears the SAME tag chip field the
 *    settings dialog wears (TagChipField — one shared UI), dispatching
 *    the editor store's ONE setSongTags action (the dialog routes the
 *    working song through libraryStore.setSongTags to the same
 *    action — one action, two surfaces). Suggestions read the library
 *    store's items (best-effort: an editor-only session that never
 *    visited the library carries no loaded items — the field works,
 *    the suggestions stay empty; recorded judgment call).
 *    Sidebar song-metadata lane (owner ruling: "should the artist
 *    and perhaps other fields also be on the sidebar in the editor?"
 *    — approved "ok, make it so."): the Song section grows Artist +
 *    Copyright inputs beside the chip field, riding the SAME store
 *    actions the settings dialog routes the working song through
 *    (editorStore.setSongArtist / setSongCopyright — one source of
 *    truth, no second semantics). TITLE stays the section's heading
 *    field; COMMENTS stays DIALOG-ONLY (long-form text is bad
 *    ergonomics in a narrow sidebar — the ruling); ALBUM stays
 *    latent (no display surface anywhere — 06 follow-up); SLUG stays
 *    dialog-only (the validation family lives with it).
 *  - Chord library (P3.3, FR-12.3.1): unchanged.
 */

import { useMemo, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import {
  editorStore,
  findPresetIdForTuning,
  instrumentChangeImpact,
  effectiveKeyAt,
  selectedTrackOf,
  type SidebarSectionId,
} from '../state/editorStore';
import { useEditorStore } from '../state/useEditorStore';
import {
  layoutStringOrder,
  listInstrumentDefinitions,
} from '../../core/instruments/registry';
import type { FrettedInstrumentDefinition } from '../../core/instruments/types';
import type { TimeSignature, Track, Tuning } from '../../core/model/types';
import { validateCustomTuning } from '../../core/instruments/custom-tuning';
import { TRACK_NAME_MAX_LENGTH } from '../../core/edit/operations';

/** FR-8.1.4 stepper bound (judgment call — 05 pins no capo bound;
 *  24 covers real fretboards, the model stays unbounded). */
const CAPO_UI_MAX_FRET = 24;
import {
  BUILT_IN_CHORD_LIBRARY,
  deriveShapeForTuning,
  sortChordShapesForDisplay,
} from '../../core/chords/library';
import { mergeChordLibrary, useCustomChords } from '../state/customChordsStore';
import { KEY_SIGNATURE_VOCABULARY } from '../../core/tef/tables';
import { ChordDiagramGlyph } from './ChordDiagramGlyph';
import { AddTrackDialog } from './AddTrackDialog';
import { InstrumentInventoryDialog } from './InstrumentInventoryDialog';
import { useDismiss } from './useDismiss';
import { diagramTuningForTrack } from './chordVoicing';
import { MigrationDialog, type MigrationTarget } from './MigrationDialog';
import {
  customTuningActions,
  useCustomTunings,
} from '../state/customTuningsStore';
import { useCustomInstruments } from '../state/customInstrumentsStore';
import { deriveTuningNames, TuningStringsEditor } from './TuningStringsEditor';
import { TagChipField } from './TagChipField';
import { listLibraryTags } from '../library/songList';
import { useLibraryState } from '../library/libraryStore';

const SECTION_TITLES: readonly { id: SidebarSectionId; title: string }[] = [
  { id: 'tracks', title: 'Tracks' },
  { id: 'selected-track', title: 'Selected track' },
  { id: 'song', title: 'Song' },
  { id: 'chord-library', title: 'Chord library' },
];

function Section({
  id,
  title,
  children,
}: {
  id: SidebarSectionId;
  title: string;
  children: JSX.Element;
}) {
  const open = useEditorStore((s) => s.openSections[id]);
  return (
    <section class="sidebar-section" data-section={id}>
      <button
        type="button"
        class="section-toggle"
        aria-expanded={open}
        aria-controls={`section-body-${id}`}
        onClick={() => editorStore.getState().toggleSection(id)}
      >
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        {title}
      </button>
      {open ? (
        <div class="section-body" id={`section-body-${id}`}>
          {children}
        </div>
      ) : null}
    </section>
  );
}

/** FR-12.3.3 add-track dialog open state (local to the section). */
function TracksSection() {
  const tracks = useEditorStore((s) => s.document.tracks);
  const selectedTrackId = useEditorStore((s) => s.selectedTrackId);
  const soloTrackIds = useEditorStore((s) => s.soloTrackIds);
  const mutedTrackIds = useEditorStore((s) => s.mutedTrackIds);
  const [addOpen, setAddOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);

  const act = editorStore.getState;

  const startRename = (trackId: string, name: string): void => {
    setRenamingId(trackId);
    setRenameDraft(name);
    // Focus lands on the next tick (the input mounts with the state).
    queueMicrotask(() => renameInputRef.current?.focus());
  };

  const commitRename = (trackId: string): void => {
    const trimmed = renameDraft.trim();
    if (
      trimmed !== '' &&
      trimmed.length <= TRACK_NAME_MAX_LENGTH &&
      trimmed !== tracks.find((t) => t.id === trackId)?.name
    ) {
      act().renameTrack(trackId, trimmed);
    }
    setRenamingId(null);
  };

  const confirmRemove = (trackId: string, name: string): void => {
    // Confirm lives HERE (the view owns window.confirm — the library
    // precedent; the store stays DOM-free). Undo covers the removal
    // (UR-1..3), so the copy says so.
    if (
      window.confirm(
        `Delete track "${name}" and all its notes? ` +
          `You can undo this with Ctrl+Z.`,
      )
    ) {
      act().removeTrack(trackId);
    }
  };

  return (
    <>
      {tracks.map((track) => {
        const isRenaming = renamingId === track.id;
        const isMuted = mutedTrackIds.has(track.id);
        const isOffSolo = soloTrackIds.size > 0 && !soloTrackIds.has(track.id);
        const rowClass = [
          'track-row-wrap',
          track.id === selectedTrackId ? 'active' : '',
          isMuted ? 'muted' : '',
          isOffSolo ? 'off-solo' : '',
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <div
            key={track.id}
            class={rowClass}
            data-testid={`track-row-wrap-${track.id}`}
          >
            {isRenaming ? (
              <input
                ref={renameInputRef}
                class="track-rename-input"
                data-testid={`track-rename-input-${track.id}`}
                type="text"
                value={renameDraft}
                aria-label={`Rename track (max ${TRACK_NAME_MAX_LENGTH} characters)`}
                maxLength={TRACK_NAME_MAX_LENGTH}
                onInput={(event) =>
                  setRenameDraft((event.target as HTMLInputElement).value)
                }
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitRename(track.id);
                  } else if (event.key === 'Escape') {
                    event.preventDefault();
                    setRenamingId(null);
                  }
                }}
                onBlur={() => commitRename(track.id)}
              />
            ) : (
              <button
                type="button"
                class="track-row"
                data-testid={`track-row-${track.id}`}
                aria-pressed={track.id === selectedTrackId}
                title={`Show ${track.name} in the score`}
                onClick={() => act().selectTrack(track.id)}
              >
                <span class="track-row-name">{track.name}</span>
                <span class="track-row-tune">
                  {track.instrument.instrumentId}
                  {track.instrument.droneString !== undefined ? ' · drone' : ''}
                </span>
              </button>
            )}
            <span class="track-row-actions">
              {/* Owner review: edit/trash LEFT, S/M right —
                  quick-play muscle memory never lands on a
                  destructive button. */}
              <span class="track-row-actions-left">
                <button
                  type="button"
                  data-testid={`track-rename-${track.id}`}
                  title={`Rename "${track.name}"`}
                  aria-label={`Rename ${track.name}`}
                  onClick={() => startRename(track.id, track.name)}
                >
                  ✎
                </button>
                <button
                  type="button"
                  data-testid={`track-remove-${track.id}`}
                  disabled={tracks.length <= 1}
                  title={
                    tracks.length <= 1
                      ? 'A song needs at least one track'
                      : `Remove "${track.name}"`
                  }
                  aria-label={`Remove ${track.name}`}
                  onClick={() => confirmRemove(track.id, track.name)}
                >
                  🗑
                </button>
              </span>
              <span class="track-row-actions-right">
                <button
                  type="button"
                  class="sm-btn sm-s"
                  data-testid={`track-solo-${track.id}`}
                  aria-pressed={soloTrackIds.has(track.id)}
                  title="Solo — dims the other tracks (visual for now; audio arrives with playback)"
                  onClick={() => act().toggleSolo(track.id)}
                >
                  S
                </button>
                <button
                  type="button"
                  class="sm-btn sm-m"
                  data-testid={`track-mute-${track.id}`}
                  aria-pressed={isMuted}
                  title="Mute — dims this track in the score (visual for now; audio arrives with playback)"
                  onClick={() => act().toggleMute(track.id)}
                >
                  M
                </button>
              </span>
            </span>
          </div>
        );
      })}
      <button
        type="button"
        data-testid="add-track-button"
        title="Add a track — instrument first, tuning driven by it"
        onClick={() => setAddOpen(true)}
      >
        ＋ Add track
      </button>
      {/* Owner review: Manage Instruments browse view under Add
          track — the surface custom instruments will live on. */}
      <button
        type="button"
        data-testid="manage-instruments-button"
        title="Browse the instrument registry (custom instruments are planned)"
        onClick={() => setManageOpen(true)}
      >
        Manage Instruments…
      </button>
      {manageOpen ? (
        <InstrumentInventoryDialog onClose={() => setManageOpen(false)} />
      ) : null}
      {addOpen ? (
        <AddTrackDialog
          onCancel={() => setAddOpen(false)}
          onAdd={(instrumentId, presetId) => {
            act().addTrack(instrumentId, presetId);
            setAddOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

/** The registry's fretted instruments, in registration order. */
function frettedDefinitions(): readonly FrettedInstrumentDefinition[] {
  return listInstrumentDefinitions().filter(
    (definition) => definition.kind === 'fretted',
  );
}

/** Custom tuning editor (FR-8.1.3, owner review: banjo scordaturas
 *  like Drop-C / Double-C / Triple-C and friends): the per-string rows
 *  + string-count control ride the SHARED TuningStringsEditor (P5.15
 *  extraction — the Manage Instruments form reuses the same UI);
 *  this wrapper keeps the track-coupled parts: the title, the optional
 *  save-as-preset name, and applying through the migration gate.
 *  ERROR PRESENTATION BELONGS TO THE SHARED COMPONENT (review round):
 *  the wrapper kept its own errors.map render block after the
 *  extraction — both rendered the same validateCustomTuning output
 *  with role=alert (double error render). The wrapper keeps `errors`
 *  for the Apply gate ONLY. */
function TuningEditorDialog({
  track,
  onCancel,
  onApply,
}: {
  readonly track: Track;
  readonly onCancel: () => void;
  readonly onApply: (tuning: Tuning, saveName: string) => void;
}) {
  const [strings, setStrings] = useState<number[]>(() => [
    ...track.instrument.tuning.strings,
  ]);
  // Owner review: saving the tuned scordatura under a name puts it
  // in the dropdown's saved list for future songs / tracks.
  const [saveName, setSaveName] = useState('');
  const cardRef = useRef<HTMLDivElement>(null);
  useDismiss(cardRef, onCancel, true);
  // The Apply gate ONLY — presentation is the shared editor's (the
  // wrapper's duplicate render block was the double-error bug).
  const errors = validateCustomTuning({ strings });

  const apply = (): void => {
    const tuning: Tuning = {
      strings: [...strings],
      names: deriveTuningNames(strings),
    };
    onApply(tuning, saveName);
  };

  return (
    <div
      class="settings-backdrop"
      data-testid="tuning-editor"
      role="dialog"
      aria-modal="true"
      aria-label="Custom tuning editor"
    >
      <div class="settings-card" ref={cardRef}>
        <h2 class="settings-title">Custom tuning — {track.name}</h2>
        <TuningStringsEditor
          strings={strings}
          order={layoutStringOrder(track.instrument.instrumentId, strings.length)}
          onStringsChange={setStrings}
        />
        <label class="auth-field">
          <span class="auth-field-label">Save as preset</span>
          <input
            type="text"
            data-testid="tuning-save-name"
            placeholder="optional — e.g. Drop-C"
            value={saveName}
            onChange={(event) =>
              setSaveName((event.target as HTMLInputElement).value)
            }
          />
        </label>
        <div class="settings-actions">
          <button
            type="button"
            class="auth-submit"
            data-testid="tuning-editor-apply"
            disabled={errors.length > 0}
            onClick={apply}
          >
            Apply tuning
          </button>
          <button
            type="button"
            data-testid="tuning-editor-cancel"
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

function SelectedTrackSection() {
  const track = useEditorStore(selectedTrackOf);
  // P5.15: custom instruments ride the registry (the store registers
  // them); subscribing to the store re-renders this section when the
  // custom list changes, so the instrument dropdown below reads the
  // fresh registry.
  useCustomInstruments();
  // Owner review (FR-8.1.3): the custom tuning editor opens from the
  // tuning select; applying rides the migration gate like presets.
  const [tuningEditorOpen, setTuningEditorOpen] = useState(false);
  const [pendingChange, setPendingChange] = useState<
    | (MigrationTarget & {
        customTuning?: Tuning;
      })
    | null
  >(null);
  // Owner ruling (2026-12-28): listings read in canvas STRING order
  // (String 1 = top tab line; banjo open G reads D B G D g) — the same
  // order the tuning editor's rows and the staff use.
  const layoutOrder = layoutStringOrder(
    track.instrument.instrumentId,
    track.instrument.tuning.strings.length,
  );
  const stringNames =
    track.instrument.tuning.names !== undefined
      ? layoutOrder
          .map((index) => track.instrument.tuning.names![index])
          .join(' ')
      : '—';
  const presetId = findPresetIdForTuning(
    track.instrument.instrumentId,
    track.instrument.tuning,
  );
  const definitions = frettedDefinitions();

  /**
   * FR-8.4.2 gate: a change that would orphan notes (target has
   * fewer strings than notes reference) raises the migration prompt;
   * anything else applies directly — frets stay as written (the
   * positional posture; no prompt for a pure tuning-value change).
   */
  /** Custom tuning apply: same migration gate as presets (an
   *  orphaning string-count change raises the prompt; the custom
   *  tuning rides along in pendingChange for the choose branch). */
  const savedTunings = useCustomTunings();
  // Which saved tuning (if any) matches the track's current strings —
  // the dropdown's value binding for a custom-applied tuning.
  const currentStrings = track.instrument.tuning.strings;
  const activeSavedId =
    presetId === null
      ? (savedTunings.find(
          (entry) =>
            entry.tuning.strings.length === currentStrings.length &&
            entry.tuning.strings.every(
              (midi, index) => midi === currentStrings[index],
            ),
        )?.id ?? null)
      : null;

  const requestCustomTuning = (tuning: Tuning, saveName = ''): void => {
    const state = editorStore.getState();
    if (saveName.trim() !== '') {
      customTuningActions.save(saveName, tuning);
    }
    const impact = instrumentChangeImpact(
      state,
      track.id,
      tuning.strings.length,
    );
    setTuningEditorOpen(false);
    if (impact.needsPrompt) {
      setPendingChange({
        trackId: track.id,
        trackName: track.name,
        targetLabel: `${track.name} (custom tuning)`,
        orphanedNotes: impact.orphanedNotes,
        instrumentId: track.instrument.instrumentId,
        presetId: '__custom__',
        customTuning: tuning,
      });
      return;
    }
    state.setTrackTuning(track.id, tuning, 'keep');
  };

  const requestChange = (instrumentId: string, nextPresetId: string): void => {
    const state = editorStore.getState();
    if (
      instrumentId === track.instrument.instrumentId &&
      nextPresetId === presetId
    ) {
      return; // no-op
    }
    const definition = definitions.find((d) => d.id === instrumentId);
    const preset = definition?.presets.find((p) => p.id === nextPresetId);
    if (!preset) {
      return;
    }
    const impact = instrumentChangeImpact(
      state,
      track.id,
      preset.tuning.strings.length,
    );
    if (impact.needsPrompt) {
      setPendingChange({
        trackId: track.id,
        trackName: track.name,
        targetLabel: `${definition?.name ?? instrumentId} (${preset.name})`,
        orphanedNotes: impact.orphanedNotes,
        instrumentId,
        presetId: nextPresetId,
      });
    } else {
      state.changeTrackInstrument(track.id, instrumentId, nextPresetId, 'keep');
    }
  };

  return (
    <>
      <label class="auth-field">
        <span class="auth-field-label">Instrument</span>
        <select
          data-testid="track-instrument-select"
          aria-label="Track instrument"
          value={track.instrument.instrumentId}
          onChange={(event) => {
            const next = (event.target as HTMLSelectElement).value;
            const definition = definitions.find((d) => d.id === next);
            if (definition) {
              // Instrument change applies the new instrument's DEFAULT
              // preset; the tuning dropdown refines it afterwards.
              requestChange(next, definition.defaultPresetId);
            }
          }}
        >
          {definitions.map((definition) => (
            <option key={definition.id} value={definition.id}>
              {definition.name}
            </option>
          ))}
          {/* UNKNOWN-ID FALLBACK (roster lane): a saved track whose
              instrument id is no longer registered (the 12-string
              removal; a deleted custom instrument in use — the P5.15
              posture allows both) would otherwise bind a value with no
              matching option and render BLANK. The disabled fallback
              row keeps the select honest about the CURRENT instrument
              (the raw id — the MigrationDialog's
              `definition?.name ?? instrumentId` fallback vocabulary);
              disabled because there is nothing to change TO — the
              track renders/plays from its captured ref regardless
              (the registry is never consulted for that). */}
          {definitions.some(
            (definition) => definition.id === track.instrument.instrumentId,
          ) ? null : (
            <option value={track.instrument.instrumentId} disabled>
              {track.instrument.instrumentId} (unavailable)
            </option>
          )}
        </select>
      </label>
      <label class="auth-field">
        <span class="auth-field-label">Tuning</span>
        <select
          data-testid="track-tuning-select"
          aria-label="Tuning preset (driven by the instrument)"
          value={
            presetId ??
            (activeSavedId !== null ? `saved:${activeSavedId}` : 'custom')
          }
          onChange={(event) => {
            const next = (event.target as HTMLSelectElement).value;
            if (next.startsWith('saved:')) {
              const entry = savedTunings.find(
                (saved) => saved.id === next.slice('saved:'.length),
              );
              if (entry !== undefined) {
                requestCustomTuning(entry.tuning);
              }
              return;
            }
            if (next === '__editor__') {
              setTuningEditorOpen(true);
              return;
            }
            if (next !== 'custom') {
              requestChange(track.instrument.instrumentId, next);
            }
          }}
        >
          {(
            definitions.find((d) => d.id === track.instrument.instrumentId)
              ?.presets ?? []
          ).map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.name}
            </option>
          ))}
          {savedTunings.length > 0 ? (
            <optgroup label="Saved tunings">
              {savedTunings.map((entry) => (
                <option key={entry.id} value={`saved:${entry.id}`}>
                  {entry.name} (
                  {entry.tuning.names?.join(' ') ??
                    `${entry.tuning.strings.length} strings`}
                  )
                </option>
              ))}
            </optgroup>
          ) : null}
          {presetId === null ? (
            <option value="custom" disabled>
              Custom (imported)
            </option>
          ) : null}
          {/* Owner review: the editor entry sits at the BOTTOM of the
              dropdown, after presets and the saved list. */}
          <option value="__editor__">Custom… (edit tuning)</option>
        </select>
      </label>
      <div class="prop-row">
        <span class="prop-key">Strings</span>
        <span data-testid="track-strings-names">{stringNames}</span>
      </div>
      <div class="prop-row">
        <span class="prop-key">Capo</span>
        {/* FR-8.1.4 (P3.6 UX finalization): the capo is a per-TRACK
          property (FR-12.3.2) of the P0.2f convention — as-written
          frets + a measure-1 annotation (notes §11; the score shows
          "Capo N" on the opening system). Stepper bounds are a UI
          judgment call (24 covers real fretboards; the model stays
          unbounded so imported capos survive). Clear removes the
          annotation field entirely (the 03 optional shape). */}
        <span
          class="stepper capo-stepper"
          data-testid="capo-stepper"
          title="Capo fret — fret numbers stay as written; the score annotates measure 1"
        >
          <button
            type="button"
            aria-label="Decrease capo"
            data-testid="capo-decrease"
            disabled={(track.instrument.capo ?? 0) <= 1}
            onClick={() =>
              editorStore
                .getState()
                .setTrackCapo(track.id, (track.instrument.capo ?? 1) - 1)
            }
          >
            −
          </button>
          <span class="stepper-value" data-testid="capo-value">
            {track.instrument.capo ?? '—'}
          </span>
          <button
            type="button"
            aria-label="Increase capo"
            data-testid="capo-increase"
            disabled={
              track.instrument.capo !== undefined &&
              track.instrument.capo >= CAPO_UI_MAX_FRET
            }
            onClick={() =>
              editorStore
                .getState()
                .setTrackCapo(track.id, (track.instrument.capo ?? 0) + 1)
            }
          >
            +
          </button>
          {track.instrument.capo !== undefined ? (
            <button
              type="button"
              class="capo-clear"
              data-testid="capo-clear"
              title="Remove the capo annotation"
              onClick={() =>
                editorStore.getState().setTrackCapo(track.id, null)
              }
            >
              Clear
            </button>
          ) : null}
        </span>
      </div>
      {/* Courses are NOT restated here (owner ruling): the course
          model stays in the data/layout layers (FR-8.2.1 grouping,
          TEF courseCount, mandolin voicing collapse), but the sidebar
          no longer parrots the count — the owner's verdict: "I'm not
          sure 'courses' is of any importance in the app." The drone
          stays (it is a data property the score honors). */}
      {pendingChange !== null ? (
        <MigrationDialog
          target={pendingChange}
          onCancel={() => setPendingChange(null)}
          onChoose={(migration) => {
            if (
              pendingChange.presetId === '__custom__' &&
              pendingChange.customTuning !== undefined
            ) {
              editorStore
                .getState()
                .setTrackTuning(
                  pendingChange.trackId,
                  pendingChange.customTuning,
                  migration,
                );
            } else {
              editorStore
                .getState()
                .changeTrackInstrument(
                  pendingChange.trackId,
                  pendingChange.instrumentId,
                  pendingChange.presetId,
                  migration,
                );
            }
            setPendingChange(null);
          }}
        />
      ) : null}
      {tuningEditorOpen ? (
        <TuningEditorDialog
          track={track}
          onCancel={() => setTuningEditorOpen(false)}
          onApply={requestCustomTuning}
        />
      ) : null}
    </>
  );
}

const DEFAULT_OPENING_TS: TimeSignature = {
  measureIndex: 0,
  numerator: 4,
  denominator: 4,
};

const NO_KEY_VALUE = '__no_key__';

/** The dropdown vocabulary (owner review: one dropdown per
 *  property). The song's CURRENT signature is always listed even
 *  when it is off-vocabulary (imported oddities). */
const SIGNATURE_OPTIONS: readonly string[] = [
  '2/4',
  '3/4',
  '4/4',
  '5/4',
  '6/4',
  '2/2',
  '3/2',
  '4/2',
  '6/8',
  '9/8',
  '12/8',
];

function SongSection() {
  // The opening signature/key are SONG-LEVEL controls (owner review:
  // the sidebar must be able to change them): the selects upsert the
  // measure-0 events; the fit gate refuses a signature the existing
  // notes do not fit and the refusal rides inline here.
  const opening = useEditorStore(
    (s) => s.document.timeSignatures[0] ?? DEFAULT_OPENING_TS,
  );
  // Song title: an inline text field committing on blur/Enter (owner
  // review: the song title must be editable from the sidebar). The
  // store action owns the rename; an empty draft is refused (the
  // title stays as-is) and a same-title commit is a no-op.
  const songTitle = useEditorStore((s) => s.songTitle);
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  // Library-tags lane: the working song's tags ride the editor store
  // (the ONE setSongTags action — the settings dialog dispatches the
  // same action for the working song through libraryStore).
  const songTags = useEditorStore((s) => s.songTags);
  const libraryItems = useLibraryState().items;
  const tagSuggestions = listLibraryTags(libraryItems);
  const commitTitle = () => {
    const draft = titleDraft;
    setTitleDraft(null);
    if (draft === null) {
      return;
    }
    const trimmed = draft.trim();
    if (trimmed !== '' && trimmed !== songTitle) {
      editorStore.getState().renameCurrentSong(trimmed);
    }
  };
  // Sidebar song-metadata lane (owner ruling — 05 FR-12.3
  // amendment): Artist + Copyright ride the SAME store actions the
  // settings dialog routes the working song through
  // (libraryStore.setSongArtist / setSongCopyright land on
  // editorStore.setSongArtist / setSongCopyright — one source of
  // truth, no second semantics). Empty posture: the inputs show ''
  // for absent (null) and the store's normalizers own the rule
  // (trim; empty = unattributed / absent — null, never ''). Commit
  // posture mirrors the title field (the draft stages, blur/Enter
  // commits); the store's no-op gate is what keeps an identical
  // re-commit honest (no undo entry, no autosave schedule).
  const songArtist = useEditorStore((s) => s.songArtist);
  const [artistDraft, setArtistDraft] = useState<string | null>(null);
  const songCopyright = useEditorStore((s) => s.songCopyright);
  const [copyrightDraft, setCopyrightDraft] = useState<string | null>(null);
  const commitArtist = () => {
    const draft = artistDraft;
    setArtistDraft(null);
    if (draft === null) {
      return;
    }
    editorStore.getState().setSongArtist(draft);
  };
  const commitCopyright = () => {
    const draft = copyrightDraft;
    setCopyrightDraft(null);
    if (draft === null) {
      return;
    }
    editorStore.getState().setSongCopyright(draft);
  };
  const [tsRefusal, setTsRefusal] = useState<string | null>(null);
  const changeOpeningTimeSignature = (
    numerator: number,
    denominator: number,
  ) => {
    const applied = editorStore
      .getState()
      .setTimeSignatureAt(0, numerator, denominator);
    setTsRefusal(
      applied
        ? null
        : 'The notes already entered do not fit the new signature — ' +
            'adjust them first or pick a grid they fit.',
    );
  };
  const key = useEditorStore((s) => effectiveKeyAt(s, 0));
  const openingSignature = `${opening.numerator}/${opening.denominator}`;
  const signatureOptions = SIGNATURE_OPTIONS.includes(openingSignature)
    ? SIGNATURE_OPTIONS
    : [openingSignature, ...SIGNATURE_OPTIONS];
  // Selectors must return stable references (useEditorStore's
  // contract) — the raw lists are selected and filtered in the
  // render body, NOT inside the selector (a fresh array per call
  // breaks Object.is snapshot stability).
  const timeSignatureEvents = useEditorStore((s) => s.document.timeSignatures);
  const keySignatureEvents = useEditorStore((s) => s.document.keySignatures);
  // "Mid-song changes" lists CHANGES only (measure > 0): the m0
  // anchors are the opening signature/key, shown in their own rows
  // above (FR-12.7.2 puts the opening signature on the first system;
  // the Song section mirrors the opening values).
  const timeSignatureChanges = timeSignatureEvents.filter(
    (event) => event.measureIndex > 0,
  );
  const keyChanges = (keySignatureEvents ?? []).filter(
    (event) => event.measureIndex > 0,
  );
  return (
    <>
      {/* P1.11 "create song" (FR-3.1.1 minimal scope): a fresh empty
          working song on the registry's default guitar preset. The
          full new-song dialog (title + instrument picker) and the
          song switcher arrive with the P2 library (P2.9). */}
      <div class="prop-row">
        <span class="prop-key">Title</span>
        <input
          type="text"
          data-testid="song-title-input"
          aria-label="Song title"
          value={titleDraft ?? songTitle}
          onChange={(event) =>
            setTitleDraft((event.target as HTMLInputElement).value)
          }
          onBlur={commitTitle}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              (event.target as HTMLInputElement).blur();
            }
          }}
        />
      </div>
      {/* Library-tags lane (owner ruling): the same chip field the
          settings dialog wears — type + Enter creates, ✕ removes;
          the ONE store action owns normalization + undo. */}
      <div class="prop-row prop-row-tags">
        <span class="prop-key">Tags</span>
        <TagChipField
          tags={songTags}
          onTagsChange={(next) => editorStore.getState().setSongTags(next)}
          suggestions={tagSuggestions}
          testIdPrefix="sidebar-song"
        />
      </div>
      {/* Sidebar song-metadata lane (owner ruling): Artist +
          Copyright — compact rows in the section's house field
          styling (the title row's pattern: prop-key + full-width
          input), the SAME store actions the settings dialog rides.
          Comments stay dialog-only, album latent, slug dialog-only
          (the 05 FR-12.3 amendment carries the ruling). */}
      <div class="prop-row">
        <span class="prop-key">Artist</span>
        <input
          type="text"
          data-testid="sidebar-song-artist-input"
          aria-label="Song artist"
          value={artistDraft ?? songArtist ?? ''}
          onChange={(event) =>
            setArtistDraft((event.target as HTMLInputElement).value)
          }
          onBlur={commitArtist}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              (event.target as HTMLInputElement).blur();
            }
          }}
        />
      </div>
      <div class="prop-row">
        <span class="prop-key">Copyright</span>
        <input
          type="text"
          data-testid="sidebar-song-copyright-input"
          aria-label="Song copyright"
          value={copyrightDraft ?? songCopyright ?? ''}
          onChange={(event) =>
            setCopyrightDraft((event.target as HTMLInputElement).value)
          }
          onBlur={commitCopyright}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              (event.target as HTMLInputElement).blur();
            }
          }}
        />
      </div>
      {/* ONE dropdown per song-level property (owner review: separate
          "Change" rows were noise). Tempo lives in the status bar and
          the track list speaks for itself, so the Song section no
          longer restates them. */}
      <div class="prop-row">
        <span class="prop-key">Time signature</span>
        <select
          data-testid="song-time-signature"
          aria-label="Song time signature"
          value={openingSignature}
          onChange={(event) => {
            const [numerator, denominator] = (
              event.target as HTMLSelectElement
            ).value
              .split('/')
              .map(Number);
            changeOpeningTimeSignature(numerator, denominator);
          }}
        >
          {signatureOptions.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </div>
      {tsRefusal !== null ? (
        <p class="auth-form-error" role="alert" data-testid="song-ts-refusal">
          {tsRefusal}
        </p>
      ) : null}
      {/* Key dropdown order (owner question, chord-list ordering
          lane — answered in code): the options render
          KEY_SIGNATURE_VOCABULARY's OWN order, which IS the circle
          of fifths (sharps side, then flats side, 'C' once) — an
          understood order, so it is KEPT as-is (no alphabetical
          sort; the CHORD lists sort, the key list deliberately does
          not — 05 FR-11.2 amendment). */}
      <div class="prop-row">
        <span class="prop-key">Key</span>
        <select
          data-testid="song-key"
          aria-label="Song key"
          value={key ?? NO_KEY_VALUE}
          onChange={(event) => {
            const value = (event.target as HTMLSelectElement).value;
            if (value === NO_KEY_VALUE) {
              editorStore.getState().removeKeySignatureAt(0);
            } else {
              editorStore.getState().setKeySignatureAt(0, value);
            }
          }}
        >
          <option value={NO_KEY_VALUE}>—</option>
          {KEY_SIGNATURE_VOCABULARY.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </div>
      {timeSignatureChanges.length > 0 || keyChanges.length > 0 ? (
        <div class="song-changes" data-testid="song-changes">
          <span class="prop-key">Mid-song changes</span>
          <ul>
            {timeSignatureChanges.map((event) => (
              <li key={`ts-${event.measureIndex}`}>
                m{event.measureIndex + 1}: {event.numerator}/{event.denominator}
              </li>
            ))}
            {keyChanges.map((event) => (
              <li key={`key-${event.measureIndex}`}>
                m{event.measureIndex + 1}: key {event.key}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

function ChordLibrarySection() {
  const armedChordSymbol = useEditorStore((s) => s.armedChordSymbol);
  // P5.16: the library section consumes the MERGED library (built-ins
  // + custom chords; custom wins name collisions) — the same list the
  // chord dialog's palette shows.
  const customChords = useCustomChords();
  // Memoized on the custom list (review-round perf): the section
  // re-renders per store mutation / editor keystroke elsewhere —
  // rebuilding the merged library every render is waste the memo
  // removes (customChords is identity-stable between mutations).
  // Display order (owner lane, chord-list ordering): the GRID
  // renders the merged list ALPHABETICALLY through the shared
  // helper (05 FR-11.2 amendment); custom entries join the sorted
  // display list — the merge rule's own order is unchanged and the
  // source arrays are never mutated (sorting is display-only).
  const mergedShapes = useMemo(
    () =>
      sortChordShapesForDisplay(
        mergeChordLibrary(BUILT_IN_CHORD_LIBRARY, customChords),
      ),
    [customChords],
  );
  // Owner review: the library belongs to the SELECTED track's
  // instrument + tuning — glyphs re-voice per tuning (core helpers)
  // and the section states what it diagrams for.
  const track = useEditorStore(selectedTrackOf);
  // Owner review: the diagram follows the instrument's chord-book
  // convention (banjo omits the 5th drone string) as well as the
  // track's tuning.
  // Review round 713552c follow-up: the sidebar rides the SHARED
  // helper (chordVoicing.diagramTuningForTrack — the same derivation
  // the chord dialogs consume) so the reference implementation and
  // its consumers can no longer drift apart.
  const tuning = diagramTuningForTrack(track);
  const instrumentName =
    listInstrumentDefinitions().find(
      (definition) => definition.id === track.instrument.instrumentId,
    )?.name ?? track.instrument.instrumentId;
  const chordLayoutOrder = layoutStringOrder(
    track.instrument.instrumentId,
    tuning.strings.length,
  );
  const tuningLabel =
    tuning.names !== undefined
      ? chordLayoutOrder.map((index) => tuning.names![index]).join(' ')
      : `${tuning.strings.length} strings, custom`;
  return (
    <>
      {armedChordSymbol !== null ? (
        <p class="chord-library-armed" data-testid="chord-library-armed">
          Armed: {armedChordSymbol} — click a score position (Esc cancels).
        </p>
      ) : null}
      <div class="prop-row" data-testid="chord-library-tuning">
        <span class="prop-key">Diagrammed for</span>
        <span>
          {instrumentName} ({tuningLabel})
        </span>
      </div>
      <div class="chord-library-grid" data-testid="chord-library-grid">
        {mergedShapes.map((shape) => {
          // Review round 76dcb75 fix: the derivation measures the
          // shape's pitch classes against the shape's OWN authoring
          // reference (a banjo-authored custom shape stops being
          // measured against the guitar box — the sidebar showed a
          // non-chord diagram for it). Same third argument the
          // dialogs pass; the type flows from MergedChordShape.
          const diagramShape = deriveShapeForTuning(
            shape,
            tuning,
            shape.authoring?.tuning,
          );
          return (
            <button
              key={shape.name}
              type="button"
              class={`chord-library-item${
                armedChordSymbol === shape.name ? ' armed' : ''
              }`}
              data-testid={`chord-library-${shape.name}`}
              aria-pressed={armedChordSymbol === shape.name}
              title={`Insert ${shape.name} — click, then click a score position`}
              onClick={() =>
                editorStore
                  .getState()
                  .armChordSymbol(
                    armedChordSymbol === shape.name ? null : shape.name,
                  )
              }
            >
              <ChordDiagramGlyph shape={diagramShape} />
            </button>
          );
        })}
      </div>
    </>
  );
}

export function Sidebar() {
  const bodies: Record<SidebarSectionId, JSX.Element> = {
    tracks: <TracksSection />,
    'selected-track': <SelectedTrackSection />,
    song: <SongSection />,
    'chord-library': <ChordLibrarySection />,
  };
  return (
    <aside class="sidebar" data-zone="sidebar">
      {SECTION_TITLES.map(({ id, title }) => (
        <Section key={id} id={id} title={title}>
          {bodies[id]}
        </Section>
      ))}
    </aside>
  );
}
