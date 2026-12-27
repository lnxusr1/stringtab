/**
 * Song settings dialog (P2.9; FR-1.2.2 rename + FR-1.2.5 slug edit;
 * library-tags lane: FR-1.2 amendment; artist lane: FR-1.2
 * amendment — owner report: "I don't see a way to edit the Artist
 * entry."; comments/copyright lane: owner request — "and I think
 * there should be comments and perhaps copyright as well.").
 *
 * One dialog, six fields: the title (rename), the artist (the
 * owner's missing surface — library rows ALWAYS displayed it,
 * FR-1.2.1, but nothing wrote it), the COMMENTS textarea + the
 * COPYRIGHT input (the TEF header text the reference corpus carries
 * — Ban-AngelineBaker-Bas.tef's header fields; they graduated from
 * the device-local import sidecar to the song record), the slug
 * (FR-1.2.5 "Edit song slug (song settings)") and the tag chip field
 * (owner ruling: "the song settings dialog makes sense..."). Live
 * mirror validation (validation.ts — the auth views' pattern:
 * client mirror, server authoritative) so the FR-1.2.5 `slug_taken`
 * error state is visible BEFORE the write instead of at drain time
 * (where it would quarantine, SY-7). ALBUM is the latent sibling
 * field: nothing displays it today, so no field ships for it (06
 * ledger follow-up).
 *
 * Tags ride the SAME Save flow (owner ruling: type + Enter creates
 * the chip, × removes it; Save commits the whole dialog): the chip
 * field stages the list (TagChipField — the shared UI the sidebar
 * also wears) and Save dispatches libraryStore.setSongTags, which
 * routes the working song to the editor store's ONE action (the
 * sidebar dispatches that action directly — one action, two
 * surfaces, no disagreement possible). Suggestions are the library
 * vocabulary (listLibraryTags — sorted).
 *
 * Save semantics: only CHANGED fields ride the sync write feed — an
 * unchanged title queues nothing, an unchanged slug queues nothing,
 * an unchanged tag list queues nothing (the store enforces both;
 * the dialog just disables Save when nothing changed). Comments and
 * copyright join the same gates (RAW comparison — the artist
 * posture: a padded "identical" value reaches the store, and the
 * store's no-op gate is what keeps it honest). On a rejected write
 * the error surfaces (store) and the dialog stays open for the fix.
 */

import { useLayoutEffect, useState } from 'preact/hooks';
import type { LibrarySongItem } from './songList';
import { listLibraryTags } from './songList';
import { slugError, slugTakenError, titleError } from './validation';
import { normalizeSongTags, songTagsEqual } from './tags';
import { useLibraryState } from './libraryStore';
import { TagChipField } from '../components/TagChipField';

export interface SongSettingsDialogProps {
  readonly song: LibrarySongItem;
  /** The OTHER songs' slugs (FR-1.2.5 uniqueness mirror — re-taking
   *  your own slug is always fine). */
  readonly otherSlugs: readonly (string | null)[];
  readonly onClose: () => void;
}

