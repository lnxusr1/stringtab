/**
 * System rasterisation (P5.7; 06 §P5.7 — "embed each rasterised
 * system as a JPEG XObject with /DCTDecode").
 *
 * THE PIPELINE: the notation is DOM/SVG, the PDF wants pixels. Each
 * print-system SVG node is (1) cloned with its COMPUTED paint/font
 * styles inlined as presentation attributes, (2) serialised
 * (XMLSerializer), (3) loaded into an Image via a data URL, (4) drawn
 * to a canvas at 2× and (5) encoded JPEG (toDataURL, base64 → bytes).
 *
 * WHY INLINE COMPUTED STYLES: an SVG loaded through <img>/Image is an
 * ISOLATED document — the page's CSS never reaches it, and class-
 * driven or inherited styling is lost. SystemView paints most geometry
 * with palette attributes, but TEXT relies on inheritance for its font
 * stack (measure numbers, repeat counts, the capo annotation carry no
 * font-family of their own). inlining getComputedStyle for the
 * properties that matter (RASTER_STYLE_PROPERTIES) is the honest
 * route — the isolated document then renders the same stacks the page
 * does.
 *
 * FONT HANDLING (recorded judgment call, 06 §P5.7): the project ships
 * NO webfonts (verified: no @font-face anywhere in src/index.html/
 * public) — every notation font is a system stack (ui-monospace/
 * monospace, Georgia/serif, system-ui/sans-serif). System fonts
 * resolve inside the isolated SVG document, so inlining the stacks is
 * sufficient; there is nothing to embed as a data-URL @font-face.
 * IF THE PROJECT EVER BUNDLES A WEBFONT, this rasteriser degrades to
 * the fallback font silently — the fix then is either embedding the
 * font as a data-URL @font-face in the serialised SVG or drawing the
 * text via canvas fillText from layout metrics. The e2e visual-check
 * pin (tests/e2e/pdf-export.spec.ts) rasterises a real system and
 * counts ink + asserts the font stacks rode into the serialised SVG.
 *
 * DETERMINISM (recorded): the PDF WRITER is byte-deterministic (its
 * pins use fixture bytes); the JPEG encode here is deterministic per
 * browser build for identical pixels + quality (the canvas encoder
 * carries no timestamps) — byte-identity across browsers is NOT
 * claimed.
 *
 * JPEG has no alpha channel: the canvas is filled with paper white
 * first (the print medium is paper — the P3.6 light-palette decision).
 */

import type { PdfJpegImage } from './pdfWriter';

/** Raster scale: 2× the print px size (06 §P5.7 — "draw to canvas at
 *  2x scale"; ~192dpi effective inside the PDF's pt box). */
export const RASTER_SCALE = 2;

/** JPEG quality (recorded: 0.92 — notation linework survives it;
 *  lower visibly softens thin staff lines, higher buys nothing at
 *  this scale). */
export const JPEG_QUALITY = 0.92;

/**
 * The computed properties that decide how a node RASTERISES. Paint +
 * font + text-layout properties only — geometry attributes (x/y/width/
 * path data) ride the clone verbatim. 'color' is in the list because
 * currentColor resolves through it (the mapping below).
 */
export const RASTER_STYLE_PROPERTIES: readonly string[] = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-opacity',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'opacity',
  'display',
  'visibility',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'letter-spacing',
  'text-anchor',
  'dominant-baseline',
  'paint-order',
  'color',
] as const;

/**
 * The structural slice the style-inlining walker needs. Test fakes
 * are plain objects; the DOM side wraps real nodes with
 * {@link domStyleable} (the walker must not depend on DOM-specific
 * properties — Element has `children`, NOT `childElements`).
 */
export interface StyleableElement {
  readonly childElements: readonly StyleableElement[];
  setAttribute(name: string, value: string): void;
}

/**
 * Walk source and clone in parallel (cloneNode preserves child order,
 * so indices align) and apply the computed style of each source
 * element to the target as presentation attributes. currentColor
 * resolves through the element's computed color. Empty computed
 * values are skipped (nothing to inline).
 */
export function inlineComputedStyles(
  source: StyleableElement,
  target: StyleableElement,
  resolveStyle: (source: StyleableElement) => Readonly<Record<string, string>>,
): void {
  const style = resolveStyle(source);
  const color = style['color'] ?? '';
  for (const property of RASTER_STYLE_PROPERTIES) {
    const value = style[property];
    if (value === undefined || value === '') {
      continue;
    }
    const resolved =
      (property === 'fill' || property === 'stroke') &&
      value === 'currentColor' &&
      color !== ''
        ? color
        : value;
    target.setAttribute(property, resolved);
  }
  for (let i = 0; i < source.childElements.length; i++) {
    const childTarget = target.childElements[i];
    if (childTarget !== undefined) {
      inlineComputedStyles(source.childElements[i], childTarget, resolveStyle);
    }
  }
}

/** base64 → bytes (the JPEG data-URL tail). Pure — atob is global in
 *  node ≥ 16, so this pins without a DOM. */
