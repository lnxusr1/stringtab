/**
 * TEF import fidelity store (P2.8; 04 IR-1/IR-2 + ER-3).
 *
 * The parser preserves everything the document model does not
 * represent in the extras bag (IR-1/IR-2), and the file header carries
 * text fields (notes/url/lyrics — and LEGACY comments/copyright,
 * see below) that have NO home in the 03 `Song` model. Without this
 * store an imported song would SILENTLY LOSE its extras bag and
 * header text the moment the page reloads — breaking IR-1's
 * "re-emitted on export" promise and ER-3's "export writes ... plus
 * the extras bag from import".
 *
 * SCOPE NARROWING (comments/copyright lane — owner request: "and I
 * think there should be comments and perhaps copyright as well."):
 * the header's comments/copyright fields GRADUATED to the song
 * RECORD (synced, backed up, editable in the settings dialog — 04
 * §header mapping). Imports write them onto the record, NOT here;
 * this sidecar keeps notes/url/lyrics/extras ONLY. The fields remain
 * on {@link TefImportMeta} for LEGACY records (pre-lane imports
 * carry them; the export falls back to them when the record carries
 * no value — the precedence ruling in tefExport.ts keeps
 * sidecar-only imports' fidelity alive forever).
 *
 * Storage: the IDB meta store (key/value, out-of-line keys), one
 * record per song under the `tefImport:` prefix — no schema change
 * (the meta store already exists; DATABASE_VERSION stays 2).
 *
 * POSTURE (reported judgment calls):
 *  - DEVICE-LOCAL: extras + the remaining header text do not ride
 *    the sync protocol, so a song imported on device A exports with
 *    full fidelity on device A; on device B (pulled from the server)
 *    only the document + Song fields round-trip. (The comments /
 *    copyright exception: those two DID graduate to the record —
 *    they sync like any other song field now.) The server schema
 *    would need a column for the rest's cross-device fidelity — a
 *    later milestone, documented here and in docs/library.md.
 *  - SR-4: a corrupt/unreadable record degrades to "no import meta"
 *    (the export then emits canonical structures only) — never
 *    throws.
 *  - Lifecycle: orphan records (song deleted, or cache purged at
 *    logout/account deletion) are swept — sweepTefImportMeta on
 *    library loads, sweepAllTefImportMeta on sign-out/account delete
 *    (sessionActions). The privacy policy's "cleared when you log
 *    out" promise stays honest.
 */

import type { TefExtrasEntry } from '../../core/tef';
import {
  META_STORE,
  openDatabase,
  requestAsPromise,
  transactionAsPromise,
} from '../storage/idb';

/** The meta-store key prefix owned by this layer (songCache.ts owns
 *  the unprefixed meta keys — idb.ts documents the ownership). */
export const TEF_IMPORT_META_PREFIX = 'tefImport:';

/** What an import preserves beyond the document + Song fields.
 *
 * SCOPE NARROWING (comments/copyright lane — owner request: "and I
 * think there should be comments and perhaps copyright as well."):
 * the header's comments/copyright fields GRADUATED to the song
 * RECORD — imports write them onto the record (synced, backed up,
 * editable in the settings dialog), and the export maps them from
 * the record with THIS sidecar as the legacy fallback (tefExport.ts
 * precedence ruling — sidecar-only imports keep fidelity forever).
 * The fields stay on this type for LEGACY records only (songs
 * imported before the lane carry them here); new imports NEVER write
 * them — metaFromParsed (tefIoStore.ts) stopped storing them, and
 * this interface keeps them optional/legacy so old IDB records still
 * load (SR-4: the shape guard does not reject extra fields).
 * notes/url/lyrics/extras remain this layer's native scope. */
export interface TefImportMeta {
  /** The lossless bag (IR-1/IR-2) — hex-exact source spans. */
  readonly extras: readonly TefExtrasEntry[];
  /** LEGACY ONLY (comments/copyright lane): pre-lane imports carried
   *  the header comments here; new imports write them onto the
   *  RECORD. The export falls back to this value when the record
   *  carries none (the precedence ruling — 04). */
  readonly comments?: string;
  readonly notes?: string;
  readonly url?: string;
  /** LEGACY ONLY (comments/copyright lane): the same narrowing as
   *  {@link TefImportMeta.comments} — the TEF header copyright. */
  readonly copyright?: string;
  /** Lyrics blob, kept raw (03 Q2 — rendering deferred). */
  readonly lyrics?: string;
}

