/**
 * Account backup envelope (P2.9; 05 FR-1.2.4 + 03 §Backup/restore
 * format; pure, headless-testable).
 *
 * 03 pins the envelope: `{format: "stringtab-backup", version, account,
 * songs}` — a single versioned JSON file, distinct from per-song
 * `.tef`. (The doc pins version 1; the library-tags lane bumped the
 * constant to 2 for the songs' `tags` field, and the
 * comments/copyright lane bumped it to 3 for the songs' `comments`/
 * `copyright` fields — see BACKUP_VERSION for the recorded ruling.)
 * The `account` field holds PROVENANCE metadata
 * only ({username, displayName, email, exportedAt}) and restore
 * ignores it for identity: imported songs always become the current
 * account's songs (03 SR-5).
 *
 * Judgment call (reported): the spec's `songs: TabDocument[]` cannot
 * carry the titles its own restore rules need — "title collision
 * handling (`Song title (imported)`)" and "slug auto-derived from
 * title" both require a per-song title, and a TabDocument has none.
 * Each songs entry therefore ships `{title, artist?, album?, tags?,
 * comments?, copyright?, document}` — the TabDocument plus the
 * metadata the pinned restore semantics consume. Slugs are
 * deliberately NOT carried: restore follows the FR-1.2.2 duplicate
 * rule (server auto-derives from the title with `-2`/`-3` suffixes on
 * `slug_taken`), never the backup's original slugs. Tags ARE carried
 * (version 2 — the library-tags lane): restore writes them like
 * every other song field, and a version-1 file (no tags field)
 * restores untagged songs. Comments/copyright ARE carried (version 3
 * — the comments/copyright lane): restore writes them like every
 * other song field.
 *
 * Restore modes (03: "merges or replaces (user chooses)"):
 *  - merge   — keep the current library; each imported song becomes
 *              a NEW song (fresh client UUID); a title colliding
 *              with the target library (or an earlier import in the
 *              same batch) gains the " (imported)" suffix. Judgment
 *              call: the suffix is applied ONCE PER ENTRY (no
 *              stacking — 'X (imported) (imported)' never appears);
 *              entries colliding with each other all receive it
 *              (titles are not unique; slugs are, and the server
 *              owns slug collisions).
 *
 * Parse-time hard bounds (P2.9 review): a backup is a durable
 * artifact, not a fuzz target — file size, song count and the title
 * column bound are enforced at parse (honest errors), and titles are
 * TRIMMED like the rename path (FR-1.2.2 parity).
 *  - replace — destructive: every current song is deleted (outbox
 *              delete ops / local-only removal), then the backup's
 *              songs import exactly as in merge (no target-library
 *              title collisions remain; batch-internal collisions
 *              still get the suffix). The caller's confirmation
 *              dialog names both counts (03 SR-5 discipline).
 */

import type { TabDocument } from '../../core/model/types';
import { isDocumentValid } from '../../core/model/validate';
import { MAX_TITLE_LENGTH } from './validation';
import {
  normalizeSongComments,
  normalizeSongCopyright,
  normalizeSongTags,
} from './tags';

/** 03 §Backup/restore format — pinned envelope constants.
 *
 * VERSION 3 (comments/copyright lane — THE VERSION RULING, recorded).
 * The songs entries gained the optional `comments`/`copyright` fields.
 * The ruling was made by READING the parser's strictness (the task's
 * "bump iff strict" test):
 *   - the VERSION gate is STRICT — `parsed.version !== BACKUP_VERSION`
 *     rejects every other version (a v2 reader refuses a version-3
 *     file before it ever reads the entries);
 *   - the ENTRY parse is LENIENT — unknown entry keys are ignored
 *     (optionalMetadata/optionalTags read known fields only).
 * Consequence: additive fields WITHOUT a bump would be silently
 * dropped by an older build on restore (version matches, entries
 * lenient) — the exact failure mode the 1→2 tags bump existed to
 * prevent ("a version-1 reader must REFUSE a version-2 file, it would
 * silently drop every tag on restore"). The version gate's strictness
 * is what makes the bump EFFECTIVE: an older build REFUSES a
 * version-3 file with an honest error instead of restoring a
 * comment-less song without saying so. BUMP — and the mirror is the
 * precedent's accepted cost: this build refuses version-2 files with
 * the honest version error (the tags lane accepted the same mirror
 * for version-1 files). Version-2 files never carried the fields;
 * there is no silent compatibility path to miss. */
