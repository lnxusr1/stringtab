/**
 * App bootstrap (P1.8 + P2.4 sync wiring + P2.5 session wiring).
 *
 * Boot order (judgment calls preserved from P1):
 *  1. hydrate the editor from the local cache BEFORE the first
 *     render (one IDB read, no seed flash) — cache-first via the
 *     syncing repository; with no session yet the server fallback
 *     is dormant, so P1 local-only boot behaviour is untouched;
 *  2. start the SR-3 autosave — its debounced commits feed the sync
 *     repository (session active → SR-2 transactional cache+outbox
 *     write; logged out → P1 cache-only local mode);
 *  3. render the shell (the auth routing guard shows a boot screen
 *     while the session probe is in flight);
 *  4. boot the sync layer (mirror restore → session probe → first
 *     drain/pull) — AFTER render, never blocking it;
 *  5. probe the session for the UI (P2.5): one unthrottled
 *     GET /api/auth/me classified into authenticated / anonymous /
 *     no-api / unreachable (auth/sessionBootstrap.ts). The two
 *     probes (sync layer + UI) are independent by design — the sync
 *     probe feeds the drain state machine, the UI probe feeds the
 *     routing guard; both are cheap and exempt from rate limiting
 *     (02 Q7). Reported judgment call: the alternative is a
 *     memoized shared probe coupling the SR-1 composition to the
 *     routing needs.
 *
 * Working-song selection (P1.11 → P2.9): the `currentSongId` meta
 * pointer names the song the editor had open at the end of the last
 * session. No pointer → the seeded song record is the fallback.
 * P2.9: the library UI + header switcher own song opening now (the
 * flush-first navigator in library/workingSong.ts); the pointer
 * subscription below also feeds the recents list (FR-12.1.3).
 *
 * P2.9 composition additions: the library store (cache-first list +
 * mutations through the sync feed) reads the SAME remote repository
 * + syncing repository + autosave controller as the sync layer —
 * one composition root, no second wiring path.
 *
 * Failure posture: the cache is disposable (SR-4). Any cache/read
 * failure logs and falls back to the seed — the app must never boot
 * blank because of a storage hiccup. Accepted residual (same class
 * as 06's hard-kill window): a song created moments before a hard
 * kill may have no committed record — its pointer then names a
 * missing record and boot falls back to the seed record.
 */

import { render } from 'preact';
import './app.css';
import { registerP514InstrumentSet } from '../core/instruments/registry';
import { App } from './views/App';
import { UpdateToast } from './components/UpdateToast';
import { ShortcutHelpOverlay } from './components/ShortcutHelpOverlay';
import { startPwaRegistration } from '../pwa/registerApp';
import {
  createInstallPromptTracker,
  readInstallPlatform,
  setInstallTracker,
} from '../pwa/installPrompt';
import { editorStore } from './state/editorStore';
import { SEED_SONG_ID } from './state/seedEditorSong';
import {
  attachFlushHooks,
  setAutosaveController,
  startAutosave,
} from './storage/autosave';
import { createIndexedDbSongCache, type SongCache } from './storage/songCache';
import { createApiClient, probeSession } from './storage/api';
import { createShareApi, setShareApi } from './storage/shareApi';
import { parseSharePathname } from './views/sharePath';
import { createAuthApi, setAuthApi } from './storage/authApi';
import { applySessionBootstrap, sessionStore } from './auth/sessionStore';
import { initTheme } from './state/themeStore';
import { subscribeAccountThemeAdoption } from './state/themeAdoption';
import { bootstrapSession } from './auth/sessionBootstrap';
import { createRemoteRepository } from './storage/remoteRepository';
import { createLocalOutboxMirror, createOutboxStore } from './storage/outbox';
import { createSessionStore } from './storage/sessionStore';
import { createSyncWrites } from './storage/syncWrites';
import {
  createSyncingRepository,
  setSyncingRepository,
  type SyncingRepository,
} from './sync/syncingRepository';
import { publishEvictionNote, publishSyncStatus } from './sync/syncStatusStore';
import { createLibraryStore, setLibraryStore } from './library/libraryStore';
import { createBrowserFileWriter } from './library/backupFile';
import { createTefIoStore, setTefIoStore } from './library/tefIoStore';
import { createBrowserTefFileWriter } from './library/tefFileDelivery';
import {
  createAppSongNavigator,
  recordRecentSong,
} from './library/workingSong';

/** 02 §Sync model: navigator.storage.persist() after login reduces
 *  eviction likelihood (NFR-6). Best-effort — a denial or a missing
 *  API is fine; the cache stays disposable (SR-4). */
