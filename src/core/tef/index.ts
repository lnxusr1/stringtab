/**
 * TEF import/serializer module (02 §Editor core: `src/core/tef/`).
 *
 * P2.6 landed the import half (both dialect families → the P1 core
 * document model + lossless extras bag). P2.7 lands the export half:
 * the deterministic Family A ("tbed") v3 serializer (04 ER-1..ER-4,
 * RT-1..RT-3) + the export-all bundle shape for the P2.8 UI. Pure
 * TypeScript, headless, DOM-free; the only cross-module dependency is
 * the core model itself.
 *
 * Clean-room (06 retro, owner decision 2026-12-20): written from the
 * encoding documented in specs/tef-format-notes.md §10/§12 +
 * fixtures/tef-samples/ANALYSIS.md. No code from thebadwells/tef-viewer
 * or TuxGuitar (LGPL-2.1) is vendored or imported; the reference
 * parsers serve as a development oracle only (diff note dumps; never
 * product code).
 */

export { parseTef } from './family';
export {
  TefFormatError,
  TefSerializeError,
  type TefExtrasEntry,
  type TefImportMetadata,
  type TefImportResult,
} from './types';
export {
  serializeTefV3,
  TEF_V3_SERIALIZER_VERSION,
  type TefExportMetadata,
  type TefSerializeParams,
  type TefSerializeResult,
} from './serializer';
export {
  buildExportBundle,
  sanitizeTefFilename,
  type ExportBundleFile,
  type ExportSongInput,
} from './export-bundle';
