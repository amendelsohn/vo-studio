import { assetKind, elementDef } from '../../src/plugin/registry';
import type { PickCtx, PickDef, PickTarget } from '../../src/plugin/types';
import type { AnyElement, CueRef, DocElement, InstanceEl, Library, Transform } from '../../src/doc/types';
import { CLEARED, findLibraryDoc, withOverride } from '../../src/doc/types';
import { applyProps } from '../../src/doc/render/state';
import { slotOf } from '../../src/doc/render/slots';
import { editPose, editsBase, elementLabel, nextRound, resolvePath, scopeAt, setProps, splitPath, type Clock } from './doc-ops';
import { activeCue, canvasTarget, currentLibDoc, useStore, type AssetPick, type CanvasTarget } from './store';
import { comesOn, filledLater, patchBase, pointInPart, pointOnStage, setSlotAsset, withTarget } from './actions';
import { assetShows } from './names';

/**
 * Asset picks: what a tile of an asset library fills, on the stage and from
 * the inspector. An element says where it takes assets (`ElementDef.picks`:
 * each place has a key, a value and maybe a slot), and everything here is in
 * those terms, whatever the asset is: a card in a row of cards, a piece on a
 * chess board, a clip in a frame.
 */

const st = () => useStore.getState();

type Live = NonNullable<AssetPick>;

/** The core's media elements take an asset as their file: a kind whose `element` names their type fills `src`. */
const MEDIA = new Set(['image', 'video', 'audio']);

const mediaPicks = (type: string, asset: string): PickDef => ({
  kind: asset,
  targets: (el) => {
    const e = el as AnyElement & { src?: string };
    return [{ key: '', value: e.src || null, slot: e.slot, label: `The ${elementLabel(type).toLowerCase()}` }];
  },
});

/**
 * How element `el` takes assets of kind `asset`, or undefined when it takes none of that kind. With no kind asked for,
 * whatever it takes.
 */
export const picksOf = (el: DocElement | undefined, asset?: string): PickDef | undefined => {
  if (!el) return undefined;
  const own = elementDef(el.type)?.picks as PickDef | undefined;
  if (own) return !asset || own.kind === asset ? own : undefined;
  if (MEDIA.has(el.type) && asset && assetKind(asset)?.element === el.type) return mediaPicks(el.type, asset);
  return undefined;
};

/** The element as an edit at `cue` sees it: the base with the moves before the cue's stretch ends. */
const shownAt = (el: DocElement, cue: CueRef, t: Clock): DocElement => applyProps(el, editPose(el, cue, t).props);

/**
 * The slot fills the element at `path` is drawn with (`PickCtx.args`): at the top, the canvas's own (a library doc open
 * on its own shows its slots' defaults, a scene has none); inside an instance, what that use fills its doc's slots with.
 */
const argsAt = (t: Pick<CanvasTarget, 'elements' | 'library' | 'args'>, path: string): Record<string, unknown> =>
  (path.includes('/') ? scopeAt(t.elements, path, t.library, t.args)?.args : t.args) ?? {};

const ctxFor = (el: DocElement, cue: CueRef, t: Clock, args: Record<string, unknown>): PickCtx => ({ cue, clock: t, base: editsBase(el, cue, t), args });

const isEmpty = (def: PickDef, target: PickTarget, ctx: PickCtx) => (def.empty ? def.empty(target, ctx) : target.value === null);

/** A stage point in an element's own box: 0,0 its centre, before its turn and scale. */
const inBox = (tf: Pick<Transform, 'x' | 'y' | 'rotation' | 'scale'>, x: number, y: number) => {
  const a = (-tf.rotation * Math.PI) / 180;
  const dx = (x - tf.x) / (tf.scale || 1);
  const dy = (y - tf.y) / (tf.scale || 1);
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
};

/** A point of an element's own box, on the frame it sits in: inBox the other way. */
const outOfBox = (tf: Pick<Transform, 'x' | 'y' | 'rotation' | 'scale'>, p: { x: number; y: number }) => {
  const a = (tf.rotation * Math.PI) / 180;
  const [x, y] = [p.x * (tf.scale || 1), p.y * (tf.scale || 1)];
  return { x: tf.x + x * Math.cos(a) - y * Math.sin(a), y: tf.y + x * Math.sin(a) + y * Math.cos(a) };
};

/** The instance that holds the part at `path`, and the part's own id. */
const ownerOf = (path: string) => {
  const cut = path.lastIndexOf('/');
  return { owner: path.slice(0, cut), id: path.slice(cut + 1) };
};

