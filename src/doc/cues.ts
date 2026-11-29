import { mapRevealCues } from './reveal';
import { elementDef } from '../plugin/registry';
import { findLibraryDoc, withOverride, type AnyElement, type CueRef, type DocElement, type Library, type LibraryDoc } from './types';

/** The fields of an element's content that name cues, each optional: a move's props set only some of them. */
interface Content {
  rows?: { cue?: CueRef }[];
  cueMap?: Record<string, CueRef>;
  clockFrom?: { cue: CueRef };
  text?: string;
  args?: Record<string, unknown>;
  overrides?: Record<string, Partial<DocElement> | undefined>;
}

/**
 * A library doc by its id: it tells a doc's own cues from the host's. Every walker takes one, so none can leave it out;
 * `noLibrary` only where no library is to hand, and then a mark naming a cue the doc has and the use doesn't map counts
 * as the host's.
 */
export type DocOf = (ref: string) => LibraryDoc | undefined;

/** The DocOf with no library: every doc unknown. */
export const noLibrary: DocOf = () => undefined;

/** The DocOf for a library. */
export const docsIn = (lib: Library): DocOf => (ref) => findLibraryDoc(lib, ref);

const put = <T extends object, K extends keyof T>(o: T, k: K, v: T[K]) => {
  if (o[k] !== v) o[k] = v;
};

/** A doc a slot's words are drawn inside, and the cues it clocks itself: its own, and those its use maps. */
export type ClockLink = { ref: string; own: Set<string> };

/** What a use draws its doc's parts with: its cue map, and its overrides of them. */
type Drawn = { cueMap?: Record<string, CueRef>; overrides?: Record<string, Partial<DocElement> | undefined> };

/** Whether an instance's arg passes on its host's slot `slot` (`{ $param: slot }`, as resolveArg reads it). */
const passes = (v: unknown, slot: string) => !!v && typeof v === 'object' && (v as { $param?: unknown }).$param === slot;

/**
 * Where use `u` of doc `ref` draws the words it fills slot `slot` with, as the renderer does: in a part of the doc that
 * shows the slot, or in an instance inside the doc it passes the slot on to (`{ $param }`), and on, as deep as the
 * renderer draws. Each place as the docs whose clocks its words go through, innermost first: a mark there names the
 * first one's cue that has it (instanceCue), and the host's where none does. A doc inside that never shows the slot it
 * is passed is no place: nothing draws the words there. At the top, the doc's own clock alone where nothing shows it.
 */
export const slotClocks = (ref: string | undefined, u: Drawn, slot: string, docOf: DocOf, depth = 0): ClockLink[][] => {
  const doc = ref === undefined ? undefined : docOf(ref);
  const here: ClockLink = { ref: ref ?? '', own: new Set([...(doc?.cues ?? []), ...Object.keys(u.cueMap ?? {})]) };
  const out: ClockLink[][] = [];
  if (doc && depth < 8)
    for (const raw of doc.elements) {
      const c = withOverride(raw, u.overrides?.[raw.id]);
      if (c.type !== 'instance') {
        if (c.slot === slot) out.push([here]);
        continue;
      }
      for (const [p, v] of Object.entries(c.args ?? {})) if (passes(v, slot)) for (const at of slotClocks(c.ref, c, p, docOf, depth + 1)) out.push([...at, here]);
    }
  return out.length || depth > 0 ? out : [[here]];
};

/**
 * The reveal marks in a use's words: what it fills its slots with, the words its overrides give its parts, and on into
 * the instances inside it an override fills (a use of their own, clocked inside this one, so what this one keeps for
 * its doc is kept there too). As deep as the renderer draws. `map`: the use's cue map, whose names are its doc's. A mark
 * in a fill is the host's where some place that draws the slot (slotClocks) has no doc on the way keeping its cue.
 */
