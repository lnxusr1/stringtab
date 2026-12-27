-- 0005 — songs.comments + songs.copyright (comments/copyright lane,
-- owner request: "and I think there should be comments and perhaps
-- copyright as well.").
--
-- The TEF header's comments/copyright fields graduated from the
-- device-local import sidecar to the song RECORD (04 header mapping):
-- they ride the songs record and the sync feed like title/artist/
-- album, NOT the .tef-only import meta. The reference fixture
-- (Ban-AngelineBaker-Bas.tef) carries title/comments/artist as its
-- three NUL-terminated header fields — comments is where real-world
-- files keep the tuning/capo/key prose.
--
-- Shape decisions (reported in the lane report):
--   * VARCHAR widths MIRROR the validation caps exactly
--     (SongService::MAX_COMMENTS_LENGTH 2000 / MAX_COPYRIGHT_LENGTH
--     200) — the artist/album pattern (VARCHAR(200) + the matching
--     width bound), not the tags JSON pattern: these are plain
--     strings, and a column that cannot hold an over-bound value is
--     the defense-in-depth the width bounds already assume (the
--     route validates first — SQLSTATE 22001 stays unreachable).
--   * DYNAMIC row format (the table's): an over-long value would go
--     off-page anyway, but the cap keeps every value short in
--     practice (comments are performance notes, not essays).
--   * DEFAULT NULL so EXISTING rows read ABSENT without a backfill:
--     NULL = "the record carries no value" — the app's absent rule
--     (trimmed, empty = absent, null never ''). SongService
--     serializes NULL as the wire null, and the client treats null
--     and undefined alike at the export fallback (the sidecar keeps
--     fidelity for legacy sidecar-only imports — 04 precedence
--     ruling). The app writes the normalized string or null, never
--     ''.
--   * No index: comments/copyright are display/export attributes
--     (the settings dialog + the TEF header), never searched or
--     sorted on — the ?q= leg stays title/artist/tags (owner lane
--     scope discipline).

ALTER TABLE songs
    ADD COLUMN comments VARCHAR(2000) DEFAULT NULL,
    ADD COLUMN copyright VARCHAR(200) DEFAULT NULL;