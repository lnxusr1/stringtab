/**
 * Server-side TEF export CLI (P3.5; 02 §Backend viewer download).
 *
 * WHY THIS EXISTS: the viewer .tef endpoint must be SERVER-serialized
 * (02: "server-serialized from the stored document (04 serializer) —
 * never client-side, so the download toggle is enforceable
 * server-side"). The canonical 04 serializer is TypeScript
 * (src/core/tef/serializer.ts — 1800+ lines, golden-suite territory);
 * a second PHP implementation would be a correctness fork waiting to
 * happen. This CLI is the bridge: the PHP backend (TefExportBridge)
 * pipes {document, metadata} JSON in on stdin and reads the serialized
 * bytes back on stdout. ONE serializer, no fork.
 *
 * The bundle is built by `npm run build:tef-export` (esbuild — a Vite
 * dependency, pinned in the lockfile) to tools/tef-export/dist/
 * (gitignored build output; the deploy story builds it — see
 * docs/development-setup.md).
 *
 * LIMITATION (reported): the import extras bag + header text (04
 * IR-1/ER-3) live client-side (IndexedDB import meta — 03 has no Song
 * home for them), so server-serialized files carry the canonical
 * structures + title/author only. The owner's own export (FR-2.2.1,
 * client-side) keeps the full bag.
 *
 * Protocol: stdin = JSON {document: TabDocument, metadata:
 * {title, author?}}; stdout = the .tef bytes; stderr = a human error
 * line; exit 0 on success, 1 on any failure (bad input, serializer
 * refusal). The PHP side maps failure to the 02 error contract.
 */

import { serializeTefV3, TefSerializeError } from '../../src/core/tef';
import type { TabDocument } from '../../src/core/model/types';

interface ExportPayload {
  readonly document: TabDocument;
  readonly metadata: {
    readonly title: string;
    readonly author?: string;
  };
}

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk: string) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });
}

async function main(): Promise<void> {
  const raw = await readStdin();
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    process.stderr.write('tef-export: stdin is not valid JSON\n');
    process.exit(1);
  }
  if (typeof payload !== 'object' || payload === null) {
    process.stderr.write('tef-export: payload must be a JSON object\n');
    process.exit(1);
  }
  const { document, metadata } = payload as Partial<ExportPayload>;
  if (typeof document !== 'object' || document === null) {
    process.stderr.write('tef-export: payload.document is required\n');
    process.exit(1);
  }
  if (
    typeof metadata !== 'object' ||
    metadata === null ||
    typeof metadata.title !== 'string'
  ) {
    process.stderr.write('tef-export: payload.metadata {title} is required\n');
    process.exit(1);
  }
  // Belt-and-braces ahead of the serializer's own check: PHP's
  // associative decode collapses a stored `{}` document to `[]`, so
  // the payload can arrive trackless in shapes the serializer's
  // `document.tracks.length` would TypeError on. Name the problem.
  const tracks = (document as TabDocument).tracks;
  if (!Array.isArray(tracks) || tracks.length === 0) {
    process.stderr.write(
      'tef-export: document has no tracks — a TEF song needs at least one\n',
    );
    process.exit(1);
  }

  try {
    const result = serializeTefV3({
      document,
      metadata: {
        title: metadata.title,
        ...(metadata.author !== undefined && metadata.author !== ''
          ? { author: metadata.author }
          : {}),
      },
    });
    process.stdout.write(Buffer.from(result.bytes));
  } catch (error) {
    // TefSerializeError is the serializer's own vocabulary (no
    // tracks, unsupported construct, ...); anything else is a bridge
    // bug — both land on stderr + exit 1, the PHP side maps to the
    // 02 error contract.
    const message =
      error instanceof TefSerializeError || error instanceof Error
        ? error.message
        : String(error);
    process.stderr.write(`tef-export: ${message}\n`);
    process.exit(1);
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(
    `tef-export: unexpected failure: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
