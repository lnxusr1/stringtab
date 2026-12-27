#!/usr/bin/env node
/**
 * StringTab mock server — roadmap item P0.6 (specs/06-roadmap-and-phases.md).
 *
 * Zero-dependency Node (>=18, ESM) stand-in for the Phase 2 PHP+MySQL LAMP
 * backend (specs/02 §Backend). Implements the P2-relevant API contract —
 * /api/auth/*, /api/songs*, /api/account* — in memory, with the same
 * request/response shapes, error codes and session semantics the real
 * backend must implement, so Phase 1/2 UI work never blocks on the host.
 *
 * Run:      node tools/mock-server/server.mjs          (port 8787)
 *           PORT=9000 node tools/mock-server/server.mjs
 * Docs:     docs/mock-server.md
 * Smoke:    tools/mock-server/smoke.sh
 *
 * Environment (defaults mirror .env.example):
 *   PORT                          listen port (default 8787)
 *   MOCK_PERSIST=<path>           optional JSON file persistence; state
 *                                 survives restarts when set
 *   SESSION_NAME                  cookie name (stringtab_session)
 *   SESSION_LIFETIME_MINUTES      120
 *   REMEMBER_ME_DAYS              30 (sliding)
 *   VERIFY_TOKEN_TTL_HOURS        48
 *   RESET_TOKEN_TTL_MINUTES       60
 *   MAX_SONGS_PER_ACCOUNT         500
 *   MAX_DOCUMENT_BYTES            2097152 (2 MiB)
 *   AUTH_RATE_LIMIT_PER_MIN       10 (simplified fixed-window per IP)
 *   PUBLIC_RATE_LIMIT_PER_MIN     60 (02 Q7 — all /api/public/*,
 *                                 authenticated or not)
 *   SHARE_LOOKUP_RATE_LIMIT_PER_MIN  30 (02 Q7 — the username-
 *                                 resolution step inside POST share)
 *   TEF_EXPORT_NODE_BIN           node (the binary the viewer-.tef
 *                                 endpoint runs — the mock spawns the
 *                                 SAME export bundle the PHP backend
 *                                 uses; `npm run build:tef-export`
 *                                 must have run)
 *   APP_URL                       base URL used in logged "mail" links
 *   RESERVED_USERNAMES_EXTRA      comma-separated additions to the
 *                                 reserved list (03 Account.username)
 *   MOCK_ALLOWED_ORIGINS          comma-separated extra Origin values for
 *                                 the CSRF check (e.g. a Vite dev server)
 *   MOCK_COOKIE_SECURE=1          add the Secure flag to session cookies
 *                                 (off by default: the mock serves plain http)
 *
 * No email is ever sent: verification/reset "emails" follow the
 * MAIL_TRANSPORT=log pattern from .env.example — the link is written to
 * stdout (`[stringtab-mock] mail...`) so developers can click/curl it.
 */

import { createServer } from 'node:http';
import {
  createHash,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

function envInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) ? value : fallback;
}

const PORT = envInt('PORT', 8787);
const PERSIST_PATH = process.env.MOCK_PERSIST || null;
const SESSION_NAME = process.env.SESSION_NAME || 'stringtab_session';
const SESSION_LIFETIME_MINUTES = envInt('SESSION_LIFETIME_MINUTES', 120);
const SESSION_LIFETIME_MS = SESSION_LIFETIME_MINUTES * 60_000;
const REMEMBER_ME_DAYS = envInt('REMEMBER_ME_DAYS', 30);
const REMEMBER_ME_MS = REMEMBER_ME_DAYS * 86_400_000;
const VERIFY_TOKEN_TTL_MS = envInt('VERIFY_TOKEN_TTL_HOURS', 48) * 3_600_000;
const RESET_TOKEN_TTL_MS = envInt('RESET_TOKEN_TTL_MINUTES', 60) * 60_000;
const MAX_SONGS_PER_ACCOUNT = envInt('MAX_SONGS_PER_ACCOUNT', 500);
const MAX_DOCUMENT_BYTES = envInt('MAX_DOCUMENT_BYTES', 2_097_152);
const AUTH_RATE_LIMIT_PER_MIN = envInt('AUTH_RATE_LIMIT_PER_MIN', 10);
// 02 Q7 (P3.5): the public bucket covers ALL /api/public/* requests
// (authenticated or not); the share-lookup bucket meters the
// username-resolution step inside POST /api/songs/{id}/share. Same
// simplified fixed-window stub as the auth bucket (docs: Limitations).
const PUBLIC_RATE_LIMIT_PER_MIN = envInt('PUBLIC_RATE_LIMIT_PER_MIN', 60);
const SHARE_LOOKUP_RATE_LIMIT_PER_MIN = envInt(
  'SHARE_LOOKUP_RATE_LIMIT_PER_MIN',
  30,
);
// The viewer-.tef endpoint runs the SAME export bundle as the PHP
// backend (tools/tef-export/ — one serializer, no mock fork). The
// binary is configurable like the PHP side (TEF_EXPORT_NODE_BIN).
const TEF_EXPORT_NODE_BIN = process.env.TEF_EXPORT_NODE_BIN || 'node';
const APP_URL = process.env.APP_URL || `http://localhost:${PORT}`;
const COOKIE_SECURE = process.env.MOCK_COOKIE_SECURE === '1';
const ALLOWED_ORIGINS = new Set(
  (process.env.MOCK_ALLOWED_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
);
const EXTRA_RESERVED_USERNAMES = (process.env.RESERVED_USERNAMES_EXTRA || '')
  .split(',')
  .map((value) => value.trim().toLowerCase())
  .filter(Boolean);

// Body ceiling: any song document plus headroom for the rest of the payload.
const BODY_LIMIT_BYTES = MAX_DOCUMENT_BYTES + 64 * 1024;

// 05 FR-1.1.7: length-only policy (NIST SP 800-63B style).
const MIN_PASSWORD_LENGTH = 12;

// 03 Account.username — canonical initial reserved list (extendable via
// RESERVED_USERNAMES_EXTRA; the list is public, so blocking leaks nothing).
const RESERVED_USERNAMES = new Set([
  'api',
  'admin',
  'root',
  'www',
  'static',
  'assets',
  'mail',
  'support',
  'help',
  'login',
  'signup',
  'register',
  'settings',
  'account',
  'user',
  'users',
  'search',
  'share',
  'public',
  'docs',
  'cdn',
  'status',
  'test',
  'dev',
  'postmaster',
  'webmaster',
  'hostmaster',
  'abuse',
  ...EXTRA_RESERVED_USERNAMES,
]);

// 05 FR-1.1.1a / 03: Linux-style username rules.
const USERNAME_PATTERN = /^[a-z][a-z0-9_-]{2,31}$/;
// 05 FR-1.2.5: URL-safe slug, 3–64 chars.
const SLUG_PATTERN = /^[a-z0-9_-]{3,64}$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Deliberately permissive: shape validation only, no DNS pretense.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------------------------------------------------------------------------
// In-memory state (+ optional JSON persistence)
// ---------------------------------------------------------------------------

const state = {
  users: [], // { id, username, email, passwordHash, emailVerifiedAt, displayName, createdAt, settings }
  songs: [], // { id, accountId, title, slug, artist, album, comments, copyright, tags, document, version, createdAt, updatedAt, deletedAt }
  sessions: [], // { id, accountId, rememberMe, createdAt, expiresAt }
  tokens: [], // { id, accountId, kind, tokenHash, expiresAt, consumedAt, createdAt }
  // P3.5 (02 §Backend: shares "created in P2, used from P3.5" — the
  // table existed empty since 0001; the mock mirrors it in memory).
  shares: [], // { id, songId, grantKind: 'public'|'user', granteeAccountId, allowDownload, createdAt }
  // 05 Q10 slug redirects — the real backend keeps slug_history (0001);
  // the mock mirrors the semantics in memory (03 "the new song wins").
  slugHistory: [], // { userId, slug, songId, createdAt } — UNIQUE(userId, slug)
};

function nowIso() {
  return new Date().toISOString();
}

function isoInMs(milliseconds) {
  return new Date(Date.now() + milliseconds).toISOString();
}

function log(message) {
  console.log(`[stringtab-mock] ${message}`);
}

function saveState() {
  if (!PERSIST_PATH) return;
  try {
    mkdirSync(dirname(PERSIST_PATH), { recursive: true });
    const tmpPath = `${PERSIST_PATH}.${process.pid}.tmp`;
    const snapshot = { schemaVersion: 1, savedAt: nowIso(), ...state };
    writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2));
    renameSync(tmpPath, PERSIST_PATH); // atomic-ish: readers never see a half file
  } catch (error) {
    log(`persistence: save failed (${error.message}) — continuing in memory`);
  }
}

