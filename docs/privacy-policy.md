# Privacy Policy — DRAFT

> **Status:** Draft v0.1 — written by the project team, **not legal
> advice**. Review (and ideally have reviewed) before publishing.
> Required before open signup is enabled (specs/02 NFR-7).
> Bracketed items `[...]` need real values before launch.

**Last updated:** [date of publication]

## 1. Who we are

This application (the "App", [app URL]) is operated by [operator name /
contact]. Contact: [contact email].

## 2. What we collect

When you create an account and use the App, we store:

- **Username** — your public identity; it appears in share URLs for songs
  you share. Usernames cannot be renamed while an account is active; if you
  delete your account, the username is released for reuse.
- **Email address** — required at registration; verified via a link. Used
  only for account verification and password resets. It is never shown
  publicly.
- **Password** — stored only as a salted hash (PHP `password_hash`); we
  cannot read it.
- **Songs you create** — the tab/musical content you write, stored on our
  server under your account so you can reach it from any browser.
- **Sharing settings** — whether a song is public, and which usernames you
  have granted read-only access.
- **Technical logs** — standard web-server logs (IP address, request time,
  user agent) kept by the hosting environment for security and abuse
  prevention, including rate limiting on login and public endpoints.

We do **not** run advertising trackers or third-party analytics, and we do
not sell your data.

## 3. What other people see

- **Public songs:** if you make a song public, anyone with the link can
  view it read-only, without an account. The song appears under your
  username. Do not make a song public if you do not want it broadly
  accessible.
- **Shared songs:** users you share with can view the song read-only.
- **Your library:** private to your account unless you share it.

## 4. Where your data lives and how it is protected

- Song and account data is stored on our server ([hosting location]),
  transmitted over HTTPS/TLS only.
- Password reset and verification emails are delivered through a Gmail
  SMTP relay: Google's Gmail SMTP service (`smtp.gmail.com`, port 587,
  STARTTLS-encrypted), authenticated by the operator with a Google
  **app password** (an app-specific credential — never the Google
  account password). For delivery, the relay receives your email
  address plus the message content (a verification or password-reset
  link carrying a time-limited token). The address is used for
  delivery only — it is not shared with the relay operator for any
  other purpose, and the message content is not stored by us beyond
  the token rows the server keeps for verification (see §2).
- Your browser keeps a local cache of your library so the App works
  offline; this cache lives on your device and is cleared when you log out
  (or can be cleared by you at any time via browser settings). Unsynced
  edits are additionally mirrored in the browser's local storage only
  while they are pending sync (they are removed as they sync and cleared
  on logout).

## 5. Your rights and choices

- **Export:** you can download any song as a `.tef` file, or export your
  whole library as a backup file, at any time. The backup file is plain
  JSON and contains your account's email address alongside the song data
  it carries.
- **Delete a song:** removes it from the server and your devices.
- **Delete your account:** permanently deletes your account, username, and
  all songs. This cannot be undone; the username is released for reuse.
- **Correct:** you can edit any song content; email changes are handled
  via [support contact].

## 6. Cookies

The App uses a single session cookie (httpOnly, Secure) to keep you logged
in, with an optional "remember me" lifetime. No advertising or tracking
cookies are used.

## 7. Children

The App is not directed at children under [13/16 — decide]; we do not
knowingly collect their data.

## 8. Changes to this policy

We will post changes on this page and update "Last updated". For material
changes affecting stored data, we will also notify account holders by
email.

## 9. Contact

Questions about this policy or your data: [contact email].
