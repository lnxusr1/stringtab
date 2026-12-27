/**
 * Library tags — the pure normalization layer (library-tags lane;
 * 05 FR-1.2 amendment).
 *
 * Tags are LIBRARY-LEVEL metadata on the song record (03 `Song`):
 * trimmed, non-empty, deduped ON WRITE (owner ruling: "tags on the
 * song record (string[] — trimmed, non-empty, deduped on write)").
 * They are NOT part of the TEF file format (the .tef stays tag-free,
 * like the import meta) and NOT part of the document model — the
 * record carries them, the sync feed carries them, and the backup
 * envelope carries them.
 *
 * ONE normalizer for every write surface (the settings dialog, the
 * sidebar chip field, the import batch tag, the restore path, the
 * server mirror): trim each entry, drop empties, dedupe by exact
 * string (case-SENSITIVE — 'rock' and 'Rock' are different tags
 * until a future lane says otherwise; the dropdown/suggestions sort
 * is what keeps the vocabulary tidy), preserving FIRST-occurrence
 * order. No cap here: the server carries the structural bounds
 * (SongService::MAX_TAG_LENGTH / MAX_TAGS_PER_SONG); the UI stays
 * permissive and the server stays authoritative.
 *
 * Defensive by construction (SR-4 posture — records come back from
 * IDB/JSON): non-array input normalizes to [], non-string entries are
 * dropped, so a corrupt legacy record degrades to "untagged" instead
 * of poisoning the list.
 */

/** Normalize a raw tag list for WRITE: trim, drop empties, dedupe
 *  (first-occurrence order). Accepts anything (defensive); returns a
 *  frozen, fresh array — callers never share a mutable reference with
 *  the store or a record. */
export function normalizeSongTags(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) {
    return Object.freeze([]);
  }
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') {
      continue;
    }
    const trimmed = entry.trim();
    if (trimmed === '' || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    tags.push(trimmed);
  }
  return Object.freeze(tags);
}

/** Element-wise equality after normalization (undefined counts as
 *  the empty list — a record with no tags field equals []). Used by
 *  the no-op gates (the store action refuses to mint an undo entry
 *  for an identical list) and the drain race guard. */
export function songTagsEqual(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  const a = left ?? [];
  const b = right ?? [];
  return a.length === b.length && a.every((tag, index) => tag === b[index]);
}

/** Artist lane (05 FR-1.2 amendment): normalize a raw artist field
 *  for WRITE — trim; EMPTY (or whitespace-only) input is
 *  UNATTRIBUTED: null, never ''. The artist sibling of
 *  normalizeSongTags — same family (song-record metadata), same
 *  ONE-rule discipline: the editor store's setSongArtist action and
 *  the library route normalize through THIS function, so the two
 *  write paths can never disagree. Defensive by construction (SR-4
 *  posture — records come back from IDB/JSON): non-string input
 *  degrades to unattributed instead of poisoning the record. */
export function normalizeSongArtist(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

/** The shared core of the header-text normalizers below: trim; EMPTY
 *  (or whitespace-only) is ABSENT — null, never ''. Non-string input
 *  degrades to absent (the SR-4 posture — records come back from
 *  IDB/JSON). ONE rule, two fields (comments + copyright): the
 *  named wrappers below keep the call sites honest about WHICH
 *  field they normalize while the rule stays DRY. */
function normalizeSongHeaderField(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

/** Comments/copyright lane (owner request: "and I think there should
 *  be comments and perhaps copyright as well."): normalize a raw
 *  COMMENTS field for WRITE — trim; empty = absent (null, never '').
 *  The TEF header's comments field (the reference fixture carries
 *  "Basic Banjo,Key of D, Drop C Tuning- Capo 2" there — 04 §header
 *  mapping) graduated from the device-local import sidecar to the
 *  song record. No cap here: the server carries the structural bound
 *  (SongService::MAX_COMMENTS_LENGTH) and the UI stays permissive —
 *  the tags discipline, verbatim. Defensive by construction (SR-4
 *  posture): non-string input degrades to absent. */
export function normalizeSongComments(
  raw: string | null | undefined,
): string | null {
  return normalizeSongHeaderField(raw);
}

/** Comments/copyright lane: normalize a raw COPYRIGHT field for
 *  WRITE — the SAME rule as {@link normalizeSongComments} (trim;
 *  empty = absent — null, never ''), the named sibling for the TEF
 *  header's copyright field. Server bound:
 *  SongService::MAX_COPYRIGHT_LENGTH. */
export function normalizeSongCopyright(
  raw: string | null | undefined,
): string | null {
  return normalizeSongHeaderField(raw);
}
