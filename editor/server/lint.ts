import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { AnyElement, CueRef, DocElement, InstanceEl, LibraryDoc, LessonDoc, SceneDoc, SceneTemplateDoc } from '../../src/doc/types';
import { DEFAULT_ENTER, DEFAULT_STEP, applyProps, isCount, type CueClock } from '../../src/doc/render/state';
import { slotOf, withSlot } from '../../src/doc/render/slots';
import { plainText } from '../../src/doc/render/tones';
import { contentCues } from '../../src/doc/cues';
import { NEVER, isCoreElement, withOverride } from '../../src/doc/types';
import { assetKind, backgroundDef, checkDefs, clipDef, elementDef, registeredFonts, symbolDef } from '../../src/plugin/registry';
import { clipId, flowOf } from '../../src/doc/flow';
import { migrateLibraryDoc } from '../../src/doc/migrate';
import type { CheckCtx, CheckDef } from '../../src/plugin/types';
import { loadLibDocs, readSidecar } from './lessons';
import { CONTENT, LESSONS_DIR, PUBLIC, listJson, readJson } from './paths';
import { assetLabel, layerName } from '../src/names';
import { drawnSlots, slotsIn } from '../src/doc-ops';
import { sceneComp, videoComp } from '../../src/doc/comp-id';
import { startsAt } from '../shared/sync';

/* What `vo-studio check` and the editor's render buttons check before a render. */


/** The cues an element waits on; a reveal mark in an instance's words naming a cue its doc has is the doc's. */
const cuesOf = (e: DocElement, docs: Record<string, LibraryDoc>): (string | null | undefined)[] => [
  e.enter?.cue,
  e.exit?.cue,
  ...(e.steps ?? []).map((s) => s.cue),
  ...(e.pulses ?? []).map((p) => p.cue),
  ...contentCues(e, (ref) => docs[ref]),
];

/** A slot's fill inside an instance, and how a problem with it is reported: who filled it. */
type Fill = { v: unknown; by: string };

/** A text's words as the Layers panel calls an unnamed text or pill, cut short; none for one that is only icons. */
const words = (text: string) => {
  const w = plainText(text).replace(/\s+/g, ' ').trim();
  return w ? `“${w.length > 32 ? `${w.slice(0, 31).trimEnd()}…` : w}”` : undefined;
};

/**
 * What a message calls an element, as the Layers panel does: its name, an unnamed instance by its doc's, a text or
 * pill by its words, a shape as a box or ring, a plugin's element as its definition names it (`args`: the slot fills
 * where it is drawn), and so on; else its id.
 */
const nameOf = (e: DocElement, docs: Record<string, LibraryDoc> = {}, args: Record<string, unknown> = {}): string => {
  if (e.name) return e.name;
  if (e.type === 'instance') return docs[e.ref]?.name ?? e.id;
  if (e.type === 'text' || e.type === 'pill') return words(e.text) ?? e.id;
  const named = layerName(e, { components: {}, layouts: {}, templates: {} }, { args, layer: [] });
  return named === e.type ? e.id : named;
};

/** Whether nothing draws an element: its type is neither the core's nor one a plugin of this project registered. */
const undrawn = (e: { type: string }): boolean => !isCoreElement(e) && !elementDef(e.type);

/**
 * Whether `v` names an asset of `kind` the project doesn't have: a key that is none of the kind's special values. A
 * kind no plugin registered has nothing to miss: the elements that would show it are said instead (`undrawn`).
 */
const missingAsset = (kind: string, v: unknown): v is string => {
  const k = assetKind(kind);
  return !!k && typeof v === 'string' && !!v && !k.specials?.some((x) => x.value === v) && !k.has(v);
};

/** How a missing asset is said, after what shows it: `card "x", which the project doesn't have`. */
const lacks = (kind: string, key: string) => `${(assetKind(kind)?.label ?? kind).toLowerCase()} "${key}", which the project doesn't have`;

/** What a plugin's check is given to look things up with: the files under `public/`, and the library as read. */
const checkCtx = (docs: Record<string, LibraryDoc>): CheckCtx => ({ hasFile: (rel) => existsSync(join(PUBLIC, rel)), docOf: (ref) => docs[ref] });

type Found = { level: 'error' | 'warn'; message: string };

/**
 * The files of the registered symbols a core element draws (`SymbolDef.files`): the one named in its `symbol` field,
 * and each `{name}` in its words. A plugin's element says its own files (`ElementDef.files`).
 */