export function SongSettingsDialog({
  song,
  otherSlugs,
  onClose,
}: SongSettingsDialogProps) {
  const library = useLibraryState();
  const [title, setTitle] = useState(song.title);
  // Artist lane: the raw draft — the store's normalizer owns the
  // trim/empty rule (the gate compares RAW so a padded re-save is
  // possible; the store's no-op gate is what keeps it honest).
  const [artist, setArtist] = useState(song.artist ?? '');
  // Comments/copyright lane: the same raw-draft posture as the artist
  // (comments run long — the textarea stages the whole draft; the
  // store's normalizer owns trim/empty-on-write).
  const [comments, setComments] = useState(song.comments ?? '');
  const [copyright, setCopyright] = useState(song.copyright ?? '');
  const [slug, setSlug] = useState(song.slug ?? '');
  // Library-tags lane: the chip field stages the list (the dialog's
  // own state until Save commits it — Cancel drops the draft like
  // every other staged field).
  const [tags, setTags] = useState<readonly string[]>(() =>
    normalizeSongTags(song.tags ?? []),
  );
  // Suggestions: the library-wide vocabulary, sorted (listLibraryTags
  // — the same list the toolbar dropdown reads).
  const suggestions = listLibraryTags(library.items);

  const liveTitleError = titleError(title);
  const liveSlugError = slugError(slug);
  const liveTakenError =
    liveSlugError === null && slug !== (song.slug ?? '')
      ? slugTakenError(slug, otherSlugs)
      : null;

  // Escape closes the dialog (the FR-7.4 shortcut table's claim —
  // "Close overlays and dialogs" — made true for THIS dialog too),
  // EXCEPT while a write is in flight (Cancel's posture). Outside-
  // click deliberately does NOT dismiss (a stray click would drop
  // the in-progress edits without warning — Cancel is explicit).
  // useLayoutEffect: the useDismiss lesson (passive effects flush a
  // frame late — a fast Escape would miss the listener).
  useLayoutEffect(() => {
    if (library.busy) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [library.busy, onClose]);
  const titleInvalid = liveTitleError !== null;
  const slugInvalid = liveSlugError !== null || liveTakenError !== null;

  const titleChanged = title.trim() !== song.title;
  // Artist lane: RAW comparison (the slug posture — no trim mirror;
  // no validation family beyond trim): a padded "identical" value
  // reaches the store, and the store's no-op gate is what mints no
  // undo entry / schedules no commit for it (the e2e pin).
  const artistChanged = artist !== (song.artist ?? '');
  // Comments/copyright lane: the same RAW posture as the artist.
  const commentsChanged = comments !== (song.comments ?? '');
  const copyrightChanged = copyright !== (song.copyright ?? '');
  const slugChanged = slug !== (song.slug ?? '');
  const tagsChanged = !songTagsEqual(tags, song.tags ?? []);
  const nothingChanged =
    !titleChanged &&
    !artistChanged &&
    !commentsChanged &&
    !copyrightChanged &&
    !slugChanged &&
    !tagsChanged;

  const save = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (titleInvalid || slugInvalid || nothingChanged || library.busy) {
      return;
    }
    if (titleChanged) {
      const renamed = await library.renameSong(song.id, title);
      if (!renamed) {
        return; // the store carries the error; stay open for the fix
      }
    }
    if (artistChanged) {
      // Artist lane: the ONE store action (libraryStore routes the
      // working song to editorStore.setSongArtist — same discipline
      // as the tags field below).
      const attributed = await library.setSongArtist(song.id, artist);
      if (!attributed) {
        return;
      }
    }
    if (commentsChanged) {
      // Comments/copyright lane: the ONE store actions (libraryStore
      // routes the working song to editorStore.setSongComments /
      // setSongCopyright — same discipline as the artist field).
      const commented = await library.setSongComments(song.id, comments);
      if (!commented) {
        return;
      }
    }
    if (copyrightChanged) {
      const credited = await library.setSongCopyright(song.id, copyright);
      if (!credited) {
        return;
      }
    }
    if (slugChanged) {
      const edited = await library.editSlug(song.id, slug);
      if (!edited) {
        return;
      }
    }
    if (tagsChanged) {
      // Library-tags lane: the ONE store action (libraryStore routes
      // the working song to editorStore.setSongTags — the sidebar
      // dispatches the same action).
      const tagged = await library.setSongTags(song.id, tags);
      if (!tagged) {
        return;
      }
    }
    onClose();
  };

  return (
    <div
      class="settings-backdrop"
      data-testid="song-settings-dialog"
      role="dialog"
      aria-modal="true"
      aria-label={`Song settings: ${song.title}`}
    >
      <form class="settings-card" onSubmit={save}>
        <h2 class="settings-title">Song settings</h2>

        <label class="auth-field">
          <span class="auth-field-label">Title</span>
          <input
            type="text"
            value={title}
            aria-invalid={titleInvalid}
            data-testid="song-settings-title-input"
            onInput={(event) =>
              setTitle((event.target as HTMLInputElement).value)
            }
          />
          {titleInvalid && (
            <span
              class="auth-field-error"
              data-testid="song-settings-title-error"
            >
              {liveTitleError}
            </span>
          )}
        </label>

        {/* Artist lane (owner report): the field the library row
            already displayed but nothing wrote. Empty = unattributed
            (the row's em-dash); the store normalizes (trim). */}
        <label class="auth-field">
          <span class="auth-field-label">Artist</span>
          <input
            type="text"
            value={artist}
            data-testid="song-settings-artist-input"
            onInput={(event) =>
              setArtist((event.target as HTMLInputElement).value)
            }
          />
          <span class="auth-field-hint" data-testid="song-settings-artist-hint">
            Who performed it — empty leaves the song unattributed.
          </span>
        </label>

        {/* Comments/copyright lane (owner request): the TEF header
            text — the reference fixture carries its tuning/capo/key
            prose in the header's comments field. COMMENTS is a
            textarea (comments run long; multi-line); COPYRIGHT is an
            input. Empty = absent (the store's normalizer owns the
            trim rule — no validation family beyond trim). */}
        <label class="auth-field">
          <span class="auth-field-label">Comments</span>
          <textarea
            rows={3}
            value={comments}
            data-testid="song-settings-comments-input"
            onInput={(event) =>
              setComments((event.target as HTMLTextAreaElement).value)
            }
          />
          <span
            class="auth-field-hint"
            data-testid="song-settings-comments-hint"
          >
            Tuning, capo and performance notes — the .tef header carries them
            along on export. Empty leaves the field off.
          </span>
        </label>

        <label class="auth-field">
          <span class="auth-field-label">Copyright</span>
          <input
            type="text"
            value={copyright}
            data-testid="song-settings-copyright-input"
            onInput={(event) =>
              setCopyright((event.target as HTMLInputElement).value)
            }
          />
          <span
            class="auth-field-hint"
            data-testid="song-settings-copyright-hint"
          >
            Rights line for the song — empty leaves it off the export.
          </span>
        </label>

        <label class="auth-field">
          <span class="auth-field-label">Slug</span>
          <input
            type="text"
            value={slug}
            aria-invalid={slugInvalid}
            data-testid="song-settings-slug-input"
            onInput={(event) =>
              setSlug((event.target as HTMLInputElement).value)
            }
          />
          {/* FR-1.2.5 error state: shape violation OR slug_taken —
              the taken mirror is the demoable P2 state (06 exit:
              "FR-1.2.5's slug edit + slug_taken error demoable at
              P2"); the server stays authoritative (a race lands as
              drain-time slug_taken → quarantine, SY-7). */}
          {liveSlugError !== null && (
            <span
              class="auth-field-error"
              data-testid="song-settings-slug-error"
            >
              {liveSlugError}
            </span>
          )}
          {liveSlugError === null && liveTakenError !== null && (
            <span
              class="auth-field-error"
              data-testid="song-settings-slug-error"
              data-slug-taken="true"
            >
              {liveTakenError}
            </span>
          )}
          {slugInvalid === false && (
            <span class="auth-field-hint" data-testid="song-settings-slug-hint">
              URL-safe (lowercase a-z, digits, "-" or "_"), 3-64 chars, unique
              per username.
            </span>
          )}
        </label>

        {/* Library-tags lane (owner ruling): the chip field — type +
            Enter creates, ✕ removes, suggestions from the library's
            tags. Save commits the staged list with the other fields. */}
        <div class="auth-field">
          <span class="auth-field-label">Tags</span>
          <TagChipField
            tags={tags}
            onTagsChange={(next) => setTags(normalizeSongTags(next))}
            suggestions={suggestions}
            testIdPrefix="song-settings"
            disabled={library.busy}
          />
          <span class="auth-field-hint" data-testid="song-settings-tags-hint">
            Type a tag and press Enter. Removing a tag never removes the song.
          </span>
        </div>

        {library.error !== null && (
          <p
            class="auth-form-error"
            role="alert"
            data-testid="song-settings-error"
          >
            {library.error}
          </p>
        )}

        <div class="settings-actions">
          <button
            type="submit"
            class="auth-submit"
            disabled={
              titleInvalid || slugInvalid || nothingChanged || library.busy
            }
            data-testid="song-settings-save"
          >
            Save
          </button>
          <button
            type="button"
            data-testid="song-settings-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
