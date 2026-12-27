/**
 * Hand-rolled in-memory IndexedDB fake (P1.8 test support).
 *
 * Judgment call per the chunk-4 task: NO fake-indexeddb dependency —
 * this fake implements ONLY the surface src/app/storage uses:
 *
 *  - indexedDB.open(name, version) with the upgrade/onsuccess/onerror
 *    request lifecycle (async completion via microtasks, like real IDB);
 *  - db.transaction(store, mode) → objectStore(name), get/put/delete;
 *  - db.objectStoreNames.contains(...), createObjectStore/createIndex
 *    inside the upgrade callback.
 *
 * Deliberately NOT implemented (not used by the storage layer):
 * cursors, index querying, version downgrades, deleteDatabase, quota
 * errors (there IS a put-failure hook — see interceptPut below — but
 * no real quota accounting).
 *
 * P2.4 extensions (the sync layer's surface): numeric autoIncrement
 * keys (the outbox store — drain order, 03 SY-1), getAll/getAllKeys
 * in KEY order (numeric keys sort numerically, like real IDB),
 * clear(), explicit numeric-key puts that advance the autoIncrement
 * counter (outbox mirror restore, SR-2), and transaction ABORT
 * rollback: a snapshot of each touched store is taken before its
 * first mutation and restored on abort — real IDB discards every
 * change of an aborted transaction, and SR-2's atomicity tests rely
 * on the fake modeling that.
 *
 * Caveat (chunk-4 review #8): the fake models ONE transaction's
 * request lifecycle in isolation — cross-transaction isolation
 * (a concurrent transaction's view of in-flight writes) and
 * zero-request aborts are out of scope.
 *
 * Error-path injection (chunk-4 review #4/#8): `failNextOpenWith`
 * forces the next open to fail; `interceptPut` hands the put's
 * request to the caller (typically via __failRequestLater) so tests
 * can drive the quota/error paths.
 *
 * Semantics modeled:
 *  - requests mutate synchronously at call time but COMPLETE via
 *    microtask (promise semantics do the rest);
 *  - a failing request propagates its error onto the owning
 *    transaction (`transaction.error`) before the abort fires —
 *    real IDB behaves this way, and idb.ts's wrapper reads
 *    `transaction.error` on abort;
 *  - transaction `complete` fires only after every request created on
 *    it has settled (the commit rule SR-2's atomicity relies on); a
 *    zero-request transaction completes one tick later;
 *  - mutating requests on a readonly transaction throw synchronously;
 *  - put() structured-clones the record (stored records are copies).
 */

/** Loose event shape — the wrapper only reads result/error. */
interface FakeEvent {
  type: string;
}

class FakeRequest<T> {
  result: T;
  error: DOMException | null = null;
  onsuccess: ((event: FakeEvent) => unknown) | null = null;
  onerror: ((event: FakeEvent) => unknown) | null = null;
  /** Set by the owning transaction; called after the handlers ran. */
  onSettled: ((aborted: boolean) => void) | null = null;

  constructor(result: T) {
    this.result = result;
  }
}

function succeedLater<T>(request: FakeRequest<T>, result: T): void {
  queueMicrotask(() => {
    request.result = result;
    request.onsuccess?.({ type: 'success' });
    request.onSettled?.(false);
  });
}

function failLater<T>(request: FakeRequest<T>, message: string): void {
  const error = new DOMException(message, 'DOMException');
  queueMicrotask(() => {
    request.error = error;
    request.onerror?.({ type: 'error' });
    request.onSettled?.(true);
  });
}

interface FakeIndexDefinition {
  readonly name: string;
  readonly keyPath: string;
  readonly unique: boolean;
}

class FakeObjectStore {
  readonly name: string;
  readonly keyPath: string | null;
  readonly autoIncrement: boolean;
  readonly indexes: FakeIndexDefinition[] = [];
  readonly records = new Map<string, unknown>();
  /** Set by the owning transaction (mode checks + settle tracking). */
  transaction: FakeTransaction | null = null;
  private readonly factory: FakeIndexedDbFactory;
  autoCounter = 0;

  constructor(
    name: string,
    keyPath: string | null,
    autoIncrement: boolean,
    factory: FakeIndexedDbFactory,
  ) {
    this.name = name;
    this.keyPath = keyPath;
    this.autoIncrement = autoIncrement;
    this.factory = factory;
  }

