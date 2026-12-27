/**
 * Header chrome zone (P1.10 + P2.5; FR-12.1.1/12.1.2/12.1.3).
 *
 * Identity + song switcher slot + document actions + account menu.
 * In P1 every action beyond identity was a SLOT: the button existed
 * with its correct label and a tooltip stating the phase that
 * activates it (05 FR-12.1.2). No fake functionality — disabled
 * controls with honest titles.
 *
 * P2.5 activates the ACCOUNT MENU (FR-12.1.2: identity, theme,
 * account settings, sign out):
 *   - identity: display name (falling back to the username — always
 *     present) + the email underneath;
 *   - theme: FR-7.3 ACTIVATES in P3.6 — the dark/light toggle serves
 *     EVERY session state (the device choice is anonymous-users'
 *     too); signed-in writes ride Account.settings (02 §Backend);
 *   - account settings → #/account (FR-1.1.3 view);
 *   - sign out → SR-5 flow (sessionActions.signOutCurrentSession:
 *     the pending-count confirmation, best-effort server revoke,
 *     sync-layer marker/cache/session purge).
 * Anonymous/local-only sessions get the account entry points
 * (sign in / create account) instead — the menu is the FR-1.1.x
 * entry point from inside the shell.
 *
 * P2.9 activates the SONG SWITCHER (FR-12.1.3: "Header song switcher
 * in edit mode (recents + browse library)"):
 *   - current song identity stays (the title text);
 *   - the switcher button opens a quick-switch popover: RECENT songs
 *     (the meta-store recents list, libraryStore.recents — clicking
 *     one opens it as the working song via the flush-first navigator,
 *     the P2.4 finding) + "Browse library…" → #/library;
 *   - read-only mode ("plain title text") is P3.5 (F10) — not a P2
 *     surface; the edit-mode affordances ship now.
 *
 * P3.5 activates the SHARE action (FR-12.1.2 "Share (owner only)"):
 * signed-in edit mode opens the ShareDialog for the WORKING song —
 * the public toggle, share-to-user by username, the grants list with
 * revoke, and the per-song download toggle (05 FR-10.1.x; 02 share
 * contract). The dialog reads the server-fresh song identity (the
 * slug may have moved on another device) and the grants list —
 * sharing always operates on the SERVER copy (FR-10.2.4).
 *
 * Document actions: P2.8 ACTIVATES "Download .tef" (FR-12.1.2 +
 * FR-2.2.1 — the working song exports through the tefIo store; the
 * file format is stated in the tooltip, per the FR). P3.6 ACTIVATES
 * Print (FR-12.1.2 + FR-3.4.3 — the print stylesheet lives in
 * app.css; the score prints per-system via the print render path).
 * P5.7 (06 §P5.7) adds "Download PDF" beside the .tef action (the
 * TEF export keeps its place): the hand-rolled writer in
 * src/app/export/ rasterises the print DOM's systems; the trigger
 * state (busy) rides in as a prop — the shell owns the flow (the
 * thin view-layer action posture; editorStore stays untouched).
 * Install app activates with P2.10 (the PWA install-prompt capture —
 * see src/pwa/).
 *
 * Owner lane (download flyout): the TWO download buttons became ONE
 * "Download" trigger opening a two-row flyout — "Download .tef" +
 * "Download PDF" — the rows ride the EXISTING handlers (neither
 * export's behavior changed). The flyout is a SHARED component
 * (DownloadFlyout, exported below — the AccountMenuButton precedent:
 * one menu, two chrome zones) because the library rows carry the
 * same vocabulary (LibraryView imports it). Mechanics: the house
 * popover pattern (useDismiss — Escape + outside pointerdown; the
 * account menu's aria-haspopup/aria-expanded contract) plus the
 * lane's a11y addition — focus lands on the first row on open (the
 * house menus leave focus on the trigger; the flyout's rows are the
 * actionable surface, so the keyboard lands where the work is).
 * The old header-download-tef / header-download-pdf testids MOVED
 * ONTO THE ROWS (the trigger carries header-download; every e2e
 * reference was re-pinned — the row testids keep their identity so
 * the pins stay honest about WHICH surface fired).
 *
 * P4 mockup pass: the account menu lives in ONE shared component
 * (AccountMenuButton, exported below) — the library appbar reuses
 * it, and its shape follows the mockup's acctpop: identity row
 * (name · email), Theme section (explicit Dark/Light choices, the
 * active one checked), separator, "Account settings…", "Sign out".
 */