export const BACKUP_FORMAT = 'stringtab-backup';
export const BACKUP_VERSION = 3;

/** Parse-time hard bounds (P2.9 review item 6 — honest errors beat
 *  memory hazards). The VIEW also checks `file.size` BEFORE reading
 *  the file (the honest error arrives before the bytes land); this
 *  guard covers programmatic callers. `text.length` counts UTF-16
 *  code units — an approximation of the byte size for the JSON
 *  these files are (mostly ASCII); documented rather than silently
 *  wrong. */
export const MAX_BACKUP_FILE_BYTES = 50 * 1024 * 1024;

/** Song-count bound: the account cap (server MAX_SONGS_PER_ACCOUNT,
 *  default 500) makes a legitimate backup far smaller; this bound is
 *  a structural hazard guard with generous headroom — per-entry
 *  document validation at parse scales with the count, not a
 *  business rule. */
export const MAX_BACKUP_SONGS = 5000;

/** FR-1.2.2 duplicate title rule (the library uses it for both
 *  duplicate and, via 03, the imported-title suffix family). */
export const DUPLICATE_TITLE_SUFFIX = ' (copy)';
/** 03 restore title-collision suffix — pinned copy. */
export const IMPORTED_TITLE_SUFFIX = ' (imported)';

/** Provenance metadata (03: restore IGNORES it for identity). */
export interface BackupAccountProvenance {
  readonly username: string;
  readonly displayName: string | null;
  readonly email: string;
  /** ISO 8601 export instant. */
  readonly exportedAt: string;
}

/** One backup song: the document plus the metadata the restore rules
 *  need (see the module doc — the judgment call on `TabDocument[]`). */
export interface BackupSongEntry {
  readonly title: string;
  readonly artist?: string | null;
  readonly album?: string | null;
  /** Library-tags lane (version 2): the song's tags. Absent/empty =
   *  untagged; parse normalizes (trim/dedupe) like every write
   *  surface. Version-1 files never carry the field. */
  readonly tags?: readonly string[];
  /** Comments/copyright lane (version 3): the song's TEF header text.
   *  Absent = the record carried no value; parse normalizes (trim;
   *  empty = absent — null, the record rule) like every write
   *  surface. Version-2 files never carry the fields. */
  readonly comments?: string | null;
  readonly copyright?: string | null;
  readonly document: TabDocument;
}

/** The full envelope (03 §Backup/restore format). */
export interface BackupEnvelope {
  readonly format: typeof BACKUP_FORMAT;
  readonly version: typeof BACKUP_VERSION;
  readonly account: BackupAccountProvenance;
  readonly songs: readonly BackupSongEntry[];
}

/** A restored song after plan application (the store mints the fresh
 *  client UUID at write time — 03 SY-1). */
export interface RestoreImport {
  readonly title: string;
  readonly artist: string | null;
  readonly album: string | null;
  /** Library-tags lane: the normalized tag list (empty = untagged —
   *  the write feed carries it like every other song field). */
  readonly tags: readonly string[];
  /** Comments/copyright lane (version 3): the normalized header text
   *  (null = no value — a version-2 backup restores without it; the
   *  write feed carries it like every other song field). */
  readonly comments: string | null;
  readonly copyright: string | null;
  readonly document: TabDocument;
}

export interface RestorePlan {
  /** Song ids to delete — replace mode only (03: "replaces"). */
  readonly deletes: readonly string[];
  readonly imports: readonly RestoreImport[];
}

/** Everything that can go wrong reading a backup file, with the
 *  user-facing message (FR-1.2.4 honesty: a bad file says why). */