/** Whether the doc of `inst` has a parameter `name` of asset kind `asset`. */
const hasParam = (lib: Library, inst: DocElement | undefined, name: string, asset: string): inst is InstanceEl =>
  inst?.type === 'instance' && !!findLibraryDoc(lib, inst.ref)?.params.some((p) => p.name === name && p.kind === asset);

/**
 * What a tile of kind `asset` dropped (or a pick begun) at stage point `x`, `y` on the element at `path` fills, parked
 * on `cue`: the place of the element drawn there. On an element of the scene's own, that place while it is empty
 * (`open`: any place, for a click that starts a pick); on a part of an instance, the slot the place has, or the place
 * itself where it has none and is empty. Null off every place, or on an element that takes no such asset. `known`: the
 * place's key where the stage already found it (the part under the pointer, by its `data-part`).
 */
export const pickAt = (t: Pick<CanvasTarget, 'elements' | 'library' | 'args'> & Clock, path: string, asset: string | undefined, cue: CueRef, x: number, y: number, open = false, known?: string): AssetPick => {
  const lib = t.library;
  const { top, child } = splitPath(path);
  const el = t.elements.find((e) => e.id === top);
  if (!el) return null;
  if (!child) {
    const def = picksOf(el, asset);
    if (!def) return null;
    const pose = editPose(el, cue, t);
    const shown = applyProps(el, pose.props);
    const targets = def.targets(el as AnyElement, shown as AnyElement);
    const key = known ?? (def.at ? def.at(el as AnyElement, shown as AnyElement, inBox(pose.tf, x, y), { w: pose.tf.w, h: pose.tf.h }) : targets[0]?.key);
    const hit = targets.find((k) => k.key === key);
    if (!hit || (!open && !isEmpty(def, hit, ctxFor(el, cue, t, argsAt(t, path))))) return null;
    return targets.length === 1 && hit.key === '' ? { kind: 'element', asset: def.kind, path: el.id } : { kind: 'part', asset: def.kind, path: el.id, key: hit.key };
  }
  // A part of an instance, as its doc places it: a move at the doc's own cues isn't followed.
  const part = resolvePath(t.elements, path, lib);
  const def = picksOf(part, asset);
  const p = pointInPart(t.elements, path, lib, cue, t, x, y);
  if (!part || !def || !p) return null;
  const targets = def.targets(part as AnyElement, part as AnyElement);
  const key = known ?? (def.at ? def.at(part as AnyElement, part as AnyElement, inBox(part, p.x, p.y), { w: part.w, h: part.h }) : targets[0]?.key);
  const hit = targets.find((k) => k.key === key);
  if (!hit) return null;
  const { owner } = ownerOf(path);
  // A place with a slot is the instance's to fill, whatever it shows now, as a layout's sample asset is.
  if (hit.slot) return hasParam(lib, resolvePath(t.elements, owner, lib), hit.slot, def.kind) ? { kind: 'arg', asset: def.kind, path: owner, param: hit.slot } : null;
  if (!open && hit.value !== null) return null;
  return targets.length === 1 && hit.key === '' ? { kind: 'element', asset: def.kind, path } : { kind: 'part', asset: def.kind, path, key: hit.key };
};

/**
 * Where on the stage the place a pick fills is, corner by corner, and what to call it: a place of an element
 * (`part`), or in a layout, the place given the slot the pick fills (`arg`), as the instance stands at `cue`. Null
 * for a pick of a whole element, or a place whose element draws no outline.
 */