function loadState() {
  if (!PERSIST_PATH || !existsSync(PERSIST_PATH)) return false;
  try {
    const data = JSON.parse(readFileSync(PERSIST_PATH, 'utf8'));
    for (const key of ['users', 'songs', 'sessions', 'tokens']) {
      if (!Array.isArray(data[key])) {
        throw new Error(`expected array field "${key}"`);
      }
    }
    state.users = data.users;
    state.songs = data.songs;
    state.sessions = data.sessions;
    state.tokens = data.tokens;
    // P3.5 keys: snapshots written BEFORE the share surface default
    // to empty (an old snapshot is still readable — the share state
    // simply starts fresh, the same posture as a re-seed).
    state.shares = Array.isArray(data.shares) ? data.shares : [];
    state.slugHistory = Array.isArray(data.slugHistory) ? data.slugHistory : [];
    return true;
  } catch (error) {
    log(
      `persistence: ${PERSIST_PATH} unreadable (${error.message}) — reseeding`,
    );
    return false;
  }
}

// ---------------------------------------------------------------------------
// Crypto helpers (passwords + tokens)
// ---------------------------------------------------------------------------

// The real backend uses PHP password_hash (03); the mock uses scrypt —
// irrelevant for development, but at least nothing stores a plaintext
// password or a raw verification token (03 Token.tokenHash).
function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(
    password,
    Buffer.from(saltHex, 'hex'),
    expected.length,
  );
  return timingSafeEqual(expected, actual);
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function newToken() {
  return randomBytes(32).toString('hex');
}

// ---------------------------------------------------------------------------
// HTTP plumbing
// ---------------------------------------------------------------------------

class HttpError extends Error {
  constructor(status, code, message, headers = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
}

function sendError(res, status, code, message, headers = {}) {
  sendJson(res, status, { error: { code, message } }, headers);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT_BYTES) {
        sendError(res, 400, 'validation_error', 'request body too large');
        req.destroy();
        resolve(null); // dispatcher skips the handler when body is null
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(
          new HttpError(
            400,
            'validation_error',
            'request body is not valid JSON',
          ),
        );
      }
    });
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const header = req.headers.cookie;
  if (!header) return {};
  const cookies = {};
  for (const pair of header.split(';')) {
    const trimmed = pair.trim();
    const separator = trimmed.indexOf('=');
    if (separator > 0) {
      cookies[trimmed.slice(0, separator)] = trimmed.slice(separator + 1);
    }
  }
  return cookies;
}