const symbolFiles = (e: AnyElement): string[] => {
  if (!isCoreElement(e)) return [];
  const o = e as unknown as { symbol?: unknown; text?: unknown; label?: unknown; header?: unknown; rows?: { cells?: unknown[] }[] };
  const texts = [o.text, o.label, ...(Array.isArray(o.header) ? o.header : []), ...(Array.isArray(o.rows) ? o.rows.flatMap((r) => r.cells ?? []) : [])].filter((t): t is string => typeof t === 'string');
  const names = new Set<string>(typeof o.symbol === 'string' && o.symbol ? [o.symbol] : []);
  for (const t of texts) for (const m of t.matchAll(/\{([A-Za-z][\w.-]*)\}/g)) names.add(m[1]);
  return [...names].flatMap((n) => [...(symbolDef(n)?.files ?? [])]);
};

/**
 * What one hook of every plugin's check finds (`run` calls it). A check that throws is an error of its own, so one
 * broken check doesn't take the rest of the render check with it.
 */
const found = (run: (c: CheckDef) => Found[] | undefined): Found[] =>
  checkDefs().flatMap((c) => {
    try {
      return run(c) ?? [];
    } catch (e) {
      return [{ level: 'error' as const, message: `the check "${c.id}" failed: ${(e as Error).message}` }];
    }
  });

/**
 * A text's minH that isn't a height (a number, 0 or more): one a sidecar edited by hand got wrong. The editor ignores
 * it and the renderer never reads it, so it is a warning, not an error.
 */
const badMinH = (e: DocElement, where: string, docs: Record<string, LibraryDoc>): string[] => {
  if (e.type !== 'text' || !('minH' in e)) return [];
  const m: unknown = e.minH;
  if (typeof m === 'number' && Number.isFinite(m) && m >= 0) return [];
  return [`${where}: ${nameOf(e, docs)} (text) has minH ${JSON.stringify(m)}, which isn't a height: the editor ignores it. Remove it, or make it a number of 0 or more`];
};

/** An asset an element shows, its kind, and the slot fill it came from, if one did. */
type Shown = { kind: string; value: string | null | undefined; fill?: Fill };

/**
 * Every asset an element shows, as the renderer draws it (Elements.tsx): in each place its definition takes one
 * (`picks.targets`), as placed and as each move's `props` leave it (a move can swap the asset; `applyProps` lays them
 * over the way its definition says), with its slots then filled from `args`. A slot filled with `undefined` keeps the
 * element's own asset; `null` empties it. Each asset once, however many places or moves show it.
 */
const assetsOf = (e: DocElement, args: Record<string, Fill> = {}): Shown[] => {
  const picks = elementDef(e.type)?.picks;
  if (!picks) return [];
  const el: AnyElement = e;
  const out: Shown[] = [];
  for (const as of [el, ...(el.steps ?? []).flatMap((s) => (s.props ? [applyProps(el, s.props)] : []))])
    for (const t of picks.targets(as, as)) {
      const fill = t.slot ? args[t.slot] : undefined;
      const value = fill ? (fill.v as string | null) : t.value;
      if (!out.some((s) => s.value === value && s.fill === fill)) out.push({ kind: picks.kind, value, fill });
    }
  return out;
};

/**
 * What an instance's slots hold, as the renderer fills them: each param's
 * default, then each arg that resolves to something other than `undefined`
 * (`{ $param }` reads the enclosing instance's).
 */
const argsOf = (e: InstanceEl, doc: LibraryDoc, outer: Record<string, Fill>, by: string): Record<string, Fill> => {
  const args: Record<string, Fill> = {};
  for (const p of doc.params) if (p.default !== undefined) args[p.name] = { v: p.default, by: `${by} fills slot "${p.name}" with` };
  for (const [k, v] of Object.entries(e.args ?? {})) {
    const f = v && typeof v === 'object' && '$param' in v ? outer[(v as { $param: string }).$param] : { v, by: `${by} fills slot "${k}" with` };
    if (f && f.v !== undefined) args[k] = f;
  }
  return args;
};

/**
 * What an instance fills or maps under a name its doc doesn't have (a slot or internal cue renamed or removed since,
 * in a video that wasn't open): it does nothing, and the instance's inspector has a remove for it. Its own `args`
 * and `cueMap`, and those an override gives an instance inside it, as deep as overrides go.
 */
