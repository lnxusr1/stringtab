/**
 * Main view: routing (P2.5 accounts) over the P1.10 editor shell.
 *
 * Two route families hang off the hash:
 *
 *  DEV/measurement routes (P1, unchanged) — each behind a DYNAMIC
 *  import (P1 review item 3): a static import chain would make
 *  Rollup ship the route code into the prod main bundle even though
 *  the gate never fires. Behind `import()`, each route lands in its
 *  own lazy chunk (chunk-2 precedent: verified by grepping dist/assets
 *  — the route markers stay out of the main index chunk).
 *
 *  - `#render-demo` — P1.5 render demo, DEV-only (`import.meta.env.DEV`).
 *  - `#validation-songs` — P1.12 manual-validation fixture loader,
 *    DEV-only (same gate: the fixture JSON lands in a lazy chunk,
 *    never the main bundle, and the route is unreachable in prod).
 *  - `#stress-test` — P1.9 performance harness, enabled in dev and in
 *    `--mode stress` builds via the `__STRESS_ROUTE__` define
 *    (vite.config.ts); in a production build the flag is statically
 *    false, so the route is unreachable for prod users.
 *
 *  AUTH + LIBRARY routes (P2.5 accounts + P2.9 library; 05
 *  FR-1.1.x / FR-1.2.x entry points) — static imports
 *  (product code, always shipped):
 *
 *  - `#login`    — sign in (FR-1.1.1/1.1.5).
 *  - `#register` — create account (FR-1.1.1/1.1.1a/1.1.7).
 *  - `#verify?token=` — verification landing (FR-1.1.1).
 *  - `#reset` / `#reset?token=` — reset request / confirm (FR-1.1.6).
 *  - `#account`  — account settings (FR-1.1.3).
 *
 *  SHARE route (P3.5; 05 FR-10.1.5) — a PATH route, not a hash one:
 *  `/@<username>/<slug>` renders the read-only learn view. It owns
 *  the pathname (parsed once at mount — share navigation is a page
 *  load), sits ABOVE the session guard (anonymous access must work —
 *  FR-10.2.1/FR-10.2.5), and never touches the routing guard's
 *  phase table (the learn view fetches what it needs itself).
 *
 *  Routing guard (session phase × route — a PURE resolution, so the
 *  guard never renders a view it is about to replace):
 *    booting       → boot screen (the probe is one unthrottled GET;
 *                    the shell never blocks on the network beyond it).
 *    signed-in     → editor with a real working song; a fresh account
 *                    (working song = the P1.10 seed, which the library
 *                    list filters out) lands on #library — the
 *                    empty-state New Song CTA is the creation path;
 *                    #login/#register collapse to that same default;
 *                    #account and #library show.
 *    expired-local → sync state 'error' (SY-7: session died mid-
 *                    offline-session): the editor stays (cached
 *                    content + preserved outbox) and the auth routes
 *                    stay reachable — the sync panel's "sign in
 *                    again" affordance targets #login; #account
 *                    (settings need a live session) also targets it.
 *                    #library STAYS reachable: the library is
 *                    cache-first (03 Q5) and its mutations ride the
 *                    preserved outbox — the SY-7 posture applies.
 *    anonymous     → the auth views are the landing (default #login);
 *                    #account and #library redirect to #login (the
 *                    library is account-gated — 05 FR-1.1.4, no guest
 *                    editing; public read-only access is F10/P3).
 *    local-only    → no API surface / unreachable: P1 behaviour —
 *                    the editor is the default; #account and #library
 *                    collapse to the editor (the library is an account
 *                    feature; P1 local mode has no library); the auth
 *                    routes stay reachable (an honest attempt with
 *                    honest errors).
 *
 *  The mailed verification/reset links ARE these hash routes
 *  (<APP_URL>/#/verify?token= / <APP_URL>/#/reset?token= —
 *  AuthMailer): a browser click lands on the friendly view, which
 *  consumes the token via the API endpoints (02 §Backend keeps them
 *  on the API paths — programmatic callers unaffected). The e2e suite
 *  parses the links from the MAIL_TRANSPORT=log capture and opens
 *  them exactly as a user would.
 */

