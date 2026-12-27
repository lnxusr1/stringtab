/**
 * TEF import-meta persistence tests (P2.8; IR-1/ER-3 fidelity +
 * SR-4/SR-5 posture). REAL IDB-backed operations over fakeIndexedDb
 * (the libraryStore.test.ts harness pattern).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installFakeIndexedDb } from '../storage/fakeIndexedDb';
import { META_STORE, openDatabase } from '../storage/idb';
import {
  TEF_IMPORT_META_PREFIX,
  deleteTefImportMeta,
  loadTefImportMeta,
  saveTefImportMeta,
  sweepAllTefImportMeta,
  sweepTefImportMeta,
  type TefImportMeta,
} from './tefImportMeta';

const META: TefImportMeta = {
  extras: [
    {
      kind: 'v2-unknown-component',
      byteOffset: 100,
      byteLength: 4,
      bytes: 'aabbccdd',
      region: 'track 1',
    },
  ],
  comments: 'a comment',
  lyrics: 'la la la',
};

let restoreIdb: () => void;

beforeEach(() => {
  ({ restore: restoreIdb } = installFakeIndexedDb());
});

afterEach(() => {
  restoreIdb();
});

/** Writes a raw record into the meta store (the corruption probe). */
async function putRawMeta(key: string, value: unknown): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(META_STORE, 'readwrite');
    transaction.objectStore(META_STORE).put(value, key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

describe('save/load round trip', () => {
  it('round-trips the extras bag + header text', async () => {
    await saveTefImportMeta('song-1', META);
    const loaded = await loadTefImportMeta('song-1');
    expect(loaded).toEqual(META);
  });

  it('reads null for an absent song', async () => {
    expect(await loadTefImportMeta('nope')).toBeNull();
  });

  it('degrades a corrupt record to null (SR-4)', async () => {
    // GIVEN a record under the layer's prefix that is NOT a
    // TefImportMeta:
    await putRawMeta(`${TEF_IMPORT_META_PREFIX}song-2`, {
      not: 'a meta record',
    });
    // WHEN it is read,
    // THEN the read degrades to null instead of throwing.
    expect(await loadTefImportMeta('song-2')).toBeNull();
  });

  it('deletes a record', async () => {
    await saveTefImportMeta('song-3', META);
    await deleteTefImportMeta('song-3');
    expect(await loadTefImportMeta('song-3')).toBeNull();
  });
});

describe('sweeps (orphan hygiene)', () => {
  it('sweepTefImportMeta keeps known songs and drops orphans', async () => {
    await saveTefImportMeta('keep-1', META);
    await saveTefImportMeta('keep-2', META);
    await saveTefImportMeta('gone-1', META);

    const swept = await sweepTefImportMeta(['keep-1', 'keep-2', 'other']);

    expect(swept).toBe(1);
    expect(await loadTefImportMeta('keep-1')).not.toBeNull();
    expect(await loadTefImportMeta('keep-2')).not.toBeNull();
    expect(await loadTefImportMeta('gone-1')).toBeNull();
  });

  it('sweepTefImportMeta leaves unrelated meta keys alone', async () => {
    // GIVEN one prefixed record + one songCache-namespace record:
    await saveTefImportMeta('orphan', META);
    await putRawMeta('recentSongIds', ['some-song']);

    // WHEN the sweep runs over an empty known list,
    const swept = await sweepTefImportMeta([]);

    // THEN only the prefixed record went.
    expect(swept).toBe(1);
    expect(await loadTefImportMeta('orphan')).toBeNull();
    const db = await openDatabase();
    const value = await new Promise<unknown>((resolve, reject) => {
      const transaction = db.transaction(META_STORE, 'readonly');
      const request = transaction.objectStore(META_STORE).get('recentSongIds');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    expect(value).toEqual(['some-song']);
  });

  it('sweepAllTefImportMeta clears every prefixed record (SR-5)', async () => {
    await saveTefImportMeta('a', META);
    await saveTefImportMeta('b', META);

    const swept = await sweepAllTefImportMeta();

    expect(swept).toBe(2);
    expect(await loadTefImportMeta('a')).toBeNull();
    expect(await loadTefImportMeta('b')).toBeNull();
  });
});