function requestPersistentStorage(): void {
  try {
    void navigator.storage.persist().catch(() => undefined);
  } catch {
    // Storage manager unavailable (private mode, old browser) — the
    // outbox keeps working, durability is just best-effort.
  }
}

async function hydrateWorkingSong(
  cache: SongCache,
  repo: SyncingRepository,
): Promise<void> {
  try {
    const currentSongId = await cache.loadCurrentSongId();
    // Pointer first (the working song of the last session); the seed
    // record is the fallback — no pointer (fresh install) or a
    // pointer whose record is missing/unusable (hard kill inside the
    // debounce window, SR-4).
    const candidates = currentSongId
      ? [currentSongId, SEED_SONG_ID]
      : [SEED_SONG_ID];
    for (const songId of candidates) {
      // Cache-first (Q5); the server fallback stays dormant until
      // the session probe activates it — P1 boot behaviour.
      const cached = await repo.loadWorkingSong(songId);
      if (cached) {
        editorStore.getState().hydrateSong(cached);
        return;
      }
    }
    // Nothing cached: keep the seeded song state.
  } catch (error) {
    console.error('Cache hydration failed — falling back to seed', error);
  }
}

/** Persists the working-song pointer whenever the editor swaps songs
 *  AND records the swap in the recents list (FR-12.1.3). Attached
 *  AFTER boot hydration so the hydration itself never rewrites the
 *  pointer. Fire-and-forget: a failed pointer write degrades to the
 *  seed on next boot (SR-4), never blocks editing. The subscription
 *  lives for the page lifetime — no detach needed. */
function persistWorkingSongPointer(cache: SongCache): void {
  editorStore.subscribe((state, previous) => {
    if (state.songId === previous.songId) {
      return;
    }
    void cache.saveCurrentSongId(state.songId).catch((error: unknown) => {
      console.error('Working-song pointer write failed', error);
    });
    void recordRecentSong(cache, state.songId).catch((error: unknown) => {
      console.error('Recent-song write failed', error);
    });
  });
}

