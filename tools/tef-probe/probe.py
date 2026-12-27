#!/usr/bin/env python3
"""TEF probe (P0.2a) — dumps field layout for both .tef dialect families.

Family A: binary preamble, magic (`tbed`/`debt`, possibly byte-flipped) at
  or near offset 56, then NUL-terminated text fields and character-packed
  score runs.
Family B: text fields at offset 0, then binary records with 0x01/0x03
  markers.

Usage:  python3 probe.py <file|dir> [...] [--outdir DIR]

Writes one .txt dump per input file into --outdir (default: alongside the
input's sibling `probe-output/` under specs/fixtures/tef-samples/), plus
SUMMARY.txt. Read-only: never modifies samples.
"""
import os
import re
import sys

PRINTABLE = set(range(0x20, 0x7F)) | {0x0A, 0x0D}
MAGICS = [b"tbed", b"debt"]


def is_printable_run(b, i):
    return b[i] in PRINTABLE


def hexdump(b, off, n):
    out = []
    for i in range(off, min(off + n, len(b))):
        out.append("%02x" % b[i])
    return " ".join(out)


def ascii_of(b, off, n):
    out = []
    for i in range(off, min(off + n, len(b))):
        c = b[i]
        out.append(chr(c) if 0x20 <= c < 0x7F else ".")
    return "".join(out)


def nul_fields(b, start, limit=24):
    """NUL-terminated strings (may contain \r\n) from start."""
    fields = []
    i = start
    while len(fields) < limit and i < len(b):
        j = b.find(b"\x00", i)
        if j == -1:
            break
        s = b[i:j]
        if len(s) >= 1:
            fields.append((i, s))
        i = j + 1
        # skip additional NUL padding runs between fields
        while i < len(b) and b[i] == 0:
            i += 1
    return fields


def printable_runs(b, minlen=24):
    runs = []
    i = 0
    n = len(b)
    while i < n:
        if b[i] in PRINTABLE and b[i] not in (0x0A, 0x0D):
            j = i
            while j < n and b[j] in PRINTABLE and b[j] not in (0x0A, 0x0D):
                j += 1
            if j - i >= minlen:
                runs.append((i, j - i, b[i:j]))
            i = j
        else:
            i += 1
    return runs


def le_ints(b, off, count, width):
    out = []
    for k in range(count):
        p = off + k * width
        if p + width > len(b):
            break
        out.append(int.from_bytes(b[p:p + width], "little"))
    return out


def probe_family_a(b, magic_off, magic):
    L = []
    L.append("FAMILY A  (magic %r at offset %d)" % (magic.decode("latin-1"), magic_off))
    L.append("")
    L.append("== preamble hex (0..%d) ==" % magic_off)
    L.append(hexdump(b, 0, min(magic_off, 512)))
    L.append("")
    L.append("== preamble interpretations ==")
    for w, label in ((2, "LE16"), (4, "LE32"), (2, "BE16"), (4, "BE32")):
        vals = le_ints(b, 0, 14, w) if w in (2, 4) else []
        if label.startswith("BE"):
            vals = []
            for k in range(14):
                p = k * w
                if p + w > len(b):
                    break
                vals.append(int.from_bytes(b[p:p + w], "big"))
        L.append("%s x14 @0: %s" % (label, vals))
    L.append("")
    L.append("== post-magic 16 bytes hex ==")
    L.append(hexdump(b, magic_off, 16))
    L.append("")
    L.append("== NUL-terminated text fields from magic+1 ==")
    for off, s in nul_fields(b, magic_off + 4, 40):
        txt = s.decode("latin-1")
        L.append("  @%5d len=%4d  %s" % (off, len(s), txt[:160].replace("\r", "\\r").replace("\n", "\\n")))
    L.append("")
    L.append("== printable runs (>=24 chars) — score-encoding candidates ==")
    for off, ln, s in printable_runs(b):
        txt = s.decode("latin-1")
        L.append("  @%6d len=%5d  %s" % (off, ln, txt[:200]))
    return L


def probe_family_b(b):
    L = []
    L.append("FAMILY B  (no magic at offset 0)")
    L.append("")
    L.append("== NUL-terminated text fields from 0 ==")
    for off, s in nul_fields(b, 0, 16):
        txt = s.decode("latin-1")
        L.append("  @%5d len=%4d  %s" % (off, len(s), txt[:200].replace("\r", "\\r").replace("\n", "\\n")))
    L.append("")
    L.append("== whole-file magic scan ==")
    found = []
    for m in MAGICS:
        i = b.find(m)
        while i != -1:
            found.append((i, m.decode()))
            i = b.find(m, i + 1)
    L.append("  magic hits: %s" % (found if found else "none"))
    L.append("")
    L.append("== record markers (0x01 / 0x03) first 24, with context ==")
    cnt = 0
    i = 0
    while cnt < 24 and i < len(b):
        if b[i] in (0x01, 0x03):
            L.append("  @%6d 0x%02x  %s | %s" % (i, b[i], hexdump(b, max(0, i - 8), 24), ascii_of(b, i + 1, 24)))
            cnt += 1
        i += 1
    L.append("")
    L.append("== chord / section / key strings ==")
    pat = re.compile(rb"(Key of [A-G][#b]?|key of [A-G][#b]?|[A-G][#b]? ?chord|Verse[ :]*|Chorus[ :]*|Part [A-C][ :]*|Capo ?\d+|[a-g]DGB[Dd]|GDAE|[a-g]DGBd)", re.I)
    for m in pat.finditer(b):
        s = m.group(0)
        L.append("  @%6d  %s" % (m.start(), s.decode("latin-1")))
    return L


def probe(path, outdir):
    b = open(path, "rb").read()
    name = os.path.basename(path)
    magic_off = -1
    magic = None
    for m in MAGICS:
        i = b.find(m, 0, 128)
        if i != -1:
            magic_off, magic = i, m
            break
    L = ["TEF probe: %s  (%d bytes)" % (name, len(b)), "=" * 72]
    if magic_off != -1:
        L += probe_family_a(b, magic_off, magic)
    else:
        L += probe_family_b(b)
    txt = "\n".join(L) + "\n"
    os.makedirs(outdir, exist_ok=True)
    outp = os.path.join(outdir, os.path.splitext(name)[0] + ".txt")
    open(outp, "w").write(txt)
    fam = "A" if magic_off != -1 else "B"
    return name, fam, len(b), magic_off, outp


def main():
    args = []
    skip = False
    for a in sys.argv[1:]:
        if skip:
            skip = False
            continue
        if a == "--outdir":
            skip = True
            continue
        args.append(a)
    outdir = None
    if "--outdir" in sys.argv:
        outdir = sys.argv[sys.argv.index("--outdir") + 1]
    targets = []
    for a in args:
        if os.path.isdir(a):
            for f in sorted(os.listdir(a)):
                if f.endswith(".tef"):
                    targets.append(os.path.join(a, f))
        else:
            targets.append(a)
    if outdir is None:
        outdir = os.path.join(os.path.dirname(os.path.abspath(targets[0])), "probe-output")
    summary = ["TEF probe summary", "=" * 60]
    for t in targets:
        name, fam, size, moff, outp = probe(t, outdir)
        summary.append("%-46s fam=%s size=%6d magic_off=%4d -> %s" % (name, fam, size, moff, os.path.basename(outp)))
    open(os.path.join(outdir, "SUMMARY.txt"), "w").write("\n".join(summary) + "\n")
    print("\n".join(summary))


if __name__ == "__main__":
    main()