  createIndex(
    name: string,
    keyPath: string,
    options?: { unique?: boolean },
  ): void {
    this.indexes.push({
      name,
      keyPath,
      unique: options?.unique ?? false,
    });
  }

  private keyFor(value: unknown, explicitKey?: IDBValidKey): string {
    if (explicitKey !== undefined) {
      // Explicit-key put (outbox mirror restore, meta pointer writes).
      // autoIncrement stores advance past an explicit numeric key so
      // later generated keys never collide (real IDB behavior).
      const numeric = Number(explicitKey);
      if (this.autoIncrement && Number.isInteger(numeric)) {
        this.autoCounter = Math.max(this.autoCounter, numeric);
      }
      return String(explicitKey);
    }
    if (this.keyPath === null) {
      if (this.autoIncrement) {
        this.autoCounter += 1;
        return String(this.autoCounter);
      }
      // Out-of-line key store without a key: the fake auto-increments
      // (real IDB would reject — no product code relies on it).
      this.autoCounter += 1;
      return String(this.autoCounter);
    }
    const field = (value as Record<string, unknown>)[this.keyPath];
    if (typeof field !== 'string') {
      throw new Error(`keyPath field "${this.keyPath}" missing on record`);
    }
    return field;
  }

  /** Keys in store order: numeric keys sort numerically (real IDB
   *  autoIncrement order — the outbox drain order depends on it);
   *  anything else keeps insertion order. */
  private sortedKeys(): string[] {
    const keys = [...this.records.keys()];
    const allNumeric = keys.every((key) => /^\d+$/.test(key));
    if (allNumeric) {
      keys.sort((a, b) => Number(a) - Number(b));
    }
    return keys;
  }

  getAll(): FakeRequest<unknown[]> {
    const request = new FakeRequest<unknown[]>([]);
    this.transaction?.claim(request);
    succeedLater(
      request,
      this.sortedKeys().map((key) => this.records.get(key)),
    );
    return request;
  }

  getAllKeys(): FakeRequest<IDBValidKey[]> {
    const request = new FakeRequest<IDBValidKey[]>([]);
    this.transaction?.claim(request);
    succeedLater(
      request,
      this.sortedKeys().map((key) => (/^\d+$/.test(key) ? Number(key) : key)),
    );
    return request;
  }

  clear(): FakeRequest<undefined> {
    this.denyIfReadonly('clear');
    const request = new FakeRequest<undefined>(undefined);
    this.transaction?.claim(request);
    this.transaction?.beginMutation(this);
    this.records.clear();
    succeedLater(request, undefined);
    return request;
  }

  private denyIfReadonly(operation: string): void {
    if (this.transaction?.mode === 'readonly') {
      throw new DOMException(
        `cannot ${operation} in a readonly transaction`,
        'ReadOnlyError',
      );
    }
  }

  get(key: IDBValidKey): FakeRequest<unknown> {
    const request = new FakeRequest<unknown>(undefined);
    this.transaction?.claim(request);
    succeedLater(request, this.records.get(String(key)));
    return request;
  }

  put(value: unknown, explicitKey?: IDBValidKey): FakeRequest<string> {
    this.denyIfReadonly('put');
    const key = this.keyFor(value, explicitKey);
    const request = new FakeRequest<string>(key);
    this.transaction?.claim(request);
    this.transaction?.beginMutation(this);
    this.records.set(key, structuredClone(value));
    const intercept = this.factory.interceptPut;
    if (intercept) {
      // Test hook owns the request's fate from here (typically
      // __failRequestLater — quota/error modeling). Without the hook,
      // completion is the plain microtask success below.
      intercept(request, value);
    } else {
      succeedLater(request, key);
    }
    return request;
  }

  delete(key: IDBValidKey): FakeRequest<undefined> {
    this.denyIfReadonly('delete');
    const request = new FakeRequest<undefined>(undefined);
    this.transaction?.claim(request);
    this.transaction?.beginMutation(this);
    this.records.delete(String(key));
    succeedLater(request, undefined);
    return request;
  }
}