export const pickOutline = (t: Pick<CanvasTarget, 'elements' | 'library'> & Clock, pick: AssetPick, cue: CueRef): { corners: { x: number; y: number }[]; label: string } | null => {
  const lib = t.library;
  if (pick?.kind === 'part') {
    const { top, child } = splitPath(pick.path);
    const el = resolvePath(t.elements, pick.path, lib);
    const def = picksOf(el, pick.asset);
    if (!el || !def?.outline) return null;
    const tf = child ? el : editPose(el, cue, t).tf;
    const own = def.outline(el as AnyElement, pick.key, { w: tf.w, h: tf.h });
    // Its short name for the outline, where it has one; else what a flash calls it.
    const place = def.targets(el as AnyElement, el as AnyElement).find((k) => k.key === pick.key);
    const label = place?.tag ?? place?.label ?? pick.key;
    if (!own) return null;
    const placed = own.map((c) => outOfBox(tf, c));
    if (!child) return { corners: placed, label };
    const corners = placed.map((c) => pointOnStage(t.elements, pick.path, lib, cue, t, c.x, c.y));
    return corners.every((c) => c) && top ? { corners: corners as { x: number; y: number }[], label } : null;
  }
  if (pick?.kind !== 'arg') return null;
  const inst = resolvePath(t.elements, pick.path, lib);
  if (inst?.type !== 'instance') return null;
  for (const d of findLibraryDoc(lib, inst.ref)?.elements ?? []) {
    // The part as the use draws it, and takes the pick on it (pickAt): moved, sized or turned by its override.
    const part = withOverride(d, inst.overrides?.[d.id]);
    const def = picksOf(part, pick.asset);
    const hit = def?.outline ? def.targets(part as AnyElement, part as AnyElement).find((k) => k.slot === pick.param) : undefined;
    const own = hit && def?.outline?.(part as AnyElement, hit.key, { w: part.w, h: part.h });
    if (!own) continue;
    const corners = own.map((c) => outOfBox(part, c)).map((c) => pointOnStage(t.elements, `${pick.path}/${part.id}`, lib, cue, t, c.x, c.y));
    if (corners.every((c) => c)) return { corners: corners as { x: number; y: number }[], label: `“${pick.param}”` };
  }
  return null;
};

/**
 * After a pick fills a place or a slot: the next one in the same element or instance this use hasn't filled, else the
 * first one before it, so a row of four fills with four clicks wherever the pick began. Each is offered once
 * (`done`). With no empty one left, the next in order, so a row of sample assets (a template's) is filled one by one
 * too. A slot's default doesn't count as filled: it is the layout's sample, there to be replaced. Null when there is
 * none.
 */
export const nextPick = (filled: Live): AssetPick => {
  const s = st();
  const t = canvasTarget(s);
  if (!t) return null;
  const lib = s.doc.library;
  // Not filled by this use: no fill, or one emptied on purpose.
  const unfilled = (args: Record<string, unknown>, slot: string) => args[slot] == null;
  if (filled.kind === 'part') {
    const { child } = splitPath(filled.path);
    const el = resolvePath(t.elements, filled.path, lib);
    const def = picksOf(el, filled.asset);
    if (!el || !def) return null;
    const cue = activeCue(s, t);
    const done = [...(filled.done ?? []), filled.key];
    const left = (k: PickTarget) => !done.includes(k.key);
    if (!child) {
      const targets = def.targets(el as AnyElement, shownAt(el, cue, t) as AnyElement);
      const at = targets.findIndex((k) => k.key === filled.key);
      const ctx = ctxFor(el, cue, t, argsAt(t, filled.path));
      const empty = nextRound(targets, at, (k) => left(k) && isEmpty(def, k, ctx));
      const next = targets[empty >= 0 ? empty : nextRound(targets, at, left)];
      return next ? { ...filled, key: next.key, done } : null;
    }
    // In an instance: a place with a slot as this use fills it, one of the doc's own as this use overrides it.
    const owner = resolvePath(t.elements, ownerOf(filled.path).owner, lib);
    if (owner?.type !== 'instance') return null;
    const targets = def.targets(el as AnyElement, el as AnyElement);
    const at = targets.findIndex((k) => k.key === filled.key);
    const next = targets[nextRound(targets, at, (k) => left(k) && (k.slot ? unfilled(owner.args, k.slot) : k.value === null))];
    return next ? { ...filled, key: next.key, done } : null;
  }
  if (filled.kind === 'arg') {
    // The instance the pick filled: the top one, or one inside it (its args as this use's override has them).
    const inst = resolvePath(t.elements, filled.path, lib);
    if (inst?.type !== 'instance') return null;
    const params = findLibraryDoc(lib, inst.ref)?.params.filter((p) => p.kind === filled.asset) ?? [];
    const at = params.findIndex((p) => p.name === filled.param);
    const done = [...(filled.done ?? []), filled.param];
    const next = params[nextRound(params, at, (p) => !done.includes(p.name) && unfilled(inst.args, p.name))];
    return next ? { ...filled, param: next.name, done } : null;
  }
  return null;
};

/**
 * A special value or Empty set on the place a pick is on, by its inspector buttons: that fills it as a tile does, so
 * the pick moves on to the next, or stops after the last, and the next tile clicked fills that one.
 */
export const setPicked = (set: () => void) => {
  const was = st().assetPick;
  set();
  if (was && st().assetPick === was) st().setAssetPick(nextPick(was));
};

/**
 * What fills slot `param` (of asset kind `asset`) of the instance at `path`, the top one or one a layout places (in
 * this use's override of it, where patchBase keeps any change to it). One that passes the slot through from the
 * layout's (`{ $param }`) fills the layout's slot instead, so every use of the layout follows it. Null for a placed
 * one whose doc has no such slot.
 */
