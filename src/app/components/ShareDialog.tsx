/**
 * Share management dialog (P3.5; FR-12.1.2 header Share action;
 * 05 FR-10.1.x).
 *
 * Opens from the editor header (edit mode, signed in — the working
 * song is always the owner's). One dialog, the whole FR-10.1 surface:
 *   - the public toggle (FR-10.1.1) + the share URL (FR-10.1.5,
 *     copy-the-link) once any grant exists;
 *   - share-to-user by username (FR-10.1.2) with the server's honest
 *     errors (user_not_found — reserved names can't be accounts, so
 *     they land here too);
 *   - the grants list (FR-10.1.4: public badge + user list) with
 *     per-grant revoke;
 *   - the per-song download toggle (FR-10.1.3): "sets/clears the
 *     allowDownload override on ALL of the song's current grants"
 *     (02 sub-decision) — there is no bulk endpoint by contract, the
 *     dialog iterates; the control is disabled while the song has no
 *     grants (nothing to set — the account default rules until then).
 *
 * Identity freshness (judgment call, reported): the dialog fetches
 * the SERVER's song (GET /api/songs/{id}) on open rather than reading
 * the working song's cache copy — the slug may have changed on
 * another device, and a never-synced song 404s with an honest
 * "not on the server yet" message. Sharing shares the SERVER copy —
 * the learn view reflects the latest server version (FR-10.2.4).
 *
 * Posture copied from SongSettingsDialog: Escape closes (capture
 * phase, except while a write is in flight); outside-click does NOT
 * dismiss (a stray click must not drop the in-progress grant flow).
 */

import { useCallback, useLayoutEffect, useState } from 'preact/hooks';
import { getShareApi, type ShareView } from '../storage/shareApi';
import { ApiError, NetworkError } from '../storage/api';
import { shareUrlFor } from '../views/sharePath';

export interface ShareDialogProps {
  readonly songId: string;
  readonly songTitle: string;
  /** The owner's username (the share URL's owner component — from
   *  the session shadow; the header only opens this dialog while
   *  signed in). */
  readonly ownerUsername: string;
  /** The owner's account-wide viewer-download default (the dialog's
   *  hint text — FR-10.1.3 account settings). */
  readonly accountAllowDownload: boolean;
  readonly onClose: () => void;
}

type Phase = 'loading' | 'ready' | 'error';

/** The dialog's error copy — the honest mapping of the share
 *  surface's failure modes (02 codes + the network shape). */
function describeShareError(error: unknown): string {
  if (error instanceof NetworkError) {
    return 'Network unavailable — check your connection and try again.';
  }
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'user_not_found':
        return 'No account with that username.';
      case 'song_not_found':
        return 'This song is not on the server — it may have been deleted, or not synced yet. Sync it first, then share.';
      case 'rate_limited':
        return 'Too many attempts — wait a moment and try again.';
      case 'unauthenticated':
        return 'Your session expired — sign in again to manage sharing.';
      default:
        return error.message !== ''
          ? error.message
          : 'Something went wrong — please try again.';
    }
  }

  return 'Something went wrong — please try again.';
}

