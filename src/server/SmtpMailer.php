<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * MAIL_TRANSPORT=smtp (02 §Backend: the host's Gmail SMTP relay, 01 Q6
 * — the host cannot send mail directly; an app password is used).
 *
 * Zero dependencies by design (02 Q5): plain stream_socket_client +
 * hand-rolled SMTP conversation. Supports:
 *   - port 465: implicit TLS (ssl:// transport from the first byte)
 *   - port 587 (.env.example default): STARTTLS upgrade, then AUTH
 *   - ANY other port: only if the server's EHLO advertises STARTTLS —
 *     credentials are never sent in cleartext (P2.2 review item 3)
 *   - AUTH LOGIN (the mechanism Gmail's app-password flow accepts)
 *
 * TLS is VERIFIED, never opportunistic (P2.2 review item 3): the ssl
 * context rides along at socket creation and governs both the implicit
 * handshake and the STARTTLS upgrade — an unauthenticated TLS session
 * is a MITM waiting to harvest the Gmail app password. See
 * tlsContext() for the empirically-pinned mechanics.
 *
 * Any socket error, unexpected server response, or TLS failure raises
 * MailDeliveryException — the caller maps it (register/resend → 502
 * email_send_failed; reset request → logged, never returned). The
 * real relay is exercised in the manual pre-launch check (02); the
 * automated suite runs on LogMailer.
 */
final class SmtpMailer implements Mailer
{
    private const TIMEOUT_SECONDS = 15;

    /**
     * Explicit cap on the certificate chain depth (P2.2 review item 3).
     * 5 intermediate hops is generous headroom for any real CA chain
     * (leaf → 1-2 intermediates → root, plus cross-sign slack); the
     * point is the CAP, not the number.
     */
    private const TLS_VERIFY_DEPTH = 5;

    public function __construct(
        private readonly Config $config,
    ) {
    }

    public function send(
        string $to,
        string $subject,
        string $body,
        string $logCapture,
    ): void
    {
        // $logCapture is the log transport's contract line — the smtp
        // transport delivers $body (the user-facing message) instead.
        $socket = $this->connect();
        try {
            $this->expect($socket, [220], 'SMTP greeting');
            $capabilities = $this->ehlo($socket);

            $this->secureTransport($socket, $capabilities);
            $this->authenticate($socket);

            $this->command($socket, 'MAIL FROM:<' . $this->senderAddress() . '>', [250], 'MAIL FROM');
            $this->command($socket, 'RCPT TO:<' . $to . '>', [250], 'RCPT TO');
            $this->command($socket, 'DATA', [354], 'DATA');

            $this->writeDataLines($socket, $this->buildMessage($to, $subject, $body));
            // The terminator is a bare '.' written RAW (see writeLine):
            // stuffing it would hang the server's DATA loop.
            $this->writeLine($socket, '.');
            $this->expect($socket, [250], 'message acceptance');

            // Best-effort QUIT — a failed disconnect is not a send failure.
            try {
                $this->command($socket, 'QUIT', [221], 'QUIT');
            } catch (MailDeliveryException) {
                // ignore
            }
        } finally {
            fclose($socket);
        }
    }

    /**
     * Decide how the conversation gets encrypted BEFORE any credential
     * crosses the wire (P2.2 review item 3):
     *   - 465: implicit TLS — connect() already handshook with
     *     verification on; nothing to do.
     *   - 587: STARTTLS is the submission-port norm; the server must
     *     advertise it (RFC 3207) and we upgrade before AUTH.
     *   - anything else (e.g. a relay on 2525): cleartext AUTH is
     *     forbidden — upgrade only when the server's own EHLO
     *     advertisement says STARTTLS is available, refuse otherwise.
     *
     * @param resource $socket
     * @param list<string> $capabilities lowercased EHLO capability tokens
     */
    private function secureTransport($socket, array $capabilities): void
    {
        $port = $this->config->smtpPort;
        if ($port === 465) {
            return;
        }

        $advertisesStartTls = in_array('starttls', $capabilities, true);
        if ($port === 587 || $advertisesStartTls) {
            $this->startTls($socket);

            return;
        }

        throw new MailDeliveryException(
            "port $port does not offer STARTTLS — refusing to send credentials in cleartext",
        );
    }

    /** @param resource $socket */
    private function startTls($socket): void
    {
        $this->command($socket, 'STARTTLS', [220], 'STARTTLS');

        // The upgrade inherits the ssl options from the stream's
        // CREATION-TIME context (see tlsContext()) — verification is
        // on, not optional. stream_context_set_params() on an open
        // stream does NOT reach enable_crypto; do not "simplify".
        $tlsStarted = @stream_socket_enable_crypto(
            $socket,
            true,
            STREAM_CRYPTO_METHOD_TLS_CLIENT,
        );
        if ($tlsStarted !== true) {
            throw new MailDeliveryException('STARTTLS handshake failed');
        }

        // The post-TLS EHLO is mandatory (RFC 3207 §4.2): the server
        // may advertise different capabilities once encrypted.
        $this->ehlo($socket);
    }

    /**
     * @return resource
     */
    private function connect()
    {
        $port = $this->config->smtpPort;
        $transport = $port === 465 ? 'ssl' : 'tcp';
        $target = sprintf(
            '%s://%s:%d',
            $transport,
            $this->config->smtpHost,
            $port,
        );

        $socket = @stream_socket_client(
            $target,
            $errno,
            $errstr,
            self::TIMEOUT_SECONDS,
            STREAM_CLIENT_CONNECT,
            $this->tlsContext(),
        );
        if ($socket === false) {
            throw new MailDeliveryException(
                "cannot connect to $target (errno $errno)",
            );
        }
        stream_set_timeout($socket, self::TIMEOUT_SECONDS);

        return $socket;
    }

    /**
     * The ssl context governing BOTH the implicit-TLS connect and any
     * later STARTTLS upgrade (P2.2 review item 3).
     *
     * Empirically pinned on PHP 8.2 / OpenSSL 3 (see the P2.2 review
     * report for the probe matrix):
     *   - the context MUST ride along at stream creation (6th argument
     *     of stream_socket_client) — stream_socket_enable_crypto()
     *     consults it during the upgrade;
     *   - stream_context_set_params() on an already-open stream is
     *     IGNORED by enable_crypto — verify_peer/verify_depth set that
     *     way silently do nothing;
     *   - the expected peer name is derived from the URL host
     *     (smtp.gmail.com in production, covered by the relay's
     *     certificate), so no explicit name option is needed — or
     *     honoured — here.
     */
    private function tlsContext()
    {
        return stream_context_create([
            'ssl' => [
                'verify_peer' => true,
                'verify_peer_name' => true,
                'verify_depth' => self::TLS_VERIFY_DEPTH,
                'allow_self_signed' => false,
                'SNI_enabled' => true,
                'SNI_server_name' => $this->config->smtpHost,
            ],
        ]);
    }

    /**
     * Send EHLO and return the server's advertised capabilities as
     * lowercased tokens ('starttls', 'auth', 'login', ...). Used for
     * the pre-TLS advertisement check and the mandatory post-TLS EHLO
     * (RFC 3207 §4.2) alike.
     *
     * @param resource $socket
     *
     * @return list<string>
     */
    private function ehlo($socket): array
    {
        $this->writeLine($socket, 'EHLO stringtab');
        $response = $this->readResponse($socket, 'EHLO');
        $code = (int) substr($response, 0, 3);
        if (!in_array($code, [250], true)) {
            throw new MailDeliveryException(
                'unexpected response for EHLO: '
                . trim(preg_replace('/\s+/', ' ', $response) ?? ''),
            );
        }

        $capabilities = [];
        foreach (preg_split('/\R/', $response) ?: [] as $line) {
            if (preg_match('/^\d{3}[- ](.*)$/', $line, $matches) === 1) {
                foreach (preg_split('/\s+/', trim($matches[1])) ?: [] as $token) {
                    if ($token !== '') {
                        $capabilities[] = strtolower($token);
                    }
                }
            }
        }

        return $capabilities;
    }

    /**
     * AUTH LOGIN: server challenges with base64 prompts (334), we
     * answer with base64 credentials, server confirms (235). Callers
     * are responsible for having secured the transport first —
     * secureTransport() gates this on verified TLS.
     *
     * @param resource $socket
     */
    private function authenticate($socket): void
    {
        $this->command($socket, 'AUTH LOGIN', [334], 'AUTH LOGIN challenge');
        $this->expectRaw($socket, base64_encode($this->config->smtpUser), 'AUTH username');
        $this->expectRaw($socket, base64_encode($this->config->smtpPass), 'AUTH password');
    }

    /**
     * MAIL_FROM is configured as "Name <address>" or a bare address;
     * the envelope needs just the angle-bracket address.
     */
    private function senderAddress(): string
    {
        $from = $this->config->mailFrom;
        if (preg_match('/<([^>]+)>/', $from, $matches) === 1) {
            return trim($matches[1]);
        }

        return trim($from);
    }

    private function buildMessage(string $to, string $subject, string $body): string
    {
        $headers = [
            'From: ' . $this->config->mailFrom,
            'To: ' . $to,
            'Subject: ' . $subject,
            'MIME-Version: 1.0',
            'Content-Type: text/plain; charset=utf-8',
        ];

        return implode("\r\n", $headers) . "\r\n\r\n" . $body;
    }

    /** @param resource $socket */
    private function command($socket, string $line, array $expectedCodes, string $what): void
    {
        $this->writeLine($socket, $line);
        $this->expect($socket, $expectedCodes, $what);
    }

    /** @param resource $socket */
    private function writeLine($socket, string $line): void
    {
        // Raw write — NO dot-stuffing here: stuffing is a DATA-content
        // concern (writeDataLines), and the old code's blanket stuffing
        // turned the '.' terminator into '..' (harness-caught: the
        // server's DATA loop then waits forever). Command lines never
        // start with '.', and the terminator must stay bare.
        if (fwrite($socket, $line . "\r\n") === false) {
            throw new MailDeliveryException("write failed: $line");
        }
    }

    /**
     * Write the message blob as DATA lines with per-line dot-stuffing
     * (RFC 5321 §4.5.2): EVERY line starting with '.' gets an extra '.'
     * so it cannot be mistaken for the terminator. The old code stuffed
     * only the blob's first line — a body line starting with '.' would
     * truncate the message on the server side.
     *
     * @param resource $socket
     */
    private function writeDataLines($socket, string $message): void
    {
        $lines = preg_split('/\R/', $message) ?: [];
        // A trailing newline yields a final empty element; the line's
        // own CRLF already ends the message — don't add a phantom one.
        if ($lines !== [] && end($lines) === '' && str_ends_with($message, "\n")) {
            array_pop($lines);
        }
        foreach ($lines as $line) {
            if (str_starts_with($line, '.')) {
                $line = '.' . $line;
            }
            $this->writeLine($socket, $line);
        }
    }

    /** @param resource $socket */
    private function expectRaw($socket, string $payload, string $what): void
    {
        $this->writeLine($socket, $payload);
        $this->expect($socket, [235, 334, 503], $what);
    }

    /**
     * Read one (possibly multi-line) SMTP response: keep reading lines
     * until one matches "NNN<space>" — "NNN-" lines are continuations.
     *
     * @param resource $socket
     * @param list<int> $expectedCodes
     */
    private function expect($socket, array $expectedCodes, string $what): void
    {
        $response = $this->readResponse($socket, $what);
        $code = (int) substr($response, 0, 3);
        if (!in_array($code, $expectedCodes, true)) {
            throw new MailDeliveryException(
                "unexpected response for $what: " . trim(preg_replace('/\s+/', ' ', $response) ?? ''),
            );
        }
    }

    /** @param resource $socket */
    private function readResponse($socket, string $what): string
    {
        $response = '';
        while (($line = fgets($socket)) !== false) {
            $response .= $line;
            if (preg_match('/^\d{3} /', $line) === 1) {
                break;
            }
        }
        if ($response === '') {
            throw new MailDeliveryException("no response from server ($what)");
        }

        return $response;
    }
}