import { BrandMark } from '../components/BrandMark';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import type { PublicAccount } from '../storage/authApi';
import { getAuthApi } from '../storage/authApi';
import { signOutCurrentSession } from '../auth/sessionActions';
import { updateAccount, useSession } from '../auth/sessionStore';
import { setTheme, useTheme } from '../state/themeStore';
import { useEditorStore } from '../state/useEditorStore';
import { editorStore } from '../state/editorStore';
import { documentHasNotes } from '../state/newSong';
import { useLayoutHealth } from '../state/layoutHealthStore';
import { useLibraryState } from '../library/libraryStore';
import { useTefIoState } from '../library/tefIoStore';
import { createAppSongNavigator } from '../library/workingSong';
import {
  getInstallTracker,
  readInstallPlatform,
  useInstallState,
} from '../../pwa/installPrompt';
import { InstallHintDialog } from './InstallHintDialog';
import { ShareDialog } from './ShareDialog';
import { useDismiss } from './useDismiss';

function identityLabel(account: PublicAccount): string {
  return account.displayName ?? account.username;
}

function goTo(hash: string): void {
  window.location.hash = hash;
}

/** The PDF export trigger state the shell owns (P5.7 — the header
 *  renders the affordance (the download flyout's PDF row since the
 *  owner flyout lane); the shell owns the flow: print layout memo +
 *  live print DOM nodes + the honest error line). */
export interface PdfExportTrigger {
  readonly busy: boolean;
  readonly onDownload: () => void;
}

export interface AppHeaderProps {
  readonly pdfExport: PdfExportTrigger;
}

/** The app navigator reads the singletons (autosave controller,
 *  syncing repository, editor store) lazily at call time — safe to
 *  build once at module load. */
const appNavigator = createAppSongNavigator();

