import { elementDef } from '../../src/plugin/registry';
import { slotField } from '../../src/doc/render/slots';
import { findLibraryDoc, withOverride, type DocElement, type Library } from '../../src/doc/types';
import { plainText } from '../../src/doc/render/tones';
import { contentCues, docsIn } from '../../src/doc/cues';
import { layerNames } from './names';

/** What the Layers filter matches, for a review note that renames a word everywhere it shows. */

/** The fields of an element's content that put words on screen, each optional: a move's props set only some of them. */
interface Words {
  text?: unknown;
  label?: unknown;
  header?: unknown;
  rows?: unknown;
}

const str = (v: unknown): string[] => (typeof v === 'string' && v ? [v] : []);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const marked = (v: unknown): string[] => str(v).map((t) => plainText(t));

/** One state's words: the element's own fields, or a move's props over them. A plugin's element says its own (`ElementDef.words`). */
const wordsOf = (type: string, o: Words): string[] => {
  const own = elementDef(type)?.words;
  if (own) return own(o as Record<string, unknown>);
  switch (type) {
    case 'text':
      return marked(o.text);
    case 'pill':
      return [...marked(o.text), ...str(o.label)];
    case 'counter':
    case 'shape':
      return str(o.label);
    case 'table':
      return [...(Array.isArray(o.header) ? o.header.flatMap(marked) : []), ...list(o.rows).flatMap((r) => (Array.isArray(r.cells) ? r.cells.flatMap(marked) : []))];
    default:
      // An image, an icon: no words of their own.
      return [];
  }
};

/**
 * The words an element shows on screen, as they read (markup out): a text's words, a pill's text and label, a table's
 * header and cells, and what any of its moves switches them to. An instance shows its
 * doc's elements with this scene's overrides and slot fills (and the doc's defaults where it has none).
 */
export const shownWords = (e: DocElement, lib: Library, args: Record<string, unknown> = {}, depth = 0): string[] => {
  // A slot filled from the instance in scope shows the fill.
  const field = slotField(e.type);
  const filled = e.slot !== undefined && args[e.slot] !== undefined && field && typeof args[e.slot] !== 'object' ? ({ ...e, [field]: String(args[e.slot]) } as DocElement) : e;
  const states = [filled, ...(e.steps ?? []).filter((st) => st.props).map((st) => ({ ...filled, ...st.props }) as DocElement)];
  const out = states.flatMap((st) => {
    if (st.type !== 'instance') return wordsOf(st.type, st as Words);
    const doc = findLibraryDoc(lib, st.ref);
    if (!doc || depth > 8) return [];
    const inner: Record<string, unknown> = {};
    for (const p of doc.params) if (p.default !== undefined) inner[p.name] = p.default;
    // `{ $param: "A" }` in a nested instance's args reads the enclosing instance's arg.
    for (const [k, v] of Object.entries(st.args ?? {})) {
      const r = v && typeof v === 'object' && '$param' in v ? args[(v as { $param: string }).$param] : v;
      if (r !== undefined) inner[k] = r;
    }
    return doc.elements.flatMap((c) => shownWords(withOverride(c, st.overrides?.[c.id]), lib, inner, depth + 1));
  });
  return [...new Set(out)];
};

/** The cues an element acts on, as the filter spells them: enters, moves, pulses, leaves, or shows a part on. */
const cuesIn = (e: DocElement, lib: Library): string[] =>
  [e.enter?.cue, e.exit?.cue, ...(e.steps ?? []).map((x) => x.cue), ...(e.pulses ?? []).map((x) => x.cue), ...contentCues(e, docsIn(lib))].filter((c): c is string => !!c).map((c) => `@${c}`);

/**
 * Whether the filter `q` (trimmed, lower case) matches a layer: its name as the list shows it, its type, a cue it acts
 * on, or a word it shows. Runs of spaces and line breaks read as one space, so a phrase matches across a wrap.
 */
export const layerMatches = (e: DocElement, name: string, q: string, lib: Library): boolean =>
  !q || [name, e.type, ...cuesIn(e, lib), ...shownWords(e, lib)].join(' ').replace(/\s+/g, ' ').toLowerCase().includes(q.replace(/\s+/g, ' '));

export interface SceneMatches {
  id: string;
  title: string;
  /** Top of the stack first, as the Layers list runs. */
  hits: { id: string; name: string; words: string[] }[];
}

/**
 * The layers `q` matches in each of these scenes, the ones with none left out, each named as that scene's own list
 * names it. A match inside an instance is the instance.
 */
export const sceneMatches = (scenes: { id: string; title: string; elements: DocElement[] }[], q: string, lib: Library): SceneMatches[] =>
  !q
    ? []
    : scenes
        .map((sc) => ({ sc, names: layerNames(sc.elements, lib) }))
        .map(({ sc, names }) => ({
          id: sc.id,
          title: sc.title,
          hits: [...sc.elements]
            .reverse()
            .map((e) => ({ e, name: names.get(e.id) as string }))
            .filter(({ e, name }) => layerMatches(e, name, q, lib))
            .map(({ e, name }) => ({ id: e.id, name, words: shownWords(e, lib) })),
        }))
        .filter((sc) => sc.hits.length);