function keyFor(songId: string): string {
  return `${TEF_IMPORT_META_PREFIX}${songId}`;
}

/** SR-4 shape guard: the meta record must look like a TefImportMeta;
 *  anything else reads as absent. */
function isTefImportMeta(value: unknown): value is TefImportMeta {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  if (!Array.isArray(candidate.extras)) {
    return false;
  }
  return candidate.extras.every(
    (entry) =>
      typeof entry === 'object' &&
      entry !== null &&
      typeof (entry as TefExtrasEntry).kind === 'string' &&
      typeof (entry as TefExtrasEntry).bytes === 'string',
  );
}

// NOTE: every operation opens the database directly (idb.ts
// openDatabase) instead of memoizing an opener like songCache does.
// Judgment call (reported): these operations are RARE (import,
// export, sweeps — never per-keystroke), and a module-memoized opener
// goes stale when the IDB environment is replaced (test harnesses
// swap globalThis.indexedDB per test). Real IndexedDB dedupes opens;
// the per-call cost is negligible at this call rate.

export async function saveTefImportMeta(
  songId: string,
  meta: TefImportMeta,
): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(META_STORE, 'readwrite');
  transaction.objectStore(META_STORE).put(meta, keyFor(songId));
  await transactionAsPromise(transaction);
}

/** Resolves with the stored meta, or null when absent/unusable
 *  (SR-4: a corrupt record degrades to "no import meta"). */
export async function loadTefImportMeta(
  songId: string,
): Promise<TefImportMeta | null> {
  const db = await openDatabase();
  const transaction = db.transaction(META_STORE, 'readonly');
  const value = await requestAsPromise(
    transaction.objectStore(META_STORE).get(keyFor(songId)),
  );
  await transactionAsPromise(transaction);
  return isTefImportMeta(value) ? value : null;
}

export async function deleteTefImportMeta(songId: string): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(META_STORE, 'readwrite');
  transaction.objectStore(META_STORE).delete(keyFor(songId));
  await transactionAsPromise(transaction);
}

/** Lists every stored song id that has import meta (the sweep source). */
async function listPrefixedKeys(): Promise<string[]> {
  const db = await openDatabase();
  const transaction = db.transaction(META_STORE, 'readonly');
  const keys = await requestAsPromise<IDBValidKey[]>(
    transaction.objectStore(META_STORE).getAllKeys(),
  );
  await transactionAsPromise(transaction);
  return keys
    .filter((key): key is string => typeof key === 'string')
    .filter((key) => key.startsWith(TEF_IMPORT_META_PREFIX));
}

/** Deletes import-meta records whose song is no longer in
 *  `knownSongIds` (deleted songs, purged caches). Returns the count
 *  swept. Called on library loads (tefIoStore) — the sweep is
 *  self-healing, so a missed delete hook cannot leak records. */
export async function sweepTefImportMeta(
  knownSongIds: readonly string[],
): Promise<number> {
  const known = new Set(knownSongIds);
  const keys = await listPrefixedKeys();
  const orphans = keys.filter((key) => {
    const songId = key.slice(TEF_IMPORT_META_PREFIX.length);
    return !known.has(songId);
  });
  if (orphans.length === 0) {
    return 0;
  }
  const db = await openDatabase();
  const transaction = db.transaction(META_STORE, 'readwrite');
  const store = transaction.objectStore(META_STORE);
  for (const key of orphans) {
    store.delete(key);
  }
  await transactionAsPromise(transaction);
  return orphans.length;
}

/** Full sweep (sign-out / account deletion — SR-5: the policy's
 *  "cleared when you log out" promise covers these records). */
export async function sweepAllTefImportMeta(): Promise<number> {
  const keys = await listPrefixedKeys();
  if (keys.length === 0) {
    return 0;
  }
  const db = await openDatabase();
  const transaction = db.transaction(META_STORE, 'readwrite');
  const store = transaction.objectStore(META_STORE);
  for (const key of keys) {
    store.delete(key);
  }
  await transactionAsPromise(transaction);
  return keys.length;
}
