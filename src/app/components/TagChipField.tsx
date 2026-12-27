/**
 * Tag chip field (library-tags lane; 05 FR-1.2 amendment).
 *
 * The ONE chip-editing UI both surfaces wear (owner ruling: "the song
 * settings dialog makes sense... and wouldn't hurt to allow them on
 * the sidebar too"): a list of chips with a ✕ remover, plus a draft
 * input where type + Enter creates the tag (create-on-use — no tag
 * registry exists; the suggestions are the library's vocabulary, not
 * a gate). The component owns NO mutation policy: it composes the
 * next list ([...tags, draft] on Enter, filter on ✕) and hands it to
 * the consumer, which dispatches the ONE store action
 * (editorStore.setSongTags — the settings dialog routes through
 * libraryStore.setSongTags for the working song). One action, two
 * surfaces: they cannot disagree.
 *
 * Suggestions: the consumer supplies the library-wide vocabulary
 * (listLibraryTags — sorted); the field filters out the tags already
 * on the song and renders them as a native <datalist> (the browser's
 * own suggestion affordance — the spelling-drift guard; an e2e pin
 * reads the option order straight from the DOM).
 *
 * Judgment call (reported): Enter on a draft that normalizes to an
 * existing tag (case-sensitive exact match after trim) does NOT
 * duplicate the chip — the draft clears and the list stands (the
 * store's normalize would dedupe it anyway; clearing the draft here
 * keeps the chip list honest before the round trip).
 */

import { useState } from 'preact/hooks';

export interface TagChipFieldProps {
  /** The current tag list (the consumer's source of truth — editor
   *  state for the sidebar, staged dialog state for the settings
   *  dialog). */
  readonly tags: readonly string[];
  /** Compose-and-dispatch: the next list (NOT normalized — the
   *  store action owns normalization; the field only avoids mints
   *  that would obviously no-op). */
  readonly onTagsChange: (tags: readonly string[]) => void;
  /** The library-wide vocabulary (sorted — listLibraryTags). */
  readonly suggestions: readonly string[];
  /** testid prefix: `${prefix}-tag-input`, `${prefix}-tag-chip-<tag>`,
   *  `${prefix}-tag-remove`, `${prefix}-tag-suggestions`. */
  readonly testIdPrefix: string;
  readonly disabled?: boolean;
}

export function TagChipField({
  tags,
  onTagsChange,
  suggestions,
  testIdPrefix,
  disabled = false,
}: TagChipFieldProps) {
  const [draft, setDraft] = useState('');
  const datalistId = `${testIdPrefix}-tag-suggestions`;

  const commitDraft = (): void => {
    const trimmed = draft.trim();
    setDraft('');
    if (trimmed === '') {
      return;
    }
    // Exact-match dedupe before the round trip (judgment call above).
    if (tags.includes(trimmed)) {
      return;
    }
    onTagsChange([...tags, trimmed]);
  };

  const removeTag = (tag: string): void => {
    onTagsChange(tags.filter((candidate) => candidate !== tag));
  };

  // Suggestions = the library vocabulary minus what the song already
  // wears (re-suggesting a chip is noise).
  const offered = suggestions.filter((tag) => !tags.includes(tag));

  return (
    <div class="tag-chip-field" data-testid={`${testIdPrefix}-tags`}>
      <div class="tag-chips" data-testid={`${testIdPrefix}-tag-chips`}>
        {tags.length === 0 ? (
          <span class="tag-chips-empty">No tags</span>
        ) : (
          tags.map((tag) => (
            <span
              key={tag}
              class="tag-chip"
              data-testid={`${testIdPrefix}-tag-chip-${tag}`}
            >
              {tag}
              <button
                type="button"
                class="tag-chip-remove"
                aria-label={`Remove tag ${tag}`}
                title={`Remove tag ${tag}`}
                data-testid={`${testIdPrefix}-tag-remove`}
                disabled={disabled}
                onClick={() => removeTag(tag)}
              >
                ✕
              </button>
            </span>
          ))
        )}
      </div>
      <input
        type="text"
        class="tag-chip-input"
        data-testid={`${testIdPrefix}-tag-input`}
        placeholder="Add a tag…"
        aria-label="Add a tag (Enter to create)"
        list={datalistId}
        value={draft}
        disabled={disabled}
        onInput={(event) => setDraft((event.target as HTMLInputElement).value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation(); // never submits the dialog form
            commitDraft();
          }
        }}
      />
      {offered.length > 0 && (
        <datalist
          id={datalistId}
          data-testid={`${testIdPrefix}-tag-suggestions`}
        >
          {offered.map((tag) => (
            <option key={tag} value={tag} />
          ))}
        </datalist>
      )}
    </div>
  );
}