class FakeTransaction {
  readonly mode: IDBTransactionMode;
  oncomplete: ((event: FakeEvent) => unknown) | null = null;
  onabort: ((event: FakeEvent) => unknown) | null = null;
  onerror: ((event: FakeEvent) => unknown) | null = null;
  /** Set when a request on this transaction fails (see claim()). */
  error: DOMException | null = null;

  private readonly database: FakeDatabase;
  private pendingRequests = 0;
  private settled = false;
  /** Pre-mutation snapshots for abort rollback (SR-2 atomicity in
   *  tests): store name → {entries, autoCounter}, taken before the
   *  store's FIRST mutation in this transaction. */
  private readonly snapshots = new Map<
    string,
    { entries: Map<string, unknown>; autoCounter: number }
  >();

  constructor(database: FakeDatabase, mode: IDBTransactionMode) {
    this.database = database;
    this.mode = mode;
    // Requests are created synchronously within the transaction's
    // tick; if none show up by the next task, it completes empty
    // (real IDB does the same). Completion is dispatched via
    // setTimeout — a TASK, like real IDB — so attaching oncomplete
    // from a microtask continuation (after awaiting a request) still
    // makes the event in time.
    this.scheduleCompleteCheck();
  }

  objectStore(name: string): FakeObjectStore {
    const store = this.database.stores.get(name);
    if (!store) {
      throw new DOMException(
        `object store "${name}" not found`,
        'NotFoundError',
      );
    }
    store.transaction = this;
    return store;
  }

  /** Records the store's pre-mutation state (once per store per
   *  transaction) so an abort can roll every change back — real IDB
   *  discards all writes of an aborted transaction. */
  beginMutation(store: FakeObjectStore): void {
    if (this.snapshots.has(store.name)) {
      return;
    }
    this.snapshots.set(store.name, {
      entries: new Map(store.records),
      autoCounter: store.autoCounter,
    });
  }

  private rollback(): void {
    for (const [name, snapshot] of this.snapshots) {
      const store = this.database.stores.get(name);
      if (!store) {
        continue;
      }
      store.records.clear();
      for (const [key, value] of snapshot.entries) {
        store.records.set(key, value);
      }
      store.autoCounter = snapshot.autoCounter;
    }
    this.snapshots.clear();
  }

  /** Registers a request so `complete` waits for it to settle. */
  claim<T>(request: FakeRequest<T>): void {
    this.pendingRequests += 1;
    request.onSettled = (aborted: boolean) => {
      this.pendingRequests -= 1;
      if (aborted) {
        // Real IDB propagates the failing request's error onto the
        // transaction before aborting it (idb.ts's wrapper reads
        // transaction.error on abort) and discards every write of
        // the transaction — the rollback above models the latter.
        this.error = request.error ?? this.error;
        this.rollback();
        this.settled = true; // aborted — never fire complete
        this.onabort?.({ type: 'abort' });
        return;
      }
      this.scheduleCompleteCheck();
    };
  }

  private scheduleCompleteCheck(): void {
    setTimeout(() => this.maybeComplete(), 0);
  }

  private maybeComplete(): void {
    if (this.settled || this.pendingRequests > 0) {
      return;
    }
    this.settled = true;
    this.oncomplete?.({ type: 'complete' });
  }
}

class FakeDatabase {
  readonly name: string;
  version: number;
  readonly stores = new Map<string, FakeObjectStore>();
  closed = false;
  private readonly factory: FakeIndexedDbFactory;

  constructor(name: string, version: number, factory: FakeIndexedDbFactory) {
    this.name = name;
    this.version = version;
    this.factory = factory;
  }

  get objectStoreNames(): {
    contains(name: string): boolean;
    readonly length: number;
  } {
    const names = [...this.stores.keys()];
    return {
      contains: (name: string) => names.includes(name),
      length: names.length,
    };
  }

  createObjectStore(
    name: string,
    options?: { keyPath?: string; autoIncrement?: boolean },
  ): FakeObjectStore {
    if (this.stores.has(name)) {
      throw new DOMException(
        `object store "${name}" already exists`,
        'ConstraintError',
      );
    }
    const store = new FakeObjectStore(
      name,
      options?.keyPath ?? null,
      options?.autoIncrement ?? false,
      this.factory,
    );
    this.stores.set(name, store);
    return store;
  }