function sessionCookie(sessionId, maxAgeSeconds) {
  const parts = [
    `${SESSION_NAME}=${sessionId}`,
    'Path=/',
    'HttpOnly', // 02 Q6: no token in JS reach
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (COOKIE_SECURE) parts.push('Secure');
  return parts.join('; ');
}

function clearedSessionCookie() {
  return `${SESSION_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function clientIp(req) {
  return req.socket.remoteAddress || 'unknown';
}

// ---------------------------------------------------------------------------
// Sessions (02 Q6: server-side, revocable; fixation hygiene per 02)
// ---------------------------------------------------------------------------

function maxAgeSecondsFor(session) {
  return session.rememberMe
    ? REMEMBER_ME_DAYS * 86_400
    : SESSION_LIFETIME_MINUTES * 60;
}

function createSession(accountId, rememberMe) {
  const session = {
    id: randomBytes(24).toString('hex'),
    accountId,
    rememberMe,
    createdAt: nowIso(),
    expiresAt: isoInMs(rememberMe ? REMEMBER_ME_MS : SESSION_LIFETIME_MS),
  };
  state.sessions.push(session);
  return session;
}

function removeSession(session) {
  const index = state.sessions.indexOf(session);
  if (index >= 0) state.sessions.splice(index, 1);
}

function findActiveSession(req) {
  const sessionId = parseCookies(req)[SESSION_NAME];
  if (!sessionId) return null;
  const session = state.sessions.find(
    (candidate) => candidate.id === sessionId,
  );
  if (!session) return null;
  if (Date.parse(session.expiresAt) <= Date.now()) {
    removeSession(session);
    return null;
  }
  if (session.rememberMe) {
    // "remember me" lifetime is sliding (02 Session design).
    session.expiresAt = isoInMs(REMEMBER_ME_MS);
  }
  return session;
}

// Session-fixation hygiene (02): a NEW id on privilege change, same
// account/lifetime as the session being replaced.
function regenerateSession(session) {
  const { accountId, rememberMe, expiresAt } = session;
  removeSession(session);
  const next = createSession(accountId, rememberMe);
  next.expiresAt = expiresAt;
  return next;
}

// ---------------------------------------------------------------------------
// Rate limiting (simplified stand-in for the Phase 2 per-endpoint limiter)
// ---------------------------------------------------------------------------

const rateBuckets = new Map(); // ip -> { count, resetAt }

function checkAuthRateLimit(ip) {
  checkRateLimit(
    'auth',
    ip,
    AUTH_RATE_LIMIT_PER_MIN,
    'too many auth requests — slow down',
  );
}

/**
 * The simplified fixed-window stub (docs/mock-server.md Limitations:
 * "not a security control" — the real backend's DB-backed limiter is
 * tools/server/RateLimiter.php). P3.5 generalized the bucket key from
 * bare IP to scope|IP: 02 Q7 scopes three buckets (auth, public,
 * share-lookup) and they must not share a counter.
 */
function checkRateLimit(scope, ip, limitPerMin, message) {
  const now = Date.now();
  const bucketKey = `${scope}|${ip}`;
  let bucket = rateBuckets.get(bucketKey);
  if (!bucket || now >= bucket.resetAt) {
    if (rateBuckets.size > 10_000) {
      for (const [key, value] of rateBuckets) {
        if (now >= value.resetAt) rateBuckets.delete(key);
      }
    }
    bucket = { count: 0, resetAt: now + 60_000 };
    rateBuckets.set(bucketKey, bucket);
  }
  bucket.count += 1;
  if (bucket.count > limitPerMin) {
    const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    throw new HttpError(429, 'rate_limited', message, {
      'Retry-After': String(retryAfter),
    });
  }
}

// 02 CSRF posture: SameSite=Lax + Origin check on non-GET state-changing
// endpoints. GET /api/auth/verify is exempt (email-link navigation).
function checkOrigin(req) {
  if (req.method === 'GET') return;
  const origin = req.headers.origin;
  if (!origin) return; // non-browser clients (curl, smoke tests) send none
  if (origin === `http://${req.headers.host}` || ALLOWED_ORIGINS.has(origin))
    return;
  throw new HttpError(403, 'forbidden', 'origin not allowed (CSRF protection)');
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function requireString(body, field) {
  const value = body[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new HttpError(400, 'validation_error', `${field} is required`);
  }
  return value.trim();
}

function requireBoolean(body, field) {
  if (typeof body[field] !== 'boolean') {
    throw new HttpError(400, 'validation_error', `${field} must be a boolean`);
  }
  return body[field];
}

function requireDocumentObject(body) {
  const document = body.document;
  if (
    document === null ||
    typeof document !== 'object' ||
    Array.isArray(document)
  ) {
    throw new HttpError(
      400,
      'validation_error',
      'document must be a JSON object',
    );
  }
  return document;
}

function checkDocumentSize(document) {
  const bytes = Buffer.byteLength(JSON.stringify(document), 'utf8');
  if (bytes > MAX_DOCUMENT_BYTES) {
    throw new HttpError(
      400,
      'document_too_large',
      `document exceeds the ${MAX_DOCUMENT_BYTES}-byte limit`,
    );
  }
}

/** Library-tags lane (05 FR-1.2 amendment): normalize a wire tag list
 *  for WRITE — trim, drop empties, dedupe (exact string,
 *  case-sensitive, first-occurrence order). Mirrors
 *  SongService::normalizeTags (the real backend is authoritative;
 *  the mock stays deterministic about it). Structural bounds: the
 *  mock carries the same ceiling (MAX_TAG_LENGTH / MAX_TAGS_PER_SONG
 *  — the real backend's judgment calls) so a dev-mode payload fails
 *  the same way production would. */
const MAX_TAG_LENGTH = 64;
const MAX_TAGS_PER_SONG = 100;

function requireStringArray(body, field) {
  const value = body[field] ?? null;
  if (value === null) {
    return null;
  }
  if (
    !Array.isArray(value) ||
    value.some((entry) => typeof entry !== 'string')
  ) {
    throw new HttpError(
      400,
      'validation_error',
      `${field} must be an array of strings`,
    );
  }
  return value;
}

function normalizeTags(raw) {
  if (raw === null) {
    return [];
  }
  if (raw.length > MAX_TAGS_PER_SONG) {
    throw new HttpError(
      400,
      'validation_error',
      // Review round 085e5a4: the cap counts the WIRE array length
      // BEFORE trim/dedupe (101 empty strings → 400) — the honest-
      // 400 posture, never silent truncation; recorded so nobody
      // "fixes" the order by accident.
      `a song carries at most ${MAX_TAGS_PER_SONG} tags`,
    );
  }
  const seen = new Set();
  const tags = [];
  for (const entry of raw) {
    const trimmed = entry.trim();
    if (trimmed === '') {
      continue;
    }
    // Review round 085e5a4: count CODE POINTS (spread), not UTF-16
    // units — the server caps with mb_strlen (code points); a
    // 40-emoji tag is 40 code points, not 80 units. The dev ceiling
    // now matches production's verdict.
    if ([...trimmed].length > MAX_TAG_LENGTH) {
      throw new HttpError(
        400,
        'validation_error',
        `a tag must be ${MAX_TAG_LENGTH} characters or fewer`,
      );
    }
    if (seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    tags.push(trimmed);
  }
  return tags;
}

/** Comments/copyright lane (owner request: "and I think there should
 *  be comments and perhaps copyright as well."): the TEF header text
 *  fields ride the songs contract like every other song field.
 *  Bounds mirror the real backend (SongService::MAX_COMMENTS_LENGTH /
 *  MAX_COPYRIGHT_LENGTH — the migration's VARCHAR widths) so a
 *  dev-mode payload fails the same way production would (the tags
 *  ceiling's posture, verbatim). */
const MAX_COMMENTS_LENGTH = 2000;
const MAX_COPYRIGHT_LENGTH = 200;

/** String-or-null field + width cap (the artist/album type gate's
 *  vocabulary + the tags cap's honest-400 posture). Review round
 *  085e5a4: count CODE POINTS (spread), not UTF-16 units — the real
 *  backend caps with mb_strlen (code points); a 40-emoji comment is
 *  40 code points, not 80 units. The message mirrors the real
 *  backend's Validation::columnWidth verbatim. */
function requireHeaderTextField(body, field, maxChars) {
  const value = body[field] ?? null;
  if (value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new HttpError(
      400,
      'validation_error',
      `${field} must be a string or null`,
    );
  }
  if ([...value].length > maxChars) {
    throw new HttpError(
      400,
      'validation_error',
      `${field} must be at most ${maxChars} characters`,
    );
  }
  return value;
}

function checkPasswordStrength(password) {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(
      400,
      'password_too_weak',
      `password must be at least ${MIN_PASSWORD_LENGTH} characters (05 FR-1.1.7)`,
    );
  }
}

function slugify(title) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function slugTaken(slug, accountId, excludeSongId) {
  return state.songs.some(
    (song) =>
      song.accountId === accountId &&
      !song.deletedAt &&
      song.slug === slug &&
      song.id !== excludeSongId,
  );
}

// Auto-derived slugs get -2, -3, … suffixes on collision (05 FR-1.2.2).
function deriveUniqueSlug(title, accountId) {
  const stem = (slugify(title) || 'song').slice(0, 60);
  let candidate = stem;
  let suffix = 2;
  while (slugTaken(candidate, accountId, null)) {
    candidate = `${stem}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

// ---------------------------------------------------------------------------
// Slug history (05 Q10 redirects; P3.5)
// ---------------------------------------------------------------------------
//
// The real backend keeps slug_history (0001) and resolves old slugs in
// ShareService::resolvePublicAccess. The mock mirrors the SEMANTICS in
// memory (03 "the new song wins"): renaming a song away from a slug
// records (userId, oldSlug, songId); a song TAKING a slug that sits in
// the history removes the entry. Pre-P3.5 the mock only enforced slug
// uniqueness (docs/mock-server.md "Not implemented") — the learn view
// needs the redirect, so it lands here.

function recordSlugHistory(userId, slug, songId) {
  // Latest rename wins: UNIQUE(userId, slug) upsert (mirrors the real
  // backend's ON DUPLICATE KEY UPDATE).
  const existing = state.slugHistory.find(
    (entry) => entry.userId === userId && entry.slug === slug,
  );
  if (existing) {
    existing.songId = songId;
    existing.createdAt = nowIso();
    return;
  }
  state.slugHistory.push({ userId, slug, songId, createdAt: nowIso() });
}

function forgetSlugHistory(userId, slug) {
  state.slugHistory = state.slugHistory.filter(
    (entry) => !(entry.userId === userId && entry.slug === slug),
  );
}

/** The public-URL slug resolution (0002 plan step 4, mirrored):
 *  the ACTIVE song holding the slug wins; else the slug_history
 *  target (a tombstoned/unknown target resolves to nothing — the
 *  redirect must not resurrect a deleted song). */
function findPublicSongBySlug(username, slug) {
  const owner = findUserByUsername(username);
  if (!owner) return null;
  const active = state.songs.find(
    (song) =>
      song.accountId === owner.id && song.slug === slug && !song.deletedAt,
  );
  if (active) return active;
  const historyEntry = state.slugHistory.find(
    (entry) => entry.userId === owner.id && entry.slug === slug,
  );
  if (!historyEntry) return null;
  const target = state.songs.find((song) => song.id === historyEntry.songId);
  return target && !target.deletedAt ? target : null;
}

// ---------------------------------------------------------------------------
// Serialization shapes (documented in docs/mock-server.md)
// ---------------------------------------------------------------------------

function publicAccount(user) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    emailVerifiedAt: user.emailVerifiedAt,
    displayName: user.displayName,
    createdAt: user.createdAt,
    settings: { allowTefDownload: user.settings.allowTefDownload },
  };
}

function publicSong(song) {
  const song_ = {
    id: song.id,
    accountId: song.accountId,
    title: song.title,
    slug: song.slug,
    artist: song.artist,
    album: song.album,
    // Comments/copyright lane: ALWAYS present on the wire (legacy
    // seeds without the fields serialize as null — the record's
    // absent rule; the client's export falls back to the legacy
    // import sidecar for those — 04 precedence ruling).
    comments: song.comments ?? null,
    copyright: song.copyright ?? null,
    // Library-tags lane: ALWAYS an array on the wire (legacy seeds
    // without the field serialize as []).
    tags: song.tags ?? [],
    version: song.version,
    document: song.document,
    createdAt: song.createdAt,
    updatedAt: song.updatedAt,
  };
  if (song.deletedAt) song_.deletedAt = song.deletedAt;
  return song_;
}

// ---------------------------------------------------------------------------
// "Mail" transport — the mock never sends email; links go to stdout
// (mirrors MAIL_TRANSPORT=log in .env.example).
// ---------------------------------------------------------------------------

function logVerificationMail(email, rawToken) {
  log(
    `mail(to=${email}): verify-link: ${APP_URL}/#/verify?token=${rawToken} ` +
      `(single use, TTL ${envInt('VERIFY_TOKEN_TTL_HOURS', 48)}h)`,
  );
}

function logResetMail(email, rawToken) {
  log(
    `mail(to=${email}): reset-link: ${APP_URL}/#/reset?token=${rawToken} ` +
      `(single use, TTL ${envInt('RESET_TOKEN_TTL_MINUTES', 60)}min)`,
  );
}

function issueToken(accountId, kind, ttlMs) {
  const rawToken = newToken();
  const row = {
    id: randomUUID(),
    accountId,
    kind,
    tokenHash: hashToken(rawToken),
    expiresAt: isoInMs(ttlMs),
    consumedAt: null,
    createdAt: nowIso(),
  };
  state.tokens.push(row);
  return rawToken;
}

// Returns the token row only when it is valid: known, right kind,
// unconsumed, unexpired (02 token policy).
function findLiveToken(kind, rawToken) {
  if (typeof rawToken !== 'string' || rawToken === '') return null;
  const expectedHash = hashToken(rawToken);
  const row = state.tokens.find(
    (token) =>
      token.kind === kind &&
      token.tokenHash === expectedHash &&
      token.consumedAt === null &&
      Date.parse(token.expiresAt) > Date.now(),
  );
  return row || null;
}

function findUserById(userId) {
  return state.users.find((user) => user.id === userId) || null;
}

function findUserByUsername(username) {
  return state.users.find((user) => user.username === username) || null;
}

// ---------------------------------------------------------------------------
// Auth handlers
// ---------------------------------------------------------------------------

function handleRegister({ res, body }) {
  const username = requireString(body, 'username');
  const email = requireString(body, 'email');
  const password = requireString(body, 'password');
  const displayName =
    typeof body.displayName === 'string' ? body.displayName.trim() : '';

  if (!USERNAME_PATTERN.test(username)) {
    throw new HttpError(
      400,
      'validation_error',
      "username must be 3-32 chars of lowercase a-z, digits, '-' or '_', starting with a letter (05 FR-1.1.1a)",
    );
  }
  if (RESERVED_USERNAMES.has(username)) {
    throw new HttpError(400, 'username_reserved', 'that username is reserved');
  }
  checkPasswordStrength(password);
  if (!EMAIL_PATTERN.test(email)) {
    throw new HttpError(
      400,
      'validation_error',
      'a valid email address is required (05 FR-1.1.1)',
    );
  }
  // Disclosure pinned in 02: registration is a commitment flow, so the
  // registering user gets actionable collision feedback.
  if (findUserByUsername(username)) {
    throw new HttpError(
      409,
      'username_taken',
      'that username is already taken',
    );
  }
  if (
    state.users.some((user) => user.email.toLowerCase() === email.toLowerCase())
  ) {
    throw new HttpError(409, 'email_taken', 'that email is already registered');
  }

  const user = {
    id: randomUUID(),
    username,
    email,
    passwordHash: hashPassword(password),
    emailVerifiedAt: null, // login stays blocked until the link is consumed
    displayName: displayName || username,
    createdAt: nowIso(),
    settings: { allowTefDownload: true, theme: 'dark' },
  };
  state.users.push(user);

  // The real backend sends a verification email here (502 email_send_failed
  // on relay failure, account persists unverified — no rollback). The mock's
  // log transport cannot fail, so that branch is documented, not implemented.
  const rawToken = issueToken(user.id, 'verify', VERIFY_TOKEN_TTL_MS);
  logVerificationMail(user.email, rawToken);

  saveState();
  sendJson(res, 201, publicAccount(user));
}

function handleLogin({ res, body }) {
  const username = requireString(body, 'username');
  const password = requireString(body, 'password');
  const rememberMe = body.rememberMe === true;

  const user = findUserByUsername(username);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    throw new HttpError(
      401,
      'invalid_credentials',
      'wrong username or password',
    );
  }
  if (!user.emailVerifiedAt) {
    throw new HttpError(
      403,
      'email_unverified',
      'verify your email address before logging in',
    );
  }

  const session = createSession(user.id, rememberMe);
  saveState();
  sendJson(res, 200, publicAccount(user), {
    'Set-Cookie': sessionCookie(session.id, maxAgeSecondsFor(session)),
  });
}

function handleLogout({ req, res }) {
  const session = findActiveSession(req);
  if (session) removeSession(session);
  saveState();
  sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearedSessionCookie() });
}