async function bootstrap(): Promise<void> {
  // P5.14: the stringed additions (ukulele, fiddle, dobro — the
  // roster lane swapped the 12-string out, owner decision) register
  // BEFORE the first render — the inventory/Add-track lists and the
  // TEF import resolver read the registry. Recorded posture
  // (registry.ts doc): the module-load set stays the FR-8.1.1 v1 four;
  // the P5.14 set is a runtime registration (the fiddle GDAE ↔ banjo
  // gdae-4-string resolver collision keeps it out of the core
  // registry's module-load contract — core/tef lane follow-up).
  registerP514InstrumentSet();

  // FR-7.3 (P3.6): the device theme choice paints before anything
  // else (index.html's pre-paint script already set the same value —
  // this keeps the store and the DOM consistent from the first frame).
  initTheme();

  const cache = createIndexedDbSongCache();

  // --- P2.4 sync layer composition (SR-1: all fetch/IDB lives in
  // storage/; the repository orchestrates) --------------------------
  const api = createApiClient();
  // P2.5: the auth/account surface shares the same ApiClient (and
  // therefore the same-origin cookie posture — 02 Q4). The views
  // read it through the holder singleton (setAuthApi).
  const authApi = createAuthApi(api);
  setAuthApi(authApi);
  // P3.5: the share surface (owner management + the public learn
  // fetch) rides the SAME client — one cookie posture, one error
  // mapping (SR-1). The holder singleton is the authApi pattern.
  setShareApi(createShareApi(api));
  // One remote repository instance shared by the sync layer and the
  // P2.9 library store (the export's server full-list read).
  const remoteRepository = createRemoteRepository(api);
  const repo = createSyncingRepository({
    remote: remoteRepository,
    cache,
    outbox: createOutboxStore(),
    mirror: createLocalOutboxMirror(),
    sessionStore: createSessionStore(),
    writes: createSyncWrites(),
    probeSession: () => probeSession(api),
    isOnline: () => navigator.onLine,
    publishStatus: publishSyncStatus,
    onEvicted: publishEvictionNote,
    persistStorage: requestPersistentStorage,
    triggerTargets: {
      network: window,
      focus: window,
      visibility: document,
      isHidden: () => document.visibilityState === 'hidden',
    },
  });
  setSyncingRepository(repo);

  await hydrateWorkingSong(cache, repo);
  persistWorkingSongPointer(cache);

  // The debounce FEEDS the outbox (P2.4): with a session the commit
  // lands as one SR-2 transaction (cache + outbox); logged out it is
  // the P1 cache-only write.
  const autosave = startAutosave(editorStore, {
    saveSong: (record) => repo.writeSong(record),
  });
  // P2.9 flush-before-swap: the library navigation reads the active
  // controller through the holder (the same pattern as the sync
  // repository + auth API singletons).
  setAutosaveController(autosave);
  attachFlushHooks(autosave, {
    visibility: document,
    unload: [window],
    isHidden: () => document.visibilityState === 'hidden',
  });

  // P2.9 library store: the cache-first list projection + the FR-1.2.x
  // mutations. Everything rides the SAME sync feed as editor edits
  // (repo.writeSong / requestSongDelete) — one composition root.
  const appNavigator = createAppSongNavigator();
  const libraryStore = createLibraryStore({
    cache,
    remote: remoteRepository,
    getRepository: () => repo,
    getAccount: () => sessionStore.getState().account,
    fileWriter: createBrowserFileWriter(),
    editor: {
      getState: () => editorStore.getState(),
      hydrateSong: (song) => editorStore.getState().hydrateSong(song),
      renameCurrentSong: (title) =>
        editorStore.getState().renameCurrentSong(title),
      // Library-tags lane: the settings dialog routes the working
      // song's tag list through the editor store's ONE action (the
      // sidebar chip field calls it directly — one action, two
      // surfaces).
      setSongTags: (tags) => editorStore.getState().setSongTags(tags),
      // Artist lane (05 FR-1.2 amendment): the settings dialog routes
      // the working song's artist through the editor store's ONE
      // action (libraryStore.setSongArtist).
      setSongArtist: (artist) => editorStore.getState().setSongArtist(artist),
      // Comments/copyright lane (owner request): the settings dialog
      // routes the working song's header text through the editor
      // store's ONE actions (libraryStore.setSongComments /
      // setSongCopyright).
      setSongComments: (comments) =>
        editorStore.getState().setSongComments(comments),
      setSongCopyright: (copyright) =>
        editorStore.getState().setSongCopyright(copyright),
    },
    navigator: appNavigator,
    isOnline: () => globalThis.navigator.onLine,
  });
  setLibraryStore(libraryStore);

  // P2.8 TEF import/export store: the SAME sync write feed + the
  // flush-first navigator (one composition root, again). The working
  // song view reads the editor state directly (it is the freshest
  // document — the export must never lag the debounce).
  const tefIoStore = createTefIoStore({
    writeRecord: (record) => repo.writeSong(record),
    openSong: (songId) => appNavigator.openSongById(songId),
    cache,
    getWorkingSong: () => {
      const state = editorStore.getState();
      return {
        id: state.songId,
        title: state.songTitle,
        document: state.document,
      };
    },
    fileWriter: createBrowserTefFileWriter(),
    // The ZIP archive's owner token (`<user>-library-<N>-songs-<date>.zip`;
    // the library batch-scale lane). Null when logged out — the
    // store falls back to the 'local' token.
    getUsername: () => sessionStore.getState().account?.username ?? null,
  });
  setTefIoStore(tefIoStore);

  render(
    <>
      <App />
      {/* P2.10 global overlays: the FR-7.1 update toast + the FR-7.4
          shortcut help (both route-independent — mounted beside the
          app, not inside any view). P3.5: the shortcut help is gated
          OFF the share route — it lists EDIT shortcuts (FR-12.1.1
          stripping: the learn view has no editing chrome). */}
      <UpdateToast />
      {parseSharePathname(window.location.pathname) === null && (
        <ShortcutHelpOverlay />
      )}
    </>,
    document.getElementById('app')!,
  );

  // P2.10 (FR-7.1): the service-worker registration (update toast
  // wiring) + the install-prompt capture (FR-12.1.2 header action).
  // Both degrade honestly where the platform lacks the APIs.
  startPwaRegistration();
  const installTracker = createInstallPromptTracker({
    target: window,
    platform: readInstallPlatform,
  });
  installTracker.start();
  setInstallTracker(installTracker);

  // Boot the sync layer after first paint: mirror restore (SR-2),
  // session probe, trigger arming, first drain/pull. Fire-and-forget
  // — the shell never waits on the network.
  void repo.boot();

  // P2.5: the UI session probe (routing guard + header identity).
  // bootstrapSession classifies every failure mode (anonymous /
  // no-api / unreachable) — it never rejects, so no catch is needed;
  // the guard's 'booting' phase holds the boot screen until it
  // resolves.
  void bootstrapSession(authApi).then(applySessionBootstrap);

  // FR-7.3 (P3.6) boot adoption: a signed-in session adopts the
  // ACCOUNT theme (03 Account.settings — 02 §Backend: theme joins
  // when themes land); the device choice (themeStore/localStorage)
  // stays the anonymous posture. The subscription contract (the
  // id-keyed guard — a session refresh never clobbers a fresher
  // local choice) lives in state/themeAdoption.ts, unit-tested.
  subscribeAccountThemeAdoption();
}

void bootstrap();