  transaction(
    storeNames: string | readonly string[],
    mode: IDBTransactionMode = 'readonly',
  ): FakeTransaction {
    if (this.closed) {
      throw new DOMException(
        'database connection is closed',
        'TransactionInactiveError',
      );
    }
    const names =
      typeof storeNames === 'string' ? [storeNames] : [...storeNames];
    for (const name of names) {
      if (!this.stores.has(name)) {
        throw new DOMException(
          `object store "${name}" not found`,
          'NotFoundError',
        );
      }
    }
    return new FakeTransaction(this, mode);
  }

  close(): void {
    this.closed = true;
  }
}

class FakeOpenRequest {
  result: FakeDatabase | null = null;
  error: DOMException | null = null;
  onupgradeneeded: ((event: FakeEvent) => unknown) | null = null;
  onsuccess: ((event: FakeEvent) => unknown) | null = null;
  onerror: ((event: FakeEvent) => unknown) | null = null;
}

/** The fake `indexedDB` global. `reset()` wipes every database — the
 *  "fresh install" scenario in unit tests. */
export class FakeIndexedDbFactory {
  private readonly databases = new Map<string, FakeDatabase>();

  /** Test hook (chunk-4 review #8): when set, the next `put` on any
   *  store hands its request to this hook INSTEAD of completing it —
   *  the hook decides the request's fate, typically via
   *  __failRequestLater (quota/error modeling). Clear when done. */
  interceptPut:
    ((request: FakeRequest<string>, value: unknown) => void) | null = null;

  /** Test hook (chunk-4 review #4): when set, the next `open` call
   *  FAILS with this message instead of succeeding (models a blocked
   *  open / VersionError). Consumed once by the next open. */
  failNextOpenWith: string | null = null;

  open(name: string, version: number): FakeOpenRequest {
    const request = new FakeOpenRequest();
    const forcedFailure = this.failNextOpenWith;
    if (forcedFailure !== null) {
      this.failNextOpenWith = null;
    }
    queueMicrotask(() => {
      if (forcedFailure !== null) {
        request.error = new DOMException(forcedFailure, 'DOMException');
        request.onerror?.({ type: 'error' });
        return;
      }
      try {
        const existing = this.databases.get(name);
        if (existing && version < existing.version) {
          throw new DOMException(
            `version downgrade ${existing.version} → ${version}`,
            'VersionError',
          );
        }
        if (existing && !existing.closed) {
          const needsUpgrade = version > existing.version;
          existing.version = version;
          request.result = existing;
          if (needsUpgrade) {
            request.onupgradeneeded?.({ type: 'upgradeneeded' });
          }
          request.onsuccess?.({ type: 'success' });
          return;
        }
        const db = new FakeDatabase(name, version, this);
        this.databases.set(name, db);
        request.result = db;
        request.onupgradeneeded?.({ type: 'upgradeneeded' });
        request.onsuccess?.({ type: 'success' });
      } catch (error) {
        request.error =
          error instanceof DOMException
            ? error
            : new DOMException(String(error), 'DOMException');
        request.onerror?.({ type: 'error' });
      }
    });
    return request;
  }

  /** Wipes all databases (fresh-install modeling). */
  reset(): void {
    this.databases.clear();
  }
}

/** Installs the fake as `globalThis.indexedDB` (the node vitest env
 *  has none by default). Returns the factory + a restore function. */
export function installFakeIndexedDb(): {
  factory: FakeIndexedDbFactory;
  restore: () => void;
} {
  const factory = new FakeIndexedDbFactory();
  const globals = globalThis as unknown as { indexedDB?: unknown };
  const previous = globals.indexedDB;
  globals.indexedDB = factory;
  return {
    factory,
    restore: () => {
      globals.indexedDB = previous;
    },
  };
}

// Exposed for tests that want to fail a request deliberately.
export { failLater as __failRequestLater };
/** Counterpart for MULTI-request transactions: settle a request as
 *  SUCCESS via microtask (put() pre-sets the request's result to the
 *  key, so no value needs passing). Lets an interceptPut hook fail
 *  SOME requests while the others complete — the SR-2 atomicity
 *  tests need exactly that (fail one leg of a composed transaction,
 *  let the other commit, watch the abort roll it back). */
export { succeedLater as __succeedRequestLater };
