-- 0003 — auth rate-limit buckets (P2.2, 06 roadmap; 02 Q7).
--
-- AUTH_RATE_LIMIT_PER_MIN applies to all /api/auth/* state-changing
-- endpoints plus the token-consuming GET /api/auth/verify (02
-- §Backend). The production target is Apache (multi-process), so an
-- in-process counter would reset per worker and enforce nothing —
-- buckets live in MySQL like every other piece of server state.
--
-- Fixed 60-second window per bucket key (SHA-256 of "scope|client-ip"
-- — the raw IP never reaches the table). The window-reset logic is a
-- single upsert: request_count is assigned BEFORE window_started_at so
-- the IF() branches see the OLD window start (MySQL evaluates ON
-- DUPLICATE KEY UPDATE assignments left-to-right).
--
-- Housekeeping: rows older than one window are dead weight; the
-- purge CLI (tools/server/purge-tokens.php) drops them alongside the
-- token/session sweep — one cron line covers all three.

CREATE TABLE IF NOT EXISTS rate_limits (
    bucket_key CHAR(64) NOT NULL,
    window_started_at DATETIME(3) NOT NULL,
    request_count INT UNSIGNED NOT NULL,
    PRIMARY KEY (bucket_key),
    KEY idx_rate_limits_window (window_started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;