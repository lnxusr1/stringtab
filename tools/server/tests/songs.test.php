<?php

declare(strict_types=1);

use StringTab\Server\ApiException;
use StringTab\Server\SongService;
use StringTab\Server\Validation;

// --- 02/03 ?since= delta markers (P2.3 review item 5) ---------------------
// normalizeSinceMarker() is the delta boundary's front door: every
// marker shape the contract accepts must land on its UTC DATETIME(3),
// and garbage must 400 — including the sub-millennium years PHP's
// calendar rollover would otherwise "successfully" parse.

test('test_normalize_since_marker_accepts_every_documented_iso_8601_shape', static function (): void {
    // GIVEN markers in every shape the contract accepts (date, date+time,
    // fractional seconds, Z / ±HH:MM offsets),
    // WHEN normalized, THEN each lands on its UTC DATETIME(3):
    Assert::eq(
        '2026-12-20 00:00:00.000',
        SongService::normalizeSinceMarker('2026-12-20'),
        'date-only marker',
    );
    Assert::eq(
        '2026-12-20 12:30:00.000',
        SongService::normalizeSinceMarker('2026-12-20T12:30'),
        'date+time marker',
    );
    Assert::eq(
        '2026-12-20 12:30:00.500',
        SongService::normalizeSinceMarker('2026-12-20T12:30:00.5Z'),
        'fractional-seconds marker',
    );
    Assert::eq(
        '2026-12-20 07:30:00.000',
        SongService::normalizeSinceMarker('2026-12-20T12:30:00+05:00'),
        'positive-offset marker converts to UTC',
    );
    Assert::eq(
        '2026-12-20 17:30:00.000',
        SongService::normalizeSinceMarker('2026-12-20T12:30:00-05:00'),
        'negative-offset marker converts to UTC',
    );
});

test('test_normalize_since_marker_with_year_below_1000_raises_validation_error', static function (): void {
    // GIVEN four-digit-but-garbage years: PHP's calendar rollover turns
    // 0000-00-00 into year -1 (month/day 0 roll BACKWARDS) instead of
    // failing — a "successful" parse of garbage the mock 400s,
    // WHEN normalized, THEN the year floor rejects every sub-1000 year:
    Assert::throws(
        ApiException::class,
        static fn (): string => SongService::normalizeSinceMarker('0000-00-00'),
        'since=0000-00-00 rejected (rollover would yield year -1)',
    );
    Assert::throws(
        ApiException::class,
        static fn (): string => SongService::normalizeSinceMarker('0999-12-31T23:59:59Z'),
        'since year 999 rejected',
    );
    Assert::throws(
        ApiException::class,
        static fn (): string => SongService::normalizeSinceMarker('0001-06-15'),
        'since year 1 rejected',
    );
});

test('test_normalize_since_marker_with_overflowing_day_rolls_forward_like_the_mock', static function (): void {
    // GIVEN 2026-02-30 — no such day, but PHP rolls FORWARD to March,
    // and the mock's Date.parse does the same (P2.3 review item 5 pins
    // this as accepted behavior — only sub-millennium years are 400s),
    // WHEN normalized, THEN the marker lands in March:
    Assert::eq(
        '2026-03-02 00:00:00.000',
        SongService::normalizeSinceMarker('2026-02-30'),
        '2026-02-30 rolls forward to 2026-03-02',
    );
});

// --- document encoding (P2.3 review item 1) --------------------------------
// The empty-object round trip is pinned end-to-end by the HTTP suite
// (songs-tests.sh section 2); here the public size gate is checked
// against the throwing encoder — invalid UTF-8 must fail loudly, not
// measure strlen(false) = 0 bytes and pass silently.

test('test_check_document_size_with_unencodable_document_fails_loudly', static function (): void {
    // GIVEN a document carrying raw bytes that are not valid UTF-8,
    // WHEN the size gate encodes it, THEN a JsonException propagates —
    // the old false return made strlen(false) measure 0 bytes and pass
    // the gate silently (P2.3 review item 1):
    Assert::throws(
        JsonException::class,
        static function (): void {
            SongService::checkDocumentSize(['pad' => "\xB1\x31"], 1024);
        },
        'invalid UTF-8 document fails loudly (JSON_THROW_ON_ERROR)',
    );
});

test('test_check_document_size_accepts_documents_under_the_cap', static function (): void {
    // GIVEN a small object-shaped document (incl. the empty document —
    // its {} encoding is 2 bytes, same as []),
    // WHEN the size gate runs, THEN nothing throws:
    SongService::checkDocumentSize(['tracks' => []], 1024);
    SongService::checkDocumentSize([], 1024);
    Assert::true(true, 'under-cap documents pass the size gate');
});
// --- library tags (library-tags lane, 05 FR-1.2 amendment) ------------------
// normalizeTags is the server's side of the ONE normalization rule
// (trim / non-empty / dedupe on write — the client's normalizeSongTags
// mirrors it). decodeTags is the legacy-NULL read path ("existing rows
// read empty"). The HTTP suite (songs-tests.sh section 17) pins the
// wire shapes end-to-end; these pins hold the pure halves.

