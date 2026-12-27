/**
 * Repeat-marker derivation from decoded 0xb7 ("v3-ending") components.
 *
 * PROVENANCE (owner-verified 2026-12-27, alices_waltz.tef + screenshot):
 * TablEdit's v3 repeat notation lands in the file as 0xb7 components.
 * The clean-room format analysis could not attribute their semantics
 * (tef-format-notes §16b: "0xb7 ending is a semantic guess — clean-room
 * rule: do not invent"), so this module applies a CONSERVATIVE
 * STRUCTURAL rule and derives NOTHING when the rule is not met:
 *
 *  - components are ordered by (measure, position);
 *  - the first component anchors the region start;
 *  - the region end is the first measure STRICTLY AFTER the start that
 *    carries a same-measure PAIR (two 0xb7 components = the repeat
 *    barline / first-ending mark);
 *  - no pair ⇒ no derivation. WhenTheRoll's three singleton components
 *    (m2/m18/m34) therefore stay unattributed, exactly as before.
 *
 * Count is the model default (2): the payload carries no verified
 * count field. Components at end+1 (the second ending) and any
 * leftovers stay in the extras bag — lossless carry, re-emitted
 * byte-exact on export.
 */
import type { RepeatMarker } from '../model/types';

export interface RepeatComponent {
  readonly measure: number;
  readonly position: number;
}

type ExtrasLike = readonly {
  kind: string;
  detail?: Readonly<Record<string, string | number | boolean>>;
}[];

/** The (measure, position) pairs of every 0xb7 component, in stream
 *  order — the derivation's only input. */
export function repeatComponentsFromExtras(extras: ExtrasLike): RepeatComponent[] {
  const out: RepeatComponent[] = [];
  for (const entry of extras) {
    if (entry.kind !== 'v3-ending') {
      continue;
    }
    const detail = entry.detail;
    if (detail === undefined || typeof detail.measure !== 'number') {
      continue;
    }
    out.push({
      measure: detail.measure,
      position: typeof detail.position === 'number' ? detail.position : 0,
    });
  }
  return out;
}

/**
 * The conservative rule (see module doc): first component = region
 * start; first same-measure pair strictly after it = region end.
 * Returns null when the rule does not fire (the import then behaves
 * exactly as before — components stay extras-only).
 */
export function deriveRepeatMarkers(
  components: readonly RepeatComponent[],
): readonly RepeatMarker[] | null {
  if (components.length < 2) {
    return null;
  }
  const sorted = [...components].sort(
    (a, b) => a.measure - b.measure || a.position - b.position,
  );
  const start = sorted[0]!.measure;
  const counts = new Map<number, number>();
  for (const component of sorted) {
    counts.set(component.measure, (counts.get(component.measure) ?? 0) + 1);
  }
  let end: number | null = null;
  for (const component of sorted) {
    if (component.measure > start && (counts.get(component.measure) ?? 0) >= 2) {
      end = component.measure;
      break;
    }
  }
  if (end === null) {
    return null;
  }
  return [
    { measureIndex: start, kind: 'start' },
    { measureIndex: end, kind: 'end' },
  ];
}