type Keyed = { args?: Record<string, unknown>; cueMap?: Record<string, unknown>; overrides?: Record<string, unknown> };
const deadKeys = (e: DocElement, where: string, docs: Record<string, LibraryDoc>): string[] => {
  const out: string[] = [];
  const visit = (u: Keyed, ref: string, who: string, depth: number) => {
    const doc = docs[ref];
    if (!doc || depth > 8) return;
    const reached = new Set(slotsIn(doc.elements).map((x) => x.name));
    const slots = new Set([...doc.params.map((p) => p.name), ...reached]);
    for (const k of Object.keys(u.args ?? {})) {
      if (!slots.has(k)) out.push(`${where}: ${who} fills slot "${k}", which ${doc.name} doesn't have, so the fill does nothing: remove it in the instance's inspector`);
      // A slot it has that no element shows or passes on: one it passed through to a slot deleted since.
      else if (!reached.has(k)) out.push(`${where}: ${who} fills slot "${k}", which reaches nothing in ${doc.name}: the fill does nothing`);
    }
    for (const k of Object.keys(u.cueMap ?? {})) if (!doc.cues.includes(k)) out.push(`${where}: ${who} maps cue @${k}, which ${doc.name} doesn't have, so the mapping does nothing: remove it in the instance's inspector`);
    for (const [id, ov] of Object.entries(u.overrides ?? {})) {
      const c = doc.elements.find((x) => x.id === id);
      if (c?.type === 'instance' && ov) visit(ov as Keyed, c.ref, `${who} > ${c.name ?? docs[c.ref]?.name ?? c.id}`, depth + 1);
    }
  };
  if (e.type === 'instance') visit(e, e.ref, nameOf(e, docs), 0);
  return out;
};

/** A doc's children as an instance of it places them: each with that instance's overrides on top. */
const childrenOf = (e: InstanceEl, doc: LibraryDoc): DocElement[] =>
  e.overrides ? doc.elements.map((c) => withOverride(c, e.overrides?.[c.id])) : doc.elements;

/**
 * What is still playing when the scene ends, cut off at the seam: an entrance, exit or move, or what a plugin's
 * element animates itself (a chart still drawing). A shelf cue never plays, and is reported as waiting instead.
 */
const overrun = (e: DocElement, sc: SceneDoc, where: string, docs: Record<string, LibraryDoc>): string[] => {
  const late: string[] = [];
  const check = (what: string, cue: CueRef | undefined, delay: number | undefined, dur: number) => {
    const f = cue === null || cue === undefined ? 0 : sc.timing.frames[cue];
    if (f === undefined) return;
    const over = Math.round(f + (delay ?? 0) + dur - sc.timing.end);
    if (over > 0) late.push(`${what}${cue ? ` at @${cue}` : ''} by ${over} frames`);
  };
  // An instant entrance or exit (preset none) and a snap move are done on their first frame.
  if (e.enter) check('entrance', e.enter.cue, e.enter.delay, e.enter.preset === 'none' ? 0 : (e.enter.dur ?? DEFAULT_ENTER));
  if (e.exit) check('exit', e.exit.cue, e.exit.delay, e.exit.preset === 'none' ? 0 : (e.exit.dur ?? DEFAULT_ENTER));
  // A count (a counter's value, or a prop its element's definition counts) ticks a unit every 3 frames whatever the
  // move's length, from what it read before, unless the move is a snap (or has no time), which sets it at once.
  const frameOf = (c: CueRef) => (c === null ? 0 : (sc.timing.frames[c] ?? Infinity));
  const now: Record<string, unknown> = { ...(e as unknown as Record<string, unknown>) };
  for (const s of [...(e.steps ?? [])].sort((a, b) => frameOf(a.cue) + (a.delay ?? 0) - (frameOf(b.cue) + (b.delay ?? 0)))) {
    let ticks = 0;
    for (const [k, v] of Object.entries(s.props ?? {})) {
      if (isCount(e.type, k) && typeof v === 'number' && typeof now[k] === 'number') ticks = Math.max(ticks, Math.abs(v - (now[k] as number)) * 3);
      now[k] = v;
    }
    check('move', s.cue, s.delay, s.ease === 'snap' || (s.dur ?? DEFAULT_STEP) <= 0 ? 0 : Math.max(s.dur ?? DEFAULT_STEP, ticks));
  }
  // What a plugin's element animates itself (`ElementDef.spans`: a chart drawing, a row landing), on the scene's clock.
  // A stretch that starts on a shelf cue (NEVER, give or take its delay) never plays. Said once, by the longest overrun.
  const clock: CueClock = (c) => (c === null ? 0 : (sc.timing.frames[c] ?? NEVER));
  const spans = elementDef(e.type)?.spans?.(e as AnyElement, clock) ?? [];
  const over = Math.round(Math.max(0, ...spans.filter(([start]) => start < NEVER / 2).map(([start, length]) => start + length - sc.timing.end)));
  if (over > 0) late.push(`its own animation by ${over} frames`);
  return late.length ? [`${where}: ${nameOf(e, docs)} (${e.type}) is still playing when the scene ends: ${late.join(', ')}`] : [];
};