export class BackupParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupParseError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalMetadata(
  entry: Record<string, unknown>,
  field: 'artist' | 'album',
  label: string,
): string | null {
  const value = entry[field];
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new BackupParseError(
      `Backup ${label}: ${field} must be a string or null`,
    );
  }
  return value;
}

/** Library-tags lane (version 2): the entry's tags — absent/empty =
 *  untagged; a non-array or a non-string member is an honest parse
 *  error (a durable artifact says why, FR-1.2.4). Normalized like
 *  every write surface (trim/dedupe — the same rule the song record
 *  applies on write). */
function optionalTags(
  entry: Record<string, unknown>,
  label: string,
): readonly string[] {
  const value = entry.tags;
  if (value === undefined || value === null) {
    return Object.freeze([]);
  }
  if (!Array.isArray(value) || value.some((tag) => typeof tag !== 'string')) {
    throw new BackupParseError(
      `Backup ${label}: tags must be an array of strings`,
    );
  }
  return normalizeSongTags(value);
}

/** Comments/copyright lane (version 3): the entry's header text —
 *  absent/null = no value; a non-string is an honest parse error (the
 *  artist/album gate's vocabulary, extended to the field). Normalized
 *  like every write surface (trim; empty = absent — null, the record
 *  rule — library/tags.ts). */
function optionalHeaderField(
  entry: Record<string, unknown>,
  field: 'comments' | 'copyright',
  label: string,
): string | null {
  const value = entry[field];
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new BackupParseError(
      `Backup ${label}: ${field} must be a string or null`,
    );
  }
  return field === 'comments'
    ? normalizeSongComments(value)
    : normalizeSongCopyright(value);
}

/** Parses + validates a backup file's text. Throws {@link
 *  BackupParseError} with a user-facing message on any deviation
 *  from the 03 envelope. */
export function parseBackupEnvelope(text: string): BackupEnvelope {
  // Size guard FIRST: JSON.parse on a pathological file is the
  // memory hazard this whole guard exists to prevent.
  if (text.length > MAX_BACKUP_FILE_BYTES) {
    throw new BackupParseError(
      `The backup file is too large — over ${Math.round(
        MAX_BACKUP_FILE_BYTES / (1024 * 1024),
      )} MB is not supported.`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new BackupParseError('The file is not valid JSON.');
  }
  if (!isRecord(parsed)) {
    throw new BackupParseError('The backup file is not a JSON object.');
  }
  if (parsed.format !== BACKUP_FORMAT) {
    throw new BackupParseError(
      'This is not a StringTab backup file (expected format "stringtab-backup").',
    );
  }
  if (parsed.version !== BACKUP_VERSION) {
    throw new BackupParseError(
      `Unsupported backup version ${String(parsed.version)} (this build reads version ${BACKUP_VERSION}).`,
    );
  }
  if (!isRecord(parsed.account)) {
    throw new BackupParseError(
      'The backup is missing its account provenance block.',
    );
  }
  if (!Array.isArray(parsed.songs)) {
    throw new BackupParseError('The backup is missing its songs list.');
  }
  if (parsed.songs.length > MAX_BACKUP_SONGS) {
    throw new BackupParseError(
      `The backup holds ${parsed.songs.length} songs — over ${MAX_BACKUP_SONGS} is not supported.`,
    );
  }

  const songs: BackupSongEntry[] = [];
  parsed.songs.forEach((entry, index) => {
    if (!isRecord(entry)) {
      throw new BackupParseError(`Backup song ${index + 1} is not an object.`);
    }
    if (typeof entry.title !== 'string' || entry.title.trim() === '') {
      throw new BackupParseError(
        `Backup song ${index + 1} has no usable title.`,
      );
    }
    // Trim parity with the rename path (FR-1.2.2 — the review's
    // footnote: restore trims titles like rename does) + the
    // column bound the server enforces (VARCHAR(200)).
    const title = entry.title.trim();
    if (title.length > MAX_TITLE_LENGTH) {
      throw new BackupParseError(
        `Backup song ${index + 1} has a title over ${MAX_TITLE_LENGTH} characters.`,
      );
    }
    const document = entry.document;
    if (!isRecord(document) || !Array.isArray(document.tracks)) {
      throw new BackupParseError(
        `Backup song ${index + 1} has no usable document.`,
      );
    }
    // The same validator the cache uses (SR-4 posture): a document
    // that cannot render is not importable. The validator can THROW
    // on deeply broken input — a throw is just "invalid".
    let valid = false;
    try {
      valid = isDocumentValid(document as unknown as TabDocument);
    } catch {
      valid = false;
    }
    if (!valid) {
      throw new BackupParseError(
        `Backup song ${index + 1} ("${entry.title}") has an invalid document.`,
      );
    }
    songs.push({
      title,
      artist: optionalMetadata(entry, 'artist', `song ${index + 1}`),
      album: optionalMetadata(entry, 'album', `song ${index + 1}`),
      tags: optionalTags(entry, `song ${index + 1}`),
      comments: optionalHeaderField(entry, 'comments', `song ${index + 1}`),
      copyright: optionalHeaderField(entry, 'copyright', `song ${index + 1}`),
      document: document as unknown as TabDocument,
    });
  });

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    account: {
      username:
        typeof parsed.account.username === 'string'
          ? parsed.account.username
          : '',
      displayName:
        typeof parsed.account.displayName === 'string'
          ? parsed.account.displayName
          : null,
      email:
        typeof parsed.account.email === 'string' ? parsed.account.email : '',
      exportedAt:
        typeof parsed.account.exportedAt === 'string'
          ? parsed.account.exportedAt
          : '',
    },
    songs,
  };
}