export function ShareDialog({
  songId,
  songTitle,
  ownerUsername,
  accountAllowDownload,
  onClose,
}: ShareDialogProps) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [slug, setSlug] = useState('');
  const [shares, setShares] = useState<ShareView[]>([]);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [usernameInput, setUsernameInput] = useState('');
  const [copyNotice, setCopyNotice] = useState<string | null>(null);

  // Escape closes (SongSettingsDialog posture — capture phase so a
  // nested control can't swallow it; except while a write is in
  // flight — Cancel's posture).
  useLayoutEffect(() => {
    if (busy) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [busy, onClose]);

  const refreshShares = useCallback(async (): Promise<ShareView[]> => {
    const shareApi = getShareApi();
    if (shareApi === null) {
      return [];
    }

    return shareApi.listShares(songId);
  }, [songId]);

  // Load: the server-fresh identity + the grants list, once.
  useLayoutEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      const shareApi = getShareApi();
      if (shareApi === null) {
        setPhase('error');
        setLoadError('The share surface is unavailable in this mode.');
        return;
      }
      setPhase('loading');
      setLoadError(null);
      try {
        const [meta, grantList] = await Promise.all([
          shareApi.getOwnedSong(songId),
          shareApi.listShares(songId),
        ]);
        if (cancelled) {
          return;
        }
        setSlug(meta.slug);
        setShares(grantList);
        setPhase('ready');
      } catch (error) {
        if (!cancelled) {
          setLoadError(describeShareError(error));
          setPhase('error');
        }
      }
    };
    void load();

    return () => {
      cancelled = true;
    };
  }, [songId]);

  /** One mutation: busy guard + error surfacing + grants refresh. */
  const mutate = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      await action();
      setShares(await refreshShares());
    } catch (error) {
      setActionError(describeShareError(error));
    } finally {
      setBusy(false);
    }
  };

  const publicShare = shares.find((share) => share.grant.kind === 'public');
  const isPublic = publicShare !== undefined;
  const hasAnyGrant = shares.length > 0;
  const shareUrl = slug === '' ? '' : shareUrlFor(ownerUsername, slug);

  // FR-10.1.3 per-song toggle: "sets/clears the override on all of
  // the song's current grants". Derived checked state: every grant
  // carries the false override (a raced mixed state reads as
  // unchecked — the owner re-asserts with one click).
  const downloadsDisabled =
    shares.length > 0 && shares.every((share) => share.allowDownload === false);

  const togglePublic = (): void => {
    if (busy) {
      return;
    }
    void mutate(async () => {
      const shareApi = getShareApi();
      if (shareApi === null) {
        return;
      }
      if (isPublic && publicShare !== undefined) {
        await shareApi.revokeShare(songId, publicShare.id);
        setNotice('Song is private again.');
      } else {
        await shareApi.grantPublic(songId);
        setNotice('Song is public — anyone with the link can view it.');
      }
    });
  };

  const addUser = (): void => {
    const username = usernameInput.trim();
    if (busy || username === '') {
      return;
    }
    void mutate(async () => {
      const shareApi = getShareApi();
      if (shareApi === null) {
        return;
      }
      await shareApi.grantUser(songId, username);
      setUsernameInput('');
      setNotice(`Shared with ${username}.`);
    });
  };

  const revoke = (share: ShareView): void => {
    if (busy) {
      return;
    }
    void mutate(async () => {
      const shareApi = getShareApi();
      if (shareApi === null) {
        return;
      }
      await shareApi.revokeShare(songId, share.id);
      setNotice(
        share.grant.kind === 'user'
          ? `Revoked access for ${share.grant.username}.`
          : 'Public access revoked.',
      );
    });
  };

  const toggleDownloads = (disable: boolean): void => {
    if (busy || shares.length === 0) {
      return;
    }
    void mutate(async () => {
      const shareApi = getShareApi();
      if (shareApi === null) {
        return;
      }
      // Sequential: a partial failure leaves the error naming the
      // state the owner can re-assert (the refresh below re-reads
      // whatever landed).
      for (const share of shares) {
        await shareApi.setShareOverride(
          songId,
          share.id,
          disable ? false : null,
        );
      }
      setNotice(
        disable
          ? 'Downloads disabled for this song (all current grants).'
          : 'Download override cleared — the account default rules again.',
      );
    });
  };

  const copyLink = async (): Promise<void> => {
    setCopyNotice(null);
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopyNotice('Link copied.');
    } catch {
      setCopyNotice('Copy failed — select the link and copy manually.');
    }
  };

  return (
    <div
      class="settings-backdrop"
      data-testid="share-dialog"
      role="dialog"
      aria-modal="true"
      aria-label={`Share: ${songTitle}`}
    >
      <div class="settings-card share-card">
        <h2 class="settings-title">Share &ldquo;{songTitle}&rdquo;</h2>

        {phase === 'loading' && (
          <p data-testid="share-loading">Loading sharing state…</p>
        )}

        {phase === 'error' && loadError !== null && (
          <p
            class="auth-form-error"
            role="alert"
            data-testid="share-load-error"
          >
            {loadError}
          </p>
        )}

        {phase === 'ready' && (
          <>
            {/* FR-10.1.5: the share URL — meaningful once any grant
                exists (public: anyone; user-granted: the named
                grantees only). */}
            <section class="share-section" data-testid="share-url-section">
              <span class="auth-field-label">Share link</span>
              {hasAnyGrant ? (
                <div class="share-url-row">
                  <code class="share-url" data-testid="share-url">
                    {shareUrl}
                  </code>
                  <button
                    type="button"
                    data-testid="share-copy-link"
                    onClick={() => void copyLink()}
                  >
                    Copy
                  </button>
                </div>
              ) : (
                <p class="auth-field-hint" data-testid="share-url-hint">
                  Make the song public or share it with a user to get a link.
                </p>
              )}
              {copyNotice !== null && (
                <p class="auth-field-hint" data-testid="share-copy-notice">
                  {copyNotice}
                </p>
              )}
            </section>

            {/* FR-10.1.1: the public toggle. */}
            <section class="share-section">
              <label class="share-check-row">
                <input
                  type="checkbox"
                  data-testid="share-public-toggle"
                  checked={isPublic}
                  disabled={busy}
                  onChange={togglePublic}
                />
                Public — anyone with the link can view
              </label>
            </section>

            {/* FR-10.1.2: share-to-user by username. */}
            <section class="share-section" data-testid="share-user-section">
              <label class="auth-field">
                <span class="auth-field-label">Share with a user</span>
                <input
                  type="text"
                  data-testid="share-username-input"
                  value={usernameInput}
                  placeholder="username"
                  disabled={busy}
                  onInput={(event) =>
                    setUsernameInput((event.target as HTMLInputElement).value)
                  }
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addUser();
                    }
                  }}
                />
              </label>
              <button
                type="button"
                class="auth-submit"
                data-testid="share-user-add"
                disabled={busy || usernameInput.trim() === ''}
                onClick={addUser}
              >
                Share with user
              </button>
            </section>

            {/* FR-10.1.4: the grants list — public badge + user list. */}
            <section class="share-section" data-testid="share-grants-section">
              <span class="auth-field-label">Current grants</span>
              {shares.length === 0 ? (
                <p class="auth-field-hint" data-testid="share-no-grants">
                  No grants yet — this song is visible to no one but you.
                </p>
              ) : (
                <ul class="share-grants-list" data-testid="share-grants-list">
                  {shares.map((share) => (
                    <li
                      key={share.id}
                      class="share-grant-row"
                      data-testid={`share-grant-${share.id}`}
                    >
                      {share.grant.kind === 'public' ? (
                        <span
                          class="share-grant-public"
                          data-testid="share-grant-public-badge"
                        >
                          Public — anyone with the link
                        </span>
                      ) : (
                        <span data-testid="share-grant-user">
                          {share.grant.username}
                          {share.grant.displayName !== share.grant.username &&
                            ` (${share.grant.displayName})`}
                        </span>
                      )}
                      {share.allowDownload !== null && (
                        <span
                          class="share-grant-override"
                          data-testid="share-grant-override"
                        >
                          {share.allowDownload
                            ? 'downloads: on (override)'
                            : 'downloads: off (override)'}
                        </span>
                      )}
                      <button
                        type="button"
                        data-testid={`share-revoke-${share.id}`}
                        disabled={busy}
                        onClick={() => revoke(share)}
                      >
                        Revoke
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* FR-10.1.3: the per-song download toggle — sets/clears
                the override on all current grants (02 sub-decision). */}
            <section class="share-section" data-testid="share-download-section">
              <label
                class="share-check-row"
                title={
                  shares.length === 0
                    ? 'Share the song first — the toggle applies to current grants'
                    : undefined
                }
              >
                <input
                  type="checkbox"
                  data-testid="share-disable-download"
                  checked={downloadsDisabled}
                  disabled={busy || shares.length === 0}
                  onChange={(event) =>
                    toggleDownloads((event.target as HTMLInputElement).checked)
                  }
                />
                Disable .tef download for viewers
              </label>
              <p class="auth-field-hint">
                Account default:{' '}
                {accountAllowDownload
                  ? 'viewers may download (.tef).'
                  : 'viewers may NOT download (.tef) — change it in account settings.'}
              </p>
            </section>
          </>
        )}

        {actionError !== null && (
          <p
            class="auth-form-error"
            role="alert"
            data-testid="share-action-error"
          >
            {actionError}
          </p>
        )}
        {notice !== null && (
          <p class="auth-form-notice" data-testid="share-notice">
            {notice}
          </p>
        )}

        <div class="settings-actions">
          <button type="button" data-testid="share-close" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