/**
 * An asset slot nothing filled shows its doc's default, the asset the doc was built with, which no one picked for this
 * scene: an instance's own slot the video left alone, and on into the instances inside it (one a doc holds and never
 * fills, nor this use's override), each said by its path. Said as the slot that can be picked: a slot passed through
 * from one around it that nothing fills either is that one's, as far up as the chain goes; one with none around it is
 * the inner instance's, picked by selecting it, or in the doc that holds it when that is too deep to select in a scene.
 * Only where an element draws it (drawnSlots), and not a default that is one of the kind's special values (a card
 * face down, say): that one is meant. Text defaults are often meant to stay, so they aren't said. A slot counts when
 * its parameter's kind is an asset kind a plugin registered, and each kind is said in its own words. `shows`: the scene
 * instance's own slots, with no default, that show a default from inside, so not empty.
 */
const defaultAssets = (top: InstanceEl, docs: Record<string, LibraryDoc>, where: string, name: string): { warnings: string[]; shows: Set<string> } => {
  /** Where a slot is picked: the instance it is said with, by its path. `samples`: what shows there, by asset kind. */
  type Pick = { path: string[]; doc: string; named: boolean; holder: string; samples: Map<string, string[]>; slots: Set<string> };
  type Open = Record<string, { pick: Pick; slot: string }>;
  const picks: Pick[] = [];
  /** The slot around it a fill passes through from, if it is a `{ $param }`. */
  const through = (v: unknown) => (v && typeof v === 'object' && '$param' in v ? (v as { $param: string }).$param : undefined);
  const visit = (e: InstanceEl, outer: Record<string, Fill>, open: Open, path: string[], holder: string, depth: number) => {
    const doc = docs[e.ref];
    // Deeper than this the renderer draws nothing.
    if (!doc || e.hidden || depth > 8) return;
    const kids = childrenOf(e, doc);
    const shown = drawnSlots(kids, (r) => docs[r], depth + 1);
    const here: Pick = { path, doc: doc.name, named: !!e.name, holder, samples: new Map(), slots: new Set() };
    picks.push(here);
    const args = argsOf(e, doc, outer, path.join(' > '));
    // Each slot nothing fills, by where it is picked: the one around it it passes through from, or its own.
    const unfilled: Open = {};
    for (const p of doc.params) {
      if (args[p.name]?.v !== undefined) continue;
      const up = through(e.args?.[p.name]);
      unfilled[p.name] = (up === undefined ? undefined : open[up]) ?? { pick: here, slot: p.name };
    }
    for (const p of doc.params) {
      const kind = assetKind(p.kind);
      if (!kind || typeof p.default !== 'string' || kind.specials?.some((x) => x.value === p.default) || !shown.has(p.name)) continue;
      const own = e.args?.[p.name];
      const up = through(own);
      const v = up === undefined ? own : outer[up]?.v;
      // An asset the project doesn't have is an error, said where the fills are checked.
      if (v !== undefined || !kind.has(p.default)) continue;
      const at = (up === undefined ? undefined : open[up]) ?? { pick: here, slot: p.name };
      at.pick.samples.set(p.kind, [...(at.pick.samples.get(p.kind) ?? []), `"${at.slot}" ${assetLabel(p.kind, p.default)}`]);
      at.pick.slots.add(at.slot);
    }
    for (const c of kids) if (c.type === 'instance') visit(c, args, unfilled, [...path, c.name ?? docs[c.ref]?.name ?? c.id], doc.name, depth + 1);
  };
  visit(top, {}, {}, [name], '', 0);
  const warnings = picks.flatMap((pk) =>
    [...pk.samples].map(([kind, samples]) => {
      const many = samples.length > 1;
      const [it, them] = many ? ['each', 'them'] : ['it', 'it'];
      const what = (many ? assetKind(kind)?.plural : assetKind(kind)?.label)?.toLowerCase() ?? kind;
      // Keep fills a slot with the asset it shows, so the check stops warning and nothing on screen changes.
      const keep = `click Keep ${many ? 'these' : 'this'} ${what} to keep ${them}`;
      const how =
        pk.path.length === 1
          ? `Under Slots in the instance's inspector, pick ${it}, empty ${them}, or ${keep}`
          : pk.path.length === 2
            ? `Double-click into ${pk.path[0]}, select ${pk.path[1]}, and under Slots in its inspector pick ${it}, empty ${them}, or ${keep}`
            : `Too deep to select in a scene: pick ${it} or empty ${them} in ${pk.holder} (Edit master), which changes every scene that uses ${pk.holder}`;
      return `${where}: ${pk.path.join(' > ')} shows ${pk.named ? `${pk.doc}'s` : 'its'} default ${what} in slot${many ? 's' : ''} the video never filled: ${samples.join(', ')}. ${how}`;
    }),
  );
  return { warnings, shows: picks[0]?.slots ?? new Set() };
};

