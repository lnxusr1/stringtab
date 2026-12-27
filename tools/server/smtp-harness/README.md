# SmtpMailer conversation harness (dev tooling)

Reproducible evidence for the P2.2 review item 3 fixes — and the tool
that caught the DATA-terminator bug (the stuffed `..` terminator hung
the server's DATA loop, so **no send could ever complete** against a
standards-compliant relay; plus whole-blob-only dot-stuffing truncated
messages at any body line starting with `.`).

Zero-dep philosophy applies to the backend runtime, not to dev tools —
this harness is python3 + openssl + the repo's own PHP, nothing else.

## Scenarios

```bash
cd tools/server/smtp-harness

# env file for the scenarios (DB_* keys are demanded by Config even
# though no DB is touched here):
cat > /tmp/smtp-env.txt <<EOF
DB_HOST=localhost
DB_NAME=music_creator
DB_USER=<your DB user>
DB_PASS=<your DB pass>
MAIL_TRANSPORT=smtp
SMTP_HOST=localhost
SMTP_PORT=2525
SMTP_USER=harness-user
SMTP_PASS=harness-app-password
MAIL_FROM=stringtab@example.com
EOF

# A) STARTTLS offered + cert trusted (SSL_CERT_FILE points OpenSSL at
#    the harness CA): expect SEND_OK, and the server log must show
#    AUTH_RECEIVED ... over_tls=True — credentials ONLY after the
#    verified upgrade — with the leading-dot body line present in
#    DATA_CONTENT (dot-stuffed as "..leading-dot ..." on the wire).
python3 fake-smtp.py starttls 2525 & sleep 0.7
SSL_CERT_FILE=$PWD/ca-cert.pem php run-scenario.php /tmp/smtp-env.txt

# B) Unknown port, server does NOT advertise STARTTLS: expect
#    REFUSED "... does not offer STARTTLS — refusing to send
#    credentials in cleartext" and ZERO AUTH commands server-side.
python3 fake-smtp.py no-starttls 2525 & sleep 0.7
php run-scenario.php /tmp/smtp-env.txt

# C) STARTTLS offered but the cert is NOT in the client's trust store
#    (no SSL_CERT_FILE): expect REFUSED "STARTTLS handshake failed"
#    (the client's own verification rejects it — server log shows
#    TLSV1_ALERT_UNKNOWN_CA) and ZERO credentials received.
python3 fake-smtp.py starttls 2525 & sleep 0.7
php run-scenario.php /tmp/smtp-env.txt
```

Certificate material (ca-cert.pem, srv-cert.pem, srv-key.pem, …) is
generated next to the script on first use and must not be committed.

## What each scenario proves

| #   | Setup                                | Expected                                                  | Proves                                                            |
| --- | ------------------------------------ | --------------------------------------------------------- | ----------------------------------------------------------------- |
| A   | STARTTLS + trusted CA                | `SEND_OK`, AUTH `over_tls=True`, stuffed dot-line in DATA | Verified TLS carries credentials + message; DATA handling correct |
| B   | Non-465/587 port, no STARTTLS advert | Refusal before any credential                             | Cleartext AUTH is impossible on unknown ports                     |
| C   | STARTTLS, untrusted cert             | Handshake failure, zero credentials                       | Peer verification is ON — MITM with a bogus cert gets nothing     |

The real relay (smtp.gmail.com:465/587) remains the manual pre-launch
check (02) — this harness covers the conversation logic, not Gmail.
