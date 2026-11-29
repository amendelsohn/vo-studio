import { elementDef } from '../../plugin/registry';
import type { AnyElement, DocElement } from '../types';

/**
 * How an element's slot is filled from the args in scope (inside an instance). The renderer draws with it, and the
 * editor reads it to see what the renderer draws, so the two never fill a slot differently.
 */

/** `{ $param: "A" }` in a nested instance's args reads the enclosing instance's arg. */
export const resolveArg = (v: unknown, args: Record<string, unknown>): unknown =>
  v && typeof v === 'object' && '$param' in (v as object) ? args[(v as { $param: string }).$param] : v;

/** The field a slot fills, for the core's elements: a text's text, a counter's value... */
const CORE_SLOT: Record<string, { field: string; kind: string }> = {
  text: { field: 'text', kind: 'text' },
  pill: { field: 'text', kind: 'text' },
  counter: { field: 'value', kind: 'number' },
  image: { field: 'src', kind: 'text' },
  video: { field: 'src', kind: 'text' },
};

/** The field of an element of `type` its slot fills and the kind of parameter that is, or undefined for one that takes none. */
export const slotOf = (type: string): { field: string; kind: string; coerce?(v: unknown): unknown } | undefined => CORE_SLOT[type] ?? elementDef(type)?.slot;

/** The field a slot fills, by element type. */
export const slotField = (type: string): string | undefined => slotOf(type)?.field;

/** No slot set Empty: the scene's own scope, and a library doc open on its own. */
export const NONE_EMPTIED: ReadonlySet<string> = new Set();

/**
 * The fills inside an instance, as it draws its doc: the doc's defaults, then what the use fills (`own`), a fill it
 * passes through ({ $param }) read in `outer`, the fills around it. With them, the slots this use set Empty on
 * purpose: its own '' (the inspector's Empty), or one passed through from a slot set Empty around it. A default of ''
 * isn't, nor is a slot left unfilled.
 */
export const instanceFills = (
  params: readonly { name: string; default?: unknown }[],
  own: Record<string, unknown> | undefined,
  outer: Record<string, unknown>,
  outerEmptied: ReadonlySet<string> = NONE_EMPTIED,
): { args: Record<string, unknown>; emptied: ReadonlySet<string> } => {
  const args: Record<string, unknown> = {};
  for (const p of params) if (p.default !== undefined) args[p.name] = p.default;
  let emptied: Set<string> | undefined;
  for (const [k, v] of Object.entries(own ?? {})) {
    const r = resolveArg(v, outer);
    if (r === undefined) continue;
    args[k] = r;
    if (r === '' && (v === '' || outerEmptied.has((v as { $param: string }).$param))) (emptied ??= new Set()).add(k);
  }
  return { args, emptied: emptied ?? NONE_EMPTIED };
};

/**
 * The element with its slot filled from the args in scope. A pill whose words come from a slot set Empty on purpose
 * (`emptied`, as instanceFills finds them) draws nothing in that use: it is hidden, as a part the use hides is.
 */
export const withSlot = <E extends DocElement | AnyElement>(el: E, args: Record<string, unknown>, emptied: ReadonlySet<string> = NONE_EMPTIED): E => {
  const def = elementDef(el.type);
  // Slots beyond the element's own (a plugin's row of cards, each with a slot, say) are its definition's to fill.
  const filled = def?.fill ? (def.fill(el as AnyElement, args, emptied) as E) : el;
  if (!filled.slot || args[filled.slot] === undefined) return filled;
  const v = args[filled.slot];
  switch (filled.type) {
    case 'text':
      return { ...filled, text: String(v) };
    case 'pill':
      return { ...filled, text: String(v), ...(emptied.has(filled.slot) ? { hidden: true } : {}) };
    case 'counter':
      return { ...filled, value: Number(v) };
    case 'image':
    case 'video':
      return { ...filled, src: String(v) };
    default: {
      const slot = def?.slot;
      if (!slot) return filled;
      const value = slot.coerce ? slot.coerce(v) : slot.kind === 'number' ? Number(v) : slot.kind === 'text' ? String(v) : v;
      return { ...filled, [slot.field]: value };
    }
  }
};