/**
 * The library on its own. Errors: a doc that can't be read, a doc that places
 * itself, directly or through another (it would draw itself until the depth
 * limit), a doc that doesn't exist, an element of a type no plugin in the
 * project draws, and an asset the project doesn't have, set in a doc itself (it
 * draws nothing wherever the doc is used). Warnings: an element of a component
 * wholly outside its frame, where nobody editing it can see it, and a text's
 * minH that isn't a height. With them, what the plugins' own checks find in
 * each element, a doc's drawn as it is open on its own: its defaults in its slots.
 */
export const lintLibrary = (): { errors: string[]; warnings: string[] } => {
  const { docs, broken } = loadLibDocs();
  const errors: string[] = [...broken];
  const warnings: string[] = [];
  const ctx = checkCtx(docs);
  const loops = (ref: string, root: string, seen: Set<string>): boolean => {
    const d = docs[ref];
    if (!d || seen.has(ref)) return false;
    seen.add(ref);
    return d.elements.some((e) => e.type === 'instance' && (e.ref === root || loops(e.ref, root, seen)));
  };
  /** One element of a doc or a template, on its own: `args` are the fills it is drawn with there. */
  const look = (e: DocElement, where: string, args: Record<string, unknown>) => {
    const name = nameOf(e, docs, args);
    warnings.push(...deadKeys(e, where, docs), ...badMinH(e, where, docs));
    if (e.type === 'instance' && !docs[e.ref]) errors.push(`${where}: ${e.name ?? e.id} uses library doc "${e.ref}", which doesn't exist`);
    if (undrawn(e)) errors.push(`${where}: ${e.name ?? e.id} is a "${e.type}", which no plugin in this project draws`);
    for (const s of assetsOf(e)) if (missingAsset(s.kind, s.value)) errors.push(`${where}: ${name} shows ${lacks(s.kind, s.value)}`);
    for (const p of found((c) => c.element?.(withSlot(e, args), { ...ctx, args, path: e.id, name, placed: true }))) (p.level === 'error' ? errors : warnings).push(`${where}: ${p.message}`);
    return name;
  };
  for (const d of Object.values(docs)) {
    const where = `library/${d.id}`;
    for (const p of d.params) if (missingAsset(p.kind, p.default)) errors.push(`${where}: slot "${p.name}" defaults to ${lacks(p.kind, p.default)}`);
    // A slot passed through to one deleted since, say: every use is offered it, and filling it does nothing.
    const reached = new Set(slotsIn(d.elements).map((x) => x.name));
    for (const p of d.params) if (!reached.has(p.name)) warnings.push(`${where}: slot "${p.name}" reaches nothing: no element of ${d.name} shows it or passes it on, so filling it does nothing`);
    const defaults = Object.fromEntries(d.params.flatMap((p) => (p.default !== undefined ? [[p.name, p.default]] : [])));
    for (const e of d.elements) {
      const name = look(e, where, defaults);
      if (d.kind !== 'component') continue;
      // As drawn: its scale grows or shrinks it about its centre, and one of a fixed aspect is as tall as its width makes it.
      const hw = (e.w * (e.scale ?? 1)) / 2;
      const hh = ((elementDef(e.type)?.heightFor?.(e, e.w) ?? e.h) * (e.scale ?? 1)) / 2;
      if (e.x + hw < 0 || e.x - hw > d.size.w || e.y + hh < 0 || e.y - hh > d.size.h)
        warnings.push(`${where}: ${name} (${e.type}) is outside the ${d.size.w}x${d.size.h} frame, so it can't be seen while editing`);
    }
    if (loops(d.id, d.id, new Set())) errors.push(`${where}: "${d.name}" contains itself through its instances`);
    for (const p of found((c) => c.doc?.(d, ctx))) (p.level === 'error' ? errors : warnings).push(`${where}: ${p.message}`);
  }
  // A template drops its elements into a scene as they are, so a missing doc in one becomes a missing doc there.
  for (const f of listJson(join(CONTENT, 'library', 'templates'))) {
    // As the editor reads it: through the migrations, so an older template's element types are today's.
    let t: SceneTemplateDoc;
    try {
      t = migrateLibraryDoc<SceneTemplateDoc>(readJson(f));
    } catch (e) {
      errors.push(`${f.slice(CONTENT.length + 1)}: ${(e as Error).message}`);
      continue;
    }
    for (const e of t.elements ?? []) look(e, `library/${t.id}`, {});
    for (const p of found((c) => c.doc?.(t, ctx))) (p.level === 'error' ? errors : warnings).push(`library/${t.id}: ${p.message}`);
  }
  // The editor shows a doc by the id inside its file, and saves, deletes and hashes it by the file's name.
  const byId = new Map<string, string>();
  for (const k of ['components', 'layouts', 'templates'])
    for (const f of listJson(join(CONTENT, 'library', k))) {
      let id: unknown;
      try {
        id = (readJson(f) as { id?: unknown }).id;
      } catch {
        continue; // said above
      }
      const at = `library/${k}/${basename(f)}`;
      if (typeof id !== 'string') continue;
      if (byId.has(id)) warnings.push(`${at}: ${byId.get(id)} has its id, ${id}, too, so the editor shows only one of them`);
      else byId.set(id, at);
      if (id !== basename(f, '.json')) warnings.push(`${at}: its id is ${id}, not ${basename(f, '.json')}, so the editor can't save or delete it: give the file and the id one name`);
    }
  return { errors, warnings };
};