function handleMe({ res, user }) {
  sendJson(res, 200, publicAccount(user));
}

function handleVerify({ req, res, url }) {
  const row = findLiveToken('verify', url.searchParams.get('token'));
  if (!row) {
    throw new HttpError(
      400,
      'verification_token_invalid',
      'verification link is invalid, expired or already used',
    );
  }
  row.consumedAt = nowIso(); // single use (02 token policy)
  const user = findUserById(row.accountId);
  if (user) {
    user.emailVerifiedAt = nowIso();
    // Privilege change → session regeneration (02 Session design), when a
    // session happens to exist for this browser.
    const session = findActiveSession(req);
    if (session) {
      const next = regenerateSession(session);
      res.setHeader(
        'Set-Cookie',
        sessionCookie(next.id, maxAgeSecondsFor(next)),
      );
    }
  }
  saveState();
  sendJson(res, 200, {
    ok: true,
    message: 'Email verified. You can log in now.',
  });
}

// Anti-enumeration (02): unregistered email and already-verified account
// get the IDENTICAL response with no send.
const RESEND_GENERIC_MESSAGE =
  'If that email belongs to an unverified account, a verification link has been sent.';

function handleResendVerification({ res, body }) {
  const email = requireString(body, 'email');
  const user = state.users.find(
    (candidate) => candidate.email.toLowerCase() === email.toLowerCase(),
  );
  if (user && !user.emailVerifiedAt) {
    const rawToken = issueToken(user.id, 'verify', VERIFY_TOKEN_TTL_MS);
    logVerificationMail(user.email, rawToken);
    saveState();
  }
  sendJson(res, 200, { ok: true, message: RESEND_GENERIC_MESSAGE });
}

// Anti-enumeration (02): same response whether or not the email matches.
const RESET_GENERIC_MESSAGE =
  'If an account exists for that email, a password reset link has been sent.';

function handlePasswordReset({ res, body }) {
  const email = requireString(body, 'email');
  const user = state.users.find(
    (candidate) => candidate.email.toLowerCase() === email.toLowerCase(),
  );
  if (user) {
    const rawToken = issueToken(user.id, 'password-reset', RESET_TOKEN_TTL_MS);
    logResetMail(user.email, rawToken);
    saveState();
  }
  sendJson(res, 200, { ok: true, message: RESET_GENERIC_MESSAGE });
}

function handlePasswordResetConfirm({ res, body }) {
  const token = requireString(body, 'token');
  const newPassword = requireString(body, 'newPassword');
  const row = findLiveToken('password-reset', token);
  if (!row) {
    throw new HttpError(
      400,
      'reset_token_invalid',
      'reset link is invalid, expired or already used',
    );
  }
  checkPasswordStrength(newPassword);
  const user = findUserById(row.accountId);
  if (!user) {
    throw new HttpError(
      400,
      'reset_token_invalid',
      'reset link is invalid, expired or already used',
    );
  }
  user.passwordHash = hashPassword(newPassword);
  row.consumedAt = nowIso();
  saveState();
  sendJson(res, 200, { ok: true });
}

function handlePasswordChange({ req, res, body, user }) {
  const currentPassword = requireString(body, 'currentPassword');
  const newPassword = requireString(body, 'newPassword');
  if (!verifyPassword(currentPassword, user.passwordHash)) {
    // invalid_credentials is pinned to 401 in the 02 code→status map.
    throw new HttpError(
      401,
      'invalid_credentials',
      'current password is incorrect',
    );
  }
  checkPasswordStrength(newPassword);
  user.passwordHash = hashPassword(newPassword);
  const session = req.session;
  const next = session ? regenerateSession(session) : null;
  saveState();
  sendJson(
    res,
    200,
    publicAccount(user),
    next
      ? { 'Set-Cookie': sessionCookie(next.id, maxAgeSecondsFor(next)) }
      : {},
  );
}

// ---------------------------------------------------------------------------
// Account handlers (exactly the 02 contract surface: settings + deletion)
// ---------------------------------------------------------------------------

function handleAccountSettings({ res, body, user }) {
  let displayName;
  let allowTefDownload;
  if (body.displayName !== undefined) {
    if (
      typeof body.displayName !== 'string' ||
      body.displayName.trim() === ''
    ) {
      throw new HttpError(
        400,
        'validation_error',
        'displayName must be a non-empty string',
      );
    }
    displayName = body.displayName.trim();
  }
  if (body.allowTefDownload !== undefined) {
    allowTefDownload = requireBoolean(body, 'allowTefDownload');
  }
  if (displayName === undefined && allowTefDownload === undefined) {
    throw new HttpError(
      400,
      'validation_error',
      'provide displayName and/or allowTefDownload (theme joins at P3.6; defaultInstrument is post-v1)',
    );
  }
  if (displayName !== undefined) user.displayName = displayName;
  if (allowTefDownload !== undefined)
    user.settings.allowTefDownload = allowTefDownload;
  saveState();
  sendJson(res, 200, publicAccount(user));
}

function handleAccountDelete({ res, body, user }) {
  const password = body.password;
  if (typeof password !== 'string' || password === '') {
    throw new HttpError(
      400,
      'validation_error',
      'the current password is required (05 FR-1.1.3)',
    );
  }
  if (!verifyPassword(password, user.passwordHash)) {
    throw new HttpError(
      401,
      'invalid_credentials',
      'current password is incorrect',
    );
  }
  // 03 SR-5 cascade: user + songs + sessions + tokens + shares (BOTH
  // directions — 0001 FKs; the grantee side removes grants TO the
  // account, the song side removes the account's songs' grants) +
  // slug_history (0001 FKs on user AND song); frees the username.
  const deletedSongIds = new Set(
    state.songs
      .filter((song) => song.accountId === user.id)
      .map((song) => song.id),
  );
  state.users = state.users.filter((candidate) => candidate.id !== user.id);
  state.songs = state.songs.filter((song) => song.accountId !== user.id);
  state.sessions = state.sessions.filter(
    (session) => session.accountId !== user.id,
  );
  state.tokens = state.tokens.filter((token) => token.accountId !== user.id);
  state.shares = state.shares.filter(
    (share) =>
      !deletedSongIds.has(share.songId) && share.granteeAccountId !== user.id,
  );
  state.slugHistory = state.slugHistory.filter(
    (entry) => entry.userId !== user.id && !deletedSongIds.has(entry.songId),
  );
  saveState();
  sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearedSessionCookie() });
}