test('test_normalize_tags_trims_drops_empties_and_dedupes', static function (): void {
    // GIVEN a raw wire list with padding, blanks and an exact dupe,
    // WHEN normalized, THEN the list is trimmed, the blanks are gone
    // and the dupe collapses to its first occurrence (order kept):
    Assert::eq(
        ['rock', 'Rock', 'jazz'],
        SongService::normalizeTags(['  rock  ', 'rock', '', '  ', 'Rock', 'jazz']),
        'normalizeTags trims / drops empties / dedupes (case-sensitive)',
    );
    Assert::eq(
        [],
        SongService::normalizeTags(['', '   ']),
        'an all-blank list normalizes to []',
    );
});

test('test_normalize_tags_enforces_the_structural_bounds', static function (): void {
    // GIVEN a tag over the per-tag bound (64 — judgment call, the
    // JSON column carries no width of its own),
    // WHEN normalized, THEN the honest validation_error fires:
    $overLong = str_repeat('x', SongService::MAX_TAG_LENGTH + 1);
    try {
        SongService::normalizeTags([$overLong]);
        Assert::fail('over-long tag must throw');
    } catch (ApiException $exception) {
        Assert::eq('validation_error', $exception->errorCode, 'over-long tag code');
    }

    // GIVEN more tags than the per-song bound (100 — generous
    // headroom for a music library),
    // WHEN normalized, THEN the honest validation_error fires:
    $tooMany = array_fill(0, SongService::MAX_TAGS_PER_SONG + 1, 't');
    try {
        SongService::normalizeTags($tooMany);
        Assert::fail('over-cap tag count must throw');
    } catch (ApiException $exception) {
        Assert::eq('validation_error', $exception->errorCode, 'over-cap count code');
    }

    // The bounds themselves are ACCEPTED (the boundary pins):
    $distinct = array_map(
        static fn (int $i): string => 'tag' . $i,
        range(0, SongService::MAX_TAGS_PER_SONG - 1),
    );
    Assert::eq(
        SongService::MAX_TAGS_PER_SONG,
        count(SongService::normalizeTags($distinct)),
        'exactly MAX_TAGS_PER_SONG distinct tags pass',
    );
    Assert::eq(
        [str_repeat('x', SongService::MAX_TAG_LENGTH)],
        SongService::normalizeTags([str_repeat('x', SongService::MAX_TAG_LENGTH)]),
        'exactly MAX_TAG_LENGTH chars pass',
    );
});

test('test_normalize_tags_rejects_non_string_members_defensively', static function (): void {
    // GIVEN a wire list smuggling a non-string (the route's array
    // gate rejects these before the service — the service's check is
    // the programming-slip backstop):
    // WHEN normalized, THEN the validation_error fires (a slip must
    // not store garbage):
    try {
        SongService::normalizeTags(['rock', 42]);
        Assert::fail('non-string member must throw');
    } catch (ApiException $exception) {
        Assert::eq('validation_error', $exception->errorCode, 'non-string member code');
    }
});

test('test_decode_tags_reads_legacy_null_and_garbage_as_empty', static function (): void {
    // GIVEN the pre-migration shape (NULL — "existing rows read
    // empty") plus corrupt values a hand-edited column could carry,
    // WHEN decoded for the wire shape, THEN each degrades to []:
    Assert::eq([], SongService::decodeTags(null), 'NULL (legacy row) reads empty');
    Assert::eq([], SongService::decodeTags(''), 'empty string reads empty');
    Assert::eq([], SongService::decodeTags('not json'), 'garbage reads empty');
    Assert::eq([], SongService::decodeTags('{"a":1}'), 'a JSON object reads empty');
    Assert::eq(
        ['rock'],
        SongService::decodeTags('["rock", 42]'),
        'non-string members filter out (defensive)',
    );
    Assert::eq(
        ['rock', 'jazz'],
        SongService::decodeTags('["rock","jazz"]'),
        'the stored array decodes verbatim',
    );
});

test('test_serialize_song_always_carries_tags_as_an_array', static function (): void {
    // GIVEN a full songs row shape (the legacy NULL tags column):
    $row = [
        'id' => 'song-1',
        'user_id' => 'user-1',
        'title' => 'T',
        'slug' => 't',
        'artist' => null,
        'album' => null,
        'tags' => null,
        'document' => '{"tracks":[]}',
        'version' => 1,
        'created_at' => '2026-01-01 00:00:00.000',
        'updated_at' => '2026-01-01 00:00:00.000',
        'deleted_at' => null,
    ];

    // WHEN serialized, THEN the wire shape carries tags as [] (the
    // list item shape stays metadata-only — no tags there):
    Assert::eq([], SongService::serializeSong($row)['tags'], 'legacy row serializes tags as []');

    // GIVEN the same row with a stored tag array,
    // WHEN serialized, THEN the tags ride the wire verbatim:
    $row['tags'] = '["rock","jazz"]';
    Assert::eq(
        ['rock', 'jazz'],
        SongService::serializeSong($row)['tags'],
        'stored tags ride the wire verbatim',
    );
});