/**
 * What a render would get silently wrong. Errors: a library doc that doesn't
 * exist, an element of a type no plugin in the project draws, an asset the
 * project doesn't have (all draw nothing), wherever it is shown: in the scene,
 * swapped in by a step, set in a library doc, through an instance's overrides
 * or one of its slots. Warnings: a cue still on the shelf (whatever waits on it
 * never happens), an empty slot, an asset slot the video never filled (it shows
 * the doc's default), a fill or cue mapping under a name the doc no longer has,
 * a text's minH that isn't a height, a clip or a sound with no file. Also
 * errors: a picture, a clip or a sound whose file is missing (the render fails
 * on it), or a file a plugin's element draws, wherever it is shown as an asset
 * is, and scene ids that register one composition id twice (Remotion refuses
 * every render). With them, what the plugins' own checks find, in each element
 * as drawn and in each scene. `scenes`: only these are checked (what one render
 * draws), the ids still video-wide.
 */
export const lint = (lesson: LessonDoc, scenes?: string[]): { errors: string[]; warnings: string[] } => {
  // Read fresh each time: the editor server is long-running and the library changes under it.
  const libDocs = loadLibDocs().docs;
  const ctx = checkCtx(libDocs);
  // A set: a slot's bad asset is reported once, however many elements show it.
  const errors = new Set<string>();
  const warnings: string[] = [];
  const say = (where: string, problems: Found[]) => {
    for (const p of problems) {
      if (p.level === 'error') errors.add(`${where}: ${p.message}`);
      else warnings.push(`${where}: ${p.message}`);
    }
  };
  // A font under public/ that isn't there fails every render, and the editor draws in another face without a word.
  for (const f of registeredFonts()) if (!/^(https?:|data:|blob:|file:|\/)/.test(f.src) && !existsSync(join(PUBLIC, f.src))) errors.add(`fonts: ${f.family} loads public/${f.src}, which is missing`);
  /**
   * Assets, files and library docs in `els`, and on into instances as deep as the renderer draws them, each element
   * shown to the plugins' checks on the way. `path` names the instances on the way, `ids` is the same way by id.
   */
  const walk = (els: DocElement[], args: Record<string, Fill>, where: string, path: string, ids: string, depth: number, inside?: { el: AnyElement; doc: LibraryDoc }) => {
    // The fills as the renderer has them, to fill a slot the way it does.
    const plain = Object.fromEntries(Object.entries(args).map(([k, f]) => [k, f.v]));
    for (const e of els) {
      const name = `${path}${nameOf(e, libDocs, plain)}`;
      const who = `${where}: ${name}`;
      if (undrawn(e)) errors.add(`${where}: ${path}${e.name ?? e.id} is a "${e.type}", which no plugin in this project draws`);
      for (const s of assetsOf(e, args)) if (missingAsset(s.kind, s.value)) errors.add(s.fill ? `${s.fill.by} ${lacks(s.kind, s.value)}` : `${who} shows ${lacks(s.kind, s.value)}`);
      // A picture, a clip or a sound, its own or filled into its slot, as the renderer draws it, and one a move swaps
      // in from its cue on (a picture dropped on an image while parked): one whose file is missing fails the render.
      // A clip or a sound with no file at all, and no move that gives it one, is there for nothing.
      if (e.type === 'image' || e.type === 'video' || e.type === 'audio') {
        const [shows, nothing] = e.type === 'audio' ? ['plays', 'it plays nothing'] : ['shows', 'it draws nothing'];
        const fill = e.slot && slotOf(e.type) ? args[e.slot] : undefined;
        const src = fill?.v != null ? String(fill.v) : e.src;
        if (src && !existsSync(join(PUBLIC, src))) errors.add(`${who} ${shows} public/${src}, which is missing`);
        if (!src && e.type !== 'image' && !e.hidden && !(e.steps ?? []).some((s) => s.props?.src)) warnings.push(`${who} (${e.type}) has no file: ${nothing}`);
        for (const s of e.steps ?? []) {
          const to = s.props?.src;
          if (typeof to === 'string' && to && !existsSync(join(PUBLIC, to))) errors.add(`${who} ${shows} public/${to} from @${s.cue}, which is missing`);
        }
      }
      // The element as drawn, its slot filled, and as each move leaves it: the files its definition says it draws
      // (`ElementDef.files`) fail the render when missing, as a picture's does.
      const drawn: AnyElement = withSlot(e, plain);
      const files = elementDef(e.type)?.files;
      if (files)
        for (const as of [drawn, ...(drawn.steps ?? []).flatMap((s) => (s.props ? [applyProps(drawn, s.props)] : []))])
          for (const f of files(as)) if (!existsSync(join(PUBLIC, f))) errors.add(`${who} draws public/${f}, which is missing`);
      for (const as of [drawn, ...(drawn.steps ?? []).flatMap((s) => (s.props ? [applyProps(drawn, s.props)] : []))])
        for (const f of symbolFiles(as)) if (!existsSync(join(PUBLIC, f))) errors.add(`${who} draws public/${f}, which is missing`);
      say(where, found((c) => c.element?.(drawn, { ...ctx, args: plain, path: `${ids}${e.id}`, name, placed: depth === 0, inside })));
      if (e.type !== 'instance') continue;
      const doc = libDocs[e.ref];
      if (!doc) {
        errors.add(`${where}: ${path}${e.name ?? e.id} uses library doc "${e.ref}", which doesn't exist`);
        continue;
      }
      // Deeper than this the renderer draws nothing; a doc that contains itself is `lintLibrary`'s to report.
      if (depth >= 8) continue;
      const inst = `${path}${e.name ?? doc.name}`;
      walk(childrenOf(e, doc), argsOf(e, doc, args, `${where}: ${inst}`), where, `${inst} > `, `${ids}${e.id}/`, depth + 1, { el: e, doc });
    }
  };
  // Every scene is a composition (sceneComp): ids that register one twice refuse every render, whichever scenes are checked.
  const byComp = new Map<string, string[]>();
  for (const id of lesson.order) if (lesson.scenes[id]) byComp.set(sceneComp(lesson.id, id), [...(byComp.get(sceneComp(lesson.id, id)) ?? []), id]);
  const videos = new Set([videoComp(lesson.id), videoComp(lesson.id, true)]);
  for (const [comp, ids] of byComp) {
    if (videos.has(comp))
      errors.add(`${lesson.id}: scene id "${ids[0]}" renders as ${comp}, the whole video's own id, so Remotion refuses every render: change its %%scene:${ids[0]}%% marker in the script`);
    else if (ids.length > 1)
      errors.add(`${lesson.id}: scene ids ${ids.map((i) => `"${i}"`).join(' and ')} both render as ${comp}, so Remotion refuses every render: change one's %%scene:%% marker in the script`);
  }
  const only = scenes && new Set(scenes);
  for (const id of lesson.order) {
    const sc = lesson.scenes[id];
    if (!sc || (only && !only.has(id))) continue;
    const where = `${lesson.id}/${id}`;
    const placed = new Set(Object.keys(sc.timing.frames));
    const waiting = new Set<string>();
    for (const e of sc.elements) {
      warnings.push(...deadKeys(e, where, libDocs), ...badMinH(e, where, libDocs));
      warnings.push(...overrun(e, sc, where, libDocs));
      for (const c of cuesOf(e, libDocs)) if (c && !placed.has(c)) waiting.add(c);
      if (e.type !== 'instance') continue;
      const doc = libDocs[e.ref];
      if (!doc) continue;
      const shown = defaultAssets(e, libDocs, where, e.name ?? doc.name);
      // Every asset slot, used by an element or not: empty, or an asset the project doesn't have. One nothing fills
      // that shows a default from inside is said with those instead. One left Empty on purpose (an explicit null, as
      // the slot's Empty button sets it) is not said: the render leaves it empty, as it was asked to.
      const args = argsOf(e, doc, {}, `${where}: ${e.name ?? doc.name}`);
      for (const p of doc.params) {
        const f = args[p.name];
        if (!assetKind(p.kind)) continue;
        if (!f?.v) {
          if (f?.v !== null && (f?.v !== undefined || !shown.shows.has(p.name))) warnings.push(`${where}: ${e.name ?? doc.name} has slot "${p.name}" empty`);
        } else if (missingAsset(p.kind, f.v)) errors.add(`${f.by} ${lacks(p.kind, f.v)}`);
      }
      warnings.push(...shown.warnings);
    }
    walk(sc.elements, {}, where, '', '', 0);
    // The backdrop: a plugin's draws files of its own.
    for (const f of backgroundDef(sc.background.kind)?.files?.(sc.background as { kind: string } & Record<string, unknown>) ?? [])
      if (!existsSync(join(PUBLIC, f))) errors.add(`${where}: its background draws public/${f}, which is missing`);
    // The take in use: the render plays its audio, and times the scene by its words.
    if (sc.audio?.src && !existsSync(join(PUBLIC, sc.audio.src))) errors.add(`${where}: the take in use (public/${sc.audio.src}) is missing`);
    if (sc.audio?.words && !existsSync(join(PUBLIC, sc.audio.words))) warnings.push(`${where}: the take's word timings (public/${sc.audio.words}) are missing: timed by its length`);
    // What the plugins' checks find in the scene as a whole.
    say(where, found((c) => c.scene?.(sc, { ...ctx, fps: lesson.fps, nameOf: (el) => nameOf(el as DocElement, libDocs) })));
    for (const c of sc.camera) if (c.cue && !placed.has(c.cue)) waiting.add(c.cue);
    // One a scene around it places, by name, is said so, as its shelf says it (shelfSides): a split leaves them, and a
    // paste can bring them. One that something comes on or the camera moves at is the scene's own (startsAt), with the
    // rest.
    const k = lesson.order.indexOf(id);
    const [prev, next, then] = [lesson.order[k - 1], lesson.order[k + 1], lesson.order[k + 2]];
    const places = (s: string | undefined, c: string) => !!s && !startsAt(sc, c) && lesson.scenes[s]?.timing.frames[c] !== undefined;
    const later = [...waiting].filter((c) => places(next, c));
    const ahead = [...waiting].filter((c) => !later.includes(c) && places(then, c));
    const earlier = [...waiting].filter((c) => !later.includes(c) && !ahead.includes(c) && places(prev, c));
    const rest = [...waiting].filter((c) => !later.includes(c) && !ahead.includes(c) && !earlier.includes(c));
    const at = (cs: string[]) => cs.map((c) => `@${c}`).join(', ');
    const it = (cs: string[]) => (cs.length > 1 ? 'them' : 'it');
    if (rest.length) warnings.push(`${where}: waits on cue(s) not in the VO yet: ${at(rest)}`);
    if (later.length) warnings.push(`${where}: waits on ${at(later)}, in ${lesson.id}/${next}'s VO, after this scene ends: nothing here plays at ${it(later)}, and Merge into previous (${lesson.id}/${next}'s Delete, in Script) would place ${it(later)} here`);
    if (ahead.length)
      warnings.push(`${where}: waits on ${at(ahead)}, in ${lesson.id}/${then}'s VO, two scenes on: nothing here plays at ${it(ahead)}, and Merge into previous (${lesson.id}/${next}'s Delete, then ${lesson.id}/${then}'s, in Script) would place ${it(ahead)} here`);
    if (earlier.length) warnings.push(`${where}: waits on ${at(earlier)}, in ${lesson.id}/${prev}'s VO, before this scene starts: nothing here plays at ${it(earlier)}`);
  }
  // The coded clips the whole video plays (an outro, an insert): one nothing registers is skipped by the render, and
  // one whose file is missing fails it.
  if (!only)
    for (const ref of new Set(flowOf(lesson).map((c) => c.ref))) {
      const id = clipId(ref);
      if (id === null) continue;
      const def = clipDef(id);
      if (!def) warnings.push(`${lesson.id}: the video plays the clip "${id}", which no plugin in this project has: it is left out`);
      for (const f of def?.files ?? []) if (!existsSync(join(PUBLIC, f))) errors.add(`${lesson.id}: the clip "${id}" draws public/${f}, which is missing`);
    }
  return { errors: [...errors], warnings };
};