// ---------------------------------------------------------------------------
// Song handlers (02 §Backend + §Sync model)
// ---------------------------------------------------------------------------

function findOwnedSong(songId, user) {
  const song = state.songs.find(
    (candidate) =>
      candidate.id === songId &&
      candidate.accountId === user.id &&
      !candidate.deletedAt,
  );
  if (!song) {
    // 404 (not 403) for unknown/tombstoned/non-owner ids so existence is
    // not leaked across accounts (NFR-1 per-account isolation).
    throw new HttpError(404, 'song_not_found', 'no such song');
  }
  return song;
}

function handleSongsList({ res, url, user }) {
  const query = url.searchParams.get('q');
  const sort = url.searchParams.get('sort') || 'updatedAt';
  const since = url.searchParams.get('since');

  if (sort !== 'updatedAt' && sort !== 'title') {
    throw new HttpError(
      400,
      'validation_error',
      "sort must be 'updatedAt' or 'title'",
    );
  }
  if (since !== null && Number.isNaN(Date.parse(since))) {
    throw new HttpError(
      400,
      'validation_error',
      'since must be an ISO-8601 timestamp',
    );
  }

  let songs = state.songs.filter((song) => song.accountId === user.id);
  if (since !== null) {
    // Delta mode: INCLUSIVE boundary (pinned in 02) and tombstones included
    // so clients can evict them (03 SY-3).
    songs = songs.filter((song) => song.updatedAt >= since);
  } else {
    songs = songs.filter((song) => !song.deletedAt);
  }
  if (query) {
    const needle = query.toLowerCase();
    songs = songs.filter((song) =>
      // Library-tags lane: the search includes tags (owner ruling).
      `${song.title} ${song.artist ?? ''} ${(song.tags ?? []).join(' ')}`
        .toLowerCase()
        .includes(needle),
    );
  }
  songs = songs.sort((a, b) =>
    sort === 'title'
      ? a.title.localeCompare(b.title)
      : b.updatedAt.localeCompare(a.updatedAt),
  );

  const items = songs.map((song) => {
    const item = {
      id: song.id,
      title: song.title,
      artist: song.artist,
      updatedAt: song.updatedAt,
      version: song.version,
    };
    if (song.deletedAt) item.deletedAt = song.deletedAt;
    return item;
  });
  sendJson(res, 200, { songs: items });
}

function handleSongGet({ res, params, user }) {
  const song = findOwnedSong(params[0], user);
  sendJson(res, 200, publicSong(song));
}

function handleSongCreate({ res, body, user }) {
  const songId = body.id;
  if (typeof songId !== 'string' || !UUID_PATTERN.test(songId)) {
    throw new HttpError(
      400,
      'validation_error',
      'id must be a client-generated UUID (03 SY-1)',
    );
  }
  const title = requireString(body, 'title');
  const document = requireDocumentObject(body);
  for (const field of ['artist', 'album']) {
    if (
      body[field] !== undefined &&
      body[field] !== null &&
      typeof body[field] !== 'string'
    ) {
      throw new HttpError(
        400,
        'validation_error',
        `${field} must be a string or null`,
      );
    }
  }
  // Library-tags lane: the batch/row tag list rides create (owner
  // ruling: create-on-use; absent = untagged).
  const tags = normalizeTags(requireStringArray(body, 'tags'));
  // Comments/copyright lane: the header text appends AFTER tags (a
  // new field appends — the mock's pinned create order is untouched;
  // same order as the real backend's SongsRoutes create).
  const comments = requireHeaderTextField(
    body,
    'comments',
    MAX_COMMENTS_LENGTH,
  );
  const copyright = requireHeaderTextField(
    body,
    'copyright',
    MAX_COPYRIGHT_LENGTH,
  );

  if (state.songs.some((song) => song.id === songId)) {
    // Client-generated UUID collision — no realistic path per 03 SY-1, but
    // the mock stays deterministic about it.
    throw new HttpError(
      409,
      'song_exists',
      'a song with that id already exists',
    );
  }
  const activeCount = state.songs.filter(
    (song) => song.accountId === user.id && !song.deletedAt,
  ).length;
  if (activeCount >= MAX_SONGS_PER_ACCOUNT) {
    throw new HttpError(
      400,
      'song_limit_reached',
      `song limit is ${MAX_SONGS_PER_ACCOUNT} per account`,
    );
  }
  checkDocumentSize(document);

  let slug;
  if (body.slug !== undefined && body.slug !== null) {
    if (!SLUG_PATTERN.test(body.slug)) {
      throw new HttpError(
        400,
        'validation_error',
        "slug must be 3-64 chars of lowercase a-z, digits, '-' or '_'",
      );
    }
    if (slugTaken(body.slug, user.id, null)) {
      throw new HttpError(409, 'slug_taken', 'that slug is already in use');
    }
    slug = body.slug;
  } else {
    slug = deriveUniqueSlug(title, user.id); // 05 Q10: auto-derived at creation
  }

  const song = {
    id: songId,
    accountId: user.id,
    title,
    slug,
    artist: body.artist ?? null,
    album: body.album ?? null,
    // Comments/copyright lane: the header text rides the row like
    // every other song field (null = the record carries no value —
    // the absent rule; the seeds keep no comments until a write).
    comments,
    copyright,
    tags,
    document,
    version: 1,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    deletedAt: null,
  };
  state.songs.push(song);
  // Retake (03 "the new song wins"): the slug this song took —
  // explicit OR auto-derived — must not leave a slug_history redirect
  // pointing elsewhere (mirrors SongService::create).
  forgetSlugHistory(user.id, slug);
  saveState();
  sendJson(res, 201, publicSong(song));
}

function handleSongUpdate({ res, params, body, user }) {
  const song = findOwnedSong(params[0], user);

  if (typeof body.version !== 'number') {
    throw new HttpError(
      400,
      'validation_error',
      'version is required (optimistic concurrency)',
    );
  }
  if (body.version !== song.version) {
    // 02 §Sync model: the client re-GETs and re-PUTs, or prompts the user.
    throw new HttpError(
      409,
      'stale_version',
      `server version is ${song.version}, your write targeted ${body.version}`,
    );
  }

  if (body.title !== undefined) {
    if (typeof body.title !== 'string' || body.title.trim() === '') {
      throw new HttpError(
        400,
        'validation_error',
        'title must be a non-empty string',
      );
    }
    song.title = body.title.trim();
  }
  for (const field of ['artist', 'album']) {
    if (body[field] !== undefined) {
      if (body[field] !== null && typeof body[field] !== 'string') {
        throw new HttpError(
          400,
          'validation_error',
          `${field} must be a string or null`,
        );
      }
      song[field] = body[field];
    }
  }
  // Library-tags lane: explicit [] clears; absent keeps the row's
  // tags (the array_key_exists posture — same as the real backend).
  if (body.tags !== undefined) {
    song.tags = normalizeTags(requireStringArray(body, 'tags'));
  }
  // Comments/copyright lane: explicit null CLEARS (the record's
  // absent rule); absent keeps the row's value (the
  // array_key_exists posture — same as the real backend). Appended
  // AFTER tags — the mock's pinned update order is untouched.
  for (const field of ['comments', 'copyright']) {
    if (body[field] !== undefined) {
      song[field] = requireHeaderTextField(
        body,
        field,
        field === 'comments' ? MAX_COMMENTS_LENGTH : MAX_COPYRIGHT_LENGTH,
      );
    }
  }
  if (body.document !== undefined) {
    const document = requireDocumentObject(body);
    checkDocumentSize(document);
    song.document = document;
  }
  if (body.slug !== undefined && body.slug !== null) {
    if (!SLUG_PATTERN.test(body.slug)) {
      throw new HttpError(
        400,
        'validation_error',
        "slug must be 3-64 chars of lowercase a-z, digits, '-' or '_'",
      );
    }
    if (slugTaken(body.slug, user.id, song.id)) {
      throw new HttpError(409, 'slug_taken', 'that slug is already in use');
    }
    if (body.slug !== song.slug) {
      // Q10 slug history (P3.5): the old slug now redirects; the new
      // slug's history entry (if any) is removed — the song taking the
      // slug wins (03, same rule as retake; mirrors persistUpdate).
      recordSlugHistory(user.id, song.slug, song.id);
      forgetSlugHistory(user.id, body.slug);
    }
    song.slug = body.slug;
  }

  song.version += 1;
  song.updatedAt = nowIso();
  saveState();
  sendJson(res, 200, publicSong(song));
}