// --- comments/copyright (comments/copyright lane, owner request) -----------
// The TEF header's comments/copyright fields graduated from the
// device-local import sidecar to the songs record (migration 0005 +
// 04 §header mapping). serializeSong ALWAYS carries the fields on the
// wire (NULL = the record carries no value — the absent rule); the
// HTTP suite (songs-tests.sh) pins the wire shapes + caps end-to-end;
// these pins hold the pure halves.

test('test_serialize_song_always_carries_comments_and_copyright', static function (): void {
    // GIVEN a full songs row shape (the legacy NULL columns —
    // pre-migration rows read ABSENT):
    $row = [
        'id' => 'song-1',
        'user_id' => 'user-1',
        'title' => 'T',
        'slug' => 't',
        'artist' => null,
        'album' => null,
        'tags' => null,
        'document' => '{"tracks":[]}',
        'version' => 1,
        'created_at' => '2026-01-01 00:00:00.000',
        'updated_at' => '2026-01-01 00:00:00.000',
        'deleted_at' => null,
    ];

    // WHEN serialized, THEN the wire shape ALWAYS carries the fields
    // (absent rows read null — never missing keys):
    $serialized = SongService::serializeSong($row);
    Assert::true(
        array_key_exists('comments', $serialized) && $serialized['comments'] === null,
        'legacy NULL comments ride as null',
    );
    Assert::true(
        array_key_exists('copyright', $serialized) && $serialized['copyright'] === null,
        'legacy NULL copyright rides as null',
    );

    // GIVEN the same row with stored header text (the reference
    // fixture's shape — comments are the tuning/capo/key prose),
    // WHEN serialized, THEN the values ride the wire verbatim:
    $row['comments'] = 'Basic Banjo,Key of D, Drop C Tuning- Capo 2';
    $row['copyright'] = 'CC0';
    $serialized = SongService::serializeSong($row);
    Assert::eq(
        'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
        $serialized['comments'],
        'stored comments ride the wire verbatim',
    );
    Assert::eq('CC0', $serialized['copyright'], 'stored copyright rides the wire verbatim');

    // GIVEN a row MISSING the columns entirely (a partial row shape —
    // the ?? null defensive posture),
    // WHEN serialized, THEN the fields still ride as null (never a
    // PHP undefined-key warning):
    unset($row['comments'], $row['copyright']);
    $serialized = SongService::serializeSong($row);
    Assert::true(
        array_key_exists('comments', $serialized) && $serialized['comments'] === null,
        'partial row degrades comments to null',
    );
    Assert::true(
        array_key_exists('copyright', $serialized) && $serialized['copyright'] === null,
        'partial row degrades copyright to null',
    );
});

test('test_comments_copyright_width_caps_are_pinned_and_enforced', static function (): void {
    // GIVEN the lane's ruling: comments cap at 2000 characters (the
    // TEF header's comments field carries performance prose — the
    // reference fixture's "Basic Banjo,Key of D, Drop C Tuning-
    // Capo 2" family), copyright at 200 (a rights line, artist-
    // width). The migration's VARCHAR widths MIRROR the caps (0005):
    Assert::eq(2000, SongService::MAX_COMMENTS_LENGTH, 'comments cap pinned at 2000');
    Assert::eq(200, SongService::MAX_COPYRIGHT_LENGTH, 'copyright cap pinned at 200');

    // WHEN an over-bound value meets the width gate (the route's
    // Validation::columnWidth — mb_strlen code points, the 085e5a4
    // parity), THEN the honest validation_error fires (the mock
    // carries the same ceiling — docs/mock-server.md):
    Assert::throws(
        ApiException::class,
        static fn (): string => Validation::columnWidth(
            'comments',
            str_repeat('x', SongService::MAX_COMMENTS_LENGTH + 1),
            SongService::MAX_COMMENTS_LENGTH,
        ),
        'over-bound comments 400 (honest, never silent truncation)',
    );
    Assert::throws(
        ApiException::class,
        static fn (): string => Validation::columnWidth(
            'copyright',
            str_repeat('x', SongService::MAX_COPYRIGHT_LENGTH + 1),
            SongService::MAX_COPYRIGHT_LENGTH,
        ),
        'over-bound copyright 400 (honest, never silent truncation)',
    );

    // GIVEN values AT the bound, WHEN the gate runs, THEN they pass
    // (the bound is inclusive — the title gate's posture):
    Validation::columnWidth(
        'comments',
        str_repeat('x', SongService::MAX_COMMENTS_LENGTH),
        SongService::MAX_COMMENTS_LENGTH,
    );
    Validation::columnWidth(
        'copyright',
        str_repeat('x', SongService::MAX_COPYRIGHT_LENGTH),
        SongService::MAX_COPYRIGHT_LENGTH,
    );
    Assert::pass('at-bound values pass the width gate');
});