const slotFiller = (t: CanvasTarget, path: string, param: string, asset: string): ((key: string | null) => void) | null => {
  const lib = st().doc.library;
  const { top, child } = splitPath(path);
  if (!child) return (key) => setSlotAsset(top, param, key, asset);
  const nested = child.includes('/') ? undefined : resolvePath(t.elements, path, lib);
  if (!hasParam(lib, nested, param, asset)) return null;
  const via = nested.args[param];
  const from = via && typeof via === 'object' && '$param' in via ? (via as { $param: string }).$param : null;
  return from ? (key) => setSlotAsset(top, from, key, asset) : (key) => setSlotAsset(path, param, key, asset);
};

/** The parameter of the library doc being edited that slot `slot` is, set to default to `key`: a slot in a layout previews its default. */
const setSlotDefault = (slot: string, asset: string, key: string | null) => {
  const s = st();
  const owner = currentLibDoc(s);
  if (!owner) return;
  s.edit((d) => {
    const doc = d.library[owner.kind === 'layout' ? 'layouts' : 'components'][owner.id];
    if (!doc) return;
    const p = doc.params.find((x) => x.name === slot);
    if (p) p.default = key ?? undefined;
    else doc.params.push({ name: slot, kind: asset, default: key ?? undefined });
  });
};

/**
 * Put `value` (null: empty) in place `key` of the element at `path`, by a pick, a drop or the inspector. An element of
 * the scene's own takes it at the parked cue, as its definition says (a plugin's card turns over there, say). A place with a slot,
 * in a layout or component open on its own, sets the slot's default; in an instance, it fills the instance's slot. A
 * part of an instance with no slot takes it in this use's override; so does a part of an instance that one places (a
 * component in a layout), through this use's override of it. A flash says what took it, unless the element is one
 * place on its own, which shows the change itself.
 */
export const setPart = (path: string, key: string, value: string | null, asset?: string) => {
  const s = st();
  const t = canvasTarget(s);
  if (!t) return;
  const lib = s.doc.library;
  const { top, child } = splitPath(path);
  const found = resolvePath(t.elements, path, lib);
  const def = picksOf(found, asset);
  if (!found || !def) return;
  const target = def.targets(found as AnyElement, found as AnyElement).find((k) => k.key === key);
  if (!target) return;
  // An element that is one place on its own shows the change itself: nothing is said of it but what its own `set` says.
  const lone = isLone(def, found, key);
  const said = lone ? '' : `${target.label} is now ${assetShows(def.kind, value)}.`;
  const say = (text: string) => void (text && st().flash(text));
  if (target.slot && t.kind === 'library' && !child) {
    setSlotDefault(target.slot, def.kind, value);
    return say(said);
  }
  if (child) {
    const { owner, id } = ownerOf(path);
    if (target.slot) {
      const fill = slotFiller(t, owner, target.slot, def.kind);
      if (!fill) return;
      // The slot's own flash (it holds for the whole scene) replaces this one when it has something to say.
      say(said);
      return fill(value);
    }
    const ctx: PickCtx = { cue: null, clock: t, base: true, args: argsAt(t, path) };
    // One of the doc's own, for this use only: in this use's override of the part.
    if (!owner.includes('/')) {
      patchBase(path, (e) => void applyPick(def, e, key, value, ctx));
      return say(said);
    }
    // A part of an instance the top one places (a component in a layout): this use's override of that instance holds
    // the override of its part. No override reaches a part deeper than that.
    if (owner.split('/').length > 2) return;
    const inner = resolvePath(t.elements, owner, lib);
    const master = inner?.type === 'instance' ? findLibraryDoc(lib, inner.ref)?.elements.find((e) => e.id === id) : undefined;
    if (!master) return;
    patchBase(owner, (e) => {
      if (e.type !== 'instance') return;
      const cur = structuredClone(withOverride(master, e.overrides?.[id]));
      applyPick(def, cur, key, value, ctx);
      const [m, now] = [master, cur] as unknown as Record<string, unknown>[];
      // What now differs from the doc's own part, as patchBase keeps an override: a field the edit took away is kept as cleared.
      const diff: Record<string, unknown> = Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(m[k])));
      for (const k of Object.keys(m)) if (m[k] !== undefined && now[k] === undefined) diff[k] = CLEARED;
      const overrides = { ...(e.overrides ?? {}) };
      if (Object.keys(diff).length) overrides[id] = diff as Partial<DocElement>;
      else delete overrides[id];
      if (Object.keys(overrides).length) e.overrides = overrides;
      else delete e.overrides;
    });
    return say(said);
  }
  let own: string | undefined;
  withTarget((els, now) => {
    const el = els.find((e) => e.id === top);
    if (el) own = applyPick(def, el, key, value, ctxFor(el, activeCue(st(), now), now, now.args ?? {})) || undefined;
  });
  say(own || said);
};