function handleSongDelete({ res, params, user }) {
  const song = findOwnedSong(params[0], user);
  // Tombstone (02 §Sync model): bump updated_at so the eviction lands
  // inside delta windows; version moves on like any other mutation.
  song.deletedAt = nowIso();
  song.version += 1;
  song.updatedAt = nowIso();
  saveState();
  sendJson(res, 200, { ok: true, id: song.id });
}

// ---------------------------------------------------------------------------
// Share management + public surface (P3.5; 02 §Backend; 05 F10)
// ---------------------------------------------------------------------------
//
// Wire shapes are pinned in docs/mock-server.md (P3.5 section) and
// proven against the real backend by tools/server/share-tests.sh —
// the mock mirrors them exactly (the UI swaps via VITE_API_BASE
// alone, 06 P0.6 exit criterion).

function findShareById(shareId) {
  return state.shares.find((share) => share.id === shareId) ?? null;
}

/** The Share wire shape (03 Share; docs/mock-server.md). */
function serializeShare(share) {
  let grant;
  if (share.grantKind === 'user') {
    const grantee = findUserById(share.granteeAccountId);
    // 03 SR-5: the grantee row cascades away with the account —
    // handleAccountDelete removes the grants too, so this fallback
    // is unreachable except for stale pre-P3.5 snapshots. Honest
    // placeholder beats a crash.
    grant = grantee
      ? {
          kind: 'user',
          username: grantee.username,
          displayName: grantee.displayName,
        }
      : { kind: 'user', username: '(deleted account)', displayName: null };
  } else {
    grant = { kind: 'public' };
  }
  return {
    id: share.id,
    grant,
    allowDownload: share.allowDownload ?? null,
    createdAt: share.createdAt,
  };
}

/** The effective viewer download permission (05 FR-10.1.3): the
 *  grant override when set, else the OWNER's account-wide default.
 *  The owner's own download (FR-2.2.1) is the app's client-side
 *  export — it never routes through the public endpoint. */
function effectiveAllowDownload(owner, override) {
  if (override !== null && override !== undefined) return override;
  return owner.settings.allowTefDownload !== false;
}

/**
 * The public access resolution (05 FR-10.2.5; 02) — THE single gate
 * for both public endpoints. ONE code (song_not_found) for every
 * non-accessible case so existence is not leaked (NFR-1).
 *
 * @param viewer the session user id when the request carries a live
 *        session, null when anonymous (these endpoints never 401).
 */
function resolvePublicAccess(username, slug, viewer) {
  const notFound = () => new HttpError(404, 'song_not_found', 'no such song');
  // Shape gates (fast-path 404s — mirrors ShareService's patterns):
  // a shape-impossible username/slug names nothing, and the bound
  // keeps the captured segment from growing unbounded.
  if (!/^[a-z][a-z0-9_-]{2,31}$/i.test(username) || !SLUG_PATTERN.test(slug)) {
    throw notFound();
  }
  // Case-insensitive owner lookup (the real backend's collation is
  // utf8mb4_unicode_ci; usernames are lowercase-validated, so this
  // is harmless leniency — ShareService documents the same).
  const lowered = username.toLowerCase();
  const owner =
    state.users.find((user) => user.username.toLowerCase() === lowered) ?? null;
  if (!owner) throw notFound();

  const song = findPublicSongBySlug(owner.username, slug);
  if (!song) throw notFound();

  const songShares = state.shares.filter((share) => share.songId === song.id);
  const publicGrant =
    songShares.find((share) => share.grantKind === 'public') ?? null;
  const viewerGrant = viewer
    ? (songShares.find(
        (share) =>
          share.grantKind === 'user' && share.granteeAccountId === viewer.id,
      ) ?? null)
    : null;
  if (!publicGrant && !viewerGrant) throw notFound();

  // Governing grant: the viewer's own user grant when they hold one
  // (most specific — ShareService's documented judgment call); else
  // the public grant.
  const governing = viewerGrant ?? publicGrant;
  return {
    song,
    owner,
    access: {
      kind: viewerGrant ? 'user' : 'public',
      allowDownload: effectiveAllowDownload(owner, governing.allowDownload),
    },
  };
}

function handleShareGrant({ req, res, params, body, user }) {
  const song = findOwnedSong(params[0], user);

  const grant = body.grant;
  if (
    typeof grant !== 'object' ||
    grant === null ||
    typeof grant.kind !== 'string'
  ) {
    throw new HttpError(
      400,
      'validation_error',
      'grant must be {kind: "public"} or {kind: "user", username}',
    );
  }
  const allowDownload = body.allowDownload;
  if (
    allowDownload !== undefined &&
    allowDownload !== null &&
    typeof allowDownload !== 'boolean'
  ) {
    throw new HttpError(
      400,
      'validation_error',
      'allowDownload must be a boolean',
    );
  }

  if (grant.kind === 'public') {
    const existing = state.shares.find(
      (share) => share.songId === song.id && share.grantKind === 'public',
    );
    if (existing) {
      // Idempotent re-grant: the existing grant returns unmodified
      // (the app-layer dedup 0001 assigns here).
      sendJson(res, 200, serializeShare(existing));
      return;
    }
    const share = {
      id: randomUUID(),
      songId: song.id,
      grantKind: 'public',
      granteeAccountId: null,
      allowDownload: allowDownload ?? null,
      createdAt: nowIso(),
    };
    state.shares.push(share);
    saveState();
    sendJson(res, 201, serializeShare(share));
    return;
  }
  if (grant.kind !== 'user') {
    throw new HttpError(
      400,
      'validation_error',
      'grant.kind must be "public" or "user"',
    );
  }

  // --- the share-target lookup (02 Q7 rate-limit bucket) ---
  const username = grant.username;
  if (typeof username !== 'string' || username.trim() === '') {
    throw new HttpError(
      400,
      'validation_error',
      'grant.username is required for kind "user"',
    );
  }
  checkRateLimit(
    'share-lookup',
    clientIp(req),
    SHARE_LOOKUP_RATE_LIMIT_PER_MIN,
    'too many share lookups — slow down',
  );
  const grantee =
    state.users.find(
      (candidate) =>
        candidate.username.toLowerCase() === username.trim().toLowerCase(),
    ) ?? null;
  if (!grantee) {
    throw new HttpError(404, 'user_not_found', 'no account with that username');
  }
  if (grantee.id === song.accountId) {
    // Judgment call (ShareRoutes documents it): sharing with yourself
    // is noise — the owner's access never depends on a grant.
    throw new HttpError(
      400,
      'validation_error',
      'cannot share a song with its owner',
    );
  }

  const existing = state.shares.find(
    (share) =>
      share.songId === song.id &&
      share.grantKind === 'user' &&
      share.granteeAccountId === grantee.id,
  );
  if (existing) {
    sendJson(res, 200, serializeShare(existing));
    return;
  }
  const share = {
    id: randomUUID(),
    songId: song.id,
    grantKind: 'user',
    granteeAccountId: grantee.id,
    allowDownload: allowDownload ?? null,
    createdAt: nowIso(),
  };
  state.shares.push(share);
  saveState();
  sendJson(res, 201, serializeShare(share));
}

function handleShareUpdate({ res, params, body, user }) {
  const song = findOwnedSong(params[0], user);
  const share = findShareById(params[1]);
  if (!share || share.songId !== song.id) {
    throw new HttpError(404, 'not_found', 'no such share');
  }
  if (!Object.prototype.hasOwnProperty.call(body, 'allowDownload')) {
    throw new HttpError(
      400,
      'validation_error',
      'allowDownload is required (boolean, or null to clear)',
    );
  }
  const value = body.allowDownload;
  if (value !== null && typeof value !== 'boolean') {
    throw new HttpError(
      400,
      'validation_error',
      'allowDownload must be a boolean or null',
    );
  }
  share.allowDownload = value;
  saveState();
  sendJson(res, 200, serializeShare(share));
}

