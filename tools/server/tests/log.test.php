<?php

declare(strict_types=1);

use StringTab\Server\Log;

// --- P2.2 review item 4: control characters never reach the log ----------------

test('test_log_sanitize_strips_every_c0_and_del_character', static function (): void {
    // GIVEN every control character in the 0x00-0x1F range plus DEL,
    // WHEN each is embedded in a string and sanitized,
    // THEN it is removed and the printable text survives intact:
    foreach (range(0, 31) as $code) {
        $sanitized = Log::sanitize('before' . chr($code) . 'after');
        Assert::eq('beforeafter', $sanitized, sprintf('0x%02X stripped', $code));
    }
    Assert::eq('beforeafter', Log::sanitize('before' . chr(127) . 'after'), 'DEL (0x7F) stripped');
});

test('test_log_sanitize_neutralizes_newline_log_injection', static function (): void {
    // GIVEN the demonstrated attack path: '/api/auth/register%0a'
    // decodes to a path carrying a newline, and an attacker-crafted
    // multi-line payload aiming to forge log lines (CWE-117),
    // WHEN sanitized, THEN every line break is gone — one input can
    // only ever produce one log line:
    $attack = "/api/auth/register\r\n[php] ERROR: forged entry\r\n";
    Assert::eq('/api/auth/register[php] ERROR: forged entry', Log::sanitize($attack), 'CR+LF injection collapsed');

    // AND a lone \r or \n (not just the pair) is stripped too:
    Assert::eq('ab', Log::sanitize("a\nb"), 'bare LF stripped');
    Assert::eq('ab', Log::sanitize("a\rb"), 'bare CR stripped');
    Assert::eq('ab', Log::sanitize("a\x00b"), 'embedded NUL stripped');
});

test('test_log_sanitize_leaves_printable_and_multibyte_text_untouched', static function (): void {
    // GIVEN ordinary request data — printable ASCII and UTF-8
    // multibyte (note: TAB, 0x09, IS in the stripped C0 range — log
    // lines are single-line and no legitimate path needs one):
    $text = '/api/v1.0/songs/abc-123?query=x+y&flag=z';
    Assert::eq($text, Log::sanitize($text), 'printable path untouched');

    $multibyte = 'benutzer äöü 😊 /pfad';
    Assert::eq($multibyte, Log::sanitize($multibyte), 'UTF-8 multibyte untouched');

    // AND an empty string stays empty (no preg edge cases):
    Assert::eq('', Log::sanitize(''), 'empty string survives');
});