import { BrandMark } from '../components/BrandMark';
import { useEffect, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';
import { EditorShell } from '../components/EditorShell';
import { useSession } from '../auth/sessionStore';
import { useSyncStatus } from '../sync/syncStatusStore';
import { LoginView } from './auth/LoginView';
import { RegisterView } from './auth/RegisterView';
import { VerifyLandingView } from './auth/VerifyLandingView';
import { PasswordResetRequestView } from './auth/PasswordResetRequestView';
import { PasswordResetConfirmView } from './auth/PasswordResetConfirmView';
import { AccountSettingsView } from './auth/AccountSettingsView';
import { LibraryView } from './LibraryView';
import { LearnView } from './LearnView';
import { parseSharePathname } from './sharePath';
import { parseAppHash, type AppRoute } from './appHash';
import { useEditorStore } from '../state/useEditorStore';
import { SEED_SONG_ID } from '../state/seedEditorSong';

const DEV_DEMO_HASH = '#render-demo';
const VALIDATION_SONGS_HASH = '#validation-songs';
const STRESS_TEST_HASH = '#stress-test';

/** Build-time flag (vite define): true for dev serve and
 *  `vite build --mode stress`; statically false in prod builds. */
declare const __STRESS_ROUTE__: boolean;

type DevRoute = 'render-demo' | 'stress-test' | 'validation-songs';

type SessionPhase =
  'booting' | 'signed-in' | 'expired-local' | 'anonymous' | 'local-only';

type ResolvedView =
  { kind: 'boot' } | { kind: 'editor' } | { kind: 'view'; route: AppRoute };

function isDevRenderDemoRequested(): boolean {
  return import.meta.env.DEV && window.location.hash === DEV_DEMO_HASH;
}

function isValidationSongsRequested(): boolean {
  return import.meta.env.DEV && window.location.hash === VALIDATION_SONGS_HASH;
}

function isStressTestRequested(): boolean {
  return __STRESS_ROUTE__ && window.location.hash === STRESS_TEST_HASH;
}

function currentDevRoute(): DevRoute | null {
  if (isDevRenderDemoRequested()) {
    return 'render-demo';
  }
  if (isValidationSongsRequested()) {
    return 'validation-songs';
  }
  if (isStressTestRequested()) {
    return 'stress-test';
  }
  return null;
}

/** Module-level caches: each dev route module is fetched at most once
 *  per page load; hash toggles reuse the settled promise. */
const routeModulePromises: Partial<Record<DevRoute, Promise<ComponentType>>> =
  {};

function loadRouteComponent(route: DevRoute): Promise<ComponentType> {
  let promise = routeModulePromises[route];
  if (!promise) {
    // The dynamic imports are the ONLY references to these modules —
    // keep them here so the lazy-chunk split stays honest.
    switch (route) {
      case 'render-demo':
        promise = import('./DevRenderDemo').then((m) => m.DevRenderDemo);
        break;
      case 'validation-songs':
        promise = import('./ValidationSongsView').then(
          (m) => m.ValidationSongsView,
        );
        break;
      case 'stress-test':
        promise = import('./StressTestView').then((m) => m.StressTestView);
        break;
    }
    routeModulePromises[route] = promise;
  }
  return promise;
}

/** The signed-in default landing when the working song is the P1.10
 *  seed (a fresh account): the library — the seed is filtered out of
 *  the library list, so the empty-state New Song CTA is the honest
 *  creation path. The seed never fronts a real session. */
const LIBRARY_ROUTE: AppRoute = { name: 'library' };

/** The guard, as a pure resolution (phase × route × working song). */
function resolveView(
  phase: SessionPhase,
  route: AppRoute | null,
  hasRealSong: boolean,
): ResolvedView {
  if (phase === 'booting') {
    return { kind: 'boot' };
  }
  // Public routes: render in every non-booting phase (an email link
  // can land in any session state).
  if (route !== null && (route.name === 'verify' || route.name === 'reset')) {
    return { kind: 'view', route };
  }
  if (phase === 'signed-in') {
    // Already signed in: settings + library stay reachable; the auth
    // entry points collapse to the default landing — the editor with
    // a real working song, the library without one.
    if (
      route !== null &&
      (route.name === 'account' || route.name === 'library')
    ) {
      return { kind: 'view', route };
    }
    return hasRealSong
      ? { kind: 'editor' }
      : { kind: 'view', route: LIBRARY_ROUTE };
  }
  if (phase === 'expired-local') {
    if (route === null) {
      return { kind: 'editor' };
    }
    // #account needs a live session (the server 401s otherwise) —
    // the sign-in view is the actionable target. #library does NOT:
    // it is cache-first (03 Q5) and its mutations ride the preserved
    // outbox (SY-7 — the queue survives the expired session).
    if (route.name === 'account') {
      return { kind: 'view', route: { name: 'login' } };
    }
    return { kind: 'view', route };
  }
  if (phase === 'anonymous') {
    // The library is account-gated (05 FR-1.1.4 — no guest editing;
    // public read-only access is F10/P3, not a P2 surface).
    if (
      route === null ||
      route.name === 'account' ||
      route.name === 'library'
    ) {
      return { kind: 'view', route: { name: 'login' } };
    }
    return { kind: 'view', route };
  }
  // local-only: P1 behaviour — the editor is the default; the auth
  // routes remain reachable (honest attempt, honest errors). The
  // library is an account feature: it collapses to the editor.
  if (route === null || route.name === 'account' || route.name === 'library') {
    return { kind: 'editor' };
  }
  return { kind: 'view', route };
}

/** The hash the URL should carry for the resolved view (null = the
 *  current hash is already honest). '' = the editor (no hash). */
function targetHashFor(
  resolved: ResolvedView,
  route: AppRoute | null,
): string | null {
  if (resolved.kind === 'editor') {
    return route === null ? null : '';
  }
  if (resolved.kind === 'boot') {
    return null;
  }
  if (route === null) {
    return `#/${resolved.route.name}`;
  }
  if (resolved.route.name !== route.name) {
    return `#/${resolved.route.name}`;
  }
  // Same route name but the token presence may differ (e.g. the
  // guard replaced #/account with #/login): keep the URL exact.
  if (
    'token' in resolved.route &&
    'token' in route &&
    resolved.route.token !== route.token
  ) {
    return null;
  }
  return null;
}

export function App() {
  const session = useSession();
  const syncStatus = useSyncStatus();
  // P3.5: the share route is a PATH route — parsed ONCE at mount
  // (share navigation is a full page load; the learn view's own
  // slug-normalization replaceState does not remount anything).
  const [sharePath] = useState(() =>
    parseSharePathname(window.location.pathname),
  );
  const [devRoute, setDevRoute] = useState<DevRoute | null>(currentDevRoute);
  const [RouteView, setRouteView] = useState<ComponentType | null>(null);
  const [hash, setHash] = useState(() => window.location.hash);

  useEffect(() => {
    const onHashChange = (): void => {
      setDevRoute(currentDevRoute());
      setHash(window.location.hash);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (!devRoute) {
      return;
    }
    let cancelled = false;
    loadRouteComponent(devRoute)
      .then((component) => {
        if (!cancelled) {
          // Wrapped in a function: setState treats a bare function
          // value as an updater.
          setRouteView(() => component);
        }
      })
      .catch((error: unknown) => {
        // Dev/measurement-only path; a failed chunk fetch must not
        // wedge the app.
        console.error(`Failed to load the ${devRoute} route`, error);
        if (!cancelled) {
          setDevRoute(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [devRoute]);

  const phase: SessionPhase =
    session.status === 'booting'
      ? 'booting'
      : syncStatus.state === 'error'
        ? 'expired-local'
        : session.status === 'authenticated'
          ? 'signed-in'
          : session.status === 'anonymous'
            ? 'anonymous'
            : 'local-only';
  const route = parseAppHash(hash);
  // The signed-in default landing keys off the working song: the P1.10
  // seed (a fresh account) means the library, not the editor. The
  // SUBSCRIPTION matters: hydrateWorkingSong resolves asynchronously
  // after the boot probe, so songId flips seed→real mid-boot — a
  // getState() read would resolve the guard against the seed and
  // never re-render when the real song lands.
  const songId = useEditorStore((s) => s.songId);
  const hasRealSong = songId !== SEED_SONG_ID;
  const resolved = resolveView(phase, route, hasRealSong);
  const targetHash = targetHashFor(resolved, route);

  // Keep the URL honest when the guard resolves somewhere else
  // (signed-in #login → editor; anonymous default → #login; ...).
  // replaceState — a guard redirect must not stack history entries;
  // the hash state follows so the render agrees with the URL.
  // P3.5: the share route is exempt — it is a pathname route; the
  // guard's hash table has nothing to say about it.
  // sharePath is in the deps for correctness even though it is
  // mount-constant (no setter — P3.5 review item 6): a future setter
  // would make the closure stale otherwise.
  useEffect(() => {
    if (sharePath !== null || targetHash === null) {
      return;
    }
    window.history.replaceState(
      null,
      '',
      targetHash === '' ? window.location.pathname : targetHash,
    );
    setHash(targetHash);
  }, [targetHash, sharePath]);

  // P3.5: the share route outranks everything — a pathname route
  // with NO session dependency (anonymous access must work,
  // FR-10.2.1/FR-10.2.5): the boot gate, the guard's phase table and
  // the hash routes all stay out of its way.
  if (sharePath !== null) {
    return <LearnView username={sharePath.username} slug={sharePath.slug} />;
  }

  // Dev/measurement routes keep priority (P1 gates unchanged).
  if (devRoute) {
    return RouteView ? (
      <RouteView />
    ) : (
      <div class="shell">
        <header class="app-header">
          <BrandMark />
        </header>
        <main class="wrap">
          <p>Loading {devRoute}…</p>
        </main>
      </div>
    );
  }

  if (resolved.kind === 'boot') {
    return (
      <div class="shell" data-testid="boot-screen">
        <header class="app-header">
          <BrandMark />
        </header>
        <main class="wrap">
          <p>Checking your session…</p>
        </main>
      </div>
    );
  }

  if (resolved.kind === 'editor') {
    return <EditorShell />;
  }

  switch (resolved.route.name) {
    case 'login':
      return <LoginView />;
    case 'register':
      return <RegisterView />;
    case 'verify':
      // key by token: a DIFFERENT token is a NEW landing (a fresh
      // link, a truncated vs. full token...) — hash navigation keeps
      // the document alive, so without the key the view's phase state
      // ('consuming'/'success'/'invalid') would carry over between
      // tokens and the stale outcome would render.
      return (
        <VerifyLandingView
          key={resolved.route.token ?? ''}
          token={resolved.route.token}
        />
      );
    case 'reset':
      return resolved.route.token === null ? (
        <PasswordResetRequestView />
      ) : (
        <PasswordResetConfirmView
          key={resolved.route.token}
          token={resolved.route.token}
        />
      );
    case 'account':
      // The guard only resolves 'account' to a view for signed-in
      // sessions — the identity shadow is guaranteed here.
      return session.account === null ? (
        <LoginView />
      ) : (
        <AccountSettingsView account={session.account} />
      );
    case 'library':
      // The guard resolves 'library' only for signed-in and
      // expired-local sessions (cache-first; see the module doc).
      return <LibraryView />;
  }
}