function handleShareDelete({ res, params, user }) {
  const song = findOwnedSong(params[0], user);
  const share = findShareById(params[1]);
  if (!share || share.songId !== song.id) {
    throw new HttpError(404, 'not_found', 'no such share');
  }
  state.shares = state.shares.filter((candidate) => candidate.id !== share.id);
  saveState();
  // The {ok, id} shape the songs delete path established.
  sendJson(res, 200, { ok: true, id: share.id });
}

function handleSharesList({ res, params, user }) {
  const song = findOwnedSong(params[0], user);
  const shares = state.shares
    .filter((share) => share.songId === song.id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(serializeShare);
  sendJson(res, 200, { shares });
}

// --- the public surface (05 FR-10.2.x) ------------------------------------

/** The viewer .tef endpoint runs the SAME export bundle the PHP
 *  backend spawns (tools/tef-export/ — one serializer, no mock fork;
 *  `npm run build:tef-export` must have run — docs/mock-server.md
 *  "Not implemented" records the fallback posture). */
const TEF_EXPORT_CLI_PATH = fileURLToPath(
  new URL('../tef-export/dist/cli.mjs', import.meta.url),
);

function serializeTefForSong(song) {
  return new Promise((resolve, reject) => {
    if (!existsSync(TEF_EXPORT_CLI_PATH)) {
      reject(
        new HttpError(
          500,
          'internal_error',
          'TEF export is unavailable (server export tooling is not built — run npm run build:tef-export)',
        ),
      );
      return;
    }
    const child = spawn(TEF_EXPORT_NODE_BIN, [TEF_EXPORT_CLI_PATH], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    // A child that dies before draining stdin closes the pipe — the
    // EPIPE that follows must not become an unhandled stream error
    // (the close handler below reports the failure; P3.5 review
    // item 6).
    child.stdin.on('error', () => {});
    const outChunks = [];
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new HttpError(500, 'internal_error', 'TEF export timed out'));
    }, 10_000);
    child.stdout.on('data', (chunk) => outChunks.push(chunk));
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        new HttpError(
          500,
          'internal_error',
          'TEF export is unavailable (server export runtime is missing)',
        ),
      );
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        log(`tef-export: CLI exited ${code} — ${stderr.trim().slice(0, 500)}`);
        reject(new HttpError(500, 'internal_error', 'TEF export failed'));
        return;
      }
      resolve(Buffer.concat(outChunks));
    });
    child.stdin.end(
      JSON.stringify({
        document: song.document,
        metadata: {
          title: song.title,
          ...(song.artist ? { author: song.artist } : {}),
        },
      }),
    );
  });
}

/** Optional-session resolver: a live cookie resolves the viewer,
 *  anything else is anonymous — these endpoints never 401 (an
 *  anonymous visitor with a stale cookie is still anonymous; the
 *  grant rules decide, not the cookie's validity). */
function optionalViewer(req) {
  const session = findActiveSession(req);
  return session ? findUserById(session.accountId) : null;
}

function handlePublicLearn({ req, res, params }) {
  checkRateLimit(
    'public',
    clientIp(req),
    PUBLIC_RATE_LIMIT_PER_MIN,
    'too many public requests — slow down',
  );
  let username;
  let slug;
  try {
    username = decodeURIComponent(params[0]);
    slug = decodeURIComponent(params[1]);
  } catch {
    // A malformed percent-escape names nothing (the real backend's
    // router rawurldecodes too; garbage in, 404 out).
    throw new HttpError(404, 'song_not_found', 'no such song');
  }
  const { song, owner, access } = resolvePublicAccess(
    username,
    slug,
    optionalViewer(req),
  );
  sendJson(res, 200, {
    song: {
      id: song.id,
      title: song.title,
      slug: song.slug,
      artist: song.artist,
      album: song.album,
      version: song.version,
      document: song.document,
      updatedAt: song.updatedAt,
    },
    owner: { username: owner.username, displayName: owner.displayName },
    access,
  });
}

async function handlePublicTef({ req, res, params }) {
  checkRateLimit(
    'public',
    clientIp(req),
    PUBLIC_RATE_LIMIT_PER_MIN,
    'too many public requests — slow down',
  );
  let username;
  let slug;
  try {
    username = decodeURIComponent(params[0]);
    slug = decodeURIComponent(params[1]);
  } catch {
    throw new HttpError(404, 'song_not_found', 'no such song');
  }
  // Grant resolution FIRST — the 404-before-403 order 02 pins (a
  // non-grantee on a user-granted song hits 404 even when downloads
  // are disabled; 403 would leak the song's existence).
  const { song, access } = resolvePublicAccess(
    username,
    slug,
    optionalViewer(req),
  );
  if (!access.allowDownload) {
    throw new HttpError(
      403,
      'download_disabled',
      'downloads are disabled for this song',
    );
  }
  const bytes = await serializeTefForSong(song);
  // The slug stem is header-safe by construction (the slug pattern
  // is [a-z0-9_-]{3,64}); the TITLE rides inside the file (serializer
  // metadata) — PublicRoutes documents the same judgment call.
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${song.slug}.tef"`,
  });
  res.end(bytes);
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const routes = [
  {
    method: 'POST',
    pattern: /^\/api\/auth\/register$/,
    handler: handleRegister,
    rateLimitAuth: true,
  },
  {
    method: 'POST',
    pattern: /^\/api\/auth\/login$/,
    handler: handleLogin,
    rateLimitAuth: true,
  },
  {
    method: 'POST',
    pattern: /^\/api\/auth\/logout$/,
    handler: handleLogout,
    rateLimitAuth: true,
    requireUser: true,
  },
  {
    method: 'GET',
    pattern: /^\/api\/auth\/me$/,
    handler: handleMe,
    requireUser: true,
  },
  // State-changing despite the GET verb — rate limited per 02.
  {
    method: 'GET',
    pattern: /^\/api\/auth\/verify$/,
    handler: handleVerify,
    rateLimitAuth: true,
  },
  {
    method: 'POST',
    pattern: /^\/api\/auth\/resend-verification$/,
    handler: handleResendVerification,
    rateLimitAuth: true,
  },
  {
    method: 'POST',
    pattern: /^\/api\/auth\/password-reset$/,
    handler: handlePasswordReset,
    rateLimitAuth: true,
  },
  {
    method: 'POST',
    pattern: /^\/api\/auth\/password-reset\/confirm$/,
    handler: handlePasswordResetConfirm,
    rateLimitAuth: true,
  },
  {
    method: 'POST',
    pattern: /^\/api\/auth\/password-change$/,
    handler: handlePasswordChange,
    rateLimitAuth: true,
    requireUser: true,
  },
  {
    method: 'PUT',
    pattern: /^\/api\/account\/settings$/,
    handler: handleAccountSettings,
    requireUser: true,
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/account$/,
    handler: handleAccountDelete,
    requireUser: true,
  },
  {
    method: 'GET',
    pattern: /^\/api\/songs$/,
    handler: handleSongsList,
    requireUser: true,
  },
  {
    method: 'POST',
    pattern: /^\/api\/songs$/,
    handler: handleSongCreate,
    requireUser: true,
  },
  {
    method: 'GET',
    pattern: /^\/api\/songs\/([^/]+)$/,
    handler: handleSongGet,
    requireUser: true,
  },
  {
    method: 'PUT',
    pattern: /^\/api\/songs\/([^/]+)$/,
    handler: handleSongUpdate,
    requireUser: true,
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/songs\/([^/]+)$/,
    handler: handleSongDelete,
    requireUser: true,
  },
  // --- P3.5 share management (02 §Backend; 05 FR-10.1.x) ---------------
  {
    method: 'POST',
    pattern: /^\/api\/songs\/([^/]+)\/share$/,
    handler: handleShareGrant,
    requireUser: true,
  },
  {
    method: 'PUT',
    pattern: /^\/api\/songs\/([^/]+)\/share\/([^/]+)$/,
    handler: handleShareUpdate,
    requireUser: true,
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/songs\/([^/]+)\/share\/([^/]+)$/,
    handler: handleShareDelete,
    requireUser: true,
  },
  {
    method: 'GET',
    pattern: /^\/api\/songs\/([^/]+)\/shares$/,
    handler: handleSharesList,
    requireUser: true,
  },
  // --- P3.5 public surface (05 FR-10.2.x) — OPTIONAL session (the
  // grant rules decide access; the endpoints never 401). --------------
  {
    method: 'GET',
    pattern: /^\/api\/public\/@([^/]+)\/([^/]+)$/,
    handler: handlePublicLearn,
    optionalUser: true,
  },
  {
    method: 'GET',
    pattern: /^\/api\/public\/@([^/]+)\/([^/]+)\/tef$/,
    handler: handlePublicTef,
    optionalUser: true,
  },
];