const visitFills = (u: Content, ref: string | undefined, map: Record<string, CueRef> | undefined, fn: (c: CueRef) => CueRef, docOf: DocOf, outer = new Set<string>(), depth = 0, overrides = u.overrides) => {
  const doc = ref === undefined ? undefined : docOf(ref);
  const skip = new Set([...outer, ...Object.keys(map ?? {}), ...(doc?.cues ?? [])]);
  const marks = (s: string, host: (c: string) => boolean) => (s.includes('{@') ? mapRevealCues(s, (c) => (host(c) ? fn(c) : c)) : s);
  if (u.args)
    for (const k of Object.keys(u.args)) {
      const v = u.args[k];
      if (typeof v !== 'string' || !v.includes('{@')) continue;
      const at = slotClocks(ref, { cueMap: map, overrides }, k, docOf);
      put(u.args, k, marks(v, (c) => !outer.has(c) && at.some((links) => !links.some((l) => l.own.has(c)))));
    }
  if (depth >= 8) return;
  for (const [id, ov] of Object.entries(u.overrides ?? {})) {
    if (!ov) continue;
    const o = ov as Content & { ref?: string };
    if (typeof o.text === 'string') put(o, 'text', marks(o.text, (c) => !skip.has(c)));
    // A part that is an instance: its cue map and where its clock starts name cues on this doc's clock (instanceCue),
    // the host's where this doc keeps none of that name.
    const host = (c: CueRef) => (c === null || skip.has(c) ? c : fn(c));
    if (o.cueMap) for (const k of Object.keys(o.cueMap)) put(o.cueMap, k, o.cueMap[k] === null ? null : (host(o.cueMap[k]) ?? null));
    if (o.clockFrom) put(o.clockFrom, 'cue', host(o.clockFrom.cue) ?? null);
    if (!o.args && !o.overrides) continue;
    const inner = doc?.elements.find((x) => x.id === id);
    const nested = inner?.type === 'instance' ? inner : undefined;
    visitFills(o, o.ref ?? nested?.ref, 'cueMap' in o ? o.cueMap : nested?.cueMap, fn, docOf, skip, depth + 1, 'overrides' in o ? o.overrides : nested?.overrides);
  }
};

/**
 * Every cue an element's own content refers to (a table's rows, an instance's map and where its clock starts, a text's
 * or a pill's reveal marks, those in an instance's words: visitFills, and whatever a plugin's element names:
 * `ElementDef.cues`), on the element and in each move that sets that content, not its entrance, exit, moves or pulses.
 * `fn` gives the cue to put there. A field is written only when that changes it, so a reader that hands back what it's
 * given touches nothing (a frozen doc included). Absent stays absent.
 *
 * A mark in an instance's words is clocked as its doc's parts are (instanceCue): a cue the doc keeps for itself first,
 * then the host's. Only the host's are this element's. One its cue map maps is the doc's; so is one the doc has, which
 * only `docOf` can tell.
 */
export const visitContentCues = (e: DocElement | AnyElement, fn: (c: CueRef) => CueRef, docOf: DocOf) => {
  const own = elementDef(e.type)?.cues;
  const m = (c: CueRef | undefined) => (c === undefined ? undefined : fn(c));
  const visit = (o: Content) => {
    if (own) return own(o as Record<string, unknown>, m);
    const el = e as DocElement;
    if (el.type === 'table') o.rows?.forEach((r) => put(r, 'cue', m(r.cue)));
    // A nested instance's null means its own entrance, wherever that lands: it stays null.
    if (el.type === 'instance' && o.cueMap) for (const k of Object.keys(o.cueMap)) put(o.cueMap, k, o.cueMap[k] === null ? null : (m(o.cueMap[k]) ?? null));
    if (el.type === 'instance' && o.clockFrom) put(o.clockFrom, 'cue', m(o.clockFrom.cue) ?? null);
    if (el.type === 'instance') visitFills(o, el.ref, { ...el.cueMap, ...o.cueMap }, fn, docOf, undefined, 0, o.overrides ?? el.overrides);
    if ((el.type === 'text' || el.type === 'pill') && typeof o.text === 'string' && o.text.includes('{@')) put(o, 'text', mapRevealCues(o.text, (c) => fn(c)));
  };
  visit(e as Content);
  for (const s of e.steps ?? []) if (s.props) visit(s.props as Content);
};

/** Every cue an element's own content names (see visitContentCues), in no particular order. */
export const contentCues = (e: DocElement | AnyElement, docOf: DocOf): string[] => {
  const out: string[] = [];
  visitContentCues(e, (c) => (c !== null && out.push(c), c), docOf);
  return out;
};

/** The host's cues the reveal marks in an instance's words name (visitFills), in its base and its moves. */
export const fillCues = (given: DocElement | AnyElement, docOf: DocOf): string[] => {
  const out: string[] = [];
  const e = given as DocElement;
  if (e.type !== 'instance') return out;
  const fn = (c: CueRef) => (c !== null && out.push(c), c);
  for (const o of [e, ...(e.steps ?? []).map((s) => s.props ?? {})] as Content[]) visitFills(o, e.ref, { ...e.cueMap, ...o.cueMap }, fn, docOf, undefined, 0, o.overrides ?? e.overrides);
  return out;
};