/** Serializes an envelope for download (stable key order — the file
 *  is a durable artifact, deterministic bytes help diffing). */
export function serializeBackupEnvelope(envelope: BackupEnvelope): string {
  return JSON.stringify(envelope, null, 2);
}

/** Builds the envelope from library songs + account provenance (the
 *  export path). */
export function buildBackupEnvelope(
  account: BackupAccountProvenance,
  songs: readonly BackupSongEntry[],
): BackupEnvelope {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    account,
    songs,
  };
}

/** A song as the restore plan sees the target library. */
export interface ExistingSongView {
  readonly id: string;
  readonly title: string;
}

/** Applies the 03 restore semantics (see the module doc): mode
 *  selection, title-collision suffixes, replace-mode deletes. Pure —
 *  the store executes the plan. */
export function planRestore(
  entries: readonly BackupSongEntry[],
  existing: readonly ExistingSongView[],
  mode: 'merge' | 'replace',
): RestorePlan {
  // Replace wipes the target library first (03: "replaces"), so the
  // collision set starts EMPTY; merge collides against what is
  // there. Batch-internal collisions collide in BOTH modes (the
  // "seen" set accumulates final titles as imports plan out).
  const takenTitles = new Set(
    mode === 'replace' ? [] : existing.map((song) => song.title),
  );

  const imports: RestoreImport[] = entries.map((entry) => {
    let title = entry.title;
    if (takenTitles.has(title)) {
      // 03 pinned copy: "Song title (imported)" — applied ONCE
      // (judgment call; see the module doc). Stacking guard (the
      // review probe case): a raw title that is ITSELF a suffixed
      // variant — a backup holding both 'X' and 'X (imported)',
      // where 'X' just reserved the suffixed title — never takes
      // the suffix a second time; 'X (imported) (imported)' is
      // forbidden. It keeps its raw title: titles are not unique
      // (the server owns slug collisions via -2/-3).
      title = title.endsWith(IMPORTED_TITLE_SUFFIX)
        ? title
        : `${title}${IMPORTED_TITLE_SUFFIX}`;
    }
    takenTitles.add(title);
    return {
      title,
      artist: entry.artist ?? null,
      album: entry.album ?? null,
      tags: entry.tags ?? [],
      comments: entry.comments ?? null,
      copyright: entry.copyright ?? null,
      document: entry.document,
    };
  });

  return {
    deletes: mode === 'replace' ? existing.map((song) => song.id) : [],
    imports,
  };
}