/**
 * Composition ids two videos both register: video `a` with a scene `b-c` and video `a-b` with a scene `c` both make
 * Ed-a-b-c, and Remotion then refuses every render in the project. Read from every staging file, as the bundle
 * registers them (one that can't be read registers nothing). A video's clashes with itself are `lint`'s.
 */
export const lintVideos = (): string[] => {
  const by = new Map<string, { video: string; scene?: string }[]>();
  for (const f of listJson(LESSONS_DIR)) {
    let l: LessonDoc;
    try {
      l = readSidecar(f);
    } catch {
      continue;
    }
    const add = (comp: string, scene?: string) => by.set(comp, [...(by.get(comp) ?? []), { video: l.id, scene }]);
    add(videoComp(l.id));
    add(videoComp(l.id, true));
    for (const id of l.order) if (l.scenes[id]) add(sceneComp(l.id, id), id);
  }
  const errors: string[] = [];
  for (const [comp, who] of by) {
    if (new Set(who.map((w) => w.video)).size < 2) continue;
    const scene = who.find((w) => w.scene);
    errors.push(
      `${who.map((w) => (w.scene ? `${w.video}'s scene "${w.scene}"` : `video ${w.video}`)).join(' and ')} both render as ${comp}, so Remotion refuses every render in the project: ${scene ? `change the %%scene:${scene.scene}%% marker in ${scene.video}'s script` : 'rename one of the videos'}`,
    );
  }
  return errors;
};
