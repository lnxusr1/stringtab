-- 0004 — songs.tags (library-tags lane, 05 FR-1.2 amendment).
--
-- Owner ruling: "tags on the song record (string[] — trimmed,
-- non-empty, deduped on write)". Library-level metadata like the
-- import meta: it rides the songs record and the sync feed, NOT the
-- .tef file.
--
-- Shape decisions (reported in the lane report):
--   * JSON column (MariaDB JSON = LONGTEXT + json_valid check) —
--     the wire shape is string[] and the column stores the JSON
--     array verbatim (empty list as [], never NULL on writes).
--   * DEFAULT NULL so EXISTING rows read empty without a backfill:
--     SongService::decodeTags normalizes NULL to [] — "existing rows
--     read empty" per the task brief. The app never writes NULL.
--   * No index: tags are a per-song display/filter attribute (the
--     library filter is client-side over the cache); the ?q= search
--     scans the list like the title/artist leg already does.

ALTER TABLE songs ADD COLUMN tags JSON DEFAULT NULL;
