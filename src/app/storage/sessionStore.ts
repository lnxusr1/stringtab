/**
 * Session record store (P2.4; 03 §Storage `session` store).
 *
 * UI STATE ONLY (03: "account id, email, remember-me flag") — auth
 * itself is the httpOnly server-side session cookie (02 §Backend,
 * Q6 resolved); no token ever lives here. The record answers one
 * question for the sync layer at boot: "was this device signed in at
 * the end of the last session?" — which is what lets the app keep
 * cached content usable OFFLINE (02 §PWA: auth offline stays usable
 * for cached content) and what SY-7's 401 handling keys off (a
 * stored session + a live 401 probe = session expired mid-offline).
 *
 * The authoritative session check is always the `GET /api/auth/me`
 * probe (see api.ts probeSession); this record is the offline shadow.
 */

import {
  SESSION_RECORD_KEY,
  SESSION_STORE,
  createDatabaseOpener,
  requestAsPromise,
  transactionAsPromise,
} from './idb';
import type { ProbedAccount } from './api';

export interface StoredSession {
  /** The account's server id (03: the session store holds the
   *  account id — deliberately named accountId, not id: this record
   *  is ABOUT an account, it is not one). */
  readonly accountId: string;
  readonly username: string;
  readonly email: string | null;
  readonly displayName: string | null;
  /** Remember-me is UI state only — the real lifetime lives in the
   *  server-side session record (03 §Storage; 02 Q6). */
  readonly rememberMe: boolean;
  /** Epoch ms when the record was written (diagnostics). */
  readonly storedAt: number;
}

/** Maps a probed account onto the stored record. */
export function toStoredSession(
  account: ProbedAccount,
  rememberMe: boolean,
  storedAt: number,
): StoredSession {
  return {
    accountId: account.id,
    username: account.username,
    email: account.email,
    displayName: account.displayName,
    rememberMe,
    storedAt,
  };
}

export interface SessionStore {
  read(): Promise<StoredSession | null>;
  save(session: StoredSession): Promise<void>;
  clear(): Promise<void>;
}

function isStoredSession(value: unknown): value is StoredSession {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.accountId === 'string' &&
    typeof candidate.username === 'string' &&
    typeof candidate.rememberMe === 'boolean' &&
    typeof candidate.storedAt === 'number'
  );
}
export function createSessionStore(): SessionStore {
  const database = createDatabaseOpener();

  return {
    async read(): Promise<StoredSession | null> {
      const db = await database();
      const transaction = db.transaction(SESSION_STORE, 'readonly');
      const value = await requestAsPromise<unknown>(
        transaction.objectStore(SESSION_STORE).get(SESSION_RECORD_KEY),
      );
      await transactionAsPromise(transaction);
      return isStoredSession(value) ? value : null;
    },

    async save(session: StoredSession): Promise<void> {
      const db = await database();
      const transaction = db.transaction(SESSION_STORE, 'readwrite');
      // Out-of-line key (the session store is key/value, 03).
      transaction.objectStore(SESSION_STORE).put(session, SESSION_RECORD_KEY);
      await transactionAsPromise(transaction);
    },

    async clear(): Promise<void> {
      const db = await database();
      const transaction = db.transaction(SESSION_STORE, 'readwrite');
      transaction.objectStore(SESSION_STORE).delete(SESSION_RECORD_KEY);
      await transactionAsPromise(transaction);
    },
  };
}
