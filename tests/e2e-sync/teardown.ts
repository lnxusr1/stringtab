/**
 * Global teardown for the P2.4 sync proofs + P2.5 accounts UI
 * proofs: deletes every run's test accounts (username prefixes
 * 'e2esync-' / 'e2eacct-' / 'tefopt-' / 'mtrk-' — FK cascades remove
 * their sessions/tokens/songs) and drops the rate-limit buckets so
 * the next run starts clean (auth-tests.sh precedent).
 *
 * Best-effort by design: leftover test accounts are harmless on a
 * dev database, and a teardown failure must not mask test results.
 */

import { execFileSync } from 'node:child_process';

export default function globalTeardown(): void {
  try {
    const bootstrap = `${process.cwd()}/src/server/bootstrap.php`;
    execFileSync('php', [
      '-r',
      [
        `require "${bootstrap}";`,
        '$config = StringTab\\Server\\Config::fromEnvFile();',
        '$db = StringTab\\Server\\Db::connect($config);',
        '$statement = $db->prepare(',
        '  "DELETE FROM users WHERE email LIKE ?",',
        ');',
        // STRUCTURAL sweep (review round a5fa015): the username
        // like-list drifted three times — tefopt (95 rows), mtrk
        // (31 rows), and the eight-prefix list the a5fa015 review
        // found uncovered (tags/libsort/libsortphone/libopen/
        // longtitle/libicons/navexit/sidebar-meta; 14 rows left as
        // evidence, swept with this fix). Every test account's email
        // ends in @example.com (helpers.ts constructs it that way),
        // so the EMAIL SHAPE is the contract — no list to drift.
        '$statement->execute(["%@example.com"]);',
        '$db->exec("DELETE FROM rate_limits");',
      ].join(' '),
    ]);
  } catch (error) {
    // Best-effort cleanup — see module doc: a teardown failure must
    // not mask test results (no throw → exit code untouched), but it
    // must not be SILENT either — the P3 gate-review leak hid behind
    // this exact swallow (a placeholder/parameter mismatch failed
    // every prefix sweep unnoticed). Loud on stderr, harmless to the
    // run.
    console.error(
      `[e2e-sync teardown] sweep failed (test accounts may remain): ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}