/** Whether place `key` is all there is to the element (`PickTarget.key` ''): the element itself is what a tile fills. */
const isLone = (def: PickDef, el: DocElement, key: string) => key === '' && def.targets(el as AnyElement, el as AnyElement).length === 1;

/**
 * Have the element at `path` (one of the canvas's own) add a place holding `value` (`PickDef.add`), at the parked cue,
 * as one undo step. A flash says which place took it. False where it has no way to, or declined: nothing changed.
 */
const addPart = (path: string, value: string | null, asset: string): boolean => {
  let said: string | undefined;
  withTarget((els, now) => {
    const el = els.find((e) => e.id === path);
    const def = picksOf(el, asset);
    if (!el || !def?.add) return;
    const key = def.add(el as AnyElement, value, ctxFor(el, activeCue(st(), now), now, now.args ?? {}));
    if (typeof key !== 'string') return;
    const place = def.targets(el as AnyElement, el as AnyElement).find((k) => k.key === key);
    said = place ? `${place.label} is now ${assetShows(def.kind, value)}.` : '';
  });
  if (said) st().flash(said);
  return said !== undefined;
};

/** The element's own way of taking a pick, else (one place) its slot's field set at the cue. */
const applyPick = (def: PickDef, el: DocElement, key: string, value: string | null, ctx: PickCtx): string | void => {
  if (def.set) return def.set(el as AnyElement, key, value, ctx);
  const field = MEDIA.has(el.type) ? 'src' : slotOf(el.type)?.field;
  if (!field) return;
  const v = MEDIA.has(el.type) ? (value ?? '') : value;
  if (ctx.base) (el as unknown as Record<string, unknown>)[field] = v;
  else setProps(el, { [field]: v }, ctx.cue, ctx.clock);
};

/**
 * A function that puts an asset key of kind `asset` into whatever `path` names, or null if it takes none: the place a
 * pick names (`into`), else the first empty place of the element, else a place it adds for it (`PickDef.add`), else
 * its first; for an instance, the slot picked, else its first unfilled slot of that kind.
 */
export const fillerFor = (path: string, t: CanvasTarget, asset: string, into?: AssetPick): ((key: string | null) => void) | null => {
  const s = st();
  const lib = s.doc.library;
  const { top, child } = splitPath(path);
  const el = t.elements.find((e) => e.id === top);
  if (!el) return null;
  if (into?.kind === 'arg') return slotFiller(t, into.path, into.param, asset);
  const at = resolvePath(t.elements, path, lib);
  const def = picksOf(at, asset);
  if (at && def) {
    const cue = activeCue(s, t);
    const targets = def.targets(at as AnyElement, (child ? at : shownAt(at, cue, t)) as AnyElement);
    const ctx = ctxFor(at, child ? null : cue, t, argsAt(t, path));
    const named = into?.kind === 'part' ? into.key : undefined;
    const empty = named === undefined ? targets.find((k) => isEmpty(def, k, ctx)) : undefined;
    const first = targets[0]?.key;
    // No place named and none empty: an element of the canvas's own may take one more (`PickDef.add`). Where it
    // declines, its first place takes the tile, as with no `add`.
    if (named === undefined && !empty && def.add && !child)
      return (value) => {
        if (!addPart(path, value, asset) && first !== undefined) setPart(path, first, value, asset);
      };
    const key = named ?? (empty?.key ?? first);
    return key === undefined ? null : (value) => setPart(path, key, value, asset);
  }
  // An instance: its first slot of the kind this use hasn't filled.
  if (at?.type === 'instance') {
    const own = findLibraryDoc(lib, at.ref)?.params.find((p) => p.kind === asset && at.args[p.name] === undefined)?.name;
    return own ? slotFiller(t, path, own, asset) : null;
  }
  return null;
};

/** Where a pick's fill shows, for a flash that says when it comes on: the path of the element it fills. */
export const pickPath = (pick: Live): string => pick.path;

/** Say when what a fill went into comes on, if that is later than the playhead (filledLater). */
export const sayFilledLater = (path: string) => {
  const now = canvasTarget(st());
  if (now) filledLater(now, comesOn(now, path));
};