function unknownRouteMessage(method, pathname) {
  return `no route for ${method} ${pathname}`;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const route = routes.find(
      (candidate) =>
        candidate.method === req.method && candidate.pattern.test(url.pathname),
    );
    if (!route) {
      sendError(
        res,
        404,
        'not_found',
        unknownRouteMessage(req.method, url.pathname),
      );
      return;
    }
    if (route.rateLimitAuth) checkAuthRateLimit(clientIp(req));
    checkOrigin(req);

    const params = url.pathname.match(route.pattern).slice(1);
    const body = req.method === 'GET' ? {} : await readJsonBody(req);
    if (body === null) return; // body-too-large response already sent

    let user = null;
    if (route.requireUser || route.optionalUser) {
      const session = findActiveSession(req);
      user = session ? findUserById(session.accountId) : null;
      if (route.requireUser && !user) {
        sendError(res, 401, 'unauthenticated', 'login required');
        return;
      }
      // optionalUser: a live cookie resolves the viewer; nothing
      // happens when it is absent or stale (anonymous — P3.5 public
      // surface).
      if (session) req.session = session;
    }

    await route.handler({ req, res, url, params, body, user });
  } catch (error) {
    if (error instanceof HttpError) {
      if (!res.headersSent)
        sendError(res, error.status, error.code, error.message, error.headers);
      return;
    }
    console.error('[stringtab-mock] unhandled error:', error);
    if (!res.headersSent) {
      sendError(res, 500, 'internal_error', 'unexpected server error');
    }
  }
});

// ---------------------------------------------------------------------------
// Seed fixtures (P0.6: seeded fixture accounts + library)
// ---------------------------------------------------------------------------

const SEED_PASSWORD = 'jdoe-fixture-password'; // satisfies 05 FR-1.1.7 (>= 12 chars)

function seedFixtures() {
  const now = Date.now();
  const hoursAgo = (hours) => new Date(now - hours * 3_600_000).toISOString();

  const jdoe = {
    id: 'd4a7f5b1-2e6c-4b8a-9d0e-1f3a4b5c6d7e',
    username: 'jdoe',
    email: 'jdoe@example.com',
    passwordHash: hashPassword(SEED_PASSWORD),
    emailVerifiedAt: hoursAgo(24), // pre-verified so login works out of the box
    displayName: 'Jane Doe',
    createdAt: hoursAgo(24 * 30),
    settings: { allowTefDownload: true, theme: 'dark' },
  };
  state.users.push(jdoe);

  // NOTE: document shapes below are illustrative until P1.1 pins the
  // TabDocument model (03) and the duration unit base
  // (specs/tef-format-notes.md, gated on P0.2). Tuning strings are
  // low→high semitone values per 03; the banjo drone index is provisional
  // until the P0.2 pin lands.
  const seedSongs = [
    {
      id: 'a1f4c2e8-9b3d-4e5f-8a6b-7c0d1e2f3a4b',
      title: 'Desperado',
      slug: 'desperado',
      artist: 'Eagles',
      album: 'Desperado',
      updatedAt: hoursAgo(5),
      document: {
        tempo: [{ bpm: 116 }],
        timeSignatures: [],
        tracks: [
          {
            id: randomUUID(),
            name: 'Lead guitar',
            instrument: {
              kind: 'fretted',
              instrumentId: 'guitar',
              tuning: {
                strings: [40, 45, 50, 55, 59, 64], // E2 A2 D3 G3 B3 E4
                names: ['E', 'A', 'D', 'G', 'B', 'E'],
              },
            },
            connected: true,
            measures: [
              {
                clef: 'tab',
                voices: [
                  {
                    notes: [
                      { string: 2, fret: 0, duration: 1 },
                      { string: 3, fret: 2, duration: 1 },
                      { string: 4, fret: 2, duration: 1 },
                      { string: 1, fret: 3, duration: 1 },
                    ],
                  },
                ],
              },
              {
                clef: 'tab',
                voices: [
                  {
                    notes: [
                      { string: 2, fret: 0, duration: 1 },
                      { string: 3, fret: 2, duration: 1 },
                      { string: 4, fret: 3, duration: 1 },
                      { string: 2, fret: -1, duration: 1 }, // rest
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    },
    {
      id: 'b2e5d3f9-0c4a-4f6e-9b7c-8d1e2f3a4b5c',
      title: 'Arkansas Traveler',
      slug: 'arkansas-traveler',
      artist: 'Traditional',
      album: null,
      updatedAt: hoursAgo(3),
      document: {
        tempo: [{ bpm: 128 }],
        timeSignatures: [],
        tracks: [
          {
            id: randomUUID(),
            name: 'Banjo',
            instrument: {
              kind: 'fretted',
              instrumentId: 'banjo-5',
              tuning: {
                // Open G gDGBD (corpus standard, 05 FR-8.1.2):
                // D3 G3 B3 D4 long strings + g drone.
                strings: [50, 55, 59, 62, 67],
                names: ['D', 'G', 'B', 'D', 'g'],
              },
              courses: 2,
              droneString: 4, // provisional — pending the P0.2 index pin (03)
            },
            connected: true,
            measures: [
              {
                clef: 'tab',
                voices: [
                  {
                    notes: [
                      { string: 4, fret: 0, duration: 1 },
                      { string: 3, fret: 0, duration: 1 },
                      { string: 2, fret: 0, duration: 1 },
                      { string: 1, fret: 2, duration: 1 },
                    ],
                  },
                ],
              },
              {
                clef: 'tab',
                voices: [
                  {
                    notes: [
                      { string: 4, fret: 2, duration: 1 },
                      { string: 3, fret: 1, duration: 1 },
                      { string: 2, fret: 0, duration: 1 },
                      { string: 0, fret: 2, duration: 1 },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    },
    {
      id: 'c3f6e4a0-1d5b-4a7f-8c9d-0e2f3a4b5c6d',
      title: 'Bill Cheatham',
      slug: 'bill-cheatham',
      artist: 'Bill Monroe & His Blue Grass Boys',
      album: null,
      updatedAt: hoursAgo(1),
      document: {
        tempo: [{ bpm: 144 }],
        timeSignatures: [],
        tracks: [
          {
            id: randomUUID(),
            name: 'Mandolin',
            instrument: {
              kind: 'fretted',
              instrumentId: 'mandolin',
              tuning: {
                // Standard GDAE, octave-paired courses, course-major order
                // (4th course G … 1st course E, per the 03 index mapping):
                strings: [55, 67, 62, 74, 69, 81, 76, 88],
                names: ['G', 'g', 'D', 'd', 'A', 'a', 'E', 'e'],
              },
              courses: 4,
            },
            connected: true,
            measures: [
              {
                clef: 'tab',
                voices: [
                  {
                    notes: [
                      { string: 6, fret: 0, duration: 1 },
                      { string: 7, fret: 2, duration: 1 },
                      { string: 4, fret: 2, duration: 1 },
                      { string: 2, fret: 3, duration: 1 },
                    ],
                  },
                ],
              },
              {
                clef: 'tab',
                voices: [
                  {
                    notes: [
                      { string: 6, fret: 0, duration: 1 },
                      { string: 7, fret: 2, duration: 1 },
                      { string: 5, fret: 1, duration: 1 },
                      { string: 3, fret: 2, duration: 1 },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    },
  ];

  for (const seed of seedSongs) {
    state.songs.push({
      id: seed.id,
      accountId: jdoe.id,
      title: seed.title,
      slug: seed.slug,
      artist: seed.artist,
      album: seed.album,
      document: seed.document,
      version: 1,
      createdAt: hoursAgo(6),
      updatedAt: seed.updatedAt,
      deletedAt: null,
    });
  }

  log(
    `seeded fixtures: user "jdoe" (password: ${SEED_PASSWORD}) + ${seedSongs.length} songs`,
  );
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

if (!loadState()) {
  seedFixtures();
  saveState();
}

server.on('error', (error) => {
  console.error(`[stringtab-mock] server error: ${error.message}`);
  process.exit(1);
});

server.listen(PORT, () => {
  log(`listening on http://localhost:${PORT} (PID ${process.pid})`);
  log(`persistence: ${PERSIST_PATH || 'off (in-memory only)'}`);
  log(
    `auth rate limit: ${AUTH_RATE_LIMIT_PER_MIN}/min/IP (AUTH_RATE_LIMIT_PER_MIN)`,
  );
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    saveState();
    process.exit(0);
  });
}
