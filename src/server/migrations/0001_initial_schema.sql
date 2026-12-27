-- 0001 — initial schema (P2.1, 06 roadmap).
--
-- Source of truth: specs/03-data-model-and-storage.md domain model
-- (02 §Backend "MySQL schema" summary). All timestamps DATETIME(3) UTC
-- (02 §Backend); InnoDB + utf8mb4 throughout (03 unicode requirement).
--
-- Design notes / decisions where 03 was silent (reported in the P2.1
-- chunk report):
--   * users.settings is a JSON document (03 Account.settings) — the
--     initial field set is allowTefDownload (05 FR-10.1.3); theme joins
--     at P3.6, defaultInstrument is post-v1 backlog (06).
--   * songs.slug uniqueness is per account (03: "unique per username"
--     — share URLs are /@username/slug, so two accounts may hold the
--     same slug). NOTE: this file's original UNIQUE(user_id, slug)
--     was replaced by migration 0002 (uq_songs_active_slug on a
--     generated column) — the plain unique index blocked re-taking a
--     tombstoned song's slug (errno 1062) while SY-4 forbids
--     hard-deleting tombstones. See the 0002 decision docblock.
--   * sessions.id stores SHA-256(raw session id) — the raw id lives
--     only in the httpOnly cookie (02 Q6); a DB leak must not leak
--     usable session ids.
--   * tokens.token_hash is SHA-256 (see TokenStore docblock: indexable
--     lookup vs. password_hash's salted one-wayness; raw tokens are
--     256-bit CSPRNG values).
--   * shares is created EMPTY and used from P3.5 (02 §Backend). No
--     UNIQUE(song_id, grant_kind, grantee) — the NULL grantee of
--     public grants defeats a plain unique index on MariaDB; dedup is
--     app-layer logic in P3.5. ON DELETE CASCADE on grantee_user_id
--     implements 03 SR-5 (recipient deletion cascade-removes grants).

CREATE TABLE IF NOT EXISTS users (
    id CHAR(36) NOT NULL,
    username VARCHAR(32) NOT NULL,
    email VARCHAR(255) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    email_verified_at DATETIME(3) DEFAULT NULL,
    display_name VARCHAR(64) NOT NULL,
    settings JSON NOT NULL,
    created_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_users_username (username),
    UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS songs (
    id CHAR(36) NOT NULL,
    user_id CHAR(36) NOT NULL,
    title VARCHAR(200) NOT NULL,
    slug VARCHAR(200) NOT NULL,
    artist VARCHAR(200) DEFAULT NULL,
    album VARCHAR(200) DEFAULT NULL,
    document LONGTEXT NOT NULL,
    version INT UNSIGNED NOT NULL DEFAULT 1,
    created_at DATETIME(3) NOT NULL,
    updated_at DATETIME(3) NOT NULL,
    deleted_at DATETIME(3) DEFAULT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_songs_user_slug (user_id, slug),
    KEY idx_songs_user_updated (user_id, updated_at),
    CONSTRAINT fk_songs_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS slug_history (
    id CHAR(36) NOT NULL,
    user_id CHAR(36) NOT NULL,
    slug VARCHAR(200) NOT NULL,
    song_id CHAR(36) NOT NULL,
    created_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_slug_history_user_slug (user_id, slug),
    KEY idx_slug_history_song (song_id),
    CONSTRAINT fk_slug_history_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_slug_history_song FOREIGN KEY (song_id) REFERENCES songs (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
    id CHAR(64) NOT NULL,
    user_id CHAR(36) NOT NULL,
    remember_me TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME(3) NOT NULL,
    expires_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_sessions_user (user_id),
    KEY idx_sessions_expires (expires_at),
    CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tokens (
    id CHAR(36) NOT NULL,
    user_id CHAR(36) NOT NULL,
    kind ENUM('verify', 'password-reset') NOT NULL,
    token_hash CHAR(64) NOT NULL,
    expires_at DATETIME(3) NOT NULL,
    consumed_at DATETIME(3) DEFAULT NULL,
    created_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_tokens_hash (token_hash),
    KEY idx_tokens_kind_expires (kind, expires_at),
    KEY idx_tokens_user (user_id),
    CONSTRAINT fk_tokens_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS shares (
    id CHAR(36) NOT NULL,
    song_id CHAR(36) NOT NULL,
    grant_kind ENUM('public', 'user') NOT NULL,
    grantee_user_id CHAR(36) DEFAULT NULL,
    allow_download TINYINT(1) DEFAULT NULL,
    created_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_shares_song (song_id),
    KEY idx_shares_grantee (grantee_user_id),
    CONSTRAINT fk_shares_song FOREIGN KEY (song_id) REFERENCES songs (id) ON DELETE CASCADE,
    CONSTRAINT fk_shares_grantee FOREIGN KEY (grantee_user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;