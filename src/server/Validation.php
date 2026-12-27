<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Input validation rules (P2.2: 05 FR-1.1.1 / FR-1.1.1a / FR-1.1.7;
 * P2.3 adds 05 FR-1.2.5 slug shape). Rules and error messages mirror
 * docs/mock-server.md exactly — the frontend was built against the
 * mock, so a real-backend deviation here would surface as a UI bug,
 * not a contract note.
 *
 * Order of checks in the register flow (pinned by the mock): username
 * shape → reserved name → password strength → email shape → (column
 * width bounds) → username taken → email taken.
 */
final class Validation
{
    /** 05 FR-1.1.1a / 03: Linux-style username rules. */
    private const USERNAME_PATTERN = '/^[a-z][a-z0-9_-]{2,31}$/';

    /** Deliberately permissive (same as the mock): a full RFC 5322 check is a known rabbit hole. */
    private const EMAIL_PATTERN = '/^[^\s@]+@[^\s@]+\.[^\s@]+$/';

    /** 05 FR-1.2.5: URL-safe slug, 3–64 chars (docs/mock-server.md SLUG_PATTERN). */
    private const SLUG_PATTERN = '/^[a-z0-9_-]{3,64}$/';

    /**
     * Column-width bounds (0001 initial schema). MySQL VARCHAR(n) in
     * utf8mb4 counts CHARACTERS, not bytes — hence mb_strlen, not
     * strlen. Without these bounds an over-long value reaches the
     * INSERT as SQLSTATE 22001 and the API answers 500 internal_error
     * where the contract wants 400 validation_error (P2.2 review
     * item 2 — demonstrated live: a 256-char email and a 65-char
     * display name both 500'd).
     */
    public const MAX_EMAIL_LENGTH = 255;
    public const MAX_DISPLAY_NAME_LENGTH = 64;

    /** 05 FR-1.1.7: length-only policy (NIST SP 800-63B style). */
    public const MIN_PASSWORD_LENGTH = 12;

    /**
     * bcrypt silently truncates at 72 BYTES: a longer password is no
     * stronger than its first 72 bytes (P2.2 review item 5). This is
     * deliberately NOT a hard rule — the mock accepts any length and
     * truncation is not a vulnerability — but the auth UI should warn
     * past this point so users do not believe a 100-character
     * passphrase buys more than a 72-byte one.
     */
    public const MAX_PASSWORD_BYTES = 72;

    /** @throws ApiException validation_error */
    public static function username(string $username): void
    {
        if (preg_match(self::USERNAME_PATTERN, $username) !== 1) {
            throw new ApiException(
                'validation_error',
                "username must be 3-32 chars of lowercase a-z, digits, '-' or '_', starting with a letter (05 FR-1.1.1a)",
            );
        }
    }

    /**
     * The length bound is checked BEFORE the pattern: the shape regex
     * is unbounded and an attacker-controlled megabyte of '@'s and dots
     * should never reach backtracking territory — and a 256-char value
     * is rejected with the width message, not the shape one.
     *
     * @throws ApiException validation_error
     */
    public static function email(string $email): void
    {
        if (mb_strlen($email) > self::MAX_EMAIL_LENGTH) {
            throw new ApiException(
                'validation_error',
                sprintf('email must be at most %d characters', self::MAX_EMAIL_LENGTH),
            );
        }
        if (preg_match(self::EMAIL_PATTERN, $email) !== 1) {
            throw new ApiException(
                'validation_error',
                'a valid email address is required (05 FR-1.1.1)',
            );
        }
    }

    /**
     * Optional field — empty is legal (the register handler defaults it
     * to the username); only the VARCHAR(64) width bound is enforced
     * here.
     *
     * @throws ApiException validation_error
     */
    public static function displayName(string $displayName): void
    {
        if (mb_strlen($displayName) > self::MAX_DISPLAY_NAME_LENGTH) {
            throw new ApiException(
                'validation_error',
                sprintf(
                    'display name must be at most %d characters',
                    self::MAX_DISPLAY_NAME_LENGTH,
                ),
            );
        }
    }

    /**
     * 05 FR-1.1.7 counts CHARACTERS, and the mock enforces them with
     * JS .length — UTF-16 code units. The old strlen() counted BYTES,
     * so an 11-character multibyte password (22+ bytes) slipped
     * through the byte check (P2.2 review item 5).
     *
     * Why not plain mb_strlen (code points)? Astral-plane characters
     * (emoji) are ONE code point but TWO UTF-16 units: 6 emoji read as
     * 12 units to the mock's .length (accepted) but 6 to mb_strlen
     * (rejected) — a wire divergence the frontend, built against the
     * mock, would hit as a mystery 400. Counting UTF-16 units pins the
     * mock's numbers exactly. Reported.
     *
     * @throws ApiException password_too_weak
     */
    public static function password(string $password): void
    {
        if (self::utf16Length($password) < self::MIN_PASSWORD_LENGTH) {
            throw new ApiException(
                'password_too_weak',
                sprintf(
                    'password must be at least %d characters (05 FR-1.1.7)',
                    self::MIN_PASSWORD_LENGTH,
                ),
            );
        }
        // No hard maximum: see MAX_PASSWORD_BYTES — truncation is not
        // a vulnerability, and a new >72-byte rejection rule would
        // diverge from the mock's wire contract.
    }

    /**
     * 05 FR-1.2.5: URL-safe slug — lowercase a-z, digits, '-' or '_'.
     * The {3,64} quantifier carries the length bound, so one message
     * covers both failure modes exactly like the mock.
     *
     * @throws ApiException validation_error
     */
    public static function slug(string $slug): void
    {
        if (preg_match(self::SLUG_PATTERN, $slug) !== 1) {
            throw new ApiException(
                'validation_error',
                "slug must be 3-64 chars of lowercase a-z, digits, '-' or '_'",
            );
        }
    }

    /**
     * Column-width bound (0001 schema): MySQL VARCHAR(n) in utf8mb4
     * counts CHARACTERS. Same reasoning as the P2.2 review item 2
     * width guards — an over-long value must surface as 400
     * validation_error, never SQLSTATE 22001 → 500. (The mock has no
     * such bound — it has no columns; reported as a backend-only
     * hardening, wire-compatible because legal values pass.)
     *
     * @throws ApiException validation_error
     */
    public static function columnWidth(string $field, string $value, int $maxChars): void
    {
        if (mb_strlen($value) > $maxChars) {
            throw new ApiException(
                'validation_error',
                sprintf('%s must be at most %d characters', $field, $maxChars),
            );
        }
    }

    /**
     * UTF-16 code-unit count of a UTF-8 string: one unit per BMP code
     * point, two per astral-plane code point (U+10000+) — the exact
     * arithmetic JS .length performs. Input is guaranteed valid UTF-8
     * by the time it gets here (json_decode rejects invalid UTF-8 in
     * JSON strings before any handler runs).
     */
    private static function utf16Length(string $value): int
    {
        $codePoints = mb_strlen($value);
        preg_match_all('/[\x{10000}-\x{10FFFF}]/u', $value, $astral);

        return $codePoints + count($astral[0]);
    }
}