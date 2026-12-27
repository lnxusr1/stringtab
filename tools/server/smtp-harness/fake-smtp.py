#!/usr/bin/env python3
"""Fake SMTP server for the SmtpMailer conversation harness (P2.2 review
item 3 support tooling — dev only, not production code).

Modes (argv[1]):
  no-starttls  — advertise EHLO capabilities WITHOUT STARTTLS (the
                 mailer must refuse before AUTH on a non-465/587 port)
  starttls    — advertise STARTTLS; upgrade on command with the harness
                 cert. Every command the server sees is logged: whether
                 AUTH credentials arrive — and over TLS or not — is the
                 evidence.

Usage: fake-smtp.py <mode> <port>
Serves exactly one connection, then exits. Certificate material
(ca-cert.pem/srv-cert.pem/srv-key.pem) is generated next to this
script on first use (openssl CLI required).
"""
import base64
import socket
import ssl
import subprocess
import sys
from pathlib import Path

MODE = sys.argv[1]
PORT = int(sys.argv[2])
HERE = Path(__file__).resolve().parent


def ensure_certs() -> None:
    if (HERE / "srv-cert.pem").exists() and (HERE / "ca-cert.pem").exists():
        return
    subprocess.run(
        ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-keyout", str(HERE / "ca-key.pem"),
         "-out", str(HERE / "ca-cert.pem"), "-days", "1", "-nodes",
         "-subj", "/CN=Test Mail CA", "-addext", "basicConstraints=critical,CA:TRUE"],
        check=True, capture_output=True,
    )
    subprocess.run(
        ["openssl", "req", "-newkey", "rsa:2048", "-keyout", str(HERE / "srv-key.pem"),
         "-out", str(HERE / "srv-csr.pem"), "-days", "1", "-nodes", "-subj", "/CN=localhost"],
        check=True, capture_output=True,
    )
    subprocess.run(
        ["openssl", "x509", "-req", "-in", str(HERE / "srv-csr.pem"),
         "-CA", str(HERE / "ca-cert.pem"), "-CAkey", str(HERE / "ca-key.pem"),
         "-CAcreateserial", "-out", str(HERE / "srv-cert.pem"), "-days", "1",
         "-extfile", "/dev/stdin"],
        input=b"subjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n",
        check=True, capture_output=True,
    )


ensure_certs()

server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
server.bind(("127.0.0.1", PORT))
server.listen(1)
server.settimeout(20)
print(f"LISTENING {PORT} mode={MODE}", flush=True)

conn, _ = server.accept()
conn.settimeout(10)
f = conn.makefile("rwb")


def send(line: str) -> None:
    f.write((line + "\r\n").encode())
    f.flush()


def readline() -> str:
    raw = f.readline()
    return raw.decode(errors="replace").rstrip("\r\n")


send("220 fake.smtp ESMTP ready")
in_tls = False
while True:
    try:
        line = readline()
    except (socket.timeout, ConnectionError, OSError):
        break
    if not line:
        break
    verb = line.split(" ", 1)[0].upper()
    print(f"CMD {'[TLS]' if in_tls else '[CLEAR]'} {verb}", flush=True)

    if verb == "EHLO":
        caps = "250-fake.smtp hello"
        if MODE == "starttls":
            caps += "\r\n250-STARTTLS"
        caps += "\r\n250 AUTH LOGIN PLAIN"
        send(caps)
    elif verb == "STARTTLS":
        send("220 ready to TLS")
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(str(HERE / "srv-cert.pem"), str(HERE / "srv-key.pem"))
        try:
            conn = ctx.wrap_socket(conn, server_side=True)
        except ssl.SSLError as exc:
            print(f"TLS_HANDSHAKE_FAILED {exc}", flush=True)
            break
        in_tls = True
        f = conn.makefile("rwb")
    elif verb == "AUTH":
        # The evidence point: if we get here, credentials are flowing.
        send("334 " + base64.b64encode(b"Username:").decode())
        user = readline()
        send("334 " + base64.b64encode(b"Password:").decode())
        pw = readline()
        print(f"AUTH_RECEIVED user_b64={user} pass_b64={pw} over_tls={in_tls}", flush=True)
        send("235 authentication successful")
    elif verb == "MAIL":
        send("250 OK")
    elif verb == "RCPT":
        send("250 OK")
    elif verb == "DATA":
        send("354 go ahead")
        data_lines = []
        while True:
            dl = readline()
            if dl == ".":
                break
            data_lines.append(dl)
        print(f"DATA_RECEIVED bytes={sum(len(x) + 2 for x in data_lines)} over_tls={in_tls}", flush=True)
        print("DATA_CONTENT: " + " | ".join(data_lines)[:200], flush=True)
        send("250 message accepted")
    elif verb == "QUIT":
        send("221 bye")
        break
    else:
        send("500 weird command")

conn.close()
server.close()
print("DONE", flush=True)