export function AppHeader({ pdfExport }: AppHeaderProps) {
  const songTitle = useEditorStore((s) => s.songTitle);

  /** Header "+" beside the song name: same guarded swap the sidebar
   *  used to carry (confirm when the working song has notes). */
  const handleNewSong = (): void => {
    const { document } = editorStore.getState();
    if (
      documentHasNotes(document) &&
      !window.confirm(
        'Replace the current song with a new empty one? ' +
          'P1 has no song library yet, so the current song ' +
          'cannot be reopened from the app afterwards.',
      )
    ) {
      return;
    }
    editorStore.getState().createNewSong();
  };
  const songId = useEditorStore((s) => s.songId);
  const session = useSession();
  const library = useLibraryState();
  const tefIo = useTefIoState();
  const install = useInstallState();
  // P3.5 residual (P3.6): the editor canvas's honest-degradation
  // state — while a poisoned document fails layout, the download
  // affordance hides (the LearnView precedent: a song that cannot
  // render cannot promise a download either).
  const layoutFailure = useLayoutHealth((s) => s.failureMessage);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  // P4 review round: the switcher pop's viewport cap, MEASURED on
  // open (see handleToggleSwitcher — the toolbar pop's posture).
  const [switcherPopMaxHeight, setSwitcherPopMaxHeight] = useState<
    string | undefined
  >(undefined);
  // P3.5 (FR-12.1.2): the Share dialog's open state — owner-only,
  // edit mode (the signed-in gate below).
  const [shareOpen, setShareOpen] = useState(false);
  // P2.10 (FR-12.1.2): the install action hides when the app already
  // runs installed (display-mode: standalone) — nothing left to do.
  const runningInstalled = readInstallPlatform().standalone;
  const switcherRef = useRef<HTMLDivElement>(null);
  const switcherTriggerRef = useRef<HTMLButtonElement>(null);
  useDismiss(switcherRef, () => setSwitcherOpen(false), switcherOpen);

  const account = session.account;
  // The library entry point needs a session (the guard collapses
  // #library to the editor in local-only mode, and redirects to
  // #login when anonymous) — signed-in AND expired-local both count
  // (the session shadow stays 'authenticated' in expired-local).
  const showLibraryEntry = session.status === 'authenticated';

  const handleToggleSwitcher = (): void => {
    const next = !switcherOpen;
    if (next) {
      // P4 review round — the MEASURED viewport cap (the toolbar
      // pops' useToolbarPop posture): the pop anchors top:100% of
      // the ~20px title TRIGGER — not the header — so the space
      // below it is NOT a header-derived constant, and the
      // "Browse library…" row is session-conditional, so NO static
      // offset is correct in both session states. Measure the
      // trigger's LIVE bottom edge on open and cap the pop from it;
      // the recents window is the flex item that absorbs the shrink
      // (label + browse pinned), so window AND browse row stay
      // inside the viewport in either state.
      const rect = switcherTriggerRef.current?.getBoundingClientRect();
      if (rect !== undefined) {
        setSwitcherPopMaxHeight(
          `calc(100vh - ${Math.round(rect.bottom) + 12}px)`,
        );
      }
      // Fresh recents on every open (the list changes under the
      // header via library mutations + pulls).
      void library.load();
    }
    setSwitcherOpen(next);
  };

  const handleOpenRecent = async (songId: string): Promise<void> => {
    setSwitcherOpen(false);
    const opened = await appNavigator.openSongById(songId);
    if (!opened) {
      // The record is gone (deleted on another device, cache
      // evicted) — refresh so the stale recent drops out.
      void library.load();
    }
  };

  /** P2.10 (FR-7.1 + FR-12.1.2): the user-initiated install. A
   *  captured prompt fires the browser's install UI; anything else
   *  (iOS Safari, a spent prompt, no SW environment) opens the manual
   *  hint — the button is never dead. */
  const handleInstall = async (): Promise<void> => {
    const tracker = getInstallTracker();
    if (install.canInstall && tracker !== null) {
      const outcome = await tracker.promptInstall();
      if (outcome === 'unavailable') {
        install.openHint();
      }
      return;
    }
    install.openHint();
  };

  return (
    <>
      <header class="app-header" data-zone="header">
        {/* Brand: the shared recipe (every screen's header carries the
            same mark + inset; the smoke test anchors on .appbar-logo). */}
        <BrandMark />

        {/* FR-12.1.3: header song switcher — current song identity +
          quick switch (recents) + browse library. */}
        <div class="song-switcher-slot" ref={switcherRef}>
          {/* Owner review: the TITLE itself is the dropdown trigger —
              a borderless button with the caret riding inside as the
              affordance (the separate ▾ button beside it was chrome
              for chrome's sake). */}
          <button
            type="button"
            class="song-title-trigger"
            aria-label="Switch song"
            title={songTitle}
            aria-expanded={switcherOpen}
            aria-haspopup="menu"
            data-testid="song-switcher-button"
            ref={switcherTriggerRef}
            onClick={handleToggleSwitcher}
          >
            <span class="song-title" data-testid="song-title">
              {songTitle}
            </span>
            <span class="song-title-caret" aria-hidden="true">
              ▾
            </span>
          </button>
          {switcherOpen && (
            <div
              class="song-switcher-pop"
              role="menu"
              data-testid="song-switcher-pop"
              aria-label="Song switcher"
              style={{ maxHeight: switcherPopMaxHeight }}
            >
              {library.recents.length > 0 ? (
                <>
                  <div class="song-switcher-label" id="switcher-recents-label">
                    Recent songs
                  </div>
                  {/* P4 (owner review): the recents ride in a SCROLL
                    WINDOW — a fixed visible count with the overflow
                    scrolling, instead of an unbounded stack. The
                    window size (and the 7-vs-5 judgment call) is
                    documented in app.css; the viewport cap is
                    MEASURED from the trigger's live bottom edge on
                    open (AppHeader) — not a static anchor constant.
                    The LIST is NOT truncated: every recent stays
                    reachable by scrolling. */}
                  <div
                    class="song-switcher-recents"
                    role="group"
                    aria-labelledby="switcher-recents-label"
                    data-testid="song-switcher-recents"
                  >
                    {library.recents.map((recent) => (
                      <button
                        key={recent.id}
                        type="button"
                        role="menuitem"
                        data-testid="switcher-recent-song"
                        data-song-id={recent.id}
                        onClick={() => void handleOpenRecent(recent.id)}
                      >
                        {recent.title}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <div
                  class="song-switcher-empty"
                  data-testid="switcher-no-recents"
                >
                  No recent songs
                </div>
              )}
              {showLibraryEntry && (
                <button
                  type="button"
                  role="menuitem"
                  class="song-switcher-browse"
                  data-testid="switcher-browse-library"
                  onClick={() => {
                    setSwitcherOpen(false);
                    goTo('#/library');
                  }}
                >
                  Browse library…
                </button>
              )}
            </div>
          )}
        </div>

        <div class="header-spacer" />

        {/* FR-12.1.2 document actions. Tooltip states the file format for
          the .tef action, per the FR. */}
        <div class="header-actions">
          {/* Owner review: New Song joins the header ACTION row (plus
              icon + label, same chrome as Print/Share) — not beside
              the song-name switcher, whose dimensions it clashed
              with. The confirm-on-swap guard travels with it. */}
          <button
            type="button"
            data-testid="new-song"
            title="Start a new empty song"
            onClick={handleNewSong}
          >
            <svg class="ic" viewBox="0 0 16 14" aria-hidden="true">
              {/* Owner review: the plus spanned the same ~10px as its
                  neighbours once drawn at neighbour scale (the shared
                  14px .ic box fits the 16-unit viewBox at ~0.87, so
                  the cross uses the full unit range like Print et al). */}
              <path
                d="M8 1.5 v11 M2.5 7 h11"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              />
            </svg>
            <span class="header-btn-label">New Song</span>
          </button>
          {/* FR-12.1.2 + FR-3.4.3 (P3.6): Print is LIVE — the print
            stylesheet (app.css @media print) hides the chrome and
            prints the score per-system (FR-7.2 evidence: sane PDF via
            browser print). */}
          <button
            type="button"
            data-testid="header-print"
            title="Print the current song"
            onClick={() => window.print()}
          >
            <svg class="ic" viewBox="0 0 16 14" aria-hidden="true">
              <path
                d="M4.5 1.5 h7 v3 h-7 z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
              />
              <rect
                x="1.5"
                y="4.5"
                width="13"
                height="5.5"
                rx="1.2"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
              />
              <path
                d="M4.5 8 h7 v4.5 h-7 z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
              />
            </svg>
            <span class="header-btn-label">Print</span>
          </button>
          {/* P3.5 (FR-12.1.2): Share is owner-only in edit mode —
              the working song is always the signed-in owner's, so
              "signed in" IS the owner gate. */}
          <button
            type="button"
            data-testid="header-share"
            disabled={session.status !== 'authenticated'}
            title={
              session.status === 'authenticated'
                ? 'Share this song (public link or specific users)'
                : 'Sharing requires an account'
            }
            onClick={() => setShareOpen(true)}
          >
            <svg class="ic" viewBox="0 0 16 14" aria-hidden="true">
              <polygon
                points="7,8.5 9.5,12.5 14.5,1.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinejoin="round"
              />
              <path
                d="M14.5 1.5 L7 8.5"
                stroke="currentColor"
                strokeWidth="1.3"
              />
            </svg>
            <span class="header-btn-label">Share</span>
          </button>
          {/* Owner lane (download flyout): the .tef + PDF buttons
              became ONE "Download" trigger — the flyout rows ride the
              EXISTING handlers (tefIo.exportWorkingSong + the shell's
              pdfExport.onDownload); neither export's behavior changed.
              The format-specific testids moved onto the ROWS (the
              trigger carries header-download); the e2e refs were
              re-pinned (open trigger → click row).
              P3.6 residual: hidden while the canvas layout fails —
              the same affordance posture LearnView took in P3.5 M1
              (a song that cannot render cannot promise a download,
              .tef OR PDF — the old gate hid BOTH buttons; the flyout
              trigger inherits the gate 1:1). */}
          {layoutFailure === null && (
            <DownloadFlyout
              triggerTestId="header-download"
              triggerTitle="Download the current song as a .tef or PDF file"
              triggerIcon={
                <svg class="ic" viewBox="0 0 16 14" aria-hidden="true">
                  {/* The header's download vocabulary: the tray +
                      arrow the .tef button carried (the PDF button's
                      file+arrow icon retired with the button — the
                      rows' titles carry the format names). */}
                  <path
                    d="M8 1.5 V8.5 M8 8.5 L5 5.5 M8 8.5 L11 5.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.3"
                  />
                  <path
                    d="M2.5 9.5 v3 h11 v-3"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.3"
                  />
                </svg>
              }
              wrapperClassName="header-download-wrap"
              labelClassName="header-btn-label"
              popClassName="header-download-pop"
              popTestId="header-download-flyout"
              placement="anchored"
              rows={downloadFlyoutRows({
                tef: {
                  testId: 'header-download-tef',
                  title: 'Download the current song as a TablEdit file (.tef)',
                  disabled: tefIo.busy,
                  onAction: () => void tefIo.exportWorkingSong(),
                },
                pdf: {
                  testId: 'header-download-pdf',
                  title: 'Download the current song as a PDF',
                  disabled: pdfExport.busy,
                  onAction: pdfExport.onDownload,
                },
              })}
            />
          )}
          {!runningInstalled && (
            <button
              type="button"
              data-testid="header-install-app"
              title="Install StringTab as an app (works offline)"
              onClick={() => void handleInstall()}
            >
              <svg class="ic" viewBox="0 0 16 14" aria-hidden="true">
                <rect
                  x="2"
                  y="1.5"
                  width="12"
                  height="11"
                  rx="2"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.3"
                />
                <path
                  d="M8 4 v4 M8 8 L6 6 M8 8 L10 6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.3"
                />
              </svg>
              <span class="header-btn-label">Install app</span>
            </button>
          )}
          {/* P4 review item 8: the unstyled toolbar .sep is GONE —
              the mockup's header runs the document actions straight
              into the account button (only the toolbar owns .sep;
              the span had no rule of its own here). */}
          <AccountMenuButton />
        </div>
      </header>
      {/* P3.5 (FR-12.1.2): the share management dialog — mounted
          beside the header (the InstallHintDialog pattern): route-
          independent overlay, Escape/outside-click posture inside. */}
      {shareOpen && account !== null && session.status === 'authenticated' && (
        <ShareDialog
          songId={songId}
          songTitle={songTitle}
          ownerUsername={account.username}
          accountAllowDownload={account.settings.allowTefDownload}
          onClose={() => setShareOpen(false)}
        />
      )}
      {/* P2.10 (FR-7.1): the manual-install hint — the honest fallback
        when no beforeinstallprompt is capturable (iOS Safari, spent
        prompt, no SW environment). */}
      <InstallHintDialog />
    </>
  );
}

/** The flyout row vocabulary — ONE source for BOTH surfaces (the
 *  editor header + the library rows; the owner lane: "combine the
 *  'download .tef' and 'download pdf' header buttons into one button
 *  ... Then on the library, I'm thinking to change the 'Download
 *  .tef' to follow same logic"). The unit pin reads this constant and
 *  the component renders from it: there is NO second copy of a label
 *  to drift, and a label/order change reddens the pin (the
 *  mutation-proofing the lane asked for). */
export const DOWNLOAD_ROW_LABELS = {
  tef: 'Download .tef',
  pdf: 'Download PDF',
} as const;

/** One flyout row (flat — the 1-level menu cap holds; no row opens
 *  anything of its own). */
export interface DownloadFlyoutRow {
  readonly testId: string;
  readonly label: string;
  readonly title: string;
  readonly disabled: boolean;
  readonly onAction: () => void;
}

/** Builds the flyout's TWO rows — order is FIXED (.tef first, PDF
 *  second: the order the header's two buttons occupied, and the
 *  library row's single button gains PDF as its second row).
 *  Both surfaces call this: the vocabulary (labels + order + the
 *  label→action mapping) lives HERE; the surface-specific wiring
 *  (testids, titles, busy flags, handlers) rides the config. The
 *  unit pin drives the mapping with recorders — a swapped row fires
 *  the wrong export and reddens it. */
export function downloadFlyoutRows(config: {
  readonly tef: {
    readonly testId: string;
    readonly title: string;
    readonly disabled: boolean;
    readonly onAction: () => void;
  };
  readonly pdf: {
    readonly testId: string;
    readonly title: string;
    readonly disabled: boolean;
    readonly onAction: () => void;
  };
}): readonly DownloadFlyoutRow[] {
  return [
    {
      testId: config.tef.testId,
      label: DOWNLOAD_ROW_LABELS.tef,
      title: config.tef.title,
      disabled: config.tef.disabled,
      onAction: config.tef.onAction,
    },
    {
      testId: config.pdf.testId,
      label: DOWNLOAD_ROW_LABELS.pdf,
      title: config.pdf.title,
      disabled: config.pdf.disabled,
      onAction: config.pdf.onAction,
    },
  ];
}

/** Popover placement guards (the SyncStatusPanel 'below' popover's
 *  constants — the house viewport-aware popover posture; duplicated
 *  rather than imported because they are module-private there, the
 *  goTo() precedent for small shared helpers). */
const FLYOUT_GAP_PX = 8;
const FLYOUT_VIEWPORT_MARGIN_PX = 8;

export interface DownloadFlyoutProps {
  /** The trigger's testid (the format-specific testids ride the
   *  ROWS). Undefined on the library head's hidden mirror (the
   *  spacer must measure, not be findable). */
  readonly triggerTestId?: string;
  /** The trigger's tooltip — the accessible name rides the visible
   *  label (the header) or aria-label (the library rows: the
   *  per-song name — the "ten Downloads" problem). */
  readonly triggerTitle: string;
  readonly triggerAriaLabel?: string;
  /** The trigger's icon (each surface's own download vocabulary:
   *  the header's tray+arrow, the library's file+arrow). */
  readonly triggerIcon: JSX.Element;
  /** The trigger's chrome classes (the library's .library-btn
   *  family; the header trigger rides .header-actions button —
   *  undefined). */
  readonly triggerClassName?: string;
  /** The label span's class — the surfaces collapse DIFFERENT label
   *  classes at ≤900px (.header-btn-label vs .library-btn-label). */
  readonly labelClassName: string;
  /** The positioning wrapper (the dismiss anchor: clicks inside the
   *  pop must not dismiss — the useDismiss contract). */
  readonly wrapperClassName: string;
  readonly popClassName: string;
  readonly popTestId: string;
  /** 'anchored' — the pop anchors under the trigger (absolute,
   *  top:100%; the editor header: the account-menu-pop posture —
   *  no overflow ancestor in the header's chain).
   *  'measured' — viewport-clamped FIXED coordinates, measured on
   *  open and placed before paint (the library rows: the row lives
   *  inside an overflow:hidden table AND an overflow:auto main — an
   *  absolute pop would clip at both edges; the ContextMenu /
   *  sync-panel-below precedent). */
  readonly placement: 'anchored' | 'measured';
  readonly rows: readonly DownloadFlyoutRow[];
}

/** The shared "Download" flyout (owner lane — see the module doc):
 *  ONE trigger, TWO flat rows riding the caller's handlers. The
 *  house popover mechanics (useDismiss: Escape + outside
 *  pointerdown; aria-haspopup/aria-expanded on the trigger — the
 *  account menu's contract) PLUS the lane's addition: focus lands on
 *  the first FOCUSABLE row on open (a disabled first row cannot take
 *  focus — the rows carry their own busy states). Rows close the
 *  flyout BEFORE firing (the account menu's click-close posture); a
 *  row click never races the dismiss listeners. */
export function DownloadFlyout({
  triggerTestId,
  triggerTitle,
  triggerAriaLabel,
  triggerIcon,
  triggerClassName,
  labelClassName,
  wrapperClassName,
  popClassName,
  popTestId,
  placement,
  rows,
}: DownloadFlyoutProps) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  // Review round 00320eb: focus RETURNS to the trigger on close —
  // the flyout moves focus INTO the rows on open, so closing without
  // a return strands keyboard users on <body> (the house menus
  // leave focus on the trigger because they never move it).
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeFlyout = (): void => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  useDismiss(wrapperRef, closeFlyout, open);

  // The 'measured' pop's viewport-clamped coordinates (null until
  // the layout effect measures the trigger + pop boxes — the
  // SyncStatusPanel 'below' posture, same useLayoutEffect-before-
  // paint mechanics: no flash at the static spot).
  const [popoverPosition, setPopoverPosition] = useState<{
    readonly left: number;
    readonly top: number;
  } | null>(null);
  useLayoutEffect(() => {
    if (placement !== 'measured' || !open) {
      return;
    }
    const pop = popRef.current;
    const host = wrapperRef.current;
    if (pop === null || host === null) {
      return;
    }
    const hostRect = host.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const left = Math.min(
      Math.max(hostRect.left, FLYOUT_VIEWPORT_MARGIN_PX),
      Math.max(
        FLYOUT_VIEWPORT_MARGIN_PX,
        window.innerWidth - FLYOUT_VIEWPORT_MARGIN_PX - popRect.width,
      ),
    );
    const top = Math.min(
      hostRect.bottom + FLYOUT_GAP_PX,
      Math.max(
        FLYOUT_VIEWPORT_MARGIN_PX,
        window.innerHeight - FLYOUT_VIEWPORT_MARGIN_PX - popRect.height,
      ),
    );
    setPopoverPosition({ left, top });
  }, [placement, open]);

  // The lane's a11y contract: focus lands on the first row when the
  // flyout opens. The house menus leave focus on the trigger — the
  // flyout's rows ARE the actionable surface, so the keyboard lands
  // where the work is. A disabled first row cannot take focus (the
  // rows carry their own busy states) — the first FOCUSABLE row
  // takes it instead. useLayoutEffect, NOT useEffect — the house
  // race the useDismiss doc records: Preact flushes passive effects
  // via afterPaint (rAF), so the focus would land a FRAME after the
  // pop is visible (the e2e's focus pin caught exactly that gap).
  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const firstRow = popRef.current?.querySelector<HTMLButtonElement>(
      'button:not(:disabled)',
    );
    firstRow?.focus();
  }, [open]);

  const handleRowClick = (row: DownloadFlyoutRow): void => {
    // Close BEFORE firing (the account menu's posture): the row's
    // action may open a dialog or start an export — the flyout must
    // not ride along. Focus returns to the trigger (review round
    // 00320eb) so the keyboard lands somewhere honest.
    closeFlyout();
    row.onAction();
  };

  return (
    <div class={wrapperClassName} ref={wrapperRef}>
      <button
        type="button"
        class={triggerClassName}
        ref={triggerRef}
        data-testid={triggerTestId}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={triggerAriaLabel}
        title={triggerTitle}
        onClick={() => setOpen((current) => !current)}
      >
        {triggerIcon}
        <span class={labelClassName}>Download</span>
        <span class="download-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open && (
        <div
          class={popClassName}
          role="menu"
          data-testid={popTestId}
          aria-label="Download options"
          ref={popRef}
          style={
            placement === 'measured' && popoverPosition !== null
              ? {
                  left: `${popoverPosition.left}px`,
                  top: `${popoverPosition.top}px`,
                }
              : undefined
          }
        >
          {rows.map((row) => (
            <button
              key={row.testId}
              type="button"
              role="menuitem"
              data-testid={row.testId}
              disabled={row.disabled}
              title={row.title}
              onClick={() => handleRowClick(row)}
            >
              {row.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The account menu (mockup acctpop shape; FR-12.1.2 entries).
 *
 * Shared by the editor header and the library appbar (P4 mockup
 * pass — one menu, two chrome zones). Structure per the mockup:
 * identity row (name · email), a Theme section with explicit
 * Dark/Light choices (the active one carries the check), a
 * separator, then the account entries (settings / sign out) — or
 * the sign-in entries for anonymous sessions.
 *
 * The `theme-toggle` testid trick is RETIRED (P4 review items
 * 2 + 4 — theme a11y + testid identity): the two choices carry
 * STABLE testids (theme-set-dark / theme-set-light — a testid
 * whose identity changes with app state breaks pins and misstates
 * the control) and the checkable-menuitem contract —
 * role="menuitemradio" + aria-checked on the active choice, so
 * assistive tech STATES which theme is active (the visible ✓
 * check stays for sighted users). Clicking a choice still closes
 * the menu — the observable contract is unchanged. */
export function AccountMenuButton() {
  const session = useSession();
  // FR-7.3 (P3.6): the theme entries — dark/light, the account
  // menu's theme section (FR-12.1.2). Signed-in writes BOTH sides:
  // the device choice (themeStore/localStorage) + the account (PUT
  // /api/account/settings — 02 §Backend: theme joins Account.settings
  // when themes land). A failed server sync keeps the device choice
  // and warns — a theme never blocks the UI.
  const theme = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useDismiss(menuRef, () => setMenuOpen(false), menuOpen);

  const account = session.account;

  const handleSetTheme = async (next: 'dark' | 'light'): Promise<void> => {
    setTheme(next);
    setMenuOpen(false);
    const authApi = getAuthApi();
    if (authApi !== null && session.status === 'authenticated') {
      try {
        const updated = await authApi.updateAccountSettings({ theme: next });
        updateAccount(updated);
      } catch (error) {
        console.warn(
          'Theme server sync failed — the device choice stands.',
          error,
        );
      }
    }
  };

  const handleSignOut = async (): Promise<void> => {
    setMenuOpen(false);
    const authApi = getAuthApi();
    if (authApi === null) {
      return;
    }
    // 'declined' (SR-5: unsynced changes kept) leaves the session
    // intact; 'signed-out' flips the store and the routing guard
    // lands on the login view.
    await signOutCurrentSession(authApi);
  };

  return (
    <div class="account-menu" ref={menuRef}>
      <button
        type="button"
        class="account-menu-button"
        data-testid="account-menu-button"
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        title={
          account !== null
            ? `Account: ${identityLabel(account)}`
            : 'Account menu (sign in / create account)'
        }
        onClick={() => setMenuOpen((open) => !open)}
      >
        {/* Icon-first account button (owner review: icon-only header
            buttons on small screens) — the label collapses, the icon
            and caret stay. */}
        <svg class="ic" viewBox="0 0 16 14" aria-hidden="true">
          <circle
            cx="8"
            cy="4.6"
            r="2.7"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
          />
          <path
            d="M2.6 12.6 c1.3-3.4 9.5-3.4 10.8 0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
          />
        </svg>
        <span class="header-btn-label">
          {account !== null ? identityLabel(account) : 'Account'}
        </span>
        <span class="account-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {menuOpen && (
        <div
          class="account-menu-pop"
          role="menu"
          data-testid="account-menu"
          aria-label="Account menu"
        >
          {account !== null && (
            <div class="account-identity" data-testid="account-identity">
              <span class="account-identity-name">
                {identityLabel(account)}
              </span>
              <span aria-hidden="true"> · </span>
              <span
                class="account-identity-email"
                data-testid="account-identity-email"
              >
                {account.email}
              </span>
            </div>
          )}
          <div class="account-menu-section">Theme</div>
          {/* EVERY session state gets the theme entries (FR-12.1.2
            lists them in the account menu; the menu exists for
            anonymous visitors too, and the device choice is theirs
            until sign-in). The mockup's shape: explicit choices,
            the active one checked. */}
          <button
            type="button"
            role="menuitemradio"
            class="account-menu-theme"
            aria-checked={theme === 'dark'}
            data-testid="theme-set-dark"
            title="Use the dark theme"
            onClick={() => void handleSetTheme('dark')}
          >
            🌙 Dark
            {theme === 'dark' && (
              <span class="account-menu-check" aria-hidden="true">
                ✓
              </span>
            )}
          </button>
          <button
            type="button"
            role="menuitemradio"
            class="account-menu-theme"
            aria-checked={theme === 'light'}
            data-testid="theme-set-light"
            title="Use the light theme"
            onClick={() => void handleSetTheme('light')}
          >
            ☀️ Light
            {theme === 'light' && (
              <span class="account-menu-check" aria-hidden="true">
                ✓
              </span>
            )}
          </button>
          <div class="account-menu-sep" role="separator" />
          {account !== null && (
            <>
              <button
                type="button"
                role="menuitem"
                data-testid="account-settings-entry"
                onClick={() => {
                  setMenuOpen(false);
                  goTo('#/account');
                }}
              >
                Account settings…
              </button>
              <button
                type="button"
                role="menuitem"
                class="account-sign-out"
                data-testid="sign-out"
                onClick={() => void handleSignOut()}
              >
                Sign out
              </button>
            </>
          )}
          {session.status !== 'authenticated' && (
            <>
              <button
                type="button"
                role="menuitem"
                data-testid="sign-in-entry"
                onClick={() => {
                  setMenuOpen(false);
                  goTo('#/login');
                }}
              >
                Sign in
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="create-account-entry"
                onClick={() => {
                  setMenuOpen(false);
                  goTo('#/register');
                }}
              >
                Create account
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