export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** The DOM-side style resolver (getComputedStyle per element). */
function resolveDomComputedStyle(
  element: DomStyleableElement,
): Readonly<Record<string, string>> {
  const computed = getComputedStyle(element.domElement);
  const resolved: Record<string, string> = {};
  for (const property of RASTER_STYLE_PROPERTIES) {
    resolved[property] = computed.getPropertyValue(property);
  }
  return resolved;
}

/** The DOM wrapper: the walker reads `childElements`, the real DOM
 *  exposes `children` — the adapter bridges the two (and carries the
 *  real element for getComputedStyle). */
interface DomStyleableElement extends StyleableElement {
  readonly domElement: Element;
}

function domStyleable(element: Element): DomStyleableElement {
  return {
    domElement: element,
    get childElements(): readonly StyleableElement[] {
      return Array.from(element.children).map(domStyleable);
    },
    setAttribute: (name: string, value: string): void => {
      element.setAttribute(name, value);
    },
  };
}

/**
 * Clone one print-system SVG with computed styles inlined and return
 * the serialised markup (xmlns present — the isolated document needs
 * it). The clone keeps the root's width/height/viewBox attributes
 * (PrintScore sets them in px at PRINT_SCALE) — the intrinsic size
 * the rasteriser draws at.
 */
export function serialiseSystemSvg(node: SVGSVGElement): string {
  const clone = node.cloneNode(true) as SVGSVGElement;
  inlineComputedStyles(domStyleable(node), domStyleable(clone), (element) =>
    resolveDomComputedStyle(element as DomStyleableElement),
  );
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return new XMLSerializer().serializeToString(clone);
}

/**
 * Wait until the image is ready to draw. decode() is the modern
 * path; the Safari floor (engines without it — or a decode that
 * rejects) falls back to the load event. The HONEST error line stays
 * the last resort: a failed fallback REJECTS (the orchestrator wraps
 * it in the PdfExportError line) — it is never swallowed into a
 * blank canvas.
 */
function waitForRasterisableImage(image: HTMLImageElement): Promise<void> {
  if (typeof image.decode === 'function') {
    return image.decode().catch(() => waitForImageSettled(image));
  }
  return waitForImageSettled(image);
}

/** The load-event fallback. Settle from the image's OWN state first:
 *  decode() can reject AFTER the error event already fired, and
 *  listeners attached that late would never fire (the promise would
 *  hang). Otherwise wait for the event pair — the failure rejects
 *  (module doc: the honest line is the last resort). */
function waitForImageSettled(image: HTMLImageElement): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = (): void => {
      reject(new Error('PDF export: the system image failed to load'));
    };
    if (image.complete) {
      if (image.naturalWidth > 0) {
        resolve();
      } else {
        fail();
      }
      return;
    }
    image.addEventListener('load', () => resolve(), { once: true });
    image.addEventListener('error', fail, { once: true });
  });
}

/**
 * Rasterise one serialised system SVG to JPEG bytes at RASTER_SCALE.
 * @throws when the canvas context is unavailable or the Image fails
 *  to decode (the orchestrator attributes the failure honestly).
 */
export async function rasteriseSvgMarkupToJpeg(
  markup: string,
  widthPx: number,
  heightPx: number,
): Promise<Uint8Array> {
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  const image = new Image();
  image.src = dataUrl;
  await waitForRasterisableImage(image);

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(widthPx * RASTER_SCALE));
  canvas.height = Math.max(1, Math.ceil(heightPx * RASTER_SCALE));
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('PDF export: canvas 2d context unavailable');
  }
  // JPEG carries no alpha — paper white under the notation.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.setTransform(RASTER_SCALE, 0, 0, RASTER_SCALE, 0, 0);
  context.drawImage(image, 0, 0, widthPx, heightPx);

  const jpegDataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  return base64ToBytes(jpegDataUrl.slice(jpegDataUrl.indexOf(',') + 1));
}

/**
 * Rasterise the print DOM's system SVGs (document order = system
 * order) to JPEG payloads. Parallel: the systems are independent and
 * the canvases are transient (a song's systems are few; the memory
 * peaks and releases together).
 */
export async function rasteriseSystemNodes(
  nodes: readonly SVGSVGElement[],
): Promise<PdfJpegImage[]> {
  return Promise.all(
    nodes.map(async (node, index) => {
      const widthPx = Number(node.getAttribute('width') ?? '0');
      const heightPx = Number(node.getAttribute('height') ?? '0');
      if (!(widthPx > 0) || !(heightPx > 0)) {
        throw new Error(
          `PDF export: print system ${index} carries no rasterisable size`,
        );
      }
      const markup = serialiseSystemSvg(node);
      const bytes = await rasteriseSvgMarkupToJpeg(markup, widthPx, heightPx);
      return {
        pixelWidth: Math.ceil(widthPx * RASTER_SCALE),
        pixelHeight: Math.ceil(heightPx * RASTER_SCALE),
        bytes,
      };
    }),
  );
}
