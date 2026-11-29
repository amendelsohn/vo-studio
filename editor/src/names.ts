import { assetKind, elementDef } from '../../src/plugin/registry';
import { findLibraryDoc, type AnyElement, type DocElement, type Library } from '../../src/doc/types';
import { plainText } from '../../src/doc/render/tones';
import type { SlotScope } from './doc-ops';

/** What the editor calls elements and assets in lists and flashes. */

/** What an asset of `kind` is called: its library's name for the key, a special value's label, else the key as written. */
export const assetLabel = (kind: string, key: string): string => {
  const k = assetKind(kind);
  const special = k?.specials?.find((x) => x.value === key);
  return special ? special.label : k?.has(key) ? k.name(key) : key;
};

/** What a slot or a pick target shows, said in a flash: empty, a special value in lower case, or the asset's name. */
export const assetShows = (kind: string | undefined, key: unknown): string => {
  if (typeof key !== 'string' || !key) return 'empty';
  const special = kind ? assetKind(kind)?.specials?.find((x) => x.value === key) : undefined;
  return special ? special.label.toLowerCase() : kind ? assetLabel(kind, key) : key;
};

/**
 * What a layer is called: its name, else what it shows (the text, the file, what a plugin's element says of itself). `scope` is what it has to
 * hand where it is drawn (scopeAt), for what a slot puts there; a scene's own elements need none.
 */
export const layerName = (e: DocElement, lib: Library, scope?: SlotScope): string => {
  if (e.name) return e.name;
  const def = elementDef(e.type);
  if (def) return def.name?.(e as AnyElement, { args: scope?.args ?? {}, layer: scope?.layer ?? [] }) ?? def.label.toLowerCase();
  switch (e.type) {
    case 'text':
    case 'pill': {
      // The words it shows, and an ellipsis where they're cut; the row's tooltip has them all.
      const words = plainText(e.text);
      return `“${words.length > 32 ? `${words.slice(0, 31).trimEnd()}…` : words}”`;
    }
    case 'instance':
      return findLibraryDoc(lib, e.ref)?.name ?? `missing ${e.ref}`;
    case 'shape':
      return e.label ? `${e.label.toLowerCase()} region` : { rect: 'box', ellipse: 'ring', line: 'line', arrow: 'arrow' }[e.shape];
    case 'icon':
      return `${e.icon} icon`;
    case 'table':
      return `table, ${e.rows.length} rows`;
    case 'counter':
      return e.label ? `counter “${e.label}”` : 'counter';
    case 'image':
    case 'video':
    case 'audio': {
      // Named for its file: `team-logo` for images/team-logo.png.
      const file = e.src.split('/').pop()?.replace(/\.[^.]*$/, '');
      const what = e.type === 'audio' ? 'sound' : e.type;
      return file ? `${what} ${file}` : what;
    }
    default:
      return (e as { type: string }).type;
  }
};

/**
 * Every layer's name as the Layers list shows it. Two layers with the same name get a number, bottom of the stack
 * first, so they can be told apart. A default name is numbered among every layer it would name, named or not, so
 * naming one doesn't renumber the rest; a given name among the layers given it. `args` are the slot fills at the top
 * (a library doc's defaults, as it is drawn open on its own).
 */
export const layerNames = (elements: DocElement[], lib: Library, args: Record<string, unknown> = {}): Map<string, string> => {
  const numbered = (key: (e: DocElement) => string | undefined) => {
    const count = new Map<string, number>();
    const seen = new Map<string, number>();
    const out = new Map<string, string>();
    for (const e of elements) {
      const n = key(e);
      if (n !== undefined) count.set(n, (count.get(n) ?? 0) + 1);
    }
    for (const e of elements) {
      const n = key(e);
      if (n === undefined) continue;
      const k = (seen.get(n) ?? 0) + 1;
      seen.set(n, k);
      out.set(e.id, (count.get(n) ?? 0) > 1 ? `${n} · ${k}` : n);
    }
    return out;
  };
  const byDefault = numbered((e) => layerName({ ...e, name: undefined } as DocElement, lib, { args, layer: elements }));
  const byName = numbered((e) => e.name);
  return new Map(elements.map((e) => [e.id, byName.get(e.id) ?? (byDefault.get(e.id) as string)]));
};

/**
 * What the tag over a selected element on the stage calls it: what Layers does (`names`, from layerNames), an arrow
 * an arrow and not a shape. A part of an instance, which Layers doesn't list, as Layers would name it, with what the
 * instance fills it with (`scope`, from scopeAt).
 */
export const tagName = (path: string, el: DocElement, names: Map<string, string>, lib: Library, scope?: SlotScope): string =>
  names.get(path) ?? layerName(el, lib, scope);
