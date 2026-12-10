import { current, isDraft, original, produce } from 'immer';
import { assetKind, elementDef } from '../../src/plugin/registry';
import type { AnyElement, CueRef, DocElement, ElementType, EnterPreset, InstanceEl, Library, LibraryDoc, SceneDoc, ShapeEl, Step, TableEl, TextEl, Transform } from '../../src/doc/types';
import { CLEARED, NEVER, findLibraryDoc, isCleared, withOverride } from '../../src/doc/types';
import { contentCues, docsIn, fillCues, type DocOf } from '../../src/doc/cues';
import { mapRevealCues } from '../../src/doc/reveal';
import { withBars } from '../../src/doc/render/Elements';
import { NONE_EMPTIED, instanceFills, resolveArg, slotField, slotOf, withSlot } from '../../src/doc/render/slots';
import { cameraAt } from '../../src/doc/DocScene';
import { flowOf, transitionInto } from '../../src/doc/flow';
import { DEFAULT_ENTER, animStart, applyProps, drawnDefault, elementState, instanceCue, mergeProps, type ElementState, type TimeCtx } from '../../src/doc/render/state';
import { awaitsWord, baseEl, cloneFresh, cueShowing, cueToSee, cuesUsed, editPose, editsBase, fitTable, freeCueNames, keepInstanceAspect, libId, makeElement, makeInstance, mapContentCues, newId, nextRound, playFrame, poseAt, poseBefore, renameCueIn, renameCuesIn, renameSlotIn, resolvePath, sceneToTemplate, scopeAt, setProps, setTransform, sizesInEffect, slotsIn, splitPath, startsIn, windowEnd, type Clock } from './doc-ops';
import { ApiError, api } from './api';
import { holds, marksOn, passHolds, passingIn, rekeyMarks, rekeyUse, timedTo, usesIn, type Rekey, type Use } from './rekey';
import type { RekeyLesson } from '../server/rekey';
import { askConfirm } from './dialog';
import { ensureAssetKey } from './assets';
import type { DragPayload } from './dnd';
import { activeCue, canvasTarget, carrySettled, currentLibDoc, currentScene, frameOf, markOutside, outsideOn, sameDoc, settleFrame, stepOf, takenLibIds, useStore, type CanvasTarget, type Docs, type Outside } from './store';
import { fillerFor, pickAt, picksOf } from './picks';
import { putCue } from './cue-place';
import { cueOnWord, landingWord, sceneSection } from './vo-ops';
import { shelfSides } from './scene-ops';
import { dropUnplaced, waitsOn } from '../shared/sync';
import { assetShows, layerName, layerNames } from './names';
import { allUses, instancesUsing, useUsesMenu } from './lib-uses';

/**
 * Editing operations on whatever the canvas is showing (a scene, a layout, or a
 * component). Each is one undo step unless it passes a coalesce key.
 */

const st = () => useStore.getState();

/** Thrown out of an edit to a layout or component that takes a slot away: nothing of it lands, and deleteSlots takes over. */
const TAKES_SLOT = Symbol('takes a slot');

/**
 * Edit what the canvas shows, as one undo step. In a layout or component, an edit that leaves a slot on no element (its
 * element deleted, one card of a row taken out, a pass-through filled here instead) deletes the slot, so it goes the way
 * clearing a slot's name does (deleteSlots): asked first, its fills going everywhere with it, refused by the locked
 * editor where a video it didn't make fills it. Then the edit lands later, or not at all: the promise says which, when.
 */
export const withTarget = (fn: (els: DocElement[], t: CanvasTarget, d: Docs) => void, coalesce?: string): Promise<boolean> | undefined => {
  const s = st();
  const t = canvasTarget(s);
  if (!t) return;
  const doc = t.kind === 'library' ? currentLibDoc(s) : undefined;
  let lost: string[] = [];
  try {
    s.edit((d) => {
      const els = t.mutate(d);
      if (!els) return;
      fn(els, t, d);
      fitTables(els, t);
      if (t.kind === 'library') {
        const x = [...Object.values(d.library.layouts), ...Object.values(d.library.components)].find((y) => y.elements === els);
        if (!x) return;
        const left = new Set(slotsIn(els).map((sl) => sl.name));
        lost = slotsIn(t.elements).flatMap((sl) => (left.has(sl.name) ? [] : [sl.name]));
        if (lost.length) throw TAKES_SLOT;
        syncParams(x);
      }
    }, coalesce);
  } catch (e) {
    if (e !== TAKES_SLOT || !doc) throw e;
    return deleteSlots(doc, lost, (x, d) => fn(x.elements, t, d));
  }
};

/** What a table's height follows in the base, and so at every cue: how many rows, whether it has a header, its row size. */
const tableShape = (e: TableEl) => JSON.stringify([e.rows.length, !!e.header?.some((c) => c.trim()), e.size]);

/**
 * A table an edit gave another row, a header or a new size grows its box to hold what it draws (fitTable), in the
 * edit's own undo step, as a text grows with its words (growWrapped). Only a table of the list edited: a part of an
 * instance is drawn in the layout's box. Read by the tables' places in the list before, so a drag across sixty
 * elements drafts none of the others.
 */
const fitTables = (els: DocElement[], t: CanvasTarget) =>
  t.elements.forEach((was, i) => {
    if (was.type !== 'table') return;
    const el = els[i];
    if (el?.type !== 'table' || el.id !== was.id) return;
    if (tableShape(el) !== tableShape(was)) return fitTable(el, t.cueFrame);
    // Only a move the edit draws at another size than before, its own or one it takes from a move before it, and a
    // new move that sets one. A move made or taken away that sizes nothing (a drag while parked) is not a reason to
    // grow anything, a box left too small from before included.
    const had = sizesInEffect(was, t.cueFrame);
    const sets = new Set((el.steps ?? []).filter((x) => x.props?.size !== undefined).map((x) => x.id));
    const sized = [...sizesInEffect(el, t.cueFrame)].filter(([id, v]) => (had.has(id) ? had.get(id) !== v : sets.has(id))).map(([id]) => id);
    if (sized.length) fitTable(el, t.cueFrame, new Set(sized));
  });

/**
 * A layout's or component's parameters follow its slot names: new slots appear at the end, renamed or removed ones
 * go, and the rest keep their order. Only the doc being edited: the others are not this edit's to rewrite.
 */
const syncParams = (doc: LibraryDoc) => {
  const slots = slotsIn(doc.elements);
  const kept = doc.params.filter((p) => slots.some((sl) => sl.name === p.name));
  const next = [...kept, ...slots.filter((sl) => !kept.some((p) => p.name === sl.name)).map((sl) => ({ name: sl.name, kind: sl.kind }))];
  if (JSON.stringify(next) !== JSON.stringify(doc.params)) doc.params = next;
};

const ENTER_FOR: Record<string, EnterPreset> = {
  pill: 'pop',
  counter: 'pop',
};

/**
 * How an element added at a cue comes on: as ENTER_FOR or its plugin's definition has it for its type, else a fade. An instance of a doc whose
 * elements all come on with it one way (each enters at the doc's start, with one preset: a stamp's or a verdict's pop)
 * enters that way, as the library's templates and layouts place one.
 */
export const enterPreset = (el: DocElement, lib: Library): EnterPreset => {
  if (el.type === 'instance') {
    const inner = new Set(findLibraryDoc(lib, el.ref)?.elements.map((e) => (e.enter && !isCleared(e.enter) && e.enter.cue === null ? e.enter.preset : undefined)));
    const [p] = inner;
    if (inner.size === 1 && p && p !== 'none') return p;
  }
  return ENTER_FOR[el.type] ?? elementDef(el.type)?.enter ?? 'fade';
};

/**
 * Something added while parked on `cue` (activeCue's: none at the scene's start or in base mode) enters on it, as
 * enterPreset has it come on, unless it comes on at a cue of its own already.
 */
const enterOn = (el: DocElement, cue: string | null, lib: Library) => {
  if (cue && !el.enter) el.enter = { cue, preset: enterPreset(el, lib) };
};

/** The middle of what the canvas shows, and how far the camera has pushed in there (1: the whole frame). */
const view = (): { x: number; y: number; zoom: number } => {
  const s = st();
  const t = canvasTarget(s);
  if (!t) return { x: 960, y: 540, zoom: 1 };
  // In a scene with the camera pushed in, the middle of what is on screen is where the camera looks.
  const scene = t.kind === 'scene' && !s.baseEdit ? currentScene(s) : undefined;
  if (scene?.camera?.length) {
    const c = cameraAt(scene.camera, s.frame, 30, t.cueFrame);
    return { x: Math.round(c.x), y: Math.round(c.y), zoom: c.zoom };
  }
  return { x: Math.round(t.size.w / 2), y: Math.round(t.size.h / 2), zoom: 1 };
};

/** The middle of what the canvas shows: the stage, or a component's own frame. Where a click on a palette tile puts things. */
export const dropPoint = (): { x: number; y: number } => {
  const { x, y } = view();
  return { x, y };
};

/**
 * Where a click on library doc `ref`'s palette tile puts it: at its home (`home` on the doc: where it belongs on the
 * frame, as a layout's caption band or a badge's corner), on a scene or a layout while that is on screen; else in
 * the middle of what the canvas shows (dropPoint).
 */
export const homePoint = (ref: string): { x: number; y: number } => {
  const v = view();
  const t = canvasTarget(st());
  const home = findLibraryDoc(st().doc.library, ref)?.home;
  const full = t && home && t.kind !== 'library' ? true : !!t && !!home && t.size.w >= frameOf(st()).w;
  const shown = home && Math.abs(v.x - home.x) <= t!.size.w / 2 / v.zoom && Math.abs(v.y - home.y) <= t!.size.h / 2 / v.zoom;
  return home && full && shown ? { x: home.x, y: home.y } : { x: v.x, y: v.y };
};

/** Whether library doc `ref` places `id`, itself or anywhere inside. */
const places = (ref: string, id: string, seen = new Set<string>()): boolean => {
  if (ref === id) return true;
  if (seen.has(ref)) return false;
  seen.add(ref);
  const doc = findLibraryDoc(st().doc.library, ref);
  return !!doc?.elements.some((e) => e.type === 'instance' && places(e.ref, id, seen));
};

export const addElements = (els: DocElement[], opts: { enterAtCue?: boolean; atBottom?: boolean } = {}) => {
  const s = st();
  const t = canvasTarget(s);
  if (!t) return;
  // A layout or component can't hold anything that holds it: it would draw itself forever.
  const self = t.kind === 'library' ? currentLibId() : null;
  if (self) {
    const loops = els.filter((e) => e.type === 'instance' && places(e.ref, self));
    if (loops.length) {
      const names = loops.map((e) => (e.type === 'instance' ? (findLibraryDoc(s.doc.library, e.ref)?.name ?? e.ref) : ''));
      s.flash(`Left out ${names.join(', ')}: ${names.length > 1 ? 'they contain' : 'it contains'} the one you are editing, so it would draw itself forever.`);
      els = els.filter((e) => !loops.includes(e));
      if (!els.length) return;
    }
  }
  const cue = activeCue(s, t);
  withTarget((list) => {
    for (const el of els) {
      if (opts.enterAtCue !== false) enterOn(el, cue, s.doc.library);
      if (opts.atBottom) list.unshift(el);
      else list.push(el);
    }
  });
  s.select(els.map((e) => e.id));
};

/**
 * A new element of a type at (x, y), at its default size, or, going into a frame too small for that (a component's
 * own, 600 by 600 when new), as big as fits inside it with a margin when its definition draws at its box's size.
 */
export const newElement = (type: ElementType | (string & {}), x: number, y: number, extra?: Partial<DocElement>): DocElement => {
  const el = makeElement(type, x, y, extra);
  const t = canvasTarget(st());
  const def = elementDef(el.type);
  // Only one that says how it shrinks or keeps an aspect: anything else lands at its own size, as it always has.
  if (!t || !def || (!def.shrink && !def.heightFor)) return el;
  const k = Math.min(1, (t.size.w * 0.9) / el.w, (t.size.h * 0.9) / el.h);
  if (k >= 1) return el;
  const shrunk = def.shrink?.(el as AnyElement, k);
  if (shrunk) return Object.assign(el, shrunk);
  el.w = Math.round(el.w * k);
  el.h = def.heightFor ? def.heightFor(el as AnyElement, el.w) : Math.round(el.h * k);
  return el;
};

/** A palette drop at stage point (x, y). An asset library's tile is handled by `dropAsset`. */
export const addFromPayload = (p: DragPayload, x: number, y: number) => {
  const s = st();
  const lib = s.doc.library;
  if (p.kind === 'element') return addElements([newElement(p.type, x, y)]);
  if (p.kind === 'library') {
    const doc = findLibraryDoc(lib, p.ref);
    if (!doc) return;
    const t = canvasTarget(s);
    const inst = makeInstance(doc, x, y);
    // A component going into a smaller frame (another component's) fits inside it with a margin. A layout fills
    // whatever it goes into, as it always has.
    if (t && doc.kind === 'component' && (inst.w > t.size.w * 0.9 || inst.h > t.size.h * 0.9)) {
      const k = Math.min((t.size.w * 0.9) / inst.w, (t.size.h * 0.9) / inst.h);
      inst.w *= k;
      inst.h *= k;
      inst.x = x;
      inst.y = y;
    }
    // Internal cues with the same name as one of this scene's cues map onto it, unless that cue comes before the
    // instance does (it enters on the parked cue): what is timed to it would all come on at once with the entrance.
    // Unmapped, it plays a beat after the entrance, so a later one of the doc's cues mapped onto a cue before that beat
    // would play ahead of it: that one stays unmapped too.
    if (t) {
      const enters = t.cueFrame(activeCue(s, t));
      const map: Record<string, CueRef> = {};
      const when = instanceCue({ ...inst, cueMap: map }, doc.cues, enters, t.cueFrame);
      let floor = enters;
      for (const c of doc.cues) {
        if (t.cueOrder.includes(c) && t.cueFrame(c) >= floor) map[c] = c;
        else floor = Math.max(floor, when(c));
      }
      inst.cueMap = map;
    }
    // A full-frame layout on from the start goes under what is already there, as a backdrop for it. One that comes on at
    // the parked cue lands on top, as anything else added there does: it comes on over what is on screen by then.
    return addElements([inst], { atBottom: doc.kind === 'layout' && (!t || activeCue(s, t) === null) });
  }
  if (p.kind === 'template') return applyTemplate(p.ref);
};

/** When an instance comes on, by the clock `cueFrame` keeps. */
export const entersAt = (inst: InstanceEl, cueFrame: (c: CueRef) => number) => (inst.enter ? cueFrame(inst.enter.cue) + (inst.enter.delay ?? 0) : cueFrame(null));

/** The doc cues an instance maps onto a cue that lands before it comes on: they fire with its entrance instead. */
export const earlyMaps = (inst: InstanceEl, cueFrame: (c: CueRef) => number): string[] =>
  Object.entries(inst.cueMap ?? {})
    .filter(([, to]) => typeof to === 'string' && cueFrame(to) < entersAt(inst, cueFrame))
    .map(([c]) => c);

/** Start picking a word in the VO strip for internal cue `cue` of the scene's instance at `path`; on the one being picked, stop. */
export const pickCueWords = (path: string, cue: string) => {
  const s = st();
  const now = s.cuePick;
  s.setCuePick(now?.path === path && now.cue === cue ? null : { path, cue, from: cue });
};

/**
 * Esc on the stage. A pick stops first, a cue pick or an asset pick, and the selection stays, to pick again, map a cue in
 * its list or fill it another way; the next Esc deselects.
 */
export const escapeStage = () => {
  const s = st();
  if (s.cuePick) return s.setCuePick(null);
  if (s.assetPick) return s.setAssetPick(null);
  s.select([]);
};

/**
 * The shelf cues a paste or a template put there in this session, by the cue's own entry in the scene: a pasted copy's
 * cues, mapped onto the scene before's, and a template's not in the VO. A pick, a select or a cue field (ShelfRule
 * `recued`) that leaves one with nothing waiting takes it off the shelf. Any other shelf cue stays, as dropUnplaced
 * keeps one that wasn't placed: the author may have put it there. One from before the editor was opened can't be told
 * from the author's, nor one whose entry was edited since (an offset set), so it stays.
 */
const pastedShelf = new WeakSet<object>();

/** What the flash says of shelf cues a mapping or a cue field left with nothing waiting on them. */
const leftOnShelf = (cue: string | string[]) => {
  const cs = [cue].flat();
  const them = cs.length > 1 ? 'them' : 'it';
  return `${cs.map((c) => `@${c}`).join(', ')} ${cs.length > 1 ? 'stay' : 'stays'} on the shelf with nothing waiting on ${them}: × there deletes ${them}.`;
};

/**
 * Map an instance's doc cue `c` onto a cue of what it sits in (null: with its entrance; undefined: auto). In a scene, the
 * shelf cue it was on goes when nothing else waits there and a paste or a template put it there (pastedShelf): a pasted copy's,
 * mapped onto the scene before's cues, would sit on the shelf as "nothing waits". Any other stays, and the flash says
 * so; it is returned, for a pick to say the same.
 */
export const mapInstanceCue = (path: string, c: string, to: CueRef | undefined): string | undefined => {
  if (path.includes('/')) {
    patchBase(path, (e) => {
      if (e.type !== 'instance') return;
      const m = { ...(e.cueMap ?? {}) };
      if (to === undefined) delete m[c];
      else m[c] = to;
      e.cueMap = m;
    });
    return undefined;
  }
  const sceneId = st().mode === 'stage' ? st().sceneId : null;
  let left: string | undefined;
  withTarget((els, _t, d) => {
    const e = els.find((o) => o.id === path);
    if (e?.type !== 'instance') return;
    const was = e.cueMap?.[c];
    const m = { ...(e.cueMap ?? {}) };
    if (to === undefined) delete m[c];
    else m[c] = to;
    e.cueMap = m;
    const sc = sceneId ? d.lesson?.scenes[sceneId] : undefined;
    if (!sc || typeof was !== 'string' || was === to || !sc.cues[was] || sc.timing.frames[was] !== undefined || waitsOn(sc, docsIn(d.library)).has(was)) return;
    const info = sc.cues[was];
    if (pastedShelf.has(isDraft(info) ? original(info)! : info)) delete sc.cues[was];
    else left = was;
  });
  if (left) st().flash(leftOnShelf(left));
  return left;
};

/**
 * A word clicked in the VO strip while picking (cuePick): the instance's internal cue maps onto the cue already on that
 * word, or onto a new one put there, named as Alt-click names it. One undo step. The pick moves on to the next of the
 * doc's cues still waiting for a word (awaitsWord: on auto, or a pasted copy's on the shelf), in its order, coming
 * round to those before; with none left, it stops. The playhead stays where it is.
 */
export const pickWord = async (blockIndex: number, offset: number): Promise<string | null> => {
  const s = st();
  const pick = s.cuePick;
  const sceneId = s.sceneId;
  const t = canvasTarget(s);
  const inst = t?.elements.find((e) => e.id === pick?.path);
  const doc = inst?.type === 'instance' ? findLibraryDoc(s.doc.library, inst.ref) : undefined;
  const sec = sceneSection(s.doc.script, sceneId);
  if (!pick || !sceneId || !t || t.kind !== 'scene' || !doc || !sec) {
    s.setCuePick(null);
    return null;
  }
  const end = historyEnd();
  const cue = cueOnWord(sec, blockIndex, offset) ?? (await putCue(sceneId, blockIndex, offset));
  if (!cue) return null;
  // Stopped, or picking for another cue, while an approved paragraph's question was up: the cue is placed, not mapped.
  const still = st().cuePick;
  if (still?.path !== pick.path || still.cue !== pick.cue) return cue;
  const left = mapInstanceCue(pick.path, pick.cue, cue);
  oneStep(end);
  const now = canvasTarget(st());
  const mapped = now?.elements.find((e) => e.id === pick.path);
  const placed = st().doc.lesson?.scenes[sceneId]?.timing.frames ?? {};
  if (!now || mapped?.type !== 'instance') return cue;
  // Mapped out of order, the cues before this one can still be waiting: the pick comes round to them.
  const next = doc.cues[nextRound(doc.cues, doc.cues.indexOf(pick.cue), (c) => awaitsWord(mapped, c, placed))];
  st().setCuePick(next ? { ...pick, cue: next } : null);
  const early = earlyMaps(mapped, now.cueFrame).includes(pick.cue);
  st().flash(
    `@${pick.cue} → @${cue}${early ? ', before it comes on: it fires with its entrance' : ''}.${next ? ` Now a word for @${next}.` : ' That was the last of its cues waiting for a word.'}${left ? ` ${leftOnShelf(left)}` : ''}`,
  );
  return cue;
};

const currentLibId = () => {
  const s = st();
  return s.mode === 'layouts' ? s.libSel.layout : s.mode === 'components' ? s.libSel.component : null;
};

/* ------------------------------------------------------------------ assets */

/** Whether the canvas still shows what it did in `then` (the video, step, scene or library doc): where an answer that took a while belongs. */
const stillShows = (then: ReturnType<typeof st>, t: CanvasTarget) => {
  const now = st();
  const c = canvasTarget(now);
  return now.lessonId === then.lessonId && !!c && c.kind === t.kind && now.mode === then.mode && now.sceneId === then.sceneId && (t.kind === 'scene' || currentLibDoc(now)?.id === currentLibDoc(then)?.id);
};

/** The field of a new element that holds an asset's key: a media element's file, else the field its slot fills. */
const assetField = (type: string): string | undefined => (type === 'image' || type === 'video' || type === 'audio' ? 'src' : slotOf(type)?.field);

/**
 * Put an entry of an asset library on the canvas. Dropped on something that takes that kind of asset (an element, one
 * of its places, a slot), it fills it; on empty stage, it becomes a new element of the kind's own type
 * (`AssetKind.element`). Its file downloads on first use. `id` is the library's id for the entry, or `{ key }` for one
 * the project already has.
 */
export const dropAsset = async (asset: string, id: string | { key: string }, hitPath: string | null, x: number, y: number, partKey?: string): Promise<boolean> => {
  const s = st();
  const kind = assetKind(asset);
  const what = (kind?.label ?? 'asset').toLowerCase();
  const target = s.assetPick?.asset === asset ? s.assetPick : null;
  const t = canvasTarget(s);
  if (!t) return false;
  // A click on a tile with one empty element selected fills it, rather than adding another beside it.
  const lone = s.selection.length === 1 ? t.elements.find((e) => e.id === s.selection[0]) : undefined;
  const loneTargets = lone ? picksOf(lone, asset)?.targets(lone, lone) : undefined;
  const loneEmpty = !!lone && loneTargets?.length === 1 && loneTargets[0].value === null;
  // Dropped on a place with no pick under way: that place, as a click there picks it (a layout's, its slot).
  const into = target ?? (hitPath && partKey !== undefined ? ({ kind: 'part', asset, path: hitPath, key: partKey } as const) : hitPath ? pickAt(t, hitPath, asset, activeCue(s, t), x, y) : null);
  const path = into?.path ?? hitPath ?? (loneEmpty ? lone.id : null);
  const fill = path ? fillerFor(path, t, asset, into) : null;
  let placeholder: string | null = null;
  // What Ctrl+Shift+Z would redo: the placeholder's step throws it away, and a drop that leaves no step gives it back.
  const future = st().future;
  const made = kind?.element;
  if (!fill) {
    if (!made || !assetField(made)) {
      s.flash(`Nothing here takes a ${what}: drop it on something that does.`);
      return false;
    }
    // A click (not a drop) lands mid-stage: repeated clicks make a row, an element's width and a gap apart, right of the
    // first and then left of it while they fit on the frame; past that, each lands a little down and right of the last.
    const el = newElement(made, x, y, { name: 'loading…' });
    const taken = (px: number, py: number) => t.elements.some((e) => Math.abs(e.x - px) < 40 && Math.abs(e.y - py) < 40);
    const step = el.w + 20;
    const half = el.w / 2 + 20;
    const spots = [el.x];
    for (let k = 1; el.x + k * step <= t.size.w - half; k++) spots.push(el.x + k * step);
    for (let k = 1; el.x - k * step >= half; k++) spots.push(el.x - k * step);
    const free = spots.find((px) => !taken(px, el.y));
    if (free !== undefined) el.x = free;
    else
      for (let i = 0; i < 24 && taken(el.x, el.y); i++) {
        el.x += 30;
        el.y += 30;
      }
    placeholder = el.id;
    addElements([el]);
  }
  // Undo steps once the placeholder is in: the fill that follows joins its step, so one undo takes the element away.
  const end = historyEnd();
  // The doc the drop began from, as the history holds it. A change from disk taken in meanwhile (or a take put in use)
  // re-makes it, and `future` from before then would put back what that change replaced (store.ts `runDropped`).
  const from = st().past.at(-1);
  // Nothing else edited since the placeholder went in: its step is the one before the last.
  const alone = () => {
    const d = st().past.at(-2);
    return !!placeholder && !!d && stepOf(d) === end;
  };
  // The file may take a while: the fill goes where it was dropped, even if the person has moved on since.
  const lesson = s.lessonId;
  const here = () => stillShows(s, t);
  const onDropped = (fn: (els: DocElement[]) => void, coalesce?: string) =>
    st().edit((d) => {
      if (st().lessonId !== lesson) return;
      const els = t.mutate(d);
      if (els) fn(els);
    }, coalesce);
  // First use of an asset downloads its file: say so if it takes a moment.
  const slow = setTimeout(() => s.flash(`Fetching the ${what}…`), 300);
  try {
    // A library id downloads the file on first use; a key is already here.
    const key = typeof id === 'string' ? await ensureAssetKey(asset, id) : id.key;
    clearTimeout(slow);
    if (fill && !here()) {
      s.flash(`The ${what} arrived after you moved on: pick it again there`);
      return false;
    }
    if (fill) {
      const fills = slotFills;
      fill(key);
      // Filled something that isn't on screen yet: say when it is, rather than show nothing. A slot says it of the slot
      // filled (setSlotAsset), by the parts that show it; anything else by itself and each instance it is inside.
      const now = canvasTarget(st()) ?? t;
      if (path && slotFills === fills) filledLater(now, comesOn(now, path));
    } else {
      onDropped((els) => {
        const el = els.find((e) => e.id === placeholder);
        const field = el && assetField(el.type);
        if (el && field) {
          (el as unknown as Record<string, unknown>)[field] = key;
          delete el.name;
        }
      }, `asset-${placeholder}`);
      // Nothing else edited in between: the placeholder's own step goes, and undo goes straight to before the drop.
      if (alone()) useStore.setState({ past: st().past.slice(0, -1) });
    }
    return true;
  } catch (e) {
    clearTimeout(slow);
    s.flash(`Could not fetch that ${what}: ${(e as Error).message}`);
    if (placeholder) {
      onDropped((els) => {
        const i = els.findIndex((e) => e.id === placeholder);
        if (i >= 0) els.splice(i, 1);
      });
      // Nothing else edited in between: the drop leaves no step, rather than one that brings back an empty element. The
      // doc is the one from before it, which is still that step's: what it did outside (a slot renamed in other videos)
      // and the clashes it settled are kept by that object, and undo looks for them there. Changed meanwhile by what
      // is no step (words for a take re-timing the scene), it is the doc as it is now, carrying that step. What was undone
      // before the drop can be redone again only from the very doc it was undone to; re-made meanwhile, the redo
      // history stays as the store has it.
      if (alone()) {
        const [p0, now] = [st().past.at(-2)!, st().doc];
        useStore.setState({ doc: sameDoc(p0, now) ? p0 : carrySettled(p0, now), past: st().past.slice(0, -2), ...(p0 === from ? { future } : {}) });
      }
    }
    return false;
  }
};

/** A picture file's own size in pixels, or null where it doesn't say (an SVG with only a viewBox). */
const pictureSize = (file: File) =>
  new Promise<{ w: number; h: number } | null>((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const done = (size: { w: number; h: number } | null) => {
      URL.revokeObjectURL(url);
      resolve(size);
    };
    img.onload = () => done(img.naturalWidth && img.naturalHeight ? { w: img.naturalWidth, h: img.naturalHeight } : null);
    img.onerror = () => done(null);
    img.src = url;
  });

/** The share of the frame a dropped picture may take: a bigger one lands smaller, for Fill frame to grow. */
const PICTURE_SHARE = 0.6;

/**
 * Picture files dropped on the canvas. Each is saved in public/images/ (the same picture dropped again is the file it was
 * saved as) and put on as an image at its own size, or as much of it as fits in PICTURE_SHARE of the frame, each a little
 * down and right of the one before. One picture dropped on an image changes what that image shows instead.
 */
export const dropImages = async (files: File[], hitPath: string | null, x: number, y: number) => {
  const s = st();
  const t = canvasTarget(s);
  if (!t) return;
  const pictures = files.filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|svg)$/i.test(f.name));
  const others = files.filter((f) => !pictures.includes(f)).map((f) => f.name);
  const notPictures = others.length ? `${listed(others)} ${others.length > 1 ? "aren't pictures" : "isn't a picture"}.` : '';
  if (!pictures.length) return s.flash(`Nothing to put on: ${notPictures}`);
  const hit = hitPath ? resolvePath(t.elements, hitPath, s.doc.library) : null;
  const into = pictures.length === 1 && hit?.type === 'image' ? hitPath : null;
  const saved = await Promise.all(
    pictures.map(async (f) => {
      try {
        const [r, size] = await Promise.all([api.importImage(f), pictureSize(f)]);
        return { ...r, size };
      } catch (e) {
        return { error: `${f.name}: ${(e as Error).message}` };
      }
    }),
  );
  const ok = saved.flatMap((r) => ('src' in r ? [r] : []));
  const failed = saved.flatMap((r) => ('error' in r ? [r.error] : []));
  const where = ok.length === 1 ? `${ok[0].created ? 'Saved as' : 'Already saved as'} public/${ok[0].src}.` : ok.length ? `Saved in public/images.` : '';
  const said = [failed.length ? `Couldn't save ${failed.join('; ')}.` : '', notPictures].filter(Boolean).join(' ');
  if (!ok.length) return s.flash(said);
  if (!stillShows(s, t)) return s.flash(`${where} It arrived after you moved on: drop it again there.`);
  if (into) patchElement(into, { props: { src: ok[0].src } });
  else
    addElements(
      ok.map(({ src, size }, i) => {
        const k = size ? Math.min(1, (t.size.w * PICTURE_SHARE) / size.w, (t.size.h * PICTURE_SHARE) / size.h) : 1;
        const el = newElement('image', x + 40 * i, y + 40 * i, { src, ...(size ? { w: Math.round(size.w * k), h: Math.round(size.h * k) } : {}) });
        // Dropped near an edge, it moves in until it is all on the frame.
        el.x = Math.round(Math.min(Math.max(el.x, el.w / 2), t.size.w - el.w / 2));
        el.y = Math.round(Math.min(Math.max(el.y, el.h / 2), t.size.h - el.h / 2));
        return el;
      }),
    );
  s.flash([where, said].filter(Boolean).join(' '));
};

/**
 * A stage point in the frame of the doc that holds part `path` of an instance (at any depth), as each instance draws
 * its doc: scaled to the instance's width from its top-left corner, then turned and scaled with it about its centre.
 * The top instance as it stands at `cue`, the ones inside it where their doc places them. Null off a path.
 */
export const pointInPart = (els: DocElement[], path: string, lib: Library, cue: CueRef, t: Clock, x: number, y: number): { x: number; y: number } | null => {
  const ids = path.split('/');
  let p = { x, y };
  for (let d = 1; d < ids.length; d++) {
    const at = ids.slice(0, d).join('/');
    const el = d === 1 ? els.find((e) => e.id === at) : resolvePath(els, at, lib);
    if (el?.type !== 'instance') return null;
    const doc = findLibraryDoc(lib, el.ref);
    if (!doc) return null;
    const tf = d === 1 ? editPose(el, cue, t).tf : el;
    const a = (-tf.rotation * Math.PI) / 180;
    const dx = (p.x - tf.x) / (tf.scale || 1);
    const dy = (p.y - tf.y) / (tf.scale || 1);
    const s = tf.w / doc.size.w;
    p = { x: (dx * Math.cos(a) - dy * Math.sin(a) + tf.w / 2) / s, y: (dx * Math.sin(a) + dy * Math.cos(a) + tf.h / 2) / s };
  }
  return p;
};

/** A point in the frame of the doc that holds part `path` of an instance, on the stage: pointInPart the other way. */
export const pointOnStage = (els: DocElement[], path: string, lib: Library, cue: CueRef, t: Clock, x: number, y: number): { x: number; y: number } | null => {
  const ids = path.split('/');
  let p = { x, y };
  for (let d = ids.length - 1; d >= 1; d--) {
    const at = ids.slice(0, d).join('/');
    const el = d === 1 ? els.find((e) => e.id === at) : resolvePath(els, at, lib);
    if (el?.type !== 'instance') return null;
    const doc = findLibraryDoc(lib, el.ref);
    if (!doc) return null;
    const tf = d === 1 ? editPose(el, cue, t).tf : el;
    const a = (tf.rotation * Math.PI) / 180;
    const s = tf.w / doc.size.w;
    const [qx, qy] = [p.x * s - tf.w / 2, p.y * s - tf.h / 2];
    p = { x: tf.x + (qx * Math.cos(a) - qy * Math.sin(a)) * (tf.scale || 1), y: tf.y + (qx * Math.sin(a) + qy * Math.cos(a)) * (tf.scale || 1) };
  }
  return p;
};

/**
 * What part `path` of an instance (at any depth) sits in, as the stage draws it: the scale and turn of every instance
 * around it, multiplied and added down the path (the top one as it stands at `cue`, the ones inside where their doc
 * places them, with their use's overrides), and the slot fills in scope there, instanceFills down the chain from
 * `args` at the top. Null off a path, or for a path with no instance around it.
 */
export const partFrame = (els: DocElement[], path: string, lib: Library, cue: CueRef, t: Clock, args: Record<string, unknown> = {}): { k: number; turn: number; fills: Fills } | null => {
  const ids = path.split('/');
  if (ids.length < 2) return null;
  let list = els;
  let overrides: Record<string, Partial<DocElement>> | undefined;
  let k = 1;
  let turn = 0;
  let fills: Fills = { args, emptied: NONE_EMPTIED };
  for (let d = 0; d < ids.length - 1; d++) {
    const found = list.find((e) => e.id === ids[d]);
    const el = found && withOverride(found, overrides?.[ids[d]]);
    if (el?.type !== 'instance') return null;
    const doc = findLibraryDoc(lib, el.ref);
    if (!doc) return null;
    const tf = d === 0 ? editPose(el, cue, t).tf : el;
    k *= (tf.w / doc.size.w) * tf.scale;
    turn += tf.rotation;
    fills = instanceFills(doc.params, el.args, fills.args, fills.emptied);
    overrides = el.overrides;
    list = doc.elements;
  }
  return { k, turn, fills };
};

/** How many slot fills setSlotAsset has made: a drop whose fill went through it leaves the flash to it. */
let slotFills = 0;

/**
 * Fill asset slot `param` of the instance at `path` (one inside another, in that use's override) with `key`, null for
 * empty, undefined for its default. A slot holds one value for the whole scene: parked on a cue, while the instance is
 * already on screen, it changes from the start rather than at the cue, and what it showed before the cue goes too. A
 * per-cue slot would be a second timeline inside every layout, so the flash says so and how to time it instead.
 * `asset`: the kind, for what the flash calls a key.
 */
export const setSlotAsset = (path: string, param: string, key: string | null | undefined, asset?: string) => {
  const s = st();
  const t = canvasTarget(s);
  const shown = (e: DocElement | undefined) => {
    if (e?.type !== 'instance') return undefined;
    const doc = findLibraryDoc(s.doc.library, e.ref);
    const v = e.args[param] !== undefined ? e.args[param] : doc?.params.find((p) => p.name === param)?.default;
    if (v !== undefined) return v;
    // Filled by neither, it shows what its own element holds (as this use overrides it), as the renderer draws it.
    return heldFor(s.doc.library, doc, e.overrides, param) ?? null;
  };
  const inst = t ? resolvePath(t.elements, path, s.doc.library) : undefined;
  const kind = asset ?? (inst?.type === 'instance' ? findLibraryDoc(s.doc.library, inst.ref)?.params.find((p) => p.name === param)?.kind : undefined);
  const was = shown(inst);
  patchBase(path, (e) => {
    if (e.type !== 'instance') return;
    const args = { ...e.args };
    if (key === undefined) delete args[param];
    else args[param] = key;
    e.args = args;
  });
  const now = canvasTarget(st());
  const top = now?.elements.find((e) => e.id === splitPath(path).top);
  const cue = now ? activeCue(st(), now) : null;
  const is = now ? shown(resolvePath(now.elements, path, st().doc.library)) : undefined;
  slotFills++;
  if (!now || !top || is === was) return;
  // Said where a part that shows the slot is on screen before the cue: one that comes on at it or after shows nothing
  // changed. An asset put in a slot that shows only later says when it does, as a loose element filled before its entrance.
  if (!cue || !slotOnBefore(now, path, param, cue, t ?? undefined)) {
    if (typeof key === 'string' && !assetKind(kind ?? '')?.specials?.some((x) => x.value === key)) filledLater(now, slotComesOn(now, path, param, t ?? undefined));
    return;
  }
  const holds = is ? `shows ${assetShows(kind, is)}` : 'is empty';
  const act = !is ? 'empty it' : 'change it';
  const gone = was ? `no longer shows ${assetShows(kind, was)}` : 'is no longer empty';
  s.flash(`${param} ${holds} for the whole scene, so it ${gone} before @${cue}: a slot can't change at a cue. Detach ${layerName(top, s.doc.library)} to ${act} at @${cue}.`);
};

/**
 * Every use of library doc `ref` open here (in this video's scenes and inside the library's docs), with where it is:
 * the instance, and an override of it inside another instance (rekey.ts `usesIn`).
 */
const usesWhere = (d: Docs, ref: string): { use: Use; where: string }[] => {
  const out: { use: Use; where: string }[] = [];
  for (const sc of Object.values(d.lesson?.scenes ?? {})) for (const { use } of usesIn(sc.elements, d.library, ref)) out.push({ use, where: `“${sc.title}”` });
  for (const lib of [d.library.layouts, d.library.components, d.library.templates])
    for (const x of Object.values(lib)) for (const { use } of usesIn(x.elements, d.library, ref)) out.push({ use, where: `“${x.name}”` });
  return out;
};

/** Every use open here of another doc that passes a slot on to library doc `ref` (rekey.ts `passingIn`), with where it is. */
const passingWhere = (d: Docs, ref: string): { use: Use; of: string; where: string }[] => {
  const out: { use: Use; of: string; where: string }[] = [];
  for (const sc of Object.values(d.lesson?.scenes ?? {})) for (const u of passingIn(sc.elements, d.library, ref)) out.push({ ...u, where: `“${sc.title}”` });
  for (const lib of [d.library.layouts, d.library.components, d.library.templates])
    for (const x of Object.values(lib)) for (const u of passingIn(x.elements, d.library, ref)) out.push({ ...u, where: `“${x.name}”` });
  return out;
};

/**
 * Rename library doc `id`. An instance still named after the doc (as one was named when placed) takes no name of its
 * own from then on, so it follows the doc's name, this rename and the next.
 */
export const renameLibDoc = (kind: 'layout' | 'component', id: string, name: string) => {
  const was = st().doc.library[kind === 'layout' ? 'layouts' : 'components'][id]?.name;
  if (was === undefined || was === name) return;
  st().edit((d) => {
    const doc = d.library[kind === 'layout' ? 'layouts' : 'components'][id];
    if (!doc) return;
    doc.name = name;
    const lists = [...Object.values(d.lesson?.scenes ?? {}), ...Object.values(d.library.layouts), ...Object.values(d.library.components), ...Object.values(d.library.templates)];
    for (const x of lists) for (const e of x.elements) if (e.type === 'instance' && e.ref === id && e.name === was) delete e.name;
  });
  // Uses saved in another video with the old name as their own keep it: that video isn't open to change.
  const here = st().lessonId;
  void api
    .libraryUsage(id)
    .then(({ uses }) => {
      const stale = uses.filter((u) => u.lesson && u.lesson !== here && u.names?.includes(was));
      const lessons = [...new Set(stale.map((u) => u.lesson as string))];
      if (lessons.length) st().flash(`${lessons.join(', ')} still call${lessons.length === 1 ? 's' : ''} it “${was}” in ${stale.length} scene${stale.length === 1 ? '' : 's'}. Clear the Name of those uses there and they follow “${name}”.`);
    })
    .catch(() => {});
};

/** Videos and their scenes, for a flash: `ZZ58 (“S1”)`, `ZZ58 (“S1”, “S2”) and ZZ59 (“S3”)`. */
const lessonsText = (ls: RekeyLesson[]) => {
  const xs = ls.map((l) => `${l.id} (${l.scenes.map((x) => `“${x}”`).join(', ')})`);
  return xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : (xs[0] ?? '');
};

/** The open video's scenes whose uses hold `r`'s old name: the locked editor's server refuses if it isn't its video. */
const heldHere = (d: Docs, r: Rekey): string[] => {
  const doc = findLibraryDoc(d.library, r.ref);
  const docOf = docsIn(d.library);
  const held = (els: DocElement[]) => usesIn(els, d.library, r.ref).some(({ use }) => holds(use, doc, r, docOf)) || passingIn(els, d.library, r.ref).some(({ use, of }) => passHolds(use, of, r, docOf));
  return Object.entries(d.lesson?.scenes ?? {}).flatMap(([id, sc]) => (held(sc.elements) ? [sc.title || id] : []));
};

/** A rename or removal the server refused, or couldn't be asked about, as the flash says it. */
const refusal = (r: Rekey, e: unknown): string => {
  const what = r.kind === 'slot' ? `Slot “${r.from}”` : `@${r.from}`;
  const body = e instanceof ApiError ? (e.body as { kind?: string; lessons?: RekeyLesson[] }) : undefined;
  if (body?.kind === 'timed') return `${what} is still in use: its override or slot words in ${lessonsText(body.lessons ?? [])}. Move it to another cue first, then remove it.`;
  const not = `${what} isn't ${r.to !== null ? 'renamed' : r.kind === 'slot' ? 'deleted' : 'removed'}`;
  if (body?.kind === 'owner') return `${not}. ${(e as Error).message}.`;
  // No answer at all: the request's own message says only that, so it isn't quoted after it.
  if (!(e instanceof ApiError)) return `${not}: the other videos using it follow through the editor's server, which didn't answer. Is \`vo-studio editor\` still running?`;
  return `${not}: the other videos using it follow through the editor's server, which didn't answer (${(e as Error).message}).`;
};

/** The same video named twice (two slots removed in one step): once, with each scene once. */
const mergeLessons = (ls: RekeyLesson[]): RekeyLesson[] => {
  const by = new Map<string, Set<string>>();
  for (const l of ls) for (const x of l.scenes) by.set(l.id, (by.get(l.id) ?? new Set()).add(x));
  return [...by].map(([id, scenes]) => ({ id, scenes: [...scenes] }));
};

/**
 * What one step's renames did in the videos that aren't open: undone, the server puts those uses back, the last
 * first, so each finds them as it left them; redone, it renames them again in order. One call at a time.
 */
const outsideFor = (done: { r: Rekey; op: string | null }[], skip: string | undefined): Outside => {
  const ops = done.map((x) => ({ ...x }));
  let chain: Promise<void> = Promise.resolve();
  const then = (f: () => Promise<void>) => (chain = chain.then(f));
  return {
    undo: () =>
      then(async () => {
        for (const x of [...ops].reverse()) {
          const was = x.op;
          x.op = null;
          if (!was) continue;
          try {
            const res = await api.rekeyUndo(was);
            if (res.kept.length) st().flash(`Undone, but not in ${lessonsText(res.kept)}: changed since, so put back by hand.`);
          } catch (e) {
            st().flash(`Undone here only: ${(e as Error).message}.`);
          }
        }
      }),
    redo: () =>
      then(async () => {
        for (const x of ops)
          try {
            x.op = (await api.rekey({ ...x.r, skip })).op;
          } catch (e) {
            st().flash(`Redone here only. ${refusal(x.r, e)}`);
          }
      }),
  };
};

/**
 * Rename or remove slots or internal cues everywhere their docs are used. The server rewrites every saved video but
 * the open one first, a rekey at a time; then `edit` makes the change here (the doc, the open video, the library) as
 * one undo step, whose undo puts theirs back too. If the server won't do any one of them (the locked editor and a
 * video it didn't make, a cue still timed to elsewhere) or can't be reached, nothing changes, what it did for the ones
 * before is put back, and the flash says why. The videos it rewrote, or null.
 */
const rekeyEverywhere = async (rs: Rekey[], edit: () => void): Promise<RekeyLesson[] | null> => {
  const lessonId = st().lessonId;
  const skip = lessonId ?? undefined;
  const done: { r: Rekey; op: string | null; lessons: RekeyLesson[] }[] = [];
  const putBack = async () => {
    for (const x of [...done].reverse()) if (x.op) await api.rekeyUndo(x.op).catch(() => undefined);
  };
  for (const r of rs)
    try {
      done.push({ r, ...(await api.rekey({ ...r, skip, here: heldHere(st().doc, r).length > 0 })) });
    } catch (e) {
      await putBack();
      st().flash(refusal(r, e));
      return null;
    }
  const before = st().doc;
  // Another video opened meanwhile, or the edit finds nothing to change: the server's rewrite goes back.
  if (st().lessonId === lessonId) edit();
  const made = st().doc;
  if (made === before) {
    void putBack();
    return null;
  }
  if (done.some((x) => x.op)) markOutside(made, outsideFor(done, skip));
  return mergeLessons(done.flatMap((x) => x.lessons));
};

/** An edit to library doc `doc`, open or not by the time it lands: its parameters follow its slots, as withTarget keeps them. */
const editDoc = (doc: LibraryDoc, fn: (x: LibraryDoc, d: Docs) => void) =>
  st().edit((d) => {
    const x = d.library[doc.kind === 'layout' ? 'layouts' : 'components'][doc.id];
    if (!x) return;
    fn(x, d);
    syncParams(x);
  });

/**
 * Slot and cue renames, one at a time. Each waits on the server before it changes anything here, so one typed while
 * another is on its way would work from the name that one is taking away: its fills left under the first's new name,
 * the slot's default lost, a cue's rename dropped. In turn, each starts from what the one before made.
 */
let renaming: Promise<unknown> = Promise.resolve();
let renamesWaiting = 0;
/** What a cue rename since the queue was last empty made of a name (`ref name` → new name), for one typed over it. */
const cueRenamed = new Map<string, string>();
const inTurn = <T>(f: () => Promise<T>): Promise<T> => {
  renamesWaiting++;
  const run = renaming.then(f);
  renaming = run
    .catch(() => undefined)
    .finally(() => {
      if (--renamesWaiting === 0) cueRenamed.clear();
    });
  return run;
};

/**
 * Change a slot name in the layout or component being edited (`apply` makes the change). A name that no longer
 * appears anywhere in the doc was renamed, not removed: its parameter keeps its place and default, and every use of the
 * doc, in every video, fills it under the new name. One cleared (no name) is deleted, its fills with it: see
 * deleteSlots. A name the doc has already is refused: the two slots would be one, and one's fills lost.
 */
export const renameSlot = (old: string | undefined, next: string | undefined, apply: (els: DocElement[]) => void): Promise<boolean> => {
  const doc = currentLibDoc(st());
  return doc ? inTurn(() => renameSlotNow(doc.id, old, next, apply)) : Promise.resolve(false);
};

const renameSlotNow = async (id: string, shown: string | undefined, next: string | undefined, apply: (els: DocElement[]) => void): Promise<boolean> => {
  // As the renames before this one left it.
  const doc = findLibraryDoc(st().doc.library, id);
  if (!doc) return false;
  // Worked out on a copy: which name the edit leaves on nothing in the doc. The field may show a name a rename queued
  // before this one has taken since; the name this edit takes away is the one renamed.
  const trial = structuredClone(doc.elements);
  apply(trial);
  const had = slotsIn(doc.elements).map((x) => x.name);
  const left = new Set(slotsIn(trial).map((x) => x.name));
  const gone = had.filter((n) => !left.has(n));
  const old = shown !== undefined && had.includes(shown) ? shown : gone.length === 1 ? gone[0] : shown;
  if (!old || old === next || !gone.includes(old)) {
    editDoc(doc, (x) => apply(x.elements));
    return true;
  }
  if (!next) return deleteSlots(doc, [old], (x) => apply(x.elements));
  if (had.includes(next) || doc.params.some((q) => q.name === next)) {
    st().flash(`“${next}” is already one of its slots: pick another name.`);
    return false;
  }
  const r: Rekey = { ref: doc.id, kind: 'slot', from: old, to: next };
  const others = await rekeyEverywhere([r], () =>
    editDoc(doc, (x, d) => {
      apply(x.elements);
      const p = x.params.find((q) => q.name === old);
      if (p) p.name = next;
      // What follows a slot by name follows the new one: what a plugin's element reads from the slot, the cards of a row a scene lifted.
      for (const e of x.elements) renameSlotIn(e, old, next);
      for (const { use } of usesWhere(d, doc.id)) rekeyUse(use, x, r, docsIn(d.library));
    }),
  );
  if (others?.length) st().flash(`Slot “${old}” is “${next}” now, in ${lessonsText(others)} too.`);
  return !!others;
};

/** The library docs, but `r.ref` itself, whose uses of it hold `r`'s old name, as the doc Delete dialog names them. */
const heldInLibrary = (d: Docs, r: Rekey): string[] => {
  const doc = findLibraryDoc(d.library, r.ref);
  const docOf = docsIn(d.library);
  const held = (els: DocElement[]) => usesIn(els, d.library, r.ref).some(({ use }) => holds(use, doc, r, docOf)) || passingIn(els, d.library, r.ref).some(({ use, of }) => passHolds(use, of, r, docOf));
  return [...Object.values(d.library.layouts), ...Object.values(d.library.components), ...Object.values(d.library.templates)].flatMap((x) =>
    x.id !== r.ref && held(x.elements) ? [`${x.kind} "${x.name}"`] : [],
  );
};

/** "“a”", "“a” and “b”", "“a”, “b” and “c”". */
const quoted = (names: string[]) => listed(names.map((n) => `“${n}”`));

/**
 * Slots `names` of `doc` gone from it (`apply` takes them away: their names cleared, the card holding one deleted, a
 * parameter nothing names dropped by Sync slots): every fill of them goes too, here and in every other video,
 * rather than staying in the files doing nothing. Asks first, naming each scene and doc that fills them, as the doc's
 * own Delete does; the locked editor refuses where a video it didn't make fills one. One undo step.
 */
const deleteSlots = async (doc: LibraryDoc, names: string[], apply: (x: LibraryDoc, d: Docs) => void, asked = false): Promise<boolean> => {
  const rs: Rekey[] = names.map((n) => ({ ref: doc.id, kind: 'slot', from: n, to: null }));
  const found = await fillsOf(rs);
  if ('refused' in found) {
    st().flash(found.refused);
    return false;
  }
  const { fills } = found;
  const them = names.length > 1 ? 'them' : 'it';
  const title = `Delete slot${names.length > 1 ? 's' : ''} ${quoted(names)}?`;
  if (!asked && fills.length && !(await askConfirm(title, { message: fillsText(fills, names.length), ok: names.length > 1 ? 'Delete slots' : 'Delete slot', danger: true }))) return false;
  const removal = (x: LibraryDoc, d: Docs) => {
    apply(x, d);
    for (const { use } of usesWhere(d, doc.id)) for (const r of rs) rekeyUse(use, x, r, docsIn(d.library));
  };
  // A layout's slot that passed only to these reaches nothing once they go. Nothing fills it: it goes with them.
  // Something does: it stays, and is offered after, as a slot deleted in its own right.
  const quiet: Stranded[] = [];
  const loud: (Stranded & ({ fills: string[] } | { refused: string }))[] = [];
  for (const x of strandedBy((d) => removal(libDoc(d, doc) as LibraryDoc, d), doc.id)) {
    const f = await fillsOf([{ ref: x.doc.id, kind: 'slot', from: x.name, to: null }]);
    if ('fills' in f && !f.fills.length) quiet.push(x);
    else loud.push({ ...x, ...f });
  }
  const others = await rekeyEverywhere(rs, () =>
    editDoc(doc, (x, d) => {
      removal(x, d);
      for (const q of quiet) {
        const y = libDoc(d, q.doc);
        if (y) y.params = y.params.filter((p) => p.name !== q.name);
      }
    }),
  );
  if (!others) return false;
  // This Delete's step: a slot deleted on from the question below joins it, so one undo takes back both.
  const before = st().past.at(-2);
  const end = before && stepOf(before);
  const made = stepOf(st().doc);
  const one = fills.length === 1;
  const said = [
    fills.length ? `Slot${names.length > 1 ? 's' : ''} ${quoted(names)} ${names.length > 1 ? 'are' : 'is'} gone, and ${one ? 'its fill' : `${names.length > 1 ? 'their' : 'its'} ${fills.length} fills`} with ${them}.` : '',
    ...quiet.map((q) => `${q.doc.name}'s slot “${q.name}” passed only to ${them}, so it went too.`),
    ...loud.map((q) => `${q.doc.name}'s slot “${q.name}” passed only to ${them}, so it fills nothing now.${'refused' in q ? ` ${q.refused}` : ''}`),
  ].filter(Boolean);
  if (said.length) st().flash(said.join(' '));
  for (const q of loud) {
    if (!('fills' in q)) continue;
    const message = `It passed only to ${doc.name}'s ${quoted(names)}, so filling it does nothing now. ${fillsText(q.fills, 1)}`;
    if (await askConfirm(`Delete ${q.doc.name}'s slot “${q.name}” too?`, { message, ok: 'Delete slot', danger: true })) {
      const now = findLibraryDoc(st().doc.library, q.doc.id);
      if (now && (await deleteSlots(now, [q.name], () => undefined, true))) {
        // Nothing else edited in between: the step before it is this Delete's.
        const prev = st().past.at(-1);
        if (prev && stepOf(prev) === made) oneStep(end);
      }
    }
  }
  return true;
};

/** "ZZ58 “S1” fills it. That fill goes with it; Ctrl+Z brings it back.", for `n` slots. */
const fillsText = (fills: string[], n: number) => {
  const one = fills.length === 1;
  const them = n > 1 ? 'them' : 'it';
  return `${fills.join(', ')} fill${one ? 's' : ''} ${them}. ${one ? 'That fill goes' : 'Those fills go'} with ${them}; Ctrl+Z brings ${one ? 'it' : 'them'} back.`;
};

/**
 * Every place that fills slots `rs` (removals of one doc's): the open video's scenes, the library's docs, and every
 * other video, which the server reads. What it refused instead: the locked editor, where a video it didn't make
 * fills one, or no server.
 */
const fillsOf = async (rs: Rekey[]): Promise<{ fills: string[] } | { refused: string }> => {
  const elsewhere: RekeyLesson[] = [];
  for (const r of rs)
    try {
      elsewhere.push(...(await api.rekey({ ...r, skip: st().lessonId ?? undefined, here: heldHere(st().doc, r).length > 0, dry: true })).lessons);
    } catch (e) {
      return { refused: refusal(r, e) };
    }
  const s = st();
  return {
    fills: [
      ...new Set([
        ...rs.flatMap((r) => heldHere(s.doc, r).map((t) => `${s.lessonId} “${t}”`)),
        ...rs.flatMap((r) => heldInLibrary(s.doc, r)),
        ...mergeLessons(elsewhere).flatMap((l) => l.scenes.map((t) => `${l.id} “${t}”`)),
      ]),
    ],
  };
};

/** A slot of another layout or component that an edit leaves reaching nothing. */
type Stranded = { doc: LibraryDoc; name: string };

/** Library doc `doc` as `d` holds it, to edit. */
const libDoc = (d: Docs, doc: { kind: 'layout' | 'component'; id: string }) => d.library[doc.kind === 'layout' ? 'layouts' : 'components'][doc.id];

/**
 * The slots of the other layouts and components that `edit` (worked out on a copy) leaves reaching nothing: each
 * passed through only to a slot it removes, and now no element of theirs shows it or passes it on. Their own
 * parameters still have them: only the doc being edited follows its slots.
 */
const strandedBy = (edit: (d: Docs) => void, except: string): Stranded[] => {
  const before = st().doc;
  const after = produce(before, (d) => void edit(d as Docs));
  const out: Stranded[] = [];
  for (const k of ['layouts', 'components'] as const)
    for (const [id, x] of Object.entries(after.library[k])) {
      const was = before.library[k][id];
      if (id === except || !was || x === was) continue;
      const left = new Set(slotsIn(x.elements).map((sl) => sl.name));
      for (const sl of slotsIn(was.elements)) if (!left.has(sl.name) && x.params.some((p) => p.name === sl.name)) out.push({ doc: was, name: sl.name });
    }
  return out;
};

/**
 * Sync slots: the doc's parameters follow its slot names, as every edit to it keeps them. One that no element
 * names any more goes as a deleted slot does, its fills with it.
 */
export const syncParameters = async (id: string): Promise<void> => {
  const doc = findLibraryDoc(st().doc.library, id);
  if (!doc) return;
  const named = new Set(slotsIn(doc.elements).map((sl) => sl.name));
  const gone = doc.params.filter((p) => !named.has(p.name)).map((p) => p.name);
  if (gone.length) return void (await deleteSlots(doc, gone, () => undefined));
  editDoc(doc, () => undefined);
};

/**
 * What is timed to internal cue `cue` of library doc `doc`: its elements by name, and the scenes and docs here whose
 * override of one of them is.
 */
const cueUsers = (d: Docs, doc: LibraryDoc, cue: string): string[] => {
  const names = doc.elements.filter((e) => cuesUsed([e], docsIn(d.library)).has(cue)).map((e) => layerName(e, d.library));
  const where = new Set<string>();
  const words = new Set<string>();
  // Every use, an override reached through a layout included, as renameLibCue walks them, and one of a doc that passes
  // a slot on to this one, whose words it draws.
  const docOf = docsIn(d.library);
  for (const { use, where: label } of usesWhere(d, doc.id)) {
    if (timedTo(use, doc, cue, docOf)) where.add(label);
    if (marksOn(use, doc.id, doc.id, cue, docOf).length) words.add(label);
  }
  for (const { use, of, where: label } of passingWhere(d, doc.id)) if (marksOn(use, of, doc.id, cue, docOf).length) words.add(label);
  return [...names, ...[...where].map((w) => `its override in ${w}`), ...[...words].map((w) => `its slot words in ${w}`)];
};

/**
 * Rename or remove (`next` null) an internal cue of the doc being edited; every use of the doc, in every video, maps
 * it under its new name, and what their overrides time to it follows. A cue something is still timed to isn't removed:
 * the flash says what, to move to another cue first. In turn with the other renames (inTurn).
 */
export const renameLibCue = (old: string, next: string | null): Promise<void> => {
  const doc = currentLibDoc(st());
  return doc ? inTurn(() => renameLibCueNow(doc.id, old, next)) : Promise.resolve();
};

const renameLibCueNow = async (id: string, shown: string, next: string | null) => {
  const s = st();
  const doc = findLibraryDoc(s.doc.library, id);
  if (!doc) return;
  // A name a rename queued before this one has taken since: this renames what that one made of it.
  let old = shown;
  for (let i = 0; i < 50 && !doc.cues.includes(old) && cueRenamed.has(`${id} ${old}`); i++) old = cueRenamed.get(`${id} ${old}`) as string;
  if (next === old) return;
  if (next && doc.cues.includes(next)) return s.flash(`@${next} is already one of its cues`);
  if (next === null) {
    const users = cueUsers(s.doc, doc, old);
    if (users.length) {
      const shown = users.length > 3 ? [...users.slice(0, 3), `${users.length - 3} more`] : users;
      return s.flash(`@${old} is still in use: ${shown.join(', ')}. Move ${users.length > 1 ? 'them' : 'it'} to another cue first, then remove it.`);
    }
  }
  const r: Rekey = { ref: doc.id, kind: 'cue', from: old, to: next };
  const others = await rekeyEverywhere([r], () =>
    editDoc(doc, (x, d) => {
      const i = x.cues.indexOf(old);
      if (i < 0) return;
      if (next) {
        x.cues[i] = next;
        renameCueIn(x.elements, old, next, docsIn(d.library));
      } else x.cues.splice(i, 1);
      // Each use maps it under its new name, and a row, a block, a reveal mark... an override times to it follows, as
      // does a mark it clocks in the words of a use that passes a slot on to it.
      for (const { use } of usesWhere(d, doc.id)) rekeyUse(use, x, r, docsIn(d.library));
      for (const { use, of } of passingWhere(d, doc.id)) rekeyMarks(use, of, r, docsIn(d.library));
    }),
  );
  if (!others) return;
  if (next) cueRenamed.set(`${id} ${old}`, next);
  // Parked on it here: on its new name, or nowhere once it is gone.
  if (st().parked === old && currentLibDoc(st())?.id === doc.id) useStore.setState({ parked: next });
  if (others.length) st().flash(next ? `@${old} is @${next} now, in ${lessonsText(others)} too.` : `@${old} is gone, and its mappings in ${lessonsText(others)} with it.`);
};

/* --------------------------------------------------------- element edits */

/**
 * Change an element by path. Transform and content edits respect the active
 * cue (a step at that cue, or the base if the element first appears there);
 * a path into an instance edits that instance's per-child overrides.
 */
export const patchElement = (path: string, patch: ElementPatch, coalesce?: string) => patchElements([{ path, patch }], coalesce);

/** `minH`: growWrapped's alone, on a text's base, what it records (a number) or forgets (null) as it sets the height. */
type ElementPatch = { tf?: Partial<Transform>; props?: Record<string, unknown>; minH?: number | null };

/**
 * Change several elements as one edit, each as patchElement would (a group dragged): one undo step and one re-time of
 * the video for them all, not one per element on every pointermove.
 */
export const patchElements = (patches: { path: string; patch: ElementPatch }[], coalesce?: string) => {
  const s = st();
  const before = canvasTarget(s)?.elements;
  withTarget((els, t) => {
    for (const { path, patch } of patches) {
      const { top, child } = splitPath(path);
      const el = els.find((e) => e.id === top);
      if (!el) continue;
      if (child) {
        if (el.type !== 'instance' || child.includes('/')) continue;
        const props = { ...(patch.props ?? {}) };
        // The field a slot fills is the instance's to set: an override of it would lose to the slot.
        const master = findLibraryDoc(s.doc.library, el.ref)?.elements.find((e) => e.id === child);
        const field = master?.slot ? slotField(master.type) : undefined;
        if (master?.slot && field && field in props) {
          el.args = { ...el.args, [master.slot]: props[field] };
          delete props[field];
        }
        if (!patch.tf && !Object.keys(props).length) continue;
        const tf = patch.tf && master ? keepInstanceAspect(master, patch.tf, s.doc.library) : patch.tf;
        // A field cleared here (undefined) is kept as cleared, or saving would drop it and the library's value come back.
        for (const k of Object.keys(props)) if (props[k] === undefined) props[k] = CLEARED;
        const ov: Record<string, unknown> = { ...(el.overrides?.[child] ?? {}), ...(tf ?? {}), ...props };
        // A field set to what the layout gives it is no override: the part follows the layout there again, and a drag
        // brought back where it began leaves the instance as it was, so it is no step. Only the fields this edit sets: one
        // set before that the layout has since come to match is still this use's own, and keeps following the layout.
        const m = master as unknown as Record<string, unknown> | undefined;
        if (m)
          for (const k of [...Object.keys(tf ?? {}), ...Object.keys(props)]) {
            const v = ov[k];
            if (isCleared(v) ? m[k] === undefined : JSON.stringify(v) === JSON.stringify(m[k])) delete ov[k];
          }
        if (Object.keys(ov).length) (el.overrides ??= {})[child] = ov as Partial<DocElement>;
        else if (el.overrides) {
          delete el.overrides[child];
          if (!Object.keys(el.overrides).length) delete el.overrides;
        }
        continue;
      }
      const cue = activeCue(s, t);
      // A text's minH is its base's: recorded, forgotten and cleared by hand there only. At a cue the edit is a move's.
      const base = el.type === 'text' && editsBase(el, cue, t);
      if (patch.tf) setTransform(el, patch.tf, cue, t, s.doc.library);
      if (patch.props) setProps(el, patch.props, cue, t);
      if (el.type === 'text' && base) {
        // A height set by hand (a corner dragged up or down, the h field, sizing several) is kept from now on, even one
        // the box had: it was chosen. A corner dragged only sideways sets none (Canvas).
        if (!growing) {
          if (patch.tf?.h !== undefined) delete el.minH;
        } else if (patch.minH === null) delete el.minH;
        else if (patch.minH !== undefined) el.minH = patch.minH;
      }
    }
  }, coalesce);
  // A change that went in another cue's move (one on the word, or an earlier one a delay starts here) says so: Stage
  // shows it moving here, and the move is that cue's.
  const t = canvasTarget(st());
  const said = t && before ? whereEdited(t, patches.map((x) => x.path).filter((p) => !p.includes('/')), activeCue(st(), t), { before, away: true }) : '';
  if (said) flashOnce(said);
  else if (t && before) flashPartEdits(t, before, patches.map((x) => x.path).filter((p) => p.includes('/')));
  if (!growing)
    for (const { path, patch } of patches) {
      const sets = Object.keys(patch.props ?? {});
      const tf = patch.tf ?? {};
      const el = t?.elements.find((e) => e.id === path);
      // A height set by hand (a corner dragged, the h field) is kept: the words stop growing the box.
      if (tf.h !== undefined) wrapWatch.delete(wrapKey(path));
      // Only an edit that changed the text: one that set what it had (its weight picked again) wraps nothing anew.
      else if ((sets.some((k) => WRAPS.has(k)) || tf.w !== undefined) && el?.type === 'text' && JSON.stringify(el) !== JSON.stringify(before?.find((e) => e.id === path)))
        watchWrap(path, coalesce);
    }
};

/**
 * A part of an instance as the renderer draws it: the use's override merged, and its slot filled from the fills in
 * scope (withSlot: the slots a plugin's element holds beyond its own too). Undefined if the path names none.
 */
const partShown = (els: DocElement[], path: string, lib: Library, args?: Record<string, unknown>): Record<string, unknown> | undefined => {
  const at = scopeAt(els, path, lib, args);
  return at && (withSlot(at.el, at.args) as unknown as Record<string, unknown>);
};

/** A part's field as a flash names it: where it is, its size, or the field's own name ("value", "dim"). */
const PART_FIELD: Record<string, string> = { x: 'position', y: 'position', w: 'size', h: 'size', scale: 'size', rotation: 'rotation', opacity: 'opacity' };

/** What changed between a part as it was drawn and as it is, as a flash names it: a hand's cards by what changed in them. */
const partChanges = (was: Record<string, unknown>, is: Record<string, unknown>): string[] => {
  const out = new Set<string>();
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  for (const k of new Set([...Object.keys(was), ...Object.keys(is)])) {
    if (same(was[k], is[k])) continue;
    const [a, b] = [was[k], is[k]];
    // A list of parts (a row of pictures, say), the same parts as before: what changed is named for the part's own
    // field when that is a state of it (a number, a switch), and for the list when it is what the part shows.
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.length > 0 && [...a, ...b].every((x) => x !== null && typeof x === 'object' && !Array.isArray(x))) {
      for (const [i, c] of (b as Record<string, unknown>[]).entries())
        for (const f of new Set([...Object.keys(c), ...Object.keys((a as Record<string, unknown>[])[i])]))
          if (!same(c[f], (a as Record<string, unknown>[])[i][f])) {
            const state = [c[f], (a as Record<string, unknown>[])[i][f]].some((v) => typeof v === 'number' || typeof v === 'boolean');
            out.add(state ? f : (PART_FIELD[k] ?? k));
          }
    } else out.add(PART_FIELD[k] ?? k.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`));
  }
  return [...out];
};

/**
 * When the element at `path` comes on, in the scene's frames: the latest of its own entrance and that of each instance
 * it is inside, each on the clock of the one around it (instanceCue), as childTarget walks them. With it, the cue that
 * entrance is on, by its name in the scene (null: the start, or a cue of a layout's own that nothing above maps to the
 * scene's), and whether a delay moves it off that cue. `lands`: cues of the element's own clock a part of it lands on
 * (one bar of a plugin's chart, say); that part comes on at the first of them, if that is later. Null where the path leads nowhere.
 */
export const comesOn = (t: CanvasTarget, path: string, lands: CueRef[] = []): { frame: number; cue: string | null; delayed: boolean } | null => {
  const ids = path.split('/');
  let els = t.elements;
  let overrides: InstanceEl['overrides'];
  let clock = t.cueFrame;
  // A cue of this level's clock by its name in the scene.
  let named = (c: CueRef): string | null => c;
  let on = { frame: 0, cue: null as string | null, delayed: false };
  for (const [i, id] of ids.entries()) {
    const found = els.find((e) => e.id === id);
    const el = found && withOverride(found, overrides?.[id]);
    if (!el) return null;
    const start = el.enter ? playFrame(el.enter, clock) : clock(null);
    if (el.enter && start >= on.frame) on = { frame: start, cue: named(el.enter.cue), delayed: !!el.enter.delay };
    if (i === ids.length - 1) {
      const land = lands.map((c) => ({ c, frame: clock(c) })).reduce<{ c: CueRef; frame: number } | null>((a, b) => (!a || b.frame < a.frame ? b : a), null);
      if (land && land.frame > on.frame) on = { frame: land.frame, cue: named(land.c), delayed: false };
      break;
    }
    const doc = el.type === 'instance' ? findLibraryDoc(t.library, el.ref) : undefined;
    if (el.type !== 'instance' || !doc) return null;
    const up = named;
    named = (c) => {
      if (c === null) return null;
      const mapped = el.cueMap?.[c];
      if (mapped !== undefined) return mapped === null ? null : up(mapped);
      return doc.cues.includes(c) ? null : up(c);
    };
    clock = instanceCue(el, doc.cues, start, clock);
    els = doc.elements;
    overrides = el.overrides;
  }
  return on;
};

/**
 * Whether what the instance at `path`'s top shows at `path` (the instance itself, or a part of it, however deep) is on
 * screen before `cue`: it and every instance around it come on before it, each on its doc's cues as its use maps them.
 */
const onBefore = (t: CanvasTarget, path: string, cue: string): boolean => {
  if (t.elements.find((e) => e.id === splitPath(path).top)?.type !== 'instance') return false;
  const on = comesOn(t, path);
  return !!on && on.frame < t.cueFrame(cue);
};

/** Where element `c` names slot `param`: the dotted path of each field that does (`slot`, `cards.2.slot`, `heightOf`). */
const slotRefs = (c: unknown, param: string, at = ''): string[] =>
  !c || typeof c !== 'object'
    ? []
    : Object.entries(c).flatMap(([k, v]) => {
        const here = at ? `${at}.${k}` : k;
        return [...(/^(slot|\$param)$|Of$/.test(k) && v === param ? [here] : []), ...slotRefs(v, param, here)];
      });

/** Whether slotParts knows what reading the slot through field `ref` of `c` shows. */
const modeledRef = (c: DocElement, ref: string, param: string): boolean =>
  (ref === 'slot' && !!slotField(c.type)) ||
  (c.type === 'shape' && ref === 'heightOf') ||
  (c.type === 'instance' && /^args\.[^.]+\.\$param$/.test(ref)) ||
  // A plugin's element: a slot its definition lists or follows, wherever in it the name is written.
  (!!elementDef(c.type) && (moreSlots(c).some((x) => x.name === param) || !!follows(c, param)));

/** The slots `c` holds beyond its own (a hand's cards, one each), as its definition lists them. */
const moreSlots = (c: DocElement): { name: string; kind: string; held?: unknown }[] => elementDef(c.type)?.slots?.(c as AnyElement) ?? [];

/** Whether `c` follows slot `name` without holding it (a bar that reads a number off what fills it), and from which cues if later than its entrance. */
const follows = (c: DocElement, name: string): boolean | { lands: (CueRef | undefined)[] } => elementDef(c.type)?.reads?.(c as AnyElement, name) ?? false;

/** A part that shows a slot: its path, and the cues of its clock it shows the slot from, if not from its entrance. */
type SlotPart = { path: string; lands?: CueRef[] };

/**
 * The parts that show slot `param` of the instance at `path`: each element of its doc the slot fills (a text, a
 * counter, a picture, a place in a plugin's element), as this use overrides it; a plugin's element that reads the slot
 * without holding it (`ElementDef.reads`), from the cue its part lands on; and when
 * the slot is a chart bar's number, its bar, and each bar beside it and the text riding on each that the edit redraws:
 * the largest number sets every bar's height, so they move only when it changes (`before`: the canvas before the edit;
 * without it, or with a number a text's moves change at a cue, every one counts). Inside an instance of it the slot is
 * passed on to, each part that shows that one's slot, however deep. Null when something reads the slot in a way this
 * doesn't know (a field it doesn't model, a doc it can't find): then what shows it, and when, can't be told from its parts.
 */
const partsShowing = (t: CanvasTarget, path: string, param: string, before?: CanvasTarget, depth = 0): SlotPart[] | null => {
  const inst = resolvePath(t.elements, path, t.library);
  const doc = inst?.type === 'instance' ? findLibraryDoc(t.library, inst.ref) : undefined;
  if (inst?.type !== 'instance' || !doc || depth > 8) return null;
  const els = doc.elements.map((m) => withOverride(m, inst.overrides?.[m.id]));
  const chart = els.some((c) => c.type === 'shape' && c.heightOf === param);
  const heights = new Set(els.flatMap((c) => (c.type === 'shape' && c.heightOf ? [c.heightOf] : [])));
  const onChart = (c: DocElement) => (c.type === 'shape' && !!c.heightOf) || (c.type === 'text' && !!c.slot && heights.has(c.slot));
  const numbersMove = els.some((c) => c.type === 'text' && onChart(c) && !!c.steps?.length);
  // Drawn somewhere else, or another size, than before the edit, its numbers as written.
  const drawn = (x: CanvasTarget, at: string) => {
    const sc = scopeAt(x.elements, at, x.library, x.args);
    const e = sc && (withBars(sc.el, sc.layer, sc.args) as DocElement & { h?: number });
    return e ? `${e.y} ${e.h}` : null;
  };
  const redrawn = (at: string) => !before || numbersMove || drawn(before, at) !== drawn(t, at);
  const out: SlotPart[] = [];
  for (const c of els) {
    const at = `${path}/${c.id}`;
    const refs = slotRefs(c, param);
    if (refs.some((r) => !modeledRef(c, r, param))) return null;
    const held = (c.slot === param && !!slotField(c.type)) || moreSlots(c).some((x) => x.name === param);
    const read = follows(c, param);
    if (!held && typeof read === 'object') {
      // A part filled from it lands on its own cue (none: with the element).
      out.push(read.lands.includes(undefined) ? { path: at } : { path: at, lands: read.lands as CueRef[] });
    } else if (held || read === true || (chart && c.type === 'shape' && c.heightOf === param) || (chart && onChart(c) && redrawn(at))) out.push({ path: at });
    if (c.type !== 'instance') continue;
    for (const [k, v] of Object.entries(c.args ?? {})) {
      if (!v || typeof v !== 'object' || (v as { $param?: unknown }).$param !== param) continue;
      const inner = partsShowing(t, at, k, before, depth + 1);
      if (!inner) return null;
      out.push(...inner);
    }
  }
  return out;
};

/** The paths of the parts that show slot `param` of the instance at `path` (partsShowing); null if that can't be told. */
export const slotParts = (t: CanvasTarget, path: string, param: string, before?: CanvasTarget): string[] | null =>
  partsShowing(t, path, param, before)?.map((p) => p.path) ?? null;

/**
 * Whether slot `param` of the instance at `path` shows before `cue`: a part that shows it is on screen before the cue,
 * or its block lands before it (partsShowing, `before` the canvas before the edit). A slot no part shows, or one read
 * in a way partsShowing can't follow, goes by the instance: on screen before the cue, it says the slot changes there,
 * the safe side.
 */
const slotOnBefore = (t: CanvasTarget, path: string, param: string, cue: string, before?: CanvasTarget): boolean => {
  const parts = partsShowing(t, path, param, before);
  if (!parts?.length) return onBefore(t, path, cue);
  return parts.some((p) => {
    const on = t.elements.find((e) => e.id === splitPath(p.path).top)?.type === 'instance' ? comesOn(t, p.path, p.lands) : null;
    return !!on && on.frame < t.cueFrame(cue);
  });
};

/** When slot `param` of the instance at `path` first shows: the first part that shows it to come on, else the instance. */
const slotComesOn = (t: CanvasTarget, path: string, param: string, before?: CanvasTarget): ReturnType<typeof comesOn> =>
  (partsShowing(t, path, param, before) ?? [])
    .map((p) => comesOn(t, p.path, p.lands))
    .reduce<ReturnType<typeof comesOn>>((a, b) => (b && (!a || b.frame < a.frame) ? b : a), null) ?? comesOn(t, path);

/**
 * Where to park to see what comes on as `on` says (comesOn), in a flash's words: at the cue its entrance is on, or
 * after the cue it starts in, by its delay (or by a layout's own cue, staggered after its entrance).
 */
const comesOnSay = (t: CanvasTarget, on: NonNullable<ReturnType<typeof comesOn>>): string => {
  const seen = cueToSee(t, { enter: { cue: on.cue, delay: on.frame - t.cueFrame(on.cue) } } as DocElement);
  return seen && seen !== on.cue ? `after @${seen}${on.delayed ? ', by its delay' : ''}` : `at @${on.cue ?? 'start'}`;
};

/**
 * A fill of what is not on screen at the playhead yet (a card before its entrance, a slot whose parts come on later)
 * says when it comes on and where to park to see it, rather than show nothing. One that comes on in the stretch of the
 * cue the playhead is on (a delay, a layout's own beat after its entrance) says it comes on a moment after that cue;
 * parked there, Stage shows it once it settles, so that says nothing. `about`: said once a gesture (flashOnce).
 */
export const filledLater = (t: CanvasTarget, on: ReturnType<typeof comesOn>, about?: string) => {
  const s = st();
  if (!on || on.frame <= s.frame) return;
  const here = activeCue(s, t);
  const soon = here !== null && on.frame >= t.cueFrame(here) && on.frame < windowEnd(t, here);
  if (soon && s.parked === here) return;
  const text = soon ? `Filled. It comes on a moment after @${here}; park on @${here} to see it.` : `Filled. It comes on ${comesOnSay(t, on)}; park there to see it.`;
  if (about) flashOnce(text, about);
  else st().flash(text);
};

/**
 * After an edit to parts of instances parked on a cue: each went in the use's override of the part, which holds for
 * the whole scene, since a part has no moves of its own (the renderer keeps no per-cue values inside an instance). Said
 * once a gesture, as setSlotCard says it of a card slot, with what changed and how to time it instead, when what a part
 * shows before the cue changed. `before`: the canvas's elements as they were.
 */
const flashPartEdits = (t: CanvasTarget, before: DocElement[], paths: string[]) => {
  const cue = activeCue(st(), t);
  if (!cue || !paths.length) return;
  const parts: string[] = [];
  const what = new Set<string>();
  const kinds = new Set<string>();
  const detach: string[][] = [];
  for (const path of paths) {
    if (!onBefore(t, path, cue)) continue;
    const [was, is] = [partShown(before, path, t.library, t.args), partShown(t.elements, path, t.library, t.args)];
    const changed = was && is ? partChanges(was, is) : [];
    if (!changed.length) continue;
    const chain = instancesOn(t, path.split('/').slice(0, -1).join('/'));
    if (!chain.length) continue;
    changed.forEach((x) => what.add(x));
    // By what it was: a text part typed into is named by its words before the keystroke, not the first letter typed.
    parts.push(layerName(was as unknown as DocElement, t.library));
    kinds.add(findLibraryDoc(t.library, chain[chain.length - 1].ref)?.kind ?? 'layout');
    detach.push(chain.map((e) => layerName(e, t.library)));
  }
  if (!detach.length) return;
  const nouns = [...what];
  const act = nouns.length === 1 && nouns[0] === 'position' ? 'move' : 'change';
  const names = [...new Set(parts)];
  const them = names.length > 1 ? 'them' : 'it';
  flashOnce(
    `The ${listed(nouns)} of ${listed(names)} ${nouns.length > 1 ? 'change' : 'changes'} for the whole scene, before @${cue} too: a part of a ${[...kinds].sort().join(' or ')} can't change at a cue. ${detachSay(detach)} to ${act} ${them} at @${cue}.`,
    `parts ${paths.join(' ')}`,
  );
};

/**
 * The instances at `path` and around it, outermost first: the one at its top, and each one inside that the path goes
 * through, as drawn (the use's override merged). Empty where the path's top is no instance.
 */
const instancesOn = (t: CanvasTarget, path: string): InstanceEl[] => {
  const ids = path.split('/');
  const out: InstanceEl[] = [];
  for (let i = 1; i <= ids.length; i++) {
    const e = resolvePath(t.elements, ids.slice(0, i).join('/'), t.library);
    if (e?.type !== 'instance') break;
    out.push(e);
  }
  return out;
};

/**
 * What to detach, as a flash says it: each instance a change is in, and inside it, each instance the change is in
 * there, since a detach makes one inside a loose instance, whose own parts and slots still hold for the scene ("Detach
 * Totals, then Big number,"). Several in turn: "Detach Keyword and Big number".
 */
const detachSay = (chains: string[][]): string => {
  const said = [...new Set(chains.map((c) => c.join(', then ')))];
  return `Detach ${listed(said)}${chains.some((c) => c.length > 1) ? ',' : ''}`;
};

/**
 * What slot `param` of the instance at `path` shows, as the renderer draws it: its fill (one it passes through from the
 * slot around it read there), else the doc's default, else what the element it fills holds, as this use overrides it.
 */
export const slotShown = (t: CanvasTarget, path: string, param: string): unknown => {
  const at = scopeAt(t.elements, path, t.library, t.args);
  if (at?.el.type !== 'instance') return undefined;
  const inst = at.el;
  const doc = findLibraryDoc(t.library, inst.ref);
  const v = resolveArg(inst.args?.[param], at.args);
  if (v !== undefined) return v;
  const def = doc?.params.find((p) => p.name === param)?.default;
  if (def !== undefined) return def;
  return heldFor(t.library, doc, inst.overrides, param);
};

/**
 * The element that draws slot `param` of `doc`: the one with that slot, else, where the slot passes on to a slot of an
 * instance inside (a two-column layout's captions, a stamp's pill), the one that draws that. Undefined when none does.
 */
export const slotDrawer = (lib: Library, doc: LibraryDoc | undefined, param: string, depth = 0): DocElement | undefined => {
  const own = doc?.elements.find((m) => m.slot === param);
  if (own || depth > 8) return own;
  for (const m of doc?.elements ?? []) {
    if (m.type !== 'instance') continue;
    for (const [k, v] of Object.entries(m.args ?? {})) {
      if (!v || typeof v !== 'object' || (v as { $param?: unknown }).$param !== param) continue;
      const found = slotDrawer(lib, findLibraryDoc(lib, m.ref), k, depth + 1);
      if (found) return found;
    }
  }
  return undefined;
};

/**
 * What the element slot `param` of `doc` fills holds, as a use overrides it, where nothing fills the slot: a card, a
 * text, a number; or, where it passes on to a slot of an instance inside, what that one shows for it unfilled.
 */
export const heldFor = (lib: Library, doc: LibraryDoc | undefined, overrides: InstanceEl['overrides'], param: string, depth = 0): unknown => {
  for (const m of doc?.elements ?? []) {
    const c = withOverride(m, overrides?.[m.id]);
    const field = slotField(c.type);
    if (c.slot === param && field) return (c as unknown as Record<string, unknown>)[field];
    const held = moreSlots(c).find((x) => x.name === param);
    if (held) return held.held ?? null;
    if (c.type !== 'instance' || depth > 8) continue;
    const inner = findLibraryDoc(lib, c.ref);
    for (const [k, v] of Object.entries(c.args ?? {})) {
      if (!v || typeof v !== 'object' || (v as { $param?: unknown }).$param !== param) continue;
      const shown = inner?.params.find((p) => p.name === k)?.default ?? heldFor(lib, inner, c.overrides, k, depth + 1);
      if (shown !== undefined) return shown;
    }
  }
  return undefined;
};

/**
 * The slots `els` draw, as the render check reads them (lint.ts shownSlots): an element hidden in Layers draws nothing,
 * and a slot passed through to an instance inside counts only where that instance draws the slot it fills.
 */
const drawnSlots = (els: DocElement[], lib: Library, depth = 0): Set<string> => {
  const out = new Set<string>();
  for (const e of els) {
    if (e.hidden) continue;
    if (e.type !== 'instance') {
      for (const x of slotsIn([e])) out.add(x.name);
      continue;
    }
    const doc = findLibraryDoc(lib, e.ref);
    if (!doc || depth >= 8) continue;
    const inner = drawnSlots(doc.elements.map((c) => withOverride(c, e.overrides?.[c.id])), lib, depth + 1);
    for (const [k, v] of Object.entries(e.args ?? {})) if (v && typeof v === 'object' && '$param' in v && inner.has(k)) out.add((v as { $param: string }).$param);
  }
  return out;
};

/** Whether `e` draws or reads slot `name` itself: what its own slot fills, a slot its definition holds or follows, a chart bar's height. */
const readsSlot = (e: DocElement, name: string): boolean =>
  e.slot === name || moreSlots(e).some((x) => x.name === name) || !!follows(e, name) || (e.type === 'shape' && e.heightOf === name);

/**
 * What a slot with no default, left unfilled, shows where it is passed through to instances inside (one, or a chain):
 * the default card the one inside draws, `{}` where none draws one. Null where filling it would change what is drawn:
 * something else in `els` reads it, or two inside show different cards.
 */
const passedDefault = (els: DocElement[], name: string, lib: Library, depth = 0): { card?: unknown } | null => {
  let card: { card?: unknown } = {};
  for (const e of els) {
    if (e.hidden) continue;
    if (e.type !== 'instance') {
      if (readsSlot(e, name)) return null;
      continue;
    }
    for (const [k, v] of Object.entries(e.args ?? {})) {
      if (!v || typeof v !== 'object' || (v as { $param?: unknown }).$param !== name) continue;
      const doc = findLibraryDoc(lib, e.ref);
      if (!doc || depth >= 8) return null;
      const kids = doc.elements.map((c) => withOverride(c, e.overrides?.[c.id]));
      const def = doc.params.find((p) => p.name === k)?.default;
      const shows = def === undefined ? passedDefault(kids, k, lib, depth + 1) : drawnSlots(kids, lib).has(k) ? { card: def } : {};
      if (!shows) return null;
      if (!('card' in shows)) continue;
      if ('card' in card && card.card !== shows.card) return null;
      card = shows;
    }
  }
  return card;
};

/**
 * The asset slots of the instance at `path` in a scene that show a default because nothing filled them, as the render
 * check warns of them: an asset the project has (no special value), drawn by a part not hidden. Each with that key,
 * which filled in draws the same: the renderer lays the fills over the defaults, and a slot with no default of its own
 * is counted only where it is passed through to instances inside that all show that key, and nothing else reads it. A
 * slot passed through from the layout around it is that one's to fill.
 */
export const defaultAssetsShown = (t: CanvasTarget, path: string): { param: string; asset: string; key: string }[] => {
  if (t.kind !== 'scene') return [];
  const el = resolvePath(t.elements, path, t.library);
  const doc = el?.type === 'instance' ? findLibraryDoc(t.library, el.ref) : undefined;
  if (el?.type !== 'instance' || !doc) return [];
  // Hidden, or inside one hidden, it draws nothing.
  if (path.split('/').some((_, i, ids) => resolvePath(t.elements, ids.slice(0, i + 1).join('/'), t.library)?.hidden)) return [];
  const kids = doc.elements.map((c) => withOverride(c, el.overrides?.[c.id]));
  const drawn = drawnSlots(kids, t.library);
  return doc.params.flatMap((p) => {
    const kind = assetKind(p.kind);
    if (!kind || el.args?.[p.name] !== undefined) return [];
    const key = p.default === undefined ? passedDefault(kids, p.name, t.library)?.card : drawn.has(p.name) ? p.default : undefined;
    return typeof key === 'string' && !kind.specials?.some((x) => x.value === key) && kind.has(key) ? [{ param: p.name, asset: p.kind, key }] : [];
  });
};

/** Keep these: each asset slot of the instance at `path` that shows its default (defaultAssetsShown) filled with it, as one edit. */
export const keepDefaultAssets = (path: string) => {
  const t = canvasTarget(st());
  const keep = t ? defaultAssetsShown(t, path) : [];
  if (!keep.length) return;
  patchBase(path, (e) => {
    if (e.type === 'instance') e.args = { ...e.args, ...Object.fromEntries(keep.map((k) => [k.param, k.key])) };
  });
};

/**
 * Fill number or text slot `param` of the instance at `path` (one inside another, in that use's override) with `v`,
 * undefined for its default, as the inspector's Slots do. Like a card slot (setSlotCard), it holds one value for the
 * whole scene: parked on a cue the instance is on screen before, what it showed before the cue changes too, and a flash
 * says so, once a gesture (a field's keystrokes are one).
 */
export const setSlotArg = (path: string, param: string, v: unknown, coalesce?: string) => {
  const t = canvasTarget(st());
  const was = t ? slotShown(t, path, param) : undefined;
  patchBase(
    path,
    (e) => {
      if (e.type !== 'instance') return;
      const args = { ...e.args };
      if (v === undefined) delete args[param];
      else args[param] = v;
      e.args = args;
    },
    coalesce,
  );
  const now = canvasTarget(st());
  const cue = now ? activeCue(st(), now) : null;
  // The instance whose slot it is, and each one around it: detached, one inside is a loose instance whose slot still holds.
  const chain = now ? instancesOn(now, path) : [];
  const shows = now ? slotShown(now, path, param) : undefined;
  if (!now || JSON.stringify(shows) === JSON.stringify(was)) return;
  if (!cue || !chain.length || !slotOnBefore(now, path, param, cue, t ?? undefined)) {
    // Filled while what shows it is still to come on: when it does, as a card filled before its entrance says.
    if (v !== undefined) filledLater(now, slotComesOn(now, path, param, t ?? undefined), `slot ${path} ${param} later`);
    return;
  }
  flashOnce(
    `${param} changes for the whole scene, before @${cue} too: a slot can't change at a cue. ${detachSay([chain.map((e) => layerName(e, now.library))])} to change it at @${cue}.`,
    `slot ${path} ${param}`,
  );
};

/* ---- a text's box grows with its words */

/** What changes how a text wraps: its words and their face, and its box's width. */
const WRAPS = new Set(['text', 'size', 'weight', 'letterSpacing', 'uppercase', 'font', 'plate', 'fit']);
/** How long after an edit the stage is watched for the text it changed wrapping: the render, and a face loading. */
export const WRAP_WATCH_MS = 600;
/**
 * Texts an edit may have wrapped onto more lines than their box holds, by where they were edited and path (wrapKey):
 * the edit's key, when, and at a cue the box's height as the run of edits began (`h0`).
 */
const wrapWatch = new Map<string, { path: string; coalesce?: string; at: number; h0?: number }>();
/**
 * A text's key in wrapWatch: the scene (of its video) or library doc open on the canvas, and its path there. An element
 * of the same id in the scene or doc opened next is another text, not to be grown for this one's edit.
 */
const wrapKey = (path: string) => {
  const s = st();
  const open = s.mode === 'stage' ? `scene ${s.lessonId}/${s.sceneId}` : `${s.mode} ${currentLibDoc(s)?.id ?? ''}`;
  return `${open}\u0000${path}`;
};
/** Set while growWrapped sets a height: its own, not one set by hand. */
let growing = false;

/** A text's box on the stage and its words inside it (inside the box's full-size flex row, after a chalk face's filter, an svg). */
const wrapBox = (stage: ParentNode | undefined, path: string) => {
  const box = stage?.querySelector<HTMLElement>(`[data-el="${path}"]`);
  const words = box?.querySelector<HTMLElement>(':scope > div > div');
  return box && words ? { box, words } : undefined;
};

/** Watch the text at `path` for its words wrapping onto more lines than its box holds, or off them: a run of the same edit (typing, a drag) is one watch. */
const watchWrap = (path: string, coalesce?: string, now = Date.now()) => {
  const key = wrapKey(path);
  const w = wrapWatch.get(key);
  if (w && coalesce !== undefined && w.coalesce === coalesce && now - w.at <= WRAP_WATCH_MS) w.at = now;
  else wrapWatch.set(key, { path, coalesce, at: now });
};

/** A text's minH if it is a height (a number, 0 or more): one a sidecar edited by hand got wrong is no minH. */
const minHOf = (el: TextEl): number | undefined => (typeof el.minH === 'number' && Number.isFinite(el.minH) && el.minH >= 0 ? el.minH : undefined);

/**
 * A text an edit wrapped onto more lines than its box holds (its words, size or face, or a narrower box) grows to
 * hold them, about its centre, where the words are drawn: the outline goes round all of them and they stay where they
 * were. In the edit's own undo step, and only from what the stage drew (`stage`, as Canvas measures it), within
 * WRAP_WATCH_MS of the edit.
 *
 * In the base, growing a box records the height it had (minH, in the doc, so an undo, a redo and a reload keep it with
 * the height). As the words come off lines, or the box is widened, a box the editor grew comes back down with them,
 * never below that height; back at it, it is forgotten. A box the editor didn't grow keeps its height: one set
 * by hand (which forgets minH: see patchElements) or before minH was kept. At a cue the move's height only grows, and
 * a run of the same edit takes it back down no further than it began; minH is the base's, not touched there.
 *
 * A text with no words left keeps its box. An edit that sets the height itself (a corner dragged), a text shrunk to
 * fit, and one inside an instance (its words change from use to use) are left alone.
 */
export const growWrapped = (stage: ParentNode, now = Date.now()) => {
  if (!wrapWatch.size) return;
  const s = st();
  const t = canvasTarget(s);
  const grow = new Map<string | undefined, { path: string; patch: ElementPatch }[]>();
  for (const [key, w] of wrapWatch) {
    const { path } = w;
    // Edited in a scene or doc no longer open: the canvas draws another (one of the same id is another text).
    const el = key === wrapKey(path) ? t?.elements.find((e) => e.id === path) : undefined;
    if (now - w.at > WRAP_WATCH_MS || el?.type !== 'text' || el.fit) {
      wrapWatch.delete(key);
      continue;
    }
    const b = wrapBox(stage, path);
    if (!t || !b || b.words.offsetHeight < 1) continue;
    const words = Math.ceil(b.words.offsetHeight);
    let patch: ElementPatch | undefined;
    if (editsBase(el, activeCue(s, t), t)) {
      const m = minHOf(el);
      const grown = m !== undefined && m < el.h;
      const to = grown ? Math.max(m, words) : el.h;
      if (words - el.h >= 1) patch = { tf: { h: words }, ...(grown ? {} : { minH: el.h }) };
      else if (el.h - to >= 1) patch = { tf: { h: to }, ...(to - (m as number) < 1 ? { minH: null } : {}) };
    } else {
      w.h0 ??= b.box.offsetHeight;
      const want = Math.max(w.h0, words);
      if (Math.abs(want - b.box.offsetHeight) >= 1) patch = { tf: { h: want } };
    }
    if (patch) grow.set(w.coalesce, [...(grow.get(w.coalesce) ?? []), { path, patch }]);
  }
  growing = true;
  try {
    for (const [coalesce, patches] of grow) patchElements(patches, coalesce);
  } finally {
    growing = false;
  }
};

/**
 * Change fields that are not per-cue (name, slot, entrance, exit, steps, ledger
 * rows...). On a path into an instance, the change is kept as that instance's
 * override for the child: every field that now differs from the library's copy.
 * `shelf` says what goes of a shelf cue the edit leaves with nothing waiting
 * (ShelfRule); without it, as for typing, none does.
 */
export const patchBase = (path: string, fn: (el: DocElement) => void, coalesce?: string, shelf?: ShelfRule) => {
  const lib = st().doc.library;
  const sceneId = st().mode === 'stage' && shelf ? st().sceneId : null;
  let went: string[] = [];
  let kept: string[] = [];
  const done = withTarget((els, _t, d) => {
    const { top, child } = splitPath(path);
    const el = els.find((e) => e.id === top);
    if (!el) return;
    // A shelf cue only this waited on, as `shelf` says, in the same step: left, it would sit there as "nothing waits".
    const had = sceneId ? cuesUsed([el], docsIn(d.library)) : [];
    const sc = sceneId ? d.lesson?.scenes[sceneId] : undefined;
    const drop = () => {
      if (sc && shelf === 'deleted') went = dropLeft(sc, had, docsIn(d.library));
      else if (sc) [went, kept] = dropPasted(sc, had, docsIn(d.library));
    };
    if (!child) {
      fn(el);
      return drop();
    }
    if (el.type !== 'instance' || child.includes('/')) return;
    const master = findLibraryDoc(lib, el.ref)?.elements.find((e) => e.id === child);
    if (!master) return;
    // The override as it stands, out of the draft: a copy of a draft's nested fields (its args, a hand's cards) throws.
    const ov = el.overrides?.[child];
    const cur = structuredClone(withOverride(master, ov && isDraft(ov) ? current(ov) : ov));
    const field = master.slot ? slotField(master.type) : undefined;
    const before = field ? JSON.stringify((cur as unknown as Record<string, unknown>)[field]) : '';
    fn(cur);
    const diff: Record<string, unknown> = {};
    const m = master as unknown as Record<string, unknown>;
    // A change to the field the slot fills goes to the instance's arg, as in patchElement.
    if (field && master.slot && JSON.stringify((cur as unknown as Record<string, unknown>)[field]) !== before) {
      el.args = { ...el.args, [master.slot]: (cur as unknown as Record<string, unknown>)[field] };
      (cur as unknown as Record<string, unknown>)[field] = m[field];
    }
    for (const [k, v] of Object.entries(cur)) if (JSON.stringify(v) !== JSON.stringify(m[k])) diff[k] = v;
    // A field the edit removed or set to undefined (an entrance switched off, no total line) is kept as cleared: an
    // undefined wouldn't survive a save, and null is a value for some fields.
    for (const k of Object.keys(m)) if (m[k] !== undefined && (!(k in cur) || (cur as unknown as Record<string, unknown>)[k] === undefined)) diff[k] = CLEARED;
    el.overrides = { ...(el.overrides ?? {}) };
    if (Object.keys(diff).length) el.overrides[child] = diff as Partial<DocElement>;
    else delete el.overrides[child];
    drop();
  }, coalesce);
  const said = [went.length ? offShelf(went) : '', kept.length ? leftOnShelf(kept) : ''].filter(Boolean).join(' ');
  if (said) st().flash(said);
  return done;
};

/**
 * What an edit through patchBase does with a shelf cue it leaves with nothing waiting. `deleted`, a move, a pulse or a
 * row deleted with its ✕: it goes whoever put it there, as when the element is deleted. `recued`, a row, move, pulse,
 * entrance or exit put on another cue: it goes only if a paste or a template put it there (pastedShelf), as with a
 * pick or a select, and the flash says one put there by hand stays. Any other edit, typing included, leaves it.
 */
export type ShelfRule = 'deleted' | 'recued';

/**
 * The shelf cues of `had` an edit left with nothing waiting on them: the ones a paste or a template put there taken
 * off, as mapInstanceCue takes them, and the rest kept. Returns both, for the flash. Mutates.
 */
const dropPasted = (sc: SceneDoc, had: Iterable<string>, docOf: DocOf): [string[], string[]] => {
  const waits = waitsOn(sc, docOf);
  const left = [...new Set(had)].filter((c) => sc.cues[c] && sc.timing.frames[c] === undefined && !waits.has(c));
  const ours = left.filter((c) => pastedShelf.has(isDraft(sc.cues[c]) ? original(sc.cues[c])! : sc.cues[c]));
  for (const c of ours) delete sc.cues[c];
  return [ours, left.filter((c) => !ours.includes(c))];
};

/**
 * The shelf cues of `had` an edit left with nothing waiting on them, taken off the shelf (dropUnplaced): a cue in the
 * VO, or one something still waits on, stays. Returns those that went, for the flash. Mutates.
 */
const dropLeft = (sc: SceneDoc, had: Iterable<string>, docOf: DocOf): string[] => {
  const shelf = [...new Set(had)].filter((c) => sc.cues[c] && sc.timing.frames[c] === undefined);
  dropUnplaced(sc, shelf, Object.keys(sc.timing.frames), docOf);
  return shelf.filter((c) => !sc.cues[c]);
};

/** What the flash says of shelf cues an edit or a delete took off with the last thing waiting on them. */
const offShelf = (cues: string[]) =>
  `${cues.map((c) => `@${c}`).join(', ')} ${cues.length > 1 ? 'are' : 'is'} off the shelf: nothing waits on ${cues.length > 1 ? 'them' : 'it'} now.`;

/**
 * Take a fill or cue mapping off the instance at `path` (one inside another's too, in that use's override) under a name
 * its doc doesn't have: left by a rename or deletion it missed, it does nothing.
 */
export const dropDeadKey = (path: string, field: 'args' | 'cueMap', key: string) =>
  patchBase(path, (e) => {
    const m = e.type === 'instance' ? (e[field] as Record<string, unknown> | undefined) : undefined;
    if (!m || !(key in m)) return;
    (e as unknown as Record<string, unknown>)[field] = Object.fromEntries(Object.entries(m).filter(([k]) => k !== key));
  });

/** Names for a flash: "A", "A and B", "A, B and C", "A, B and 3 more". */
const listed = (names: string[]) => {
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
};

/** What each of `ids` is called in the layers list now: taken before an edit that can rename them, for its flash. */
export const namesNow = (t: CanvasTarget, ids: string[]): Map<string, string> => {
  const named = new Map<string, string>();
  for (const id of ids) {
    const e = t.elements.find((x) => x.id === id);
    if (e) named.set(id, layerName(e, t.library));
  }
  return named;
};

/**
 * The moves an edit parked on `cue` changed on `el`, `was` being it before the edit, each as "@cue": a field another
 * move seen at the cue sets (another cue's on its word, or an earlier cue's a delay holds back) goes in that move
 * (doc-ops `showingStep`), said with its delay, "@card (30 frames on)". `@cue` when nothing says otherwise (no `was`,
 * or no move seen there changed).
 */
const movedAt = (t: CanvasTarget, el: DocElement, was: DocElement | undefined, cue: string): string[] => {
  const starts = startsIn(t, cue);
  const on = (e: DocElement) => new Map((e.steps ?? []).filter(starts).map((x) => [x.id, x]));
  if (!was) return [`@${cue}`];
  const [a, b] = [on(was), on(el)];
  const changed = [...new Set([...a.keys(), ...b.keys()])].filter((id) => JSON.stringify(a.get(id)) !== JSON.stringify(b.get(id))).map((id) => (b.get(id) ?? a.get(id))!);
  const label = (x: Step) => (x.cue === cue || !x.delay ? `@${x.cue}` : `@${x.cue} (${Math.abs(x.delay)} frames ${x.delay > 0 ? 'on' : 'early'})`);
  return changed.length ? [...new Set(changed.sort((x, y) => t.cueOrder.indexOf(x.cue) - t.cueOrder.indexOf(y.cue)).map(label))] : [`@${cue}`];
};

/**
 * What an edit parked on `cue` did to each of `ids`: a move at the cue (or at another cue's whose move it went in, one
 * on its word or an earlier one a delay starts in its stretch, given the elements as they were `before` it), or, for
 * one that comes on there or later, its start. The stage shows both the same, so it is said when an edit did some of
 * each, or with `starts` when it changed any start. A move that went in another cue's is said too, as Stage shows it
 * moving here; with `away`, only that. '' otherwise. Each goes by its name in `named` when it's there: as it was before
 * an edit that renamed it (a picture swapped for another is named for the new one after).
 */
export const whereEdited = (
  t: CanvasTarget,
  ids: string[],
  cue: CueRef,
  { starts: always = false, named, before, away: only = false }: { starts?: boolean; named?: Map<string, string>; before?: DocElement[]; away?: boolean } = {},
): string => {
  if (cue === null) return '';
  const els = ids.map((id) => t.elements.find((e) => e.id === id)).filter((e): e is DocElement => !!e);
  const starts = els.filter((e) => editsBase(e, cue, t));
  const moves = els.filter((e) => !starts.includes(e));
  const names = (es: DocElement[]) => listed(es.map((e) => named?.get(e.id) ?? layerName(e, t.library)));
  const one = (es: DocElement[], a: string, b: string) => (es.length === 1 ? a : b);
  // Those that move, by the moves the edit went in.
  const at = new Map<string, DocElement[]>();
  for (const e of moves) {
    const where = listed(movedAt(t, e, before?.find((x) => x.id === e.id), cue));
    at.set(where, [...(at.get(where) ?? []), e]);
  }
  const away = [...at].filter(([where]) => where !== `@${cue}`);
  if (!starts.length || only) {
    if (!away.length) return '';
    const many = away.length > 1 || away[0][1].length > 1 || /, | and /.test(away[0][0]);
    return `The change goes in the move${many ? 's' : ''} Stage shows here: ${away.map(([where, es]) => `${names(es)} ${one(es, 'moves', 'move')} at ${where}`).join(', ')}.`;
  }
  if (!moves.length && !always) return '';
  // Those that start then, by where each comes on: on the cue, after it, or (no entrance) from the start. Where its
  // entrance plays, that is: a delay can start it after a later cue (cueShowing).
  const on = new Map<CueRef, DocElement[]>();
  for (const e of starts) {
    const c = e.enter ? (cueShowing(t, e.enter) ?? e.enter.cue) : null;
    on.set(c, [...(on.get(c) ?? []), e]);
  }
  // "There" is where the moves are, when that is the cue parked on.
  const there = at.size === 1 && at.has(`@${cue}`);
  const how = [...on].map(([c, es]) =>
    c === null ? `${names(es)} ${one(es, 'is', 'are')} on from the start` : `${names(es)} ${one(es, 'enters', 'enter')} ${c === cue && there ? 'there' : `at @${c}`}`,
  );
  const moved = [...at].map(([where, es]) => `${names(es)} ${one(es, 'moves', 'move')} at ${where}`).join(', ');
  const said = `${moves.length ? `${moved}; ` : ''}${how.join(', ')}, so ${one(starts, 'its start', 'their starts')} changed.`;
  return said[0].toUpperCase() + said.slice(1);
};

/**
 * Flash what an edit did once a gesture: a drag's pointermoves, a held arrow's repeats and a field's keystrokes make one
 * undo step, and a flash for each put the toast up again with a timer of its own, so it flickered. A new step (the next
 * gesture, an edit at another cue) says it again, as does one that says something else, but not while it is up. `about`
 * is what counts as saying the same: the words, or what they are about when they can change as the gesture goes on (a
 * part's position, then its size too). The step is the undo history as it stands: a gesture's edits keep it, and an
 * edit that starts a step, an undo and a redo each make a new one. (The doc it last saved is no key: after an undo, the
 * next edit saves the same doc again.)
 */
let saidFor: { step: unknown; about: string } | null = null;
export const flashOnce = (text: string, about = text) => {
  const s = st();
  const step = s.past;
  if (s.toast === text || (saidFor && saidFor.step === step && saidFor.about === about)) return;
  saidFor = { step, about };
  s.flash(text);
};

/**
 * After one gesture on several elements: say which moved at the parked cue and which had their start changed, if both.
 * `named`: their names from before it (namesNow), for a gesture that can rename them. `before`: the elements as they
 * were before it, so a move it put in another cue's on the word is said at that cue.
 */
export const flashWhereEdited = (ids: string[], { named, before }: { named?: Map<string, string>; before?: DocElement[] } = {}) => {
  const s = st();
  const t = canvasTarget(s);
  const said = t ? whereEdited(t, ids.filter((p) => !p.includes('/')), activeCue(s, t), { named, before }) : '';
  if (said) flashOnce(said);
};

/**
 * The selected top-level elements. An element inside an instance is the layout's, not this scene's to delete, copy or
 * restack: picking one says so rather than acting on the whole instance around it.
 */
const ownSelection = (verb: string): string[] => {
  const s = st();
  const own = s.selection.filter((p) => !p.includes('/'));
  if (!own.length && s.selection.length) s.flash(`That is inside a layout: hide it there, or Edit master to ${verb} it`);
  return own;
};

export const deleteSelection = () => {
  const s = st();
  const ids = new Set(ownSelection('delete'));
  if (!ids.size) return;
  const sceneId = s.mode === 'stage' ? s.sceneId : null;
  let went: string[] = [];
  const later = withTarget((els, _t, d) => {
    const gone = els.filter((e) => ids.has(e.id));
    for (let i = els.length - 1; i >= 0; i--) if (ids.has(els[i].id)) els.splice(i, 1);
    // A shelf cue only they waited on (a template's, say) goes with them, or it would sit there as "nothing waits".
    // One nothing waited on stays: the author may have put it there.
    const sc = sceneId ? d.lesson?.scenes[sceneId] : undefined;
    if (sc) went = dropLeft(sc, cuesUsed(gone, docsIn(d.library)), docsIn(d.library));
  });
  if (went.length) s.flash(offShelf(went));
  // A slotted card in a master goes once its slot's deletion is settled: asked, and maybe declined.
  if (!later) return s.select([]);
  return later.then(() => {
    const now = st();
    if (!canvasTarget(now)?.elements.some((e) => ids.has(e.id))) now.select(now.selection.filter((p) => !ids.has(splitPath(p).top)));
  });
};

let clipboard: DocElement[] = [];
/** The scene or library doc the clipboard was copied from. */
let copiedFrom: string | null = null;

/** What the canvas is editing, as a place a copy comes from and a paste goes to: a video's scene, or a library doc. */
const placeNow = (): string | null => {
  const s = st();
  if (s.mode === 'stage') return s.lessonId && s.sceneId ? `scene:${s.lessonId}/${s.sceneId}` : null;
  const id = currentLibId();
  return id ? `${s.mode}:${id}` : null;
};

/**
 * Of these asset keys, the ones this page could still put back: on the stage, in the undo or redo history, or on the
 * clipboard. A commit keeps their files, which it would otherwise drop as unused.
 */
export const assetsHeld = (keys: string[]): Set<string> => {
  if (!keys.length) return new Set();
  const s = st();
  // By reference: history steps share what an edit didn't touch (the library, mostly), so each is read once.
  const parts = new Set<unknown>([clipboard]);
  for (const d of [s.doc, ...s.past, ...s.future]) parts.add(d.lesson).add(d.library);
  const text = JSON.stringify([...parts]);
  return new Set(keys.filter((k) => text.includes(`"${k}"`)));
};

/** Copies of what is selected of the scene or doc's own (not a part of an instance), to `verb`. */
const selectedCopies = (t: CanvasTarget, verb: string) => {
  const ids = new Set(ownSelection(verb));
  return t.elements.filter((e) => ids.has(e.id)).map((e) => structuredClone(e));
};

export const copySelection = () => {
  const s = st();
  const t = canvasTarget(s);
  if (!t) return;
  // Nothing selected (Ctrl+C for words picked out of the VO strip): the clipboard keeps what it held.
  const copies = selectedCopies(t, 'copy');
  if (!copies.length) return;
  clipboard = copies;
  copiedFrom = placeNow();
  s.flash(`Copied ${clipboard.length}`);
};

/**
 * Into the scene or doc it was copied from (`near`), a copy goes a little down and right, as a duplicate does, and so
 * do its moves, or the first one would land it back on the original. Anywhere else it lands where it was: staging
 * carried to the scene its VO went to keeps its layout, and a full-frame layout its frame. Either way it steps past a
 * copy already there, so a second paste doesn't hide under the first. `from` is the clipboard but for a duplicate.
 */
export const paste = (from: DocElement[] = clipboard, near = placeNow() === copiedFrom) => {
  if (!from.length) return [];
  const there = canvasTarget(st())?.elements ?? [];
  const covers = (by: number) => from.some((e) => there.some((x) => x.type === e.type && x.x === e.x + by && x.y === e.y + by));
  let by = near ? 30 : 0;
  for (let k = 0; k < 50 && covers(by); k++) by += 30;
  const els = from.map((e) => {
    const c = cloneFresh(e);
    c.x += by;
    c.y += by;
    for (const x of c.steps ?? []) {
      if (x.set.x !== undefined) x.set.x += by;
      if (x.set.y !== undefined) x.set.y += by;
    }
    return c;
  });
  const end = historyEnd();
  addElements(els, { enterAtCue: false });
  // Pasted from another scene, it can wait on cues this one doesn't have: they go on the shelf above the VO, as a
  // template's do, so they can be dragged onto words rather than wait unseen.
  const s = st();
  const sc = s.mode === 'stage' ? currentScene(s) : null;
  const used = sc ? [...cuesUsed(els, docsIn(s.doc.library))].filter((c) => sc.timing.frames[c] === undefined) : [];
  const missing = used.filter((c) => !sc?.cues[c]);
  // A cue of that name the shelf has already: the copy waits on it too, so the flash says so, but not for a copy
  // into the scene it came from (a duplicate), whose original waited on it already.
  const shelved = missing.length || !near ? used.filter((c) => sc?.cues[c]) : [];
  const told: string[] = [];
  if (sc && missing.length) {
    const sceneId = s.sceneId as string;
    s.edit((d) => {
      const x = d.lesson?.scenes[sceneId];
      if (x) for (const c of missing) x.cues[c] ??= {};
    });
    oneStep(end);
    const put = st().doc.lesson?.scenes[sceneId]?.cues ?? {};
    for (const c of missing) if (put[c]) pastedShelf.add(put[c]);
    // In the shelf's words (shelfSides): one the scene before or after has in its VO isn't to drag here.
    for (const g of shelfSides(st().doc.script, sceneId, missing, currentScene(st()) ?? undefined)) {
      const where = g.where ? `${g.where.replace(/^In /, 'in ')} ${g.why}` : `not in this scene's VO: drag ${g.cues.length > 1 ? 'them' : 'it'} from the shelf onto words.`;
      told.push(`${told.length ? 'And on' : 'Pasted. It waits on'} ${g.cues.map((c) => `@${c}`).join(', ')}, ${where}`);
    }
  }
  if (shelved.length) told.push(`${told.length ? 'And on' : 'Pasted. It waits on'} ${shelved.map((c) => `@${c}`).join(', ')}, already on the shelf.`);
  if (told.length) s.flash(told.join(' '));
  return els;
};

/**
 * `el` to come on at `cue` where the original stands there. It keeps the original's moves, so what they work out
 * between them (what a plugin's element merges across its moves, a slot's asset under a turn) comes out as the
 * original's, but those landing from the cue to the next land at once on the cue, in the order they played, so it
 * doesn't replay them. Entries that land in turn (`ElementDef.staggered`) then keep that order a frame apart, so the
 * sweep and which one is on top come out the same. A move still running at the cue runs on, in step with the original's. Its pulses that start
 * by the cue (a delay counts) go. An instance's own doc keeps the original's clock (`clockFrom`).
 */
const landedAt = (el: DocElement, cue: string, t: CanvasTarget): DocElement => {
  const c = structuredClone(el);
  const from = t.cueFrame(cue);
  const next = Math.min(...t.cueOrder.map((x) => t.cueFrame(x)).filter((f) => f > from), t.duration);
  const lands = (at: number) => at >= from && at < next;
  const when = (s: Step) => t.cueFrame(s.cue) + (s.delay ?? 0);
  // A prop whose entries each carry their own delay after the move (`ElementDef.staggered`: the cards of a row landing in turn, say).
  const legProp = elementDef(c.type)?.staggered;
  type Leg = Record<string, unknown> & { delay?: number };
  const placeOf = (s: Step) => (legProp && s.props?.[legProp] ? (s.props[legProp] as Record<string, Leg>) : {});
  const legAt = (s: Step, id: string) => when(s) + (placeOf(s)[id]?.delay ?? 0);
  const times = [...new Set((c.steps ?? []).flatMap((s) => Object.keys(placeOf(s)).map((id) => legAt(s, id))).filter(lands))].sort((a, b) => a - b);
  // Its `set` and `props`, as written or landing at once on the cue: none if that leaves it empty.
  const part = (s: Step, now: boolean, set: Step['set'], props: Record<string, unknown>): Step[] => {
    if (!Object.keys(set).length && !Object.keys(props).length) return [];
    const x: Step = { ...s, id: newId('st'), set, props };
    if (!Object.keys(props).length) delete x.props;
    if (now) {
      Object.assign(x, { cue, ease: 'snap', dur: 0 });
      delete x.delay;
      delete x.arc;
    }
    return [x];
  };
  const moves: { s: Step; at: number }[] = [];
  const legs: Step[] = [];
  const rest: Step[] = [];
  for (const s of c.steps ?? []) {
    const at = when(s);
    const place = placeOf(s);
    const landing = Object.keys(place).filter((id) => lands(legAt(s, id)));
    if (!lands(at) && !landing.length) {
      rest.push(s);
      continue;
    }
    const props = { ...s.props };
    if (legProp) delete props[legProp];
    const still = Object.fromEntries(Object.entries(place).filter(([id]) => !landing.includes(id)));
    const stays = legProp && Object.keys(still).length ? { [legProp]: still } : {};
    if (lands(at)) {
      moves.push(...part(s, true, s.set, props).map((x) => ({ s: x, at })));
      rest.push(...part(s, false, {}, stays));
    } else rest.push(...part(s, false, s.set, { ...props, ...stays }));
    // Each card a frame after the last time one landed before it (and no later than it did): the sweep's order.
    const landed = landing.map((id) => {
      const p: Leg = { ...place[id], delay: Math.min(times.indexOf(legAt(s, id)), legAt(s, id) - from) };
      if (!p.delay) delete p.delay;
      return [id, p];
    });
    legs.push(...part(s, true, {}, legProp && landed.length ? { [legProp]: Object.fromEntries(landed) } : {}));
  }
  // Landing first, so an edit at the cue goes into a move that lands at once.
  c.steps = [...moves.sort((a, b) => a.at - b.at).map((m) => m.s), ...legs, ...rest];
  if (!c.steps.length) delete c.steps;
  c.pulses = c.pulses?.filter((x) => playFrame(x, t.cueFrame) > from);
  if (!c.pulses?.length) delete c.pulses;
  // An instance keeps its original's own clock (instanceCue), so what its doc did before the cue has happened when the
  // copy comes on there, rather than playing through again from the copy's entrance. The clock is kept as the cue it
  // starts on (the original's entrance, or the clock it kept itself), so it stays with the original's when the VO is
  // timed again.
  if (c.type === 'instance') {
    const at = (a: { cue: CueRef; delay?: number }) => t.cueFrame(a.cue) + (a.delay ?? 0);
    const entrance = c.enter ? { cue: c.enter.cue, ...(c.enter.delay ? { delay: c.enter.delay } : {}) } : { cue: null };
    const clock = c.clockFrom && at(c.clockFrom) < at(entrance) ? c.clockFrom : entrance;
    if (from > at(clock)) c.clockFrom = { ...clock };
    else delete c.clockFrom;
  }
  return c;
};

/**
 * A copy of the selection beside it, leaving the clipboard as it was. Parked on a cue, the copy comes on at that cue,
 * like anything added there, where the original stands then (landedAt), and keeps its exit only if that comes later:
 * made at a cue, it is seen at that cue. Scrubbed back, it isn't there yet, so the flash says when it comes on.
 */
export const duplicateSelection = () => {
  const s = st();
  const t = canvasTarget(s);
  if (!t) return;
  // Only a cue this scene or doc has: one parked on elsewhere would leave the copy waiting on nothing.
  const cue = !s.baseEdit && s.parked && t.cueOrder.includes(s.parked) ? s.parked : null;
  const end = historyEnd();
  const copies = selectedCopies(t, 'duplicate');
  const els = paste(cue ? copies.map((e) => landedAt(e, cue, t)) : copies, true);
  if (!cue || !els.length) return;
  const at = t.cueFrame(cue);
  const ids = new Set(els.map((e) => e.id));
  withTarget((list) => {
    for (const el of list.filter((e) => ids.has(e.id))) {
      el.enter = { cue, preset: el.enter?.preset ?? enterPreset(el, s.doc.library) };
      if (el.exit && playFrame(el.exit, t.cueFrame) <= at) delete el.exit;
    }
  });
  oneStep(end);
  s.flash(`${els.length > 1 ? 'The copies come' : 'The copy comes'} on at @${cue}.`);
};

/** Where the undo history ends now: what `oneStep` folds after. The step, not the doc: a take put in use meanwhile re-makes every doc. */
const historyEnd = (): object | undefined => {
  const d = st().past.at(-1);
  return d && stepOf(d);
};

/**
 * The undo steps made since the history ended at `end`, as one: one undo takes back the whole action. Found by the
 * step itself, not by a count: at the history's cap each edit drops the oldest step, so the count stays put.
 */
const oneStep = (end: object | undefined) => {
  const past = st().past;
  const i = end === undefined ? -1 : past.findLastIndex((d) => stepOf(d) === end);
  if (end !== undefined && i < 0) return;
  if (past.length <= i + 2) return;
  // What the steps did in the videos that aren't open goes with the one step: undone the last first, redone in order.
  const fx = [...past.slice(i + 2), st().doc].flatMap((d) => outsideOn(d) ?? []);
  if (fx.length) markOutside(st().doc, fx.length === 1 ? fx[0] : inTurns(fx));
  useStore.setState({ past: past.slice(0, i + 2) });
};

/** Several steps' outside effects as one: each waits for the one before it to finish. */
const inTurns = (fx: Outside[]): Outside => {
  let chain: Promise<void> = Promise.resolve();
  const then = (f: () => Promise<void>) => (chain = chain.then(f));
  return {
    undo: () =>
      then(async () => {
        for (const f of [...fx].reverse()) await f.undo();
      }),
    redo: () =>
      then(async () => {
        for (const f of fx) await f.redo();
      }),
  };
};

/* ------------------------------------------------------------------ locks */

/** Whether the element `path` names is locked, or is part of an instance that is. */
const lockedAt = (t: Pick<CanvasTarget, 'elements'>, path: string) => !!t.elements.find((e) => e.id === splitPath(path).top)?.locked;

/**
 * Of a selection's paths, those a gesture on the selection changes. A locked element (and a part of a locked instance)
 * stays as it is under a drag, a nudge, the group box and what the inspector does to several at once, whatever else is
 * selected with it; the selection keeps it. Selected alone, its own inspector still edits it.
 */
export const unlocked = (t: Pick<CanvasTarget, 'elements'>, paths: string[]): string[] => paths.filter((p) => !lockedAt(t, p));

/**
 * The one selected path the stage draws handles on (resize, turn, a line's ends), or null: none for several, and none
 * for a locked element or a part of a locked instance, which stays as it is on the stage. None for a part two instances
 * deep (a component's in a layout, picked in Layers) either: a use overrides its own doc's parts only, so a drag there
 * would write nothing. Its outline is drawn still.
 */
export const withHandles = (t: Pick<CanvasTarget, 'elements'>, selection: string[]): string | null =>
  selection.length === 1 && !lockedAt(t, selection[0]) && selection[0].split('/').length <= 2 ? selection[0] : null;

/** The locked top-level elements among a selection's paths, in its order. */
export const lockedIn = (t: Pick<CanvasTarget, 'elements'>, paths: string[]): DocElement[] =>
  paths.flatMap((p) => {
    const e = p.includes('/') ? undefined : t.elements.find((x) => x.id === p);
    return e?.locked ? [e] : [];
  });

/** A gesture that found only locked elements in the selection says so, rather than doing nothing unseen. */
export const saysLocked = (t: CanvasTarget, paths: string[], verb: string) => {
  const locked = lockedIn(t, paths);
  if (!locked.length) return;
  const [it, is] = locked.length === 1 ? ['it', 'is'] : ['they', 'are'];
  const them = locked.length === 1 ? 'it' : 'them';
  st().flash(`${listed(locked.map((e) => layerName(e, t.library)))} ${is} locked, so ${it} ${is === 'is' ? 'stays' : 'stay'} as ${it} ${is}: unlock ${them} in Layers to ${verb} ${them}.`);
};

export const nudge = (dx: number, dy: number) => {
  const s = st();
  const t = canvasTarget(s);
  if (!t) return;
  const cue = activeCue(s, t);
  const tops = s.selection.filter((p) => !p.includes('/'));
  const ids = unlocked(t, tops);
  if (!ids.length) return saysLocked(t, tops, 'move');
  // One edit for the whole selection, so one undo puts the group back together.
  withTarget((els) => {
    for (const el of els.filter((e) => ids.includes(e.id))) {
      const tf = editPose(el, cue, t).tf;
      setTransform(el, { x: tf.x + dx, y: tf.y + dy }, cue, t);
    }
  }, `nudge-${ids.join(',')}`);
  flashWhereEdited(ids, { before: t.elements });
};

export const reorder = (dir: 'up' | 'down' | 'top' | 'bottom') => {
  const sel = ownSelection('restack');
  withTarget((els) => {
    // In stacking order, whatever order they were clicked in: the loop below relies on it.
    const ids = sel.filter((id) => els.some((e) => e.id === id)).sort((a, b) => els.findIndex((e) => e.id === a) - els.findIndex((e) => e.id === b));
    const picked = new Set(ids);
    if (dir === 'up' || dir === 'down') {
      // One step past an unselected neighbour. The one nearest the way they move goes first, and one stuck at the end
      // holds back the ones behind it, so the selection never trades places with itself.
      const by = dir === 'up' ? 1 : -1;
      for (const id of by > 0 ? [...ids].reverse() : ids) {
        const i = els.findIndex((e) => e.id === id);
        const j = i + by;
        if (j < 0 || j >= els.length || picked.has(els[j].id)) continue;
        [els[i], els[j]] = [els[j], els[i]];
      }
      return;
    }
    // To an end: the one nearest that end goes last, so they keep their order there.
    for (const id of dir === 'bottom' ? [...ids].reverse() : ids) {
      const i = els.findIndex((e) => e.id === id);
      const [el] = els.splice(i, 1);
      els.splice(dir === 'top' ? els.length : 0, 0, el);
    }
  });
};

/* -------------------------------------------------------------- instances */

/** Replace an instance with its contents as loose elements (slot fills and cue mapping baked in). */
export const detachInstance = async (path: string) => {
  const s = st();
  // An instance inside a layout is the layout's: detaching the path's top would explode the layout around it.
  if (path.includes('/')) return s.flash('That instance is inside a layout: Edit master to detach it there');
  const t = canvasTarget(s);
  const inst = t?.elements.find((e) => e.id === path);
  if (!t || !inst || inst.type !== 'instance') return;
  const doc = findLibraryDoc(s.doc.library, inst.ref);
  if (!doc) return;
  // The instance's own moves and pulses carry the whole group; loose elements have nothing to hang them on.
  const own = [inst.steps?.length && `${inst.steps.length} move${inst.steps.length > 1 ? 's' : ''}`, inst.pulses?.length && `${inst.pulses.length} pulse${inst.pulses.length > 1 ? 's' : ''}`].filter(Boolean);
  if (own.length) {
    if (!(await askConfirm('Detach and drop its moves?', { message: `This instance has its own ${own.join(' and ')}. The loose elements keep where it starts, not how it moves.`, ok: 'Detach anyway', danger: true })))
      return;
    // While the question was up, the canvas or the instance may have changed (a merge from disk): start again.
    if (canvasTarget(st())?.elements.find((e) => e.id === path) !== inst) return st().flash('It changed while you were deciding: try Detach again');
  }
  const k = inst.w / doc.size.w;
  // Where a point of the doc lands on the stage: scaled into the instance's box, then turned and scaled about its
  // centre with the instance's own rotation and scale, as the renderer draws it.
  const S = inst.scale ?? 1;
  const R = ((inst.rotation ?? 0) * Math.PI) / 180;
  const place = (x: number, y: number) => {
    const lx = (x * k - inst.w / 2) * S;
    const ly = (y * k - inst.h / 2) * S;
    return { x: inst.x + lx * Math.cos(R) - ly * Math.sin(R), y: inst.y + lx * Math.sin(R) + ly * Math.cos(R) };
  };
  const K = k * S;
  const startOf = (a: { cue: CueRef; delay?: number }) => t.cueFrame(a.cue) + (a.delay ?? 0);
  const doneAt = (a: { cue: CueRef; delay?: number; dur?: number }) => startOf(a) + (a.dur ?? DEFAULT_ENTER);
  // When one of the doc's cues lands, as the instance clocks it (instanceCue): on the host cue it is mapped to, or
  // with the start of its clock, or (unmapped) a few frames after that in the doc's order. The clock starts at the
  // instance's entrance, or on the cue a copy keeping its original's clock names (clockFrom) when that is earlier. The
  // loose elements hang on that same cue, so they stay in step with the original when the VO is timed again, an
  // entrance before the instance's waits for it, and one after it counts from it (below).
  const enterCue = inst.enter?.cue ?? null;
  const entrance = { cue: enterCue, delay: inst.enter?.delay ?? 0 };
  const clock = inst.clockFrom && startOf(inst.clockFrom) < startOf(entrance) ? { cue: inst.clockFrom.cue, delay: inst.clockFrom.delay ?? 0 } : entrance;
  // A name the doc doesn't have is the host's own cue (a reveal mark in a slot's words timed to the scene): where the
  // host has placed it, what is timed to it stays on it.
  const hostOwn = (c: CueRef) => c !== null && inst.cueMap?.[c] === undefined && !doc.cues.includes(c) && t.cueOrder.includes(c);
  const hosted = (c: CueRef) => (c !== null && inst.cueMap?.[c] !== undefined && inst.cueMap[c] !== null) || hostOwn(c);
  const mapAt = (c: CueRef): { cue: CueRef; delay: number } => {
    if (c !== null && hosted(c)) return { cue: inst.cueMap?.[c] ?? c, delay: 0 };
    const i = c === null || inst.cueMap?.[c] !== undefined ? -1 : doc.cues.indexOf(c);
    return { cue: clock.cue, delay: clock.delay + (i < 0 ? 0 : (i + 1) * 12) };
  };
  // A content cue (a ledger row, a bar's block...) has no delay of its own: it takes a cue alone. On a clock started
  // before the entrance, what has played by the entrance takes the clock's cue (there as the copy comes on, not played
  // again), and the rest the entrance's, the nearest it can come to its beat.
  const contentAt = (c: CueRef): CueRef => {
    const m = mapAt(c);
    return clock !== entrance && !hosted(c) && startOf(m) > startOf(entrance) ? enterCue : m.cue;
  };
  // A slot passed through from the doc being edited ({ $param }) stays a slot of that doc; in a scene there is nothing
  // to pass it from, so the doc's default shows, as the renderer does it.
  const inLibrary = t.kind === 'library';
  const isParam = (v: unknown): v is { $param: string } => !!v && typeof v === 'object' && '$param' in (v as object);
  const args: Record<string, unknown> = Object.fromEntries(doc.params.map((p) => [p.name, p.default]));
  for (const [name, v] of Object.entries(inst.args ?? {})) if (inLibrary || !isParam(v)) args[name] = v;
  const fillOf = (slot: string | undefined): { value?: unknown; passOn?: string } => {
    const v = slot ? args[slot] : undefined;
    if (isParam(v)) return inLibrary ? { passOn: v.$param } : {};
    return v === undefined ? {} : { value: v };
  };
  // The slots this use set Empty itself (its own ''), as the renderer reads them: a pill filled from one draws nothing.
  const emptied = instanceFills(doc.params, inst.args, {}).emptied;
  // When a move of the doc plays, as the instance clocks it.
  const when = (x: { cue: CueRef; delay?: number }) => {
    const m = mapAt(x.cue);
    return t.cueFrame(m.cue) + m.delay + (x.delay ?? 0);
  };
  // The doc's parts as this use draws them (its overrides on top), for a part that reads what is beside it.
  const drawnDoc = doc.elements.map((e) => withOverride(e, inst.overrides?.[e.id]));
  // A chart's bars (the doc's shapes with heightOf, all drawn against each other) and the numbers riding on them.
  // Detached in a library doc with every bar's number passed on to a slot there, the chart stays live: each bar follows
  // that slot. Otherwise every bar of it, and the number on its top, is baked where the instance's numbers drew it (a
  // slot passed through shows its default, as above), the copies having no slots to read them from: at its base, and
  // again, at once, wherever a move of a number's words changes it. Half baked, the bars left following a number would
  // be drawn against each other alone.
  const chartBars = drawnDoc.filter((e): e is ShapeEl => e.type === 'shape' && !!e.heightOf);
  const liveChart = chartBars.length > 0 && chartBars.every((b) => !!fillOf(b.heightOf).passOn);
  const filled = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined && !isParam(v)));
  const bake = (e: DocElement, now?: TimeCtx, layer = drawnDoc) => (liveChart ? e : withBars(e, layer, filled, now));
  const onChart = (e: DocElement) => (e.type === 'shape' && !!e.heightOf) || (e.type === 'text' && !!e.slot && chartBars.some((b) => b.heightOf === e.slot));
  // The moves that change a number's words, by the cue and delay they hang on once detached (two on different cues that
  // land together now part when the VO is timed again), each with the frame it lands at as the instance clocks it.
  const docCue = instanceCue(inst, doc.cues, startOf(entrance), t.cueFrame);
  const fps = st().doc.lesson?.fps ?? 30;
  const byHang = new Map<string, { f: number; first: Step; steps: Step[] }>();
  if (chartBars.length && !liveChart)
    for (const e of drawnDoc)
      if (e.type === 'text' && onChart(e))
        for (const x of e.steps ?? []) {
          if (!x.props || !('text' in x.props)) continue;
          const m = mapAt(x.cue);
          const key = `${m.cue}\u0000${m.delay + (x.delay ?? 0)}`;
          const had = byHang.get(key);
          if (had) had.steps.push(x);
          else byHang.set(key, { f: docCue(x.cue) + (x.delay ?? 0), first: x, steps: [x] });
        }
  // In the order they play (together, in the doc's order), each read with the numbers its own moves and those before it
  // leave: the moves after it left out, so each bar changes on the cue whose move changed it.
  const numberMoves = [...byHang.values()].sort((a, b) => a.f - b.f);
  const upTo = numberMoves.map((_, i) => {
    const later = new Set(numberMoves.slice(i + 1).flatMap((x) => x.steps));
    return drawnDoc.map((e) => (e.steps?.some((x) => later.has(x)) ? { ...e, steps: e.steps.filter((x) => !later.has(x)) } : e));
  });
  const out = doc.elements.map((src) => {
    const drawn = bake(withOverride(src, inst.overrides?.[src.id]));
    const c = cloneFresh(drawn);
    // The master's minH is the height its box had before its own words grew it. A use that sets this text's height, or
    // what wraps it (its words, by override or slot, its face or its width), draws that grown height round other words:
    // the height it draws is the copy's own, and its words don't take it back down.
    const ov = inst.overrides?.[src.id] as Record<string, unknown> | undefined;
    if (c.type === 'text' && ((ov && Object.keys(ov).some((k) => k === 'h' || k === 'w' || WRAPS.has(k))) || (src.type === 'text' && !!src.slot && inst.args?.[src.slot] !== undefined && (inLibrary || !isParam(inst.args[src.slot])))))
      delete c.minH;
    if (numberMoves.length && onChart(drawn)) {
      // A number riding on its bar that moves on its own keeps its own moves: only its base rides.
      const ownY = drawn.type === 'text' && !!drawn.steps?.some((x) => x.set.y !== undefined);
      let was = drawn;
      for (const [i, { f, first: m }] of numberMoves.entries()) {
        const now = bake(withOverride(src, inst.overrides?.[src.id]), { frame: f, fps, cue: docCue }, upTo[i]);
        const set = { ...(now.y !== was.y ? { y: now.y } : {}), ...(drawn.type === 'shape' && now.h !== was.h ? { h: now.h } : {}) };
        was = now;
        if (!Object.keys(set).length || (drawn.type === 'text' && ownY)) continue;
        (c.steps ??= []).push({ id: newId('st'), cue: m.cue, ...(m.delay ? { delay: m.delay } : {}), ease: 'snap', dur: 0, set });
      }
    }
    // A copy whose every drawn size is a field gets those fields resized. The rest keep the doc's sizes and take the
    // scale as their own, which draws them exactly as the instance did (a counter's digits, a ledger's rows).
    const resizes = resizable(c);
    const p0 = place(c.x, c.y);
    c.x = p0.x;
    c.y = p0.y;
    if (resizes) {
      c.w *= K;
      const fixed = elementDef(c.type)?.heightFor;
      c.h = fixed ? fixed(c as AnyElement, c.w) : c.h * K;
      resize(c, K);
    } else c.scale = (c.scale ?? 1) * K;
    c.rotation = (c.rotation ?? 0) + (inst.rotation ?? 0);
    c.opacity = (c.opacity ?? 1) * (inst.opacity ?? 1);
    // What the slots put there, baked in: the copy has no instance around it to fill them.
    const slot = c.slot ? slotOf(c.type) : undefined;
    const field = slot?.field;
    const fill = fillOf(c.slot);
    const ownFill = !!slot && !!field && fill.value !== undefined;
    if (ownFill) (c as unknown as Record<string, unknown>)[field] = slot.coerce ? slot.coerce(fill.value) : slot.kind === 'number' ? Number(fill.value) : slot.kind === 'text' ? String(fill.value) : fill.value;
    // A pill the use set Empty drew nothing there: it comes out hidden, as a part the use hid does, kept with its timing
    // in Layers to show again.
    if (ownFill && c.type === 'pill' && emptied.has(c.slot as string)) c.hidden = true;
    // The slots a plugin's element holds or follows beyond its own (a hand's cards, a bar that reads a card's number):
    // its definition bakes them in, or keeps following one passed on from the doc being edited.
    elementDef(c.type)?.detach?.(c as AnyElement, { fill: fillOf, ownFill, layer: drawnDoc as AnyElement[], when, newId });
    // A nested instance's pass-through args take what this instance passed them.
    if (c.type === 'instance')
      for (const [name, v] of Object.entries(c.args ?? {})) {
        if (!isParam(v)) continue;
        const f = fillOf(v.$param);
        if (f.passOn) c.args[name] = { $param: f.passOn };
        else if (f.value !== undefined) c.args[name] = f.value;
        else delete c.args[name];
      }
    if (c.type === 'shape' && c.heightOf) {
      const of = liveChart ? fillOf(c.heightOf).passOn : undefined;
      if (of) c.heightOf = of;
      else delete c.heightOf;
    }
    if (fill.passOn) c.slot = fill.passOn;
    else delete c.slot;
    // An entrance or exit keeps its timing as a cue plus a delay, on the cue the instance clocks it from (mapAt). That is
    // null only for a clock at the very start of the scene, which no new timing moves.
    if (c.enter) {
      const m = mapAt(c.enter.cue);
      const f = startOf(m) + (c.enter.delay ?? 0);
      // Nor does anything arrive before the instance: a cue mapped earlier than its entrance waited for it.
      if (inst.enter && f < startOf(inst.enter)) c.enter = { ...c.enter, cue: inst.enter.cue, delay: inst.enter.delay };
      // On a clock kept from before the entrance (a copy's), one still to come as the copy comes on counts from the copy's
      // own entrance: hung on the clock's cue, a new timing that moves that cue away from the entrance would bring it on
      // before the copy, alone. One mapped onto a cue of the scene's stays on it.
      else if (clock !== entrance && !hosted(c.enter.cue)) c.enter = { ...c.enter, cue: enterCue, delay: entrance.delay + (f - startOf(entrance)) || undefined };
      else c.enter = { ...c.enter, cue: m.cue, delay: (c.enter.delay ?? 0) + m.delay || undefined };
    } else if (inst.enter) c.enter = { ...inst.enter };
    if (c.exit) {
      const m = mapAt(c.exit.cue);
      c.exit = { ...c.exit, cue: m.cue, delay: (c.exit.delay ?? 0) + m.delay || undefined };
    }
    // Nothing outlives the instance: it took every child with it when it left. Whichever exit is over first wins.
    if (inst.exit && (!c.exit || doneAt(c.exit) > doneAt(inst.exit))) c.exit = { ...inst.exit };
    // A move or pulse keeps its timing as a cue plus a delay. One that lands with an entrance at the very start of the
    // scene hangs on the last cue before its frame instead; one before every cue folds into the base (moves, in the
    // order they would have played) or goes (pulses). So the copy plays its moves in the order the instance did.
    const anchor = (m: { cue: CueRef; delay: number }, own: number | undefined): { cue: CueRef; delay?: number } => {
      const delay = (own ?? 0) + m.delay;
      if (m.cue !== null) return { cue: m.cue, delay: delay || undefined };
      const before = t.cueOrder.filter((cue) => t.cueFrame(cue) <= delay).sort((a, b) => t.cueFrame(b) - t.cueFrame(a))[0];
      return before ? { cue: before, delay: delay - t.cueFrame(before) || undefined } : { cue: null, delay: delay || undefined };
    };
    // Inside a turned instance, walked in the order the moves play: one that sets x or y alone needs the other to turn
    // with it (where the element stood then), and an arc must still bow the way the instance drew it.
    let at = { x: drawn.x, y: drawn.y };
    const turned = new Map<Step, { set: Partial<Transform>; arc?: number }>();
    if (R !== 0)
      for (const x of [...(c.steps ?? [])].sort((a, b) => when(a) - when(b))) {
        if (x.set.x === undefined && x.set.y === undefined) continue;
        const to = { x: x.set.x ?? at.x, y: x.set.y ?? at.y };
        turned.set(x, { set: { ...x.set, ...to }, arc: x.arc && keepBow(x.arc, at, to, R) });
        at = to;
      }
    const steps = (c.steps ?? []).map((x) => {
      const fix = turned.get(x);
      const props = resizes && x.props ? resizeProps(x.props, K, c.type) : x.props;
      const set = mapSet(fix?.set ?? x.set, place, K, resizes, inst.rotation ?? 0, inst.opacity ?? 1);
      return { ...x, ...anchor(mapAt(x.cue), x.delay), set, ...(fix?.arc ? { arc: fix.arc } : {}), ...(props ? { props } : {}) };
    });
    for (const x of steps.filter((x) => x.cue === null).sort((a, b) => (a.delay ?? 0) - (b.delay ?? 0))) {
      Object.assign(c, x.set);
      Object.assign(c, applyProps(c, x.props ?? {}));
      const fixedH = elementDef(c.type)?.heightFor;
      if (fixedH) c.h = fixedH(c as AnyElement, c.w);
    }
    c.steps = steps.filter((x) => x.cue !== null).map((x) => ({ ...x, cue: x.cue as string }));
    if (!c.steps.length) delete c.steps;
    c.pulses = c.pulses?.map((x) => ({ ...x, ...anchor(mapAt(x.cue), x.delay) })).filter((x): x is typeof x & { cue: string } => x.cue !== null);
    if (c.pulses && !c.pulses.length) delete c.pulses;
    // A nested instance's own clock keeps its delay, so it is mapped whole after its content's cues are.
    const nestedClock = c.type === 'instance' && c.clockFrom ? { ...c.clockFrom } : undefined;
    mapContentCues(c, contentAt, docsIn(s.doc.library));
    if (c.type === 'instance' && nestedClock) {
      const m = mapAt(nestedClock.cue);
      c.clockFrom = { cue: m.cue, ...((nestedClock.delay ?? 0) + m.delay ? { delay: (nestedClock.delay ?? 0) + m.delay } : {}) };
    }
    return c;
  });
  // Each loose part is named once, here, for the instance and the part it came from: the part's own name, else its slot,
  // else what the doc's Layers calls it ("Scoreboard · total7"). Named for what they show, a layout's eight "x3" pills
  // would be told apart only by a number. Two parts with one slot are numbered; names another layer of the scene has (the
  // same layout detached before) number the instance instead ("Scoreboard 2 · c1"). A part whose name follows what it
  // shows (`nameFollows`: a card, named for the card) and has no name of its own keeps none: Layers names it for what
  // it shows, which tells them apart and follows a later change, where a name fixed here wouldn't.
  // A text part left with no words (a slot emptied) and no plate draws nothing: it is left out, unless it has a move or
  // a pulse, it follows a slot passed on, or it is the only thing left timed to one of its cues. A plate draws with no
  // words (TextFace pads it): it stays. The rest keep the place the instance drew them at, exactly.
  const wordless = out.map((c) => c.type === 'text' && !c.text.trim() && !c.plate && !c.slot && !c.steps?.length && !c.pulses?.length);
  const docOf = docsIn(s.doc.library);
  const others = cuesUsed([...t.elements.filter((e) => e !== inst), ...out.filter((_, i) => !wordless[i])], docOf);
  const blank = out.map((c, i) => wordless[i] && [...cuesUsed([c], docOf)].every((q) => others.has(q)));
  const partNames = layerNames(doc.elements, s.doc.library, Object.fromEntries(doc.params.map((p) => [p.name, p.default])));
  const labels = doc.elements.map((e, i) => (blank[i] || (elementDef(out[i].type)?.nameFollows && !out[i].name) ? undefined : ((e.name ? partNames.get(e.id) : e.slot) ?? partNames.get(e.id) ?? e.id)));
  const count = new Map<string, number>();
  for (const l of labels) if (l !== undefined) count.set(l, (count.get(l) ?? 0) + 1);
  const seen = new Map<string, number>();
  const parts = labels.map((l) => {
    if (l === undefined) return undefined;
    const k = (seen.get(l) ?? 0) + 1;
    seen.set(l, k);
    return (count.get(l) ?? 0) > 1 ? `${l} · ${k}` : l;
  });
  const rest = t.elements.filter((e) => e !== inst);
  const taken = new Set([...rest.map((e) => e.name), ...layerNames(rest, s.doc.library).values()]);
  const who = layerName(inst, s.doc.library);
  let n = 1;
  const named = (part: string) => `${n > 1 ? `${who} ${n}` : who} · ${part}`;
  while (parts.some((p) => p !== undefined && taken.has(named(p)))) n++;
  out.forEach((c, i) => {
    const p = parts[i];
    if (p !== undefined) c.name = named(p);
  });
  const kept = out.filter((_, i) => !blank[i]);
  withTarget((els) => {
    const i = els.findIndex((e) => e.id === inst.id);
    if (i >= 0) els.splice(i, 1, ...kept);
  });
  s.select(kept.map((e) => e.id));
  const left = doc.elements.filter((_, i) => blank[i]).map((e) => e.name ?? e.slot ?? e.id);
  if (left.length) s.flash(`Detached. Left out ${left.length > 1 ? `${left.length} text parts` : 'a text part'} with no words: ${left.join(', ')}.`);
};

/** A move's pose in the doc, as the detached copy needs it on the stage (see detachInstance). */
const mapSet = (
  set: Partial<Transform>,
  place: (x: number, y: number) => { x: number; y: number },
  K: number,
  resizes: boolean,
  rotation: number,
  opacity: number,
): Partial<Transform> => {
  const out = { ...set };
  // x and y map independently unless the instance is turned, and then the caller passes both.
  if (set.x !== undefined) out.x = place(set.x, set.y ?? 0).x;
  if (set.y !== undefined) out.y = place(set.x ?? 0, set.y).y;
  if (resizes) {
    if (set.w !== undefined) out.w = set.w * K;
    if (set.h !== undefined) out.h = set.h * K;
  } else if (set.scale !== undefined) out.scale = set.scale * K;
  if (set.rotation !== undefined) out.rotation = set.rotation + rotation;
  if (set.opacity !== undefined) out.opacity = set.opacity * opacity;
  return out;
};

/**
 * Whether every size an element draws at is a field resize() can multiply. A pill's border, padding and label, a
 * shape's label and an arrow's head are drawn at set sizes, so those take the scale instead.
 */
const resizable = (c: DocElement) =>
  !!elementDef(c.type)?.resize || c.type === 'image' || c.type === 'video' || c.type === 'icon' || c.type === 'text' || c.type === 'table' || (c.type === 'shape' && !c.label && (c.shape === 'rect' || c.shape === 'ellipse'));

/**
 * The arc a move needs on the stage to bow the way it did inside an instance turned by R radians. A move bows towards
 * the normal of its path that points up (state.ts); turned, the doc's "up" may be the stage's down.
 */
const keepBow = (arc: number, from: { x: number; y: number }, to: { x: number; y: number }, R: number) => {
  const up = (dx: number, dy: number) => {
    const d = Math.hypot(dx, dy);
    let [nx, ny] = [dy / d, -dx / d];
    if (ny > 0 || (ny === 0 && nx > 0)) [nx, ny] = [-nx, -ny];
    return [nx, ny];
  };
  const turn = ([x, y]: number[]) => [x * Math.cos(R) - y * Math.sin(R), x * Math.sin(R) + y * Math.cos(R)];
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  if (!dx && !dy) return arc;
  const [bx, by] = turn(up(dx, dy));
  const [cx, cy] = up(...(turn([dx, dy]) as [number, number]));
  return bx * cx + by * cy < 0 ? -arc : arc;
};

/** A move's prop changes, with the sizes among them resized as resize() does the element's. */
const resizeProps = (props: Record<string, unknown>, K: number, type?: string) => {
  const own = type ? elementDef(type)?.resize?.fields : undefined;
  return Object.fromEntries(Object.entries(props).map(([key, v]) => [key, typeof v === 'number' && (SIZE_PROPS.has(key) || own?.includes(key)) ? v * K : v]));
};
const SIZE_PROPS = new Set(['size', 'letterSpacing', 'strokeWidth', 'radius']);

const resize = (c: DocElement, K: number) => {
  if (c.type === 'text') {
    c.size *= K;
    if (c.letterSpacing) c.letterSpacing *= K;
    const m = minHOf(c);
    if (m !== undefined) c.minH = m * K;
  }
  if (c.type === 'table') c.size = (c.size ?? 40) * K;
  if (c.type === 'shape') {
    c.strokeWidth = (c.strokeWidth ?? 4) * K;
    c.radius = (c.radius ?? 18) * K;
  }
  // A plugin's element: its own way, else each of its size fields that is set.
  const own = elementDef(c.type)?.resize;
  if (own?.apply) own.apply(c as AnyElement, K);
  else if (own) {
    const f = c as unknown as Record<string, unknown>;
    for (const k of own.fields) if (typeof f[k] === 'number') f[k] = (f[k] as number) * K;
  }
};

/**
 * Turn the selection into a library doc and put an instance of it in its place.
 * What its elements hold from an asset library becomes slots (a plugin's cards: card1, card2, ...) whose defaults are
 * what they held, so the scene looks the same and the doc is reusable with any other. A locked
 * element selected with others stays in the scene as it is.
 */
export const extractToLibrary = (kind: 'component' | 'layout', name: string) => {
  const s = st();
  const t = canvasTarget(s);
  if (!t) return;
  if (s.selection.some((p) => p.includes('/'))) return s.flash(`That is inside a layout: Edit master to make a ${kind} from it`);
  const ids = new Set(s.selection.length > 1 ? unlocked(t, s.selection) : s.selection);
  const picked = t.elements.filter((e) => ids.has(e.id));
  const left = lockedIn(t, s.selection).filter((e) => !ids.has(e.id));
  if (!picked.length) return left.length ? saysLocked(t, s.selection, `make a ${kind} from`) : s.flash('Select the elements to turn into a ' + kind);
  let box = { x0: 0, y0: 0, x1: t.size.w, y1: t.size.h };
  if (kind === 'component') {
    // What they draw, at the base and after each move, as Fit frame to contents measures it: their w and h leave out a
    // pill grown to fit its words, a scale, a card's badges and a hand's fan, which would spill out of the frame.
    const pad = 40;
    const b = drawnBounds(picked, (x) => playFrame(x, t.cueFrame)) as Box;
    box = { x0: Math.floor(b.x0) - pad, y0: Math.floor(b.y0) - pad, x1: Math.ceil(b.x1) + pad, y1: Math.ceil(b.y1) + pad };
  }
  const args: Record<string, unknown> = {};
  // Slots a component inside was set Empty in (its own ''): the use left here keeps '' as its own, as that use did.
  const setEmpty = new Set<string>();
  // New slot names skip the ones the picked elements already have, or a slot taken from a layout would be merged away.
  const had = new Set(slotsIn(picked, s.doc.library).map((x) => x.name));
  const taken = (x: string) => had.has(x) || x in args;
  let n = 0;
  const elements = picked.map((e) => {
    const c = structuredClone(e);
    c.x -= box.x0;
    c.y -= box.y0;
    c.steps = c.steps?.map((x) => ({ ...x, set: { ...x.set, ...(x.set.x !== undefined ? { x: x.set.x - box.x0 } : {}), ...(x.set.y !== undefined ? { y: x.set.y - box.y0 } : {}) } }));
    // A plugin's element gives the places that should vary per use a slot each (`ElementDef.extractSlots`: a loose
    // card, the cards of a row), and says what each held, for the instance left here to fill it with.
    const fills = elementDef(c.type)?.extractSlots?.(c as AnyElement, (base) => {
      let name: string;
      do name = `${base}${++n}`;
      while (taken(name));
      return name;
    });
    if (fills) Object.assign(args, fills);
    // A component placed inside: what it fills its slots with (a pill's text, a card) becomes a slot of the new doc,
    // passed straight through, so each use fills it as the scene did.
    if (c.type === 'instance')
      for (const p of findLibraryDoc(s.doc.library, c.ref)?.params ?? []) {
        const v = c.args?.[p.name];
        if (v === undefined || (v && typeof v === 'object' && '$param' in (v as object))) continue;
        let name = p.name;
        for (let k = 2; taken(name); k++) name = `${p.name}-${k}`;
        c.args = { ...c.args, [p.name]: { $param: name } };
        args[name] = v;
        if (v === '') setEmpty.add(name);
      }
    return c;
  });
  // Slots the elements already had (taken from a layout): the new doc keeps them, with the default they had, and the
  // instance passes the outer doc's fill straight through, so every use of that doc still fills them.
  const source = t.kind === 'library' ? currentLibDoc(s) : null;
  // Words with reveal marks wait on cues of where they were: the default takes them without the marks, so the use left
  // here fills the slot with them, marks and all. A use's fills are where every cue walker reads a mark (what the
  // staging waits on, a cue's rename, the shelf's delete); none reads a default, which a later rename would leave on
  // the old name. The words are passed in as before, so they draw as they did.
  const unmarked = (v: unknown) => (typeof v === 'string' && v.includes('{@') ? mapRevealCues(v, () => null) : v);
  const params = slotsIn(elements, s.doc.library).map((sl) => {
    if (sl.name in args) return { name: sl.name, kind: sl.kind, default: unmarked(args[sl.name]) };
    const was = source?.params.find((p) => p.name === sl.name);
    if (source) args[sl.name] = { $param: sl.name };
    return was?.default !== undefined ? { name: sl.name, kind: sl.kind, default: was.default } : { name: sl.name, kind: sl.kind };
  });
  // The use left in its place shows what the selection did through the slots' defaults: filled with the same values it
  // would read as "Filled here" and stop following the defaults when they change. Only a pass-through, words with
  // reveal marks (above), and a slot set Empty are its own: a default of '' draws a pill empty, an Empty set hides it.
  const fills = Object.fromEntries(Object.entries(args).filter(([k, v]) => setEmpty.has(k) || JSON.stringify(v) !== JSON.stringify(params.find((p) => p.name === k)?.default)));
  const order = t.cueOrder;
  const used = cuesUsed(elements, docsIn(s.doc.library));
  const doc: LibraryDoc = {
    version: 1,
    id: libId(kind === 'layout' ? 'ly' : 'cp', name, s.doc.library, takenLibIds(s)),
    kind,
    name,
    size: { w: Math.round(box.x1 - box.x0), h: Math.round(box.y1 - box.y0) },
    cues: [...order.filter((c) => used.has(c)), ...[...used].filter((c) => !order.includes(c))],
    params,
    elements,
  };
  const inst: InstanceEl = {
    ...(makeInstance(doc, (box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2) as InstanceEl),
    x: (box.x0 + box.x1) / 2,
    y: (box.y0 + box.y1) / 2,
    w: doc.size.w,
    h: doc.size.h,
    args: fills,
    cueMap: Object.fromEntries(doc.cues.map((c) => [c, c])),
  };
  const key = kind === 'layout' ? 'layouts' : 'components';
  s.edit((d) => {
    d.library[key][doc.id] = doc;
    const els = t.mutate(d);
    if (!els) return;
    const first = els.findIndex((e) => ids.has(e.id));
    for (let i = els.length - 1; i >= 0; i--) if (ids.has(els[i].id)) els.splice(i, 1);
    els.splice(Math.max(0, Math.min(first, els.length)), 0, inst);
  });
  s.select([inst.id]);
  // What became a slot, if anything: cards, or what a component inside fills (a pill's words) as well.
  const slots = !params.length
    ? ''
    : assetKind(params[0].kind) && params.every((p) => p.kind === params[0].kind)
      ? ` Its ${(params.length > 1 ? assetKind(params[0].kind)!.plural : assetKind(params[0].kind)!.label).toLowerCase()} ${params.length > 1 ? 'are slots' : 'is a slot'} now: fill ${params.length > 1 ? 'them' : 'it'} per scene.`
      : ` Its slots, filled per scene: ${params.map((p) => p.name).join(', ')}.`;
  const kept = left.length ? ` ${listed(left.map((e) => layerName(e, t.library)))} ${left.length === 1 ? 'is locked, so it stays' : 'are locked, so they stay'} in the scene.` : '';
  s.flash(`Saved "${name}" to ${key}.${slots}${kept}`);
};

/* ------------------------------------------------------------------ hands */

/**
 * A camera shot at the cue under the playhead (or the scene start) that frames
 * the given elements, or returns to the full stage when there are none. At a
 * cue with a shot already it is that shot, framed again.
 */
export const addCameraShot = (paths: string[]) => {
  const s = st();
  const t = canvasTarget(s);
  const sceneId = s.sceneId;
  if (!t || t.kind !== 'scene' || !sceneId) return s.flash('Camera shots belong to a scene: open the Stage tab.');
  const cue = activeCue(s, t);
  // What each draws at the cue, as Fill frame measures it: w and h leave out its scale (a card split from a hand that
  // Fill frame grew keeps the hand's), its turn, a hand's fan and a card's badges. A part of an instance as its doc
  // places it, through the instance as it stands at the cue (a move at the doc's own cues isn't followed), with the
  // fills in scope there: a component's pill whose slot a use around it set Empty draws nothing, so frames nothing.
  const boxes = paths.flatMap((p) => {
    const e = t.elements.find((x) => x.id === splitPath(p).top);
    if (!e) return [];
    if (!splitPath(p).child) return [stageBox(e, editPose(e, cue, t))];
    const part = resolvePath(t.elements, p, s.doc.library);
    if (!part) return [];
    const b = stageBox(part, { tf: part, props: {} }, p, s.doc.library, 0, partFrame(t.elements, p, s.doc.library, cue, t, t.args)?.fills);
    const corners = [-1, 1].flatMap((i) => [-1, 1].map((j) => pointOnStage(t.elements, p, s.doc.library, cue, t, b.cx + i * b.hw, b.cy + j * b.hh)));
    if (corners.some((c) => !c)) return [];
    const xs = corners.map((c) => c!.x);
    const ys = corners.map((c) => c!.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    return [{ cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, hw: (x1 - x0) / 2, hh: (y1 - y0) / 2 }];
  });
  let shot = { x: t.size.w / 2, y: t.size.h / 2, zoom: 1 };
  if (boxes.length) {
    const L = Math.min(...boxes.map((b) => b.cx - b.hw));
    const R = Math.max(...boxes.map((b) => b.cx + b.hw));
    const T = Math.min(...boxes.map((b) => b.cy - b.hh));
    const B = Math.max(...boxes.map((b) => b.cy + b.hh));
    const zoom = Math.round(Math.max(1, Math.min(t.size.w / ((R - L) * 1.25), t.size.h / ((B - T) * 1.25))) * 100) / 100;
    // The view stays on the frame: near an edge the selection sits off centre rather than the shot showing past it.
    const [hw, hh] = [t.size.w / zoom / 2, t.size.h / zoom / 2];
    const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(Math.round(v), Math.ceil(lo)), Math.floor(hi));
    shot = { x: clamp((L + R) / 2, hw, t.size.w - hw), y: clamp((T + B) / 2, hh, t.size.h - hh), zoom };
  }
  // Two shots at one cue never both play: the later in the list wins there, so a second would only hide the first.
  const had = t.camera.some((k) => (k.cue ?? null) === cue);
  s.edit((d) => {
    const camera = d.lesson?.scenes[sceneId]?.camera;
    const there = camera?.findLast((k) => (k.cue ?? null) === cue);
    if (there) Object.assign(there, shot);
    else camera?.push({ id: newId('cam'), cue, ...shot });
  });
  const at = cue ? `at @${cue}` : 'at the start';
  s.flash(
    had
      ? boxes.length
        ? `The shot ${at} frames the selection now (zoom ${shot.zoom}).`
        : `The shot ${at} is back to the full stage.`
      : boxes.length
        ? `Camera frames the selection ${cue ? `at @${cue}` : 'from the start'} (zoom ${shot.zoom}).`
        : `Camera back to the full stage ${cue ? `at @${cue}` : ''}.`,
  );
};

/** What Fill frame grows by width and height; everything else (text, a table) grows by its scale. A plugin's element says which (`fillBy`). */
const CORE_FILL_BY_SIZE = new Set<string>(['image', 'video', 'icon', 'shape', 'instance']);
export const fillsBySize = (type: string): boolean => CORE_FILL_BY_SIZE.has(type) || elementDef(type)?.fillBy === 'size';

/** Whether a type is drawn at its own size, whatever its box: its drawing is its wrapper's first child, and the editor measures that. */
export const isNatural = (type: string): boolean => type === 'pill' || type === 'counter' || !!elementDef(type)?.natural;

/**
 * Whether a type's w and h draw nothing: a pill is as big as its words and Size make it. Only its scale sizes it. The
 * editor goes round what it draws, not its box, and its corners scale it. A plugin's element says so with `sizing: 'scale'`.
 */
export const ownSize = (type: string): boolean => type === 'pill' || elementDef(type)?.sizing === 'scale';

/** The height an element's box is drawn at for a width: its own, unless its type fixes its aspect (a card's). */
export const boxHeight = (e: DocElement, w: number, h: number): number => {
  const fixed = elementDef(e.type)?.heightFor;
  return fixed ? fixed(e as AnyElement, w) : h;
};

/**
 * Whether the editor outlines, lines up and snaps what `e` draws rather than its box: a type sized by its scale alone
 * (ownSize), or an instance of a component, whose parts reach where they draw (a pill in it as wide as its words, past
 * the component's frame). A layout's box is the frame, and it keeps it.
 */
export const drawsOwnSize = (e: DocElement, lib?: Library) => ownSize(e.type) || (e.type === 'instance' && findLibraryDoc(lib ?? st().doc.library, e.ref)?.kind === 'component');

/**
 * Where a pill, counter, pip row or stat draws, as the stage has it drawn now, relative to its box's centre before its
 * rotation and scale: a pill grows to fit its words, past the w its box gives it. Its drawing's layout box in the
 * element's wrapper, through its own transform (a pill's translate(-50%, -50%)). Null for anything else, or with
 * nothing drawn to measure (under Node). A part of an instance is found by its path, as the render stamps it.
 */
const naturalBox = (e: DocElement, path = e.id): Box | null => {
  if (!isNatural(e.type) || typeof document === 'undefined' || typeof document.querySelector !== 'function') return null;
  if (!pass) return drawingBox(document.querySelector<HTMLElement>(`.stagebox [data-el="${path}"]`));
  if (!pass.boxes.has(path)) pass.boxes.set(path, drawingBox(passNode(pass, path)));
  const box = pass.boxes.get(path);
  return box ? { ...box } : null;
};

/**
 * One measure of the stage (measurePass): its drawn nodes by path, found with one query, and what naturalBox made of
 * each, so a pill in a component, reached as itself and again as a part of its instance's drawing, is read once.
 */
type Pass = { nodes: Map<string, HTMLElement> | null; boxes: Map<string, Box | null> };
let pass: Pass | null = null;

/**
 * Runs f as one measure of the stage, which nothing it draws may change while f runs: naturalBox finds the stage's
 * nodes with one query and reads each drawing once, however often f asks for it. The canvas's measure loop
 * runs in one: every frame it reaches each pill once for itself and once more for each component it is part of.
 */
export const measurePass = <T>(f: () => T): T => {
  if (pass) return f();
  pass = { nodes: null, boxes: new Map() };
  try {
    return f();
  } finally {
    pass = null;
  }
};

/** The stage's node stamped with this path, the first in the document as querySelector finds it. */
const passNode = (p: Pass, path: string): HTMLElement | null => {
  if (!p.nodes) {
    const nodes = new Map<string, HTMLElement>();
    document.querySelectorAll<HTMLElement>('.stagebox [data-el]').forEach((n) => {
      const id = n.dataset.el;
      if (id !== undefined && !nodes.has(id)) nodes.set(id, n);
    });
    p.nodes = nodes;
  }
  return p.nodes.get(path) ?? null;
};

/** naturalBox's reading of the wrapper n: its drawing's layout box, through the drawing's own transform. */
const drawingBox = (n: HTMLElement | null): Box | null => {
  const c = n?.firstElementChild as HTMLElement | null | undefined;
  if (!n || !c) return null;
  const css = getComputedStyle(c);
  const m = /^matrix\(([^)]+)\)/.exec(css.transform)?.[1].split(',').map(Number) ?? [1, 0, 0, 1, 0, 0];
  const [ox, oy] = css.transformOrigin.split(' ').map(parseFloat);
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  // Each read once: a read of the layout costs about as much as the style above.
  const [w, h, left, top, nw, nh] = [c.offsetWidth, c.offsetHeight, c.offsetLeft, c.offsetTop, n.offsetWidth, n.offsetHeight];
  for (const [px, py] of [[0, 0], [w, 0], [0, h], [w, h]]) {
    const x = left + ox + m[0] * (px - ox) + m[2] * (py - oy) + m[4] - nw / 2;
    const y = top + oy + m[1] * (px - ox) + m[3] * (py - oy) + m[5] - nh / 2;
    box.x0 = Math.min(box.x0, x);
    box.x1 = Math.max(box.x1, x);
    box.y0 = Math.min(box.y0, y);
    box.y1 = Math.max(box.y1, y);
  }
  return Number.isFinite(box.x0 + box.x1 + box.y0 + box.y1) ? box : null;
};

/**
 * What an element draws, relative to its centre before its rotation and scale: its box, for a counter its drawing
 * where that is bigger than the box, and for a pill its drawing alone, as the stage outlines it. A plugin's element
 * that draws past its box says where (a card's badges past its corners, a fan of cards). With the library to hand, an
 * instance is what its doc draws (instanceDrawn) rather than its box, which a layout makes the size of the frame; a
 * component's always is.
 */
const drawnBox = (e: DocElement, tf: Transform, path?: string, lib?: Library, depth = 0, fills: Fills = SCENE_FILLS): Box => {
  const h = boxHeight(e, tf.w, tf.h);
  const own = { x0: -tf.w / 2, y0: -h / 2, x1: tf.w / 2, y1: h / 2 };
  // A component's instance is what its parts draw, with the library to hand or not.
  if (e.type === 'instance' && (lib || drawsOwnSize(e))) return instanceDrawn(e, tf, lib ?? st().doc.library, path ?? e.id, depth, fills) ?? own;
  // A plugin's element that draws past its box, or somewhere else than it, says where (`ElementDef.bounds`).
  const said = elementDef(e.type)?.bounds?.(e as AnyElement, { w: tf.w, h });
  if (said) return said;
  const nat = naturalBox(e, path);
  // One sized by its scale alone is what it draws, whatever its box; any other its box and what it draws past it.
  if (nat && ownSize(e.type)) return nat;
  if (nat) return { x0: Math.min(own.x0, nat.x0), y0: Math.min(own.y0, nat.y0), x1: Math.max(own.x1, nat.x1), y1: Math.max(own.y1, nat.y1) };
  return own;
};

/**
 * What an element drawn at its own size (drawsOwnSize) draws, about its box's centre before its turn and scale, as the
 * stage has it drawn now: for the overlay to outline and put its handles round. A part of an instance with the fills in
 * scope at it (partFrame), so a component's pill whose slot a use around it set Empty counts for nothing. Null for
 * anything else.
 */
export const ownDrawn = (e: DocElement, tf: Transform, path: string, lib: Library, fills: Fills = SCENE_FILLS): Box | null => (drawsOwnSize(e, lib) ? drawnBox(e, tf, path, lib, 0, fills) : null);

/**
 * Where an element sits for lining up and snapping, in a pose: its centre and half-sizes on the stage. What it draws
 * when that is its own size (drawsOwnSize), upright round its turn; anything else its box, scaled (a card as tall as
 * its width makes it).
 */
export const placedBox = (e: DocElement, pose: Pose, lib?: Library): { cx: number; cy: number; hw: number; hh: number } => {
  if (drawsOwnSize(e, lib)) return stageBox(e, pose, e.id, lib);
  const { tf } = pose;
  return { cx: tf.x, cy: tf.y, hw: (tf.w * tf.scale) / 2, hh: (boxHeight(e, tf.w, tf.h) * tf.scale) / 2 };
};

/** The slot fills in scope where an element stands, as instanceFills finds them: none in a scene. */
export type Fills = { args: Record<string, unknown>; emptied: ReadonlySet<string> };
const SCENE_FILLS: Fills = { args: {}, emptied: NONE_EMPTIED };

/**
 * What instance `e` draws, about its box's centre before its turn and scale: its doc's elements (with this use's
 * overrides and fills, `fills` being those around it), each at its base and after each of its moves, as stageBox
 * measures them, placed as the instance draws its doc (scaled to its width from its top-left corner). A part the use
 * hides draws nothing, nor does a pill whose slot it set Empty (withSlot), as edgeBoxes has it. An instance inside it
 * is measured the same way. Null when the doc is missing or draws nothing.
 */
const instanceDrawn = (e: InstanceEl, tf: Transform, lib: Library, path: string, depth: number, fills: Fills = SCENE_FILLS): Box | null => {
  const doc = findLibraryDoc(lib, e.ref);
  if (!doc || depth > 8) return null;
  const at = (s: Step) => doc.cues.indexOf(s.cue);
  const inner = instanceFills(doc.params, e.args, fills.args, fills.emptied);
  const bs = doc.elements
    .map((c) => withSlot(withOverride(c, e.overrides?.[c.id]), inner.args, inner.emptied))
    .filter((c) => !c.hidden)
    .flatMap((c) => posesOf(c, at).map((p) => stageBox(c, p, `${path}/${c.id}`, lib, depth + 1, inner)));
  if (!bs.length) return null;
  const b = boxAround(bs);
  const s = tf.w / doc.size.w;
  return { x0: b.x0 * s - tf.w / 2, y0: b.y0 * s - tf.h / 2, x1: b.x1 * s - tf.w / 2, y1: b.y1 * s - tf.h / 2 };
};

/**
 * Where an element draws on the stage in a pose: the drawn box's centre, and the half-sizes of the upright box around
 * it, so a card turned sideways counts as wide. As it stands at the cue: a hand's lifts there raise its cards above
 * its box. `path` is a part's, in an instance, and `fills` the slot fills around it there. `lib` measures an instance by
 * what it draws (drawnBox).
 */
const stageBox = (e: DocElement, { tf, props }: { tf: Transform; props: Record<string, unknown> }, path?: string, lib?: Library, depth = 0, fills: Fills = SCENE_FILLS) => {
  const shown = applyProps(e, props);
  if (shown.type === 'shape' && (shown.shape === 'line' || shown.shape === 'arrow')) return lineBox(shown, tf);
  const d = drawnBox(shown, tf, path, lib, depth, fills);
  const a = (tf.rotation * Math.PI) / 180;
  const ox = ((d.x0 + d.x1) / 2) * tf.scale;
  const oy = ((d.y0 + d.y1) / 2) * tf.scale;
  const w = ((d.x1 - d.x0) * tf.scale) / 2;
  const h = ((d.y1 - d.y0) * tf.scale) / 2;
  return {
    cx: tf.x + ox * Math.cos(a) - oy * Math.sin(a),
    cy: tf.y + ox * Math.sin(a) + oy * Math.cos(a),
    hw: Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)),
    hh: Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a)),
  };
};

type Box = { x0: number; y0: number; x1: number; y1: number };
type Pose = { tf: Transform; props: Record<string, unknown> };

/** What a line or arrow draws: points along its path, how far its stroke reaches round them, and each head's corners. */
export type LineShape = { path: [number, number][]; r: number; heads: [number, number][][] };

/**
 * What a line or arrow `w` long draws, as ShapeBody draws it, about its box's centre, before it is turned or scaled.
 * The stroke's round caps and its width reach sw/2 past the path every way. Not its box, which is as tall as the
 * Inspector makes it for the bend: turned, the box's corners reach well past anything drawn.
 */
export const lineShape = (e: ShapeEl, w: number): LineShape => {
  const sw = e.strokeWidth ?? 4;
  const head = Math.max(12, sw * 4);
  const arrow = e.shape === 'arrow';
  const ctrl = { x: 0, y: -(e.bend ?? 0) * w * 2 };
  const heads: [number, number][][] = [];
  // A head at (x, y) points along the path's tangent there: its tip, its two back corners, and where the stroke stops.
  const tip = (x: number, y: number, on: boolean) => {
    const a = Math.atan2(y - ctrl.y, x - ctrl.x);
    const back = (d: number, side: number): [number, number] => [x - Math.cos(a) * d - Math.sin(a) * side, y - Math.sin(a) * d + Math.cos(a) * side];
    if (!on) return { x, y };
    heads.push([[x, y], back(head, -head * 0.6), back(head, head * 0.6)]);
    const [ix, iy] = back(head * 0.9, 0);
    return { x: ix, y: iy };
  };
  const p0 = tip(-w / 2, 0, arrow && !!e.twoWay);
  const p2 = tip(w / 2, 0, arrow);
  const path: [number, number][] = [];
  for (let i = 0; i <= 64; i++) {
    const u = i / 64;
    path.push([(1 - u) ** 2 * p0.x + 2 * u * (1 - u) * ctrl.x + u ** 2 * p2.x, (1 - u) ** 2 * p0.y + 2 * u * (1 - u) * ctrl.y + u ** 2 * p2.y]);
  }
  return { path, r: sw / 2, heads };
};

/** What a line or arrow draws on the stage (lineShape), turned and scaled with it: points, each with its stroke's reach. */
const linePoints = (e: ShapeEl, tf: Transform): [number, number, number][] => {
  const { path, r, heads } = lineShape(e, tf.w);
  const a = (tf.rotation * Math.PI) / 180;
  const on = ([px, py]: [number, number], reach: number): [number, number, number] => [
    tf.x + (px * Math.cos(a) - py * Math.sin(a)) * tf.scale,
    tf.y + (px * Math.sin(a) + py * Math.cos(a)) * tf.scale,
    reach * tf.scale,
  ];
  return [...path.map((pt) => on(pt, r)), ...heads.flat().map((pt) => on(pt, 0))];
};

/** Where a line or arrow draws on the stage, as stageBox puts it: around its path, its stroke and its heads. */
const lineBox = (e: ShapeEl, tf: Transform) => {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [x, y, r] of linePoints(e, tf)) {
    box.x0 = Math.min(box.x0, x - r);
    box.x1 = Math.max(box.x1, x + r);
    box.y0 = Math.min(box.y0, y - r);
    box.y1 = Math.max(box.y1, y + r);
  }
  return { cx: (box.x0 + box.x1) / 2, cy: (box.y0 + box.y1) / 2, hw: (box.x1 - box.x0) / 2, hh: (box.y1 - box.y0) / 2 };
};

/**
 * An element's base, then the pose each of its moves leaves it in (in the order `at` puts them), with that move's cue
 * and `at`.
 */
const posesOf = (e: DocElement, at: (s: Step) => number): (Pose & { cue: string | null; at: number })[] => {
  const tf: Transform = { x: e.x, y: e.y, w: e.w, h: e.h, rotation: e.rotation, scale: e.scale, opacity: e.opacity };
  const props: Record<string, unknown> = {};
  const poses: (Pose & { cue: string | null; at: number })[] = [{ cue: null, at: -Infinity, tf: { ...tf }, props: {} }];
  for (const { st, when } of (e.steps ?? []).map((st) => ({ st, when: at(st) })).sort((a, b) => a.when - b.when)) {
    for (const [k, v] of Object.entries(st.set)) if (typeof v === 'number') (tf as unknown as Record<string, number>)[k] = v;
    mergeProps(props, st.props, e.type);
    poses.push({ cue: st.cue, at: when, tf: { ...tf }, props: { ...props } });
  }
  return poses;
};

/** The box around stageBoxes. */
const boxAround = (bs: ReturnType<typeof stageBox>[]): Box => ({
  x0: Math.min(...bs.map((b) => b.cx - b.hw)),
  y0: Math.min(...bs.map((b) => b.cy - b.hh)),
  x1: Math.max(...bs.map((b) => b.cx + b.hw)),
  y1: Math.max(...bs.map((b) => b.cy + b.hh)),
});

/**
 * The box elements draw in, at their base and after each of their moves (in the order `at` puts them), each pose
 * measured as stageBox does it. Null when there are none.
 */
const drawnBounds = (els: DocElement[], at: (s: Step) => number): Box | null => {
  const bs = els.flatMap((e) => posesOf(e, at).map((p) => stageBox(e, p)));
  return bs.length ? boxAround(bs) : null;
};

/** The frames an element is on screen from `cue` on: from then (or its entrance, if later) until it starts to leave. */
const onScreenSpan = (e: DocElement, t: Pick<CanvasTarget, 'cueFrame'>, cue: CueRef): [number, number] => {
  if (e.hidden) return [NEVER, NEVER];
  const enter = e.enter ? t.cueFrame(e.enter.cue) + (e.enter.delay ?? 0) : 0;
  return [Math.max(t.cueFrame(cue), enter), Math.min(e.exit ? t.cueFrame(e.exit.cue) + (e.exit.delay ?? 0) : NEVER, NEVER)];
};

/**
 * The poses an element takes while it is on screen from `cue` on (from its entrance if that is later; from the start
 * for null), each with the cue it takes it at: the one it stands in then, and each of its moves after that until it
 * leaves. None when it is hidden or has left by then.
 */
export const posesOnScreen = (e: DocElement, t: Pick<CanvasTarget, 'cueFrame'>, cue: CueRef): (Pose & { cue: CueRef; at: number })[] => {
  const [from, until] = onScreenSpan(e, t, cue);
  if (from >= until) return [];
  // Each move where the renderer plays it: a delay counts.
  const all = posesOf(e, (s) => playFrame(s, t.cueFrame));
  const now = all.filter((p) => p.at <= from).at(-1)!;
  const first = { ...now, at: from, cue: e.enter && from > t.cueFrame(cue) ? e.enter.cue : cue };
  return [first, ...all.filter((p) => p.at > from && p.at < until)];
};

/** A pose faded out isn't seen: nothing it draws is cut off or in the way. */
const seen = (p: Pose) => p.tf.opacity >= 0.05;

/** The box a library doc's elements draw in, at their base and after each of their moves. Null when nothing is drawn. */
export const contentBox = (doc: LibraryDoc): Box | null =>
  drawnBounds(
    doc.elements.filter((e) => !e.hidden),
    (s) => doc.cues.indexOf(s.cue),
  );

/**
 * The slot fills inside instance `inst` of `doc`, as InstanceBody makes them: the doc's defaults, then what the use
 * fills, a fill it passes through ({ $param }) read in `args`, the fills around it.
 */
const fillsInside = (inst: InstanceEl, doc: LibraryDoc, args: Record<string, unknown>): Record<string, unknown> => instanceFills(doc.params, inst.args, args).args;

/**
 * What an element draws in a pose, as upright boxes in the frame it stands in, each to be judged for an edge on its
 * own: one for most things, its slot filled from `args` as the renderer fills it (a card a slot fills draws that
 * card's badges). With the library, an instance gives one for each pose of each part of its doc (this use's overrides
 * and fills in, a part faded out or hidden left out, a pill whose slot it set Empty among them), through the
 * instance's place, size and turn, and a part that is an instance gives its own parts' the same way. Not their union:
 * a part that comes on from off the frame is never past its edge, as it isn't placed loose. One whose doc draws
 * nothing (this use hides every part) gives none.
 */
const edgeBoxes = (e: DocElement, pose: Pose, lib: Library | undefined, path: string, args: Record<string, unknown> = {}, depth = 0, emptied: ReadonlySet<string> = NONE_EMPTIED): Box[] => {
  const filled = withSlot(e, args, emptied);
  const shown = applyProps(filled, pose.props);
  const doc = shown.type === 'instance' && lib && depth <= 8 ? findLibraryDoc(lib, shown.ref) : undefined;
  if (shown.type === 'instance' && doc) {
    const { tf } = pose;
    // As InstanceBody draws its doc: scaled to the box's width from its top-left corner, then turned and scaled with it.
    const k = tf.w / doc.size.w;
    const a = (tf.rotation * Math.PI) / 180;
    const on = (px: number, py: number) => {
      const [x, y] = [(px * k - tf.w / 2) * tf.scale, (py * k - tf.h / 2) * tf.scale];
      return [tf.x + x * Math.cos(a) - y * Math.sin(a), tf.y + x * Math.sin(a) + y * Math.cos(a)];
    };
    const at = (s: Step) => doc.cues.indexOf(s.cue);
    const inner = instanceFills(doc.params, shown.args, args, emptied);
    const bs = doc.elements
      .map((c) => withOverride(c, shown.overrides?.[c.id]))
      .filter((c) => !withSlot(c, inner.args, inner.emptied).hidden)
      .flatMap((c) => posesOf(c, at).filter(seen).flatMap((p) => edgeBoxes(c, p, lib, `${path}/${c.id}`, inner.args, depth + 1, inner.emptied)))
      .map((b) => {
        const ps = [on(b.x0, b.y0), on(b.x1, b.y0), on(b.x0, b.y1), on(b.x1, b.y1)];
        return { x0: Math.min(...ps.map((p) => p[0])), y0: Math.min(...ps.map((p) => p[1])), x1: Math.max(...ps.map((p) => p[0])), y1: Math.max(...ps.map((p) => p[1])) };
      });
    return bs;
  }
  const b = stageBox(filled, pose, path, lib, depth);
  return [{ x0: b.cx - b.hw, y0: b.cy - b.hh, x1: b.cx + b.hw, y1: b.cy + b.hh }];
};

/**
 * The frame edges an element's drawing (a card's badges, a hand's fan) runs past in a pose. None when it is all inside,
 * or all outside (off screen on purpose, to come on or after it has gone). With the library, an instance is judged by
 * what its doc draws, not its box: a layout's box is the whole frame, and moved at all it would run past an edge. Each
 * part in each of its poses is judged as that part placed loose would be (edgeBoxes), its slot filled as this use
 * fills it. `args` fill the element's own slot: a layout or component open on its own is drawn with its defaults.
 */
export const pastEdges = (e: DocElement, pose: { tf: Transform; props: Record<string, unknown> }, size: { w: number; h: number }, lib?: Library, args?: Record<string, unknown>): string[] => {
  const past = new Set<string>();
  for (const { x0, x1, y0, y1 } of edgeBoxes(e, pose, lib, e.id, args)) {
    if (x1 <= 0 || x0 >= size.w || y1 <= 0 || y0 >= size.h) continue;
    if (y0 < -1) past.add('top');
    if (y1 > size.h + 1) past.add('bottom');
    if (x0 < -1) past.add('left');
    if (x1 > size.w + 1) past.add('right');
  }
  return ['top', 'bottom', 'left', 'right'].filter((x) => past.has(x));
};

/**
 * The edges an element runs past at any time it is on screen, and the cue of the first pose that does (null: from the
 * start). The pose at the playhead (`cue`, as edits take it) is looked at first when it is on screen there (`shown`),
 * and has no cue to name.
 */
export const pastEdgesOver = (e: DocElement, t: Clock & Pick<CanvasTarget, 'size'> & Partial<Pick<CanvasTarget, 'library' | 'args'>>, cue: CueRef, shown: boolean): { edges: string[]; at?: CueRef } => {
  const now = shown ? pastEdges(e, editPose(e, cue, t), t.size, t.library, t.args) : [];
  if (now.length) return { edges: now };
  for (const p of posesOnScreen(e, t, null).filter(seen)) {
    const edges = pastEdges(e, p, t.size, t.library, t.args);
    if (edges.length) return { edges, at: p.cue };
  }
  return { edges: [] };
};

/** Where a span of `half` either side goes in a..b: at v if it fits there, else as near v as it can, else centred. */
const nearIn = (v: number, a: number, b: number, half: number) => (b - a <= 2 * half ? (a + b) / 2 : Math.min(Math.max(v, a + half), b - half));

/** A side of a drawing as Fill frame grows it by f: at c + s * f from a point. */
type Edge = { c: number; s: number };
/** The low and high sides on one axis of what a group draws. */
type Reach = { lo: Edge[]; hi: Edge[] };

/** A pose grown by f as Fill frame grows it: by width and height, or by scale. */
const grownBy = (e: DocElement, p: Pose, f: number): Pose => ({
  ...p,
  tf: fillsBySize(e.type) ? { ...p.tf, w: p.tf.w * f, h: p.tf.h * f } : { ...p.tf, scale: p.tf.scale * f },
});

/**
 * The sides of what a pose draws, from its x and y, as Fill frame grows it. Not all of it grows: a card's badge laps
 * its edge by CORNER_LAP whatever the card's size. Everything else does, in proportion, so measuring it grown to
 * nothing and as it is says where it is at any growth. A line's stroke and heads don't grow either, and which part of
 * it is outermost changes as it grows (a short thick arrow's head at first, its path later), so no one side holds for
 * every growth: each point it draws is a side of its own, measured as it is and grown to twice that (grown to nothing,
 * a head points nowhere).
 */
const reachOf = (e: DocElement, p: Pose): Record<'x' | 'y', Reach> => {
  const shown = applyProps(e, p.props);
  if (shown.type === 'shape' && (shown.shape === 'line' || shown.shape === 'arrow')) {
    const [one, two] = [linePoints(shown, p.tf), linePoints(shown, grownBy(e, p, 2).tf)];
    const side = (k: 0 | 1, sign: number) =>
      outermost(
        one.map((a, i) => {
          const [v1, v2] = [a[k] + sign * a[2], two[i][k] + sign * two[i][2]];
          return { c: 2 * v1 - v2 - p.tf[k ? 'y' : 'x'], s: v2 - v1 };
        }),
        sign,
      );
    return { x: { lo: side(0, -1), hi: side(0, 1) }, y: { lo: side(1, -1), hi: side(1, 1) } };
  }
  const [g, z] = [stageBox(e, p), stageBox(e, grownBy(e, p, 0))];
  const side = (k: 'x' | 'y', sign: number): Edge[] => {
    const [c1, c0] = k === 'x' ? [g.cx + sign * g.hw, z.cx + sign * z.hw] : [g.cy + sign * g.hh, z.cy + sign * z.hh];
    return [{ c: c0 - p.tf[k], s: c1 - c0 }];
  };
  return { x: { lo: side('x', -1), hi: side('x', 1) }, y: { lo: side('y', -1), hi: side('y', 1) } };
};

/**
 * Of a side's edges (sign -1 for a low side, 1 for a high one), the ones that are outermost at some growth from 0 up:
 * the rest never count, and a line has dozens. The outermost at 0 (going out fastest of those), then whichever passes
 * it soonest, until none does.
 */
const outermost = (es: Edge[], sign: number): Edge[] => {
  const m = es.map((e) => ({ e, c: sign * e.c, s: sign * e.s }));
  let cur = m.reduce((a, b) => (b.c > a.c || (b.c === a.c && b.s > a.s) ? b : a));
  const out = [cur.e];
  for (;;) {
    let next: (typeof m)[number] | undefined;
    let when = Infinity;
    for (const x of m) {
      if (x.s <= cur.s) continue;
      const f = (cur.c - x.c) / (x.s - cur.s);
      if (f < when || (f === when && x.s > next!.s)) [next, when] = [x, f];
    }
    if (!next) return out;
    out.push(next.e);
    cur = next;
  }
};

/** Where a group's sides are at growth f. */
const sidesAt = (r: Reach, f: number): [number, number] => [Math.min(...r.lo.map((e) => e.c + e.s * f)), Math.max(...r.hi.map((e) => e.c + e.s * f))];

/** The biggest growth that keeps a group within a room: the tightest of its high sides against its low ones. */
const fitter = (r: Reach) => {
  const pairs = r.hi.flatMap((h) => r.lo.map((l) => ({ c: h.c - l.c, s: h.s - l.s }))).filter((x) => x.s > 0);
  // With nothing that grows, as a group 1 wide.
  return (room: number) => Math.max(0, Math.min(room, ...pairs.map((x) => (room - x.c) / x.s)));
};

/**
 * The biggest growth a group (its sides `rx`, `ry`) takes in a rectangle of `view` clear of `blocks`, and that
 * rectangle. Each pair of edges makes a column; the gaps between what crosses the column, top to bottom, are free.
 * Where height or width limits it, many rectangles give about the same size (within 0.5%): the one that lets the
 * group sit nearest the middle of the view wins.
 */
const freeFit = (view: Box, blocks: Box[], rx: Reach, ry: Reach): { f: number; box: Box } => {
  const [fx, fy] = [fitter(rx), fitter(ry)];
  const half = (r: Reach, f: number) => {
    const [a, b] = sidesAt(r, f);
    return (b - a) / 2;
  };
  const xs = [...new Set([view.x0, view.x1, ...blocks.flatMap((b) => [b.x0, b.x1])])].filter((x) => x >= view.x0 && x <= view.x1).sort((a, b) => a - b);
  const spaces: { f: number; box: Box }[] = [];
  for (let i = 0; i < xs.length; i++)
    for (let j = i + 1; j < xs.length; j++) {
      const [x0, x1] = [xs[i], xs[j]];
      const across = blocks
        .filter((b) => b.x0 < x1 && b.x1 > x0)
        .map((b) => [Math.max(view.y0, b.y0), Math.min(view.y1, b.y1)])
        .filter(([a, c]) => c > a)
        .sort((a, b) => a[0] - b[0]);
      let y = view.y0;
      for (const [a, c] of [...across, [view.y1, view.y1]]) {
        if (a > y) spaces.push({ f: Math.min(fx(x1 - x0), fy(a - y)), box: { x0, y0: y, x1, y1: a } });
        y = Math.max(y, c);
      }
    }
  const top = Math.max(0, ...spaces.map((x) => x.f));
  const mid = { x: (view.x0 + view.x1) / 2, y: (view.y0 + view.y1) / 2 };
  const off = ({ f, box }: { f: number; box: Box }) =>
    Math.hypot(nearIn(mid.x, box.x0, box.x1, half(rx, f)) - mid.x, nearIn(mid.y, box.y0, box.y1, half(ry, f)) - mid.y);
  let best = { f: 0, box: view };
  let bestOff = Infinity;
  for (const x of spaces) {
    if (x.f < top * 0.995) continue;
    const o = off(x);
    if (o < bestOff - 0.5 || (Math.abs(o - bestOff) <= 0.5 && x.f > best.f)) [best, bestOff] = [x, o];
  }
  return best;
};

/**
 * Grow the selection as one group to fill 90% of what the stage shows (the camera's view at the playhead, in a
 * scene), at the parked cue (the base when editing base or before anything is parked). The aim is what
 * it shows as big as the space allows. What it draws over its whole time on screen from there counts, not only at the
 * playhead: each move after it that the fill carries into (a badge ticked at a later cue, a stat change) fits too, and
 * anything else on screen with it then is kept clear of, unless `over`: the group fills the biggest space left, centred
 * in it. A backdrop, or a zone the group already sits in, is behind it rather than in the way. Of several, a locked one
 * stays as it is, as under a group drag; one alone (its own inspector's Fill frame) fills.
 */
export const fillFrame = (paths: string[], { over = false }: { over?: boolean } = {}) => {
  const s = st();
  const t = canvasTarget(s);
  if (!t) return;
  const cue = activeCue(s, t);
  const picked = (paths.length > 1 ? unlocked(t, paths) : paths).filter((p) => !p.includes('/')).map((p) => t.elements.find((e) => e.id === p)).filter((e): e is DocElement => !!e);
  if (!picked.length) return saysLocked(t, paths, 'change');
  // The moves the pose it is edited in stands for: those that start before the parked cue's stretch ends.
  const edited = cue === null ? -Infinity : windowEnd(t, cue);
  const sel = picked.map((e) => {
    const pose = editPose(e, cue, t);
    // The pose it is edited in, then each one after it while on screen.
    return { e, tf: pose.tf, poses: [{ cue, at: -Infinity, ...pose }, ...posesOnScreen(e, t, cue).slice(1).filter((p) => seen(p) && p.at >= edited)] };
  });
  // A later pose takes the fill's place and size unless a move of its own since the edit sets them. One that keeps
  // the fill's place grows with the group (a size of its own is taken as growing too); one placed by its own move
  // keeps that place and only takes the size, so it caps the growth instead. Each move where the renderer plays it.
  const own = (e: DocElement, k: keyof Transform, by: (at: number) => boolean) => {
    const after = editsBase(e, cue, t) ? -Infinity : edited;
    return (e.steps ?? []).some((x) => k in x.set && playFrame(x, t.cueFrame) >= after && by(playFrame(x, t.cueFrame)));
  };
  // Each pose's sides from where it stands, which the fill moves about the group's middle or its own move keeps.
  const spans: Record<'x' | 'y', (Reach & { at: number })[]> = { x: [], y: [] };
  const pinned: (Reach & { k: 'x' | 'y'; at: number; cue: CueRef })[] = [];
  for (const { e, poses } of sel)
    poses.forEach((p, i) => {
      const r = reachOf(e, p);
      const sized = i === 0 || !(fillsBySize(e.type) ? (['w', 'h'] as const) : (['scale'] as const)).some((k) => own(e, k, (at) => at <= p.at));
      for (const k of ['x', 'y'] as const) {
        if (i === 0 || !own(e, k, (at) => at <= p.at)) spans[k].push({ at: p.tf[k], ...r[k] });
        else if (sized) pinned.push({ k, at: p.tf[k], ...r[k], cue: p.cue });
      }
    });
  const L = Math.min(...spans.x.map((x) => x.at + sidesAt(x, 1)[0]));
  const R = Math.max(...spans.x.map((x) => x.at + sidesAt(x, 1)[1]));
  const T = Math.min(...spans.y.map((x) => x.at + sidesAt(x, 1)[0]));
  const B = Math.max(...spans.y.map((x) => x.at + sidesAt(x, 1)[1]));
  const cx = (L + R) / 2;
  const cy = (T + B) / 2;
  // The group's sides from where its middle goes: a pose at `at` goes to (at - mid) * f from there.
  const reach = (k: 'x' | 'y', mid: number): Reach => ({
    lo: spans[k].flatMap((x) => x.lo.map((l) => ({ c: l.c, s: x.at - mid + l.s }))),
    hi: spans[k].flatMap((x) => x.hi.map((h) => ({ c: h.c, s: x.at - mid + h.s }))),
  });
  const [rx, ry] = [reach('x', cx), reach('y', cy)];
  // What the stage shows: the camera's view in a scene (the canvas draws it everywhere but base mode), else the frame.
  const sc = t.kind === 'scene' && !s.baseEdit ? currentScene(s) : undefined;
  // The camera as it settles from the shots begun by the playhead: one cut short by the next cue still ends up there.
  const shots = (sc?.camera ?? []).filter((shot) => t.cueFrame(shot.cue) <= s.frame);
  const cam = sc ? cameraAt(shots, NEVER, s.doc.lesson?.fps ?? 30, t.cueFrame) : { x: t.size.w / 2, y: t.size.h / 2, zoom: 1 };
  // 90% of the view, centred: with nothing else on screen the group fills it.
  const vw = t.size.w / cam.zoom;
  const vh = t.size.h / cam.zoom;
  const view: Box = { x0: cam.x - vw * 0.45, y0: cam.y - vh * 0.45, x1: cam.x + vw * 0.45, y1: cam.y + vh * 0.45 };
  const gap = 24 / cam.zoom;
  const ids = new Set(picked.map((e) => e.id));
  const fps = s.doc.lesson?.fps ?? 30;
  /** What's on screen at a frame and in the way of the selection, which draws in `inside` then. */
  const blocksAt = (frame: number, base: boolean, inside: Box) =>
    t.elements.flatMap((e) => {
      if (ids.has(e.id) || e.hidden) return [];
      const now = elementState(base ? baseEl(e) : e, { frame, fps, cue: t.cueFrame });
      if (!now.visible || now.tf.opacity * now.look.opacity < 0.05) return [];
      const b = stageBox(e, { tf: now.tf, props: now.props });
      const box = { x0: b.cx - b.hw - gap, y0: b.cy - b.hh - gap, x1: b.cx + b.hw + gap, y1: b.cy + b.hh + gap };
      const holds = box.x0 <= inside.x0 && box.x1 >= inside.x1 && box.y0 <= inside.y0 && box.y1 >= inside.y1;
      const shared = Math.max(0, Math.min(box.x1, view.x1) - Math.max(box.x0, view.x0)) * Math.max(0, Math.min(box.y1, view.y1) - Math.max(box.y0, view.y0));
      return holds || shared === 0 || shared > 0.5 * vw * vh * 0.81 ? [] : [{ id: e.id, box }];
    });
  // What shares the screen with the selection: at the playhead as the stage draws it (in base mode, at the base, moves
  // hidden), and at each cue after it that any of the selection is on screen at, once that cue's moves have settled.
  const windows = sel.map(({ e }) => onScreenSpan(e, t, cue));
  const later = [...(cue === null ? [null] : []), ...t.cueOrder.filter((c) => t.cueFrame(c) > t.cueFrame(cue))];
  const found = over
    ? []
    : [
        ...blocksAt(s.frame, s.baseEdit, boxAround(sel.map(({ e, poses }) => stageBox(e, poses[0])))),
        ...later.flatMap((c) => {
          // One its own move has placed by then stands there, not where the fill puts it: `pinned` caps it instead.
          const on = sel.filter(({ e }, i) => t.cueFrame(c) >= windows[i][0] && t.cueFrame(c) < windows[i][1] && !own(e, 'x', (at) => c !== null && at < windowEnd(t, c)) && !own(e, 'y', (at) => c !== null && at < windowEnd(t, c)));
          return on.length ? blocksAt(settleFrame(t, c), false, boxAround(on.map(({ e }) => stageBox(e, poseAt(e, c, t))))) : [];
        }),
      ];
  const blocks = [...new Map(found.map((x) => [JSON.stringify(x.box), x.box])).values()];
  const fit = freeFit(view, blocks, rx, ry);
  const open = freeFit(view, [], rx, ry);
  // Nothing clear is big enough to be worth it: fill the view over what's there, and say so.
  const clear = blocks.length > 0 && fit.f >= 0.5 * open.f;
  const { f: most, box: into } = blocks.length && !clear ? open : fit;
  // A pose its own move places stays there and grows about it: no further than the view's edges (not its 90%).
  let f = most;
  let held: CueRef | undefined;
  for (const p of pinned) {
    const [a, b] = p.k === 'y' ? [cam.y - vh / 2, cam.y + vh / 2] : [cam.x - vw / 2, cam.x + vw / 2];
    // Placed off the view on purpose, or so near its edge that what doesn't grow (a badge's lap) is past it: no size
    // brings it in.
    const [lo, hi] = sidesAt(p, 0);
    if (p.at + lo <= a || p.at + hi >= b) continue;
    const k = Math.min(...p.lo.map((l) => (l.s < 0 ? (a - p.at - l.c) / l.s : Infinity)), ...p.hi.map((h) => (h.s > 0 ? (b - p.at - h.c) / h.s : Infinity)));
    if (k < f) [f, held] = [k, p.cue];
  }
  // As near the middle of the view as the space allows: what it draws, which a badge's lap can put off its middle.
  const place = (r: Reach, v: number, a: number, b: number) => {
    const [lo, hi] = sidesAt(r, f);
    return nearIn(v, a, b, (hi - lo) / 2) - (lo + hi) / 2;
  };
  const mx = place(rx, cam.x, into.x0, into.x1);
  const my = place(ry, cam.y, into.y0, into.y1);
  withTarget((els) => {
    for (const { e, tf } of sel) {
      const el = els.find((x) => x.id === e.id);
      if (!el) continue;
      const patch: Partial<Transform> = { x: Math.round(mx + (tf.x - cx) * f), y: Math.round(my + (tf.y - cy) * f) };
      if (fillsBySize(el.type)) {
        patch.w = Math.round(tf.w * f);
        // A card's height as its width makes it, unrounded as the base keeps it: a fill that leaves the width alone
        // then adds no move for a third of a pixel.
        patch.h = elementDef(el.type)?.heightFor ? boxHeight(el, patch.w, tf.h) : Math.round(tf.h * f);
      } else patch.scale = Math.round(tf.scale * f * 100) / 100;
      setTransform(el, patch, cue, t, s.doc.library);
    }
  }, `fill-${Date.now()}`);
  const space = cam.zoom !== 1 ? "camera's view" : 'frame';
  // Named as the layers list names them, so it's plain what to move or Shift-click over.
  const names = layerNames(t.elements, t.library, t.args);
  const others = [...new Set(found.map((x) => x.id))].map((id) => names.get(id) ?? id);
  const around = !blocks.length ? '' : clear ? `, clear of ${listed(others)} (Shift: fill over ${others.length > 1 ? 'them' : 'it'})` : ', over what else is on screen: no clear space was big enough';
  const kept = held === undefined ? '' : `, as big as it fits where it moves at @${held}`;
  // Parked, a move at the cue; one that comes on there or later has its start changed instead, and that is said.
  const where = whereEdited(canvasTarget(st()) ?? t, [...ids], cue, { starts: true, before: t.elements });
  // Within half a percent of its size, it was already as big as it fits: "Shrank to 100%" says nothing.
  const pct = Math.round(f * 100);
  const did = pct === 100 ? `Already fills the ${space}` : `${f >= 1 ? 'Grew' : 'Shrank'} to ${pct}% to fill the ${space}`;
  s.flash(`${did}${cue && !where ? ` at @${cue}` : ''}${around}${kept}.${where && ` ${where}`}`);
};

/**
 * Put back what a move changed, at the next cue: a badge, a glow or a lift for this beat only. The values are the ones
 * the element had just before the move. A move already at that cue keeps what it sets and gains the rest.
 */
export const backAtNextCue = (path: string, stepId: string) => {
  const r = backAt(path, stepId);
  if (!r) return;
  const stays = r.kept.length ? `${r.kept.join(', ')} stays: there was nothing before it to go back to.` : '';
  st().flash(!r.next ? r.none : r.nothing ? stays || 'This move changes nothing to put back.' : `Goes back at @${r.next}.${stays && ` ${stays}`}`);
};

/**
 * The same for each of a selection's moves seen at a cue (startsIn), as one undo step: each element as it was before
 * all its moves there.
 * A locked one keeps its moves as they are.
 */
export const backAtNextCueMany = (selected: string[], cue: string) => {
  const t = canvasTarget(st());
  if (!t) return;
  const paths = unlocked(t, selected);
  if (!paths.length) return saysLocked(t, selected, 'change');
  const key = `back-${Date.now()}`;
  const at = new Set<string>();
  const kept = new Set<string>();
  let n = 0;
  for (const p of paths) {
    // The moves seen at the cue: its own, and one an earlier cue's delay starts in its stretch.
    const here = t.elements.find((e) => e.id === p)?.steps?.filter(startsIn(t, cue)) ?? [];
    for (const s of here) {
      const r = backAt(p, s.id, key, here.map((x) => x.id));
      r?.kept.forEach((k) => kept.add(k));
      if (r?.next && !r.nothing) {
        at.add(r.next);
        n++;
      }
    }
  }
  st().endCoalesce();
  const stays = kept.size ? ` ${[...kept].join(', ')} stays: there was nothing before to go back to.` : '';
  st().flash(n ? `${n === 1 ? '1 move goes' : `${n} moves go`} back at ${[...at].map((c) => `@${c}`).join(', ')}.${stays}` : stays.trim() || `Nothing comes after @${cue} to go back on.`);
};

/**
 * One move put back at the next cue, as the element was before it and any `alongside` it (moves at the same cue
 * going back together, so one leg of a two-leg slide isn't where the other goes back to). `nothing`: there was nothing
 * it could put back, and no move was added.
 */
const backAt = (path: string, stepId: string, coalesce?: string, alongside = [stepId]): { next?: string; kept: string[]; none: string; nothing?: boolean } | null => {
  const t = canvasTarget(st());
  if (!t) return null;
  let out: { next?: string; kept: string[]; none: string; nothing?: boolean } | null = null;
  patchBase(path, (e) => {
    const step = e.steps?.find((x) => x.id === stepId);
    if (!step) return;
    // The first cue after the move starts: a move held back by a delay can start after the next cue or two.
    const at = t.cueFrame(step.cue) + (step.delay ?? 0);
    const next = t.cueOrder.filter((c) => t.cueFrame(c) > at).sort((a, b) => t.cueFrame(a) - t.cueFrame(b))[0];
    if (!next) {
      out = { kept: [], none: `Nothing comes after @${step.cue} to go back on.` };
      return;
    }
    // What it was, read out of the draft: a value taken from it (its badges, say) is copied into the new move, and a
    // copy of a draft's list throws.
    const was = isDraft(e) ? current(e) : e;
    // As it was just before the move played, delays and all, without the moves going back with it.
    const prior = { ...was, steps: was.steps!.filter((x) => x.id === stepId || !alongside.includes(x.id)) } as DocElement;
    const self = prior.steps!.find((x) => x.id === stepId)!;
    const before = poseBefore(prior, self, t.cueFrame);
    const set: Partial<Transform> = {};
    for (const k of Object.keys(step.set) as (keyof Transform)[]) set[k] = before.tf[k];
    const props: Record<string, unknown> = {};
    const kept: string[] = [];
    const base = was as unknown as Record<string, unknown>;
    for (const k of Object.keys(step.props ?? {})) {
      // A plugin's element says what a prop of its own was before a move (`ElementDef.propBefore`: a row of cards puts
      // back only the cards the move placed, each where it was, say).
      const own = elementDef(was.type)?.propBefore?.(prior as AnyElement, k, step.props?.[k], before.props, (id) => poseBefore(prior, prior.steps!.find((x) => x.id === id) ?? self, t.cueFrame).props);
      const v = own !== undefined ? own.value : k in before.props ? before.props[k] : (base[k] ?? drawnDefault({ ...was, ...before.props } as DocElement, k));
      if (v === undefined) kept.push(k);
      else props[k] = structuredClone(v);
    }
    if (!Object.keys(set).length && !Object.keys(props).length) {
      out = { next, kept, none: '', nothing: true };
      return;
    }
    // The next cue's own move, unless a delay starts it past that cue's stretch.
    const there = e.steps!.find((x) => x.cue === next && startsIn(t, next)(x));
    if (there) {
      for (const k of Object.keys(set) as (keyof Transform)[]) if (!(k in there.set)) there.set[k] = set[k];
      const merged = mergeProps({ ...props }, there.props, e.type);
      if (Object.keys(merged).length) there.props = merged;
    } else
      e.steps!.push({ id: newId('st'), cue: next, set, ...(Object.keys(props).length ? { props } : {}), ...(step.ease ? { ease: step.ease } : {}), ...(step.dur !== undefined ? { dur: step.dur } : {}) });
    out = { next, kept, none: '' };
  }, coalesce);
  return out;
};

/* ------------------------------------------------------------------ groups */

/** A selection moved and scaled as one: each element as it stands at the cue, and the box around what they draw. */
export interface Group {
  items: { id: string; tf: Transform }[];
  /** Stage pixels. */
  box: { x0: number; y0: number; x1: number; y1: number };
}

/**
 * The group a selection makes at `cue`: its top-level elements that aren't locked, as Fill frame takes them. Null
 * unless there are two or more: one beside a locked element or a part of an instance is no group, and has no box.
 */
export const groupOf = (t: CanvasTarget, paths: string[], cue: CueRef): Group | null => {
  const picked = unlocked(t, paths).filter((p) => !p.includes('/')).map((p) => t.elements.find((e) => e.id === p)).filter((e): e is DocElement => !!e);
  if (picked.length < 2) return null;
  const poses = picked.map((e) => ({ e, pose: editPose(e, cue, t) }));
  const boxes = poses.map(({ e, pose }) => stageBox(e, pose));
  return {
    items: poses.map(({ e, pose }) => ({ id: e.id, tf: pose.tf })),
    box: {
      x0: Math.min(...boxes.map((b) => b.cx - b.hw)),
      y0: Math.min(...boxes.map((b) => b.cy - b.hh)),
      x1: Math.max(...boxes.map((b) => b.cx + b.hw)),
      y1: Math.max(...boxes.map((b) => b.cy + b.hh)),
    },
  };
};

/**
 * Scale a group by `f` about stage point (ax, ay) and move it by (dx, dy), from where `from` had it. Recorded at the
 * parked cue as moves, or in the base when editing base. Sizes scale as Fill frame grows them: by width and height, or
 * by scale. Every call of a drag works from the same `from` and passes the same coalesce key, so the drag is one undo
 * step.
 */
export const transformGroup = (from: Group, { f = 1, ax = 0, ay = 0, dx = 0, dy = 0 }: { f?: number; ax?: number; ay?: number; dx?: number; dy?: number }, coalesce?: string) => {
  const s = st();
  const t = canvasTarget(s);
  if (!t) return;
  const cue = activeCue(s, t);
  // A plain move shifts by exactly (dx, dy) and leaves sizes alone; a scale rounds to whole pixels, as Fill frame does.
  const at = (v: number, a: number, d: number) => (f === 1 ? v + d : Math.round(a + (v - a) * f + d));
  const size = (v: number) => (f === 1 ? v : Math.round(v * f));
  withTarget((els) => {
    for (const { id, tf } of from.items) {
      const el = els.find((x) => x.id === id);
      if (!el) continue;
      const patch: Partial<Transform> = { x: at(tf.x, ax, dx), y: at(tf.y, ay, dy) };
      if (fillsBySize(el.type)) {
        patch.w = size(tf.w);
        patch.h = elementDef(el.type)?.heightFor && f !== 1 ? boxHeight(el, patch.w, tf.h) : size(tf.h);
      } else patch.scale = f === 1 ? tf.scale : Math.round(tf.scale * f * 1000) / 1000;
      // A size that already stands is left out, so a plain move doesn't touch it; one a drag changed and came back
      // from goes back.
      const now = editPose(el, cue, t).tf;
      for (const k of ['w', 'h', 'scale'] as const) if (patch[k] === now[k]) delete patch[k];
      setTransform(el, patch, cue, t, s.doc.library);
    }
  }, coalesce);
};

/**
 * The width (`w`) or height (`h`) of each top-level element among `paths` that sizing several changes, as its own
 * inspector shows it at `cue`. A locked one isn't sized, for `h` nor is one whose height follows its width
 * (`heightFor`), and a pill never is: its w and h draw nothing.
 */
export const sizesOf = (t: CanvasTarget, paths: string[], k: 'w' | 'h', cue: CueRef): { id: string; v: number }[] =>
  unlocked(t, paths).flatMap((p) => {
    const e = p.includes('/') ? undefined : t.elements.find((x) => x.id === p);
    return !e || (k === 'h' && !!elementDef(e.type)?.heightFor) || ownSize(e.type) ? [] : [{ id: e.id, v: editPose(e, cue, t).tf[k] }];
  });

/**
 * Give each of several the width or height `to`, as typing it in each one's own inspector would: at the parked cue or in
 * the base, about its own centre, an instance keeping its doc's aspect. `{ by }` steps each from its own instead (an
 * arrow in a field that reads mixed), down to 1 at least. One edit for them all, so a field's keystrokes passing one
 * coalesce key are one undo step.
 */
export const sizeMany = (paths: string[], k: 'w' | 'h', to: number | { by: number }, coalesce?: string) => {
  const t = canvasTarget(st());
  if (!t) return;
  const sizes = sizesOf(t, paths, k, activeCue(st(), t));
  if (!sizes.length) return saysLocked(t, paths, 'resize');
  patchElements(sizes.map(({ id, v }) => ({ path: id, patch: { tf: { [k]: typeof to === 'number' ? to : Math.max(1, v + to.by) } } })), coalesce);
  flashWhereEdited(sizes.map((x) => x.id), { before: t.elements });
};

/**
 * Line several up at the playhead's cue, by their boxes as drawn (scaled, one of a fixed aspect as tall as its width makes it; a pill
 * or a component by what it draws, placedBox): to the
 * left, centre or right of them all (`l`, `c`, `r`), the top, middle or bottom (`t`, `m`, `b`), or three or more spaced
 * evenly between the outermost (`h`, `v`). One undo step. A locked one stays as it is. Lining up with any locked, the
 * locked ones are the key: the rest line up to the box around them, so a picture selected with a locked frame centres on
 * the frame. Spacing leaves them out. With fewer than two to line up (none locked), or three to space, a flash says so.
 */
export const alignMany = (paths: string[], mode: 'l' | 'c' | 'r' | 't' | 'm' | 'b' | 'h' | 'v') => {
  const s = st();
  const t = canvasTarget(s);
  if (!t) return;
  const cue = activeCue(s, t);
  const tops = paths.filter((p) => !p.includes('/'));
  const items = unlocked(t, tops).map((p) => t.elements.find((e) => e.id === p)).filter((e): e is DocElement => !!e);
  if (!items.length) return saysLocked(t, tops, 'move');
  const spaces = mode === 'h' || mode === 'v';
  const locked = lockedIn(t, tops);
  const keyed = !spaces && locked.length > 0;
  if (!keyed && items.length < (spaces ? 3 : 2)) {
    const [them, are] = locked.length === 1 ? ['it', 'is'] : ['them', 'are'];
    const takes = spaces ? 'Spacing takes three or more' : 'Lining up takes two or more';
    return s.flash(locked.length ? `${takes}, and ${listed(locked.map((e) => layerName(e, t.library)))} ${are} locked: unlock ${them} in Layers to space ${them} with the rest.` : `${takes}.`);
  }
  // What a pill or a component draws, which can sit off its box's centre (ox, oy) and past it.
  const boxOf = (e: DocElement) => {
    const pose = editPose(e, cue, t);
    const b = placedBox(e, pose, t.library);
    return { id: e.id, ox: b.cx - pose.tf.x, oy: b.cy - pose.tf.y, tf: { x: b.cx, y: b.cy, w: b.hw * 2, h: b.hh * 2 } };
  };
  const tfs = items.map(boxOf);
  const to = keyed ? locked.map(boxOf) : tfs;
  const L = Math.min(...to.map((x) => x.tf.x - x.tf.w / 2));
  const R = Math.max(...to.map((x) => x.tf.x + x.tf.w / 2));
  const T = Math.min(...to.map((x) => x.tf.y - x.tf.h / 2));
  const B = Math.max(...to.map((x) => x.tf.y + x.tf.h / 2));
  const key = `align-${Date.now()}`;
  const sortedX = [...tfs].sort((a, b) => a.tf.x - b.tf.x);
  const sortedY = [...tfs].sort((a, b) => a.tf.y - b.tf.y);
  tfs.forEach(({ id, tf, ox, oy }) => {
    const patch: { x?: number; y?: number } = {};
    if (mode === 'l') patch.x = L + tf.w / 2;
    if (mode === 'r') patch.x = R - tf.w / 2;
    if (mode === 'c') patch.x = (L + R) / 2;
    if (mode === 't') patch.y = T + tf.h / 2;
    if (mode === 'b') patch.y = B - tf.h / 2;
    if (mode === 'm') patch.y = (T + B) / 2;
    if (mode === 'h' && tfs.length > 2) {
      const i = sortedX.findIndex((x) => x.id === id);
      patch.x = sortedX[0].tf.x + ((sortedX[sortedX.length - 1].tf.x - sortedX[0].tf.x) * i) / (tfs.length - 1);
    }
    if (mode === 'v' && tfs.length > 2) {
      const i = sortedY.findIndex((x) => x.id === id);
      patch.y = sortedY[0].tf.y + ((sortedY[sortedY.length - 1].tf.y - sortedY[0].tf.y) * i) / (tfs.length - 1);
    }
    // Lined up by what it draws: its box goes as far off that as it was.
    if (patch.x !== undefined) patch.x -= ox;
    if (patch.y !== undefined) patch.y -= oy;
    patchElement(id, { tf: patch }, key);
  });
  st().endCoalesce();
  flashWhereEdited(tfs.map((x) => x.id), { before: t.elements });
};

/**
 * The fields that place and time an element rather than say what it shows. Timing a scene gives it, to its own cues:
 * an instance's cue map and where its clock starts, and whatever a plugin's element lists (`continues.timing`: when the
 * parts of a diagram land). Two that show the same are timed each to its own scene, and a continued one keeps this scene's,
 * but for a part it would hide at the cut that had come in there, which takes the start, and an instance's clock, which
 * carries on from there (continueFromPrevious).
 */
const CORE_PLACING = ['id', 'name', 'hidden', 'locked', 'enter', 'exit', 'steps', 'pulses', 'x', 'y', 'w', 'h', 'minH', 'rotation', 'scale', 'opacity', 'cueMap', 'clockFrom'];
/** Of those, the ones that time what it shows to its own scene's cues (Continue judges each against the match's). */
const timingOf = (type: string): string[] => ['cueMap', 'clockFrom', ...(elementDef(type)?.continues?.timing ?? [])];
const placingOf = (type: string): Set<string> => new Set([...CORE_PLACING, ...(elementDef(type)?.continues?.timing ?? [])]);
/** Where an instance's clock is kept from (clockFrom), as the inspector names it: "the start - 29 f", "@in + 4 f". */
export const clockName = (c: { cue: CueRef; delay: number }) => `${c.cue === null ? 'the start' : `@${c.cue}`}${c.delay ? ` ${c.delay > 0 ? '+' : '-'} ${Math.abs(c.delay)} f` : ''}`;
/** What an element shows, as a string: two that read the same show the same thing (a pasted copy, say). Key order doesn't count, at any depth. */
const showsOf = (e: DocElement, placing = placingOf(e.type)) =>
  JSON.stringify(
    Object.fromEntries(Object.entries(e).filter(([k, v]) => !placing.has(k) && v !== undefined)),
    (_k, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v),
  );

/**
 * As showsOf, an instance's slots as it draws them: one showing a slot's default shows what one set to the same value
 * does. A plugin's element may leave out what Continue itself sets (`continues.shows`: a row's cards without
 * where they ended), so one continued still shows what it continued from, and continues from it again.
 */
const showsAs = (e: DocElement, lib: Library) => {
  const own = elementDef(e.type)?.continues?.shows;
  if (own) return showsOf(own(e as AnyElement) as DocElement, placingOf(e.type));
  const doc = e.type === 'instance' ? findLibraryDoc(lib, e.ref) : undefined;
  return showsOf(doc && e.type === 'instance' ? ({ ...e, args: fillsInside(e, doc, {}) } as DocElement) : e);
};

/** Kinds that read no clock as they draw: started anywhere, they look the same at every frame (their reveal marks aside). */
const CORE_UNCLOCKED = new Set<string>(['text', 'pill', 'counter', 'shape', 'image', 'icon']);
const unclocked = (type: string) => CORE_UNCLOCKED.has(type) || !!elementDef(type)?.continues?.unclocked;

/**
 * A library doc nothing in which reads its clock: no cues of its own, and no part, at any depth, with an entrance, an
 * exit, a move, a pulse or a cue in its content, or of a kind that plays from its start (a table, a video, a plugin's
 * element that doesn't say it is unclocked). Started anywhere, such a doc draws the same (a chip), so a continued instance of
 * it needs no clock carried on: one with a part that pops in at its start (a stamp) does, or it pops in again.
 */
const clockless = (doc: LibraryDoc, lib: Library, overrides?: InstanceEl['overrides'], depth = 0): boolean =>
  depth < 8 &&
  !doc.cues.length &&
  doc.elements.every((raw) => {
    const p = withOverride(raw, overrides?.[raw.id]);
    if (p.enter || p.exit || p.steps?.length || p.pulses?.length || contentCues(p, docsIn(lib)).length) return false;
    if (p.type !== 'instance') return unclocked(p.type);
    const inner = findLibraryDoc(lib, p.ref);
    return !!inner && !p.clockFrom && clockless(inner, lib, p.overrides, depth + 1);
  });

/** An element on screen at a frame: as elementState has it, and as it shows there (its moves' props applied). */
type Ended = { e: DocElement; state: ElementState; shown: DocElement };

/** A frame things are drawn in (an instance's doc, a hand's box), as it lands on the stage: a point p goes to (x, y) + k p turned by a, at opacity o. */
type Frame = { x: number; y: number; a: number; k: number; o: number };
const onStage = (f: Frame, px: number, py: number) => {
  const r = (f.a * Math.PI) / 180;
  return { x: f.x + f.k * (px * Math.cos(r) - py * Math.sin(r)), y: f.y + f.k * (px * Math.sin(r) + py * Math.cos(r)) };
};
/** The frame of an element's box, its centre at 0, 0, as ElementView draws it in frame `f`: moved, turned and scaled, a look included. */
const boxFrame = (f: Frame, { tf, look }: ElementState): Frame => ({
  ...onStage(f, tf.x + look.dx, tf.y + look.dy),
  a: f.a + tf.rotation,
  k: f.k * tf.scale * look.scale,
  o: f.o * tf.opacity * look.opacity,
});
const NO_LOOK = { dx: 0, dy: 0, scale: 1, opacity: 1, rotateY: 0 };

/**
 * Every element of type `want` drawn at a frame inside these elements (in frame `f`, on clock `t`) that isn't an
 * element of the scene's own: what a plugin's element draws inside itself (`continues.inner`: the cards of a hand), and
 * whatever an instance draws, its slots filled as the renderer fills them (withSlot), at any depth. Each as one on its
 * own would stand on the stage: its size and turn through everything it is drawn inside, its opacity too. The ids
 * (`<instance>/<part>`, `<element>#<key>`) are no element's.
 */
const drawnInside = (els: DocElement[], want: string, t: TimeCtx, lib: Library, args: Record<string, unknown>, f: Frame, prefix: string, top: boolean, depth = 0): Ended[] => {
  const part = (id: string, g: Frame, x: number, y: number, rot: number, w: number, shown: Record<string, unknown>): Ended => {
    const c = onStage(g, x, y);
    const e = { ...makeElement(want), ...shown, id, type: want } as unknown as DocElement;
    const tf = { x: c.x, y: c.y, w: w * g.k, h: boxHeight(e, w * g.k, e.h * g.k), rotation: g.a + rot, scale: 1, opacity: g.o };
    return { e, state: { visible: true, tf, look: NO_LOOK, props: {} }, shown: e };
  };
  return els.flatMap((raw): Ended[] => {
    const slotted = withSlot(raw, args);
    const state = elementState(slotted, t);
    if (!state.visible) return [];
    const shown = applyProps(slotted, state.props);
    const path = `${prefix}${raw.id}`;
    const g = boxFrame(f, state);
    if (shown.type === want) {
      // One of the scene's own is matched as itself; one inside an instance, unless it shows nothing.
      const empty = picksOf(shown)?.targets(shown as AnyElement, shown as AnyElement).every((k) => k.value === null) ?? false;
      return top || empty ? [] : [part(path, g, 0, 0, 0, state.tf.w, shown as unknown as Record<string, unknown>)];
    }
    const inner = elementDef(shown.type)?.continues?.inner;
    if (inner)
      return inner({ shown: shown as AnyElement, raw: slotted as AnyElement, w: Math.max(1, state.tf.w), h: Math.max(1, state.tf.h), time: t })
        .filter((p) => p.type === want)
        .map((p) => part(`${path}#${p.key}`, { ...g, o: g.o * (p.opacity ?? 1) }, p.x, p.y, p.rotation ?? 0, p.w, p.el));
    if (shown.type !== 'instance' || depth > 8) return [];
    const doc = findLibraryDoc(lib, shown.ref);
    if (!doc) return [];
    // As InstanceBody draws its doc: scaled to the box's width from its top-left corner, on the doc's own clock.
    const w = Math.max(1, state.tf.w);
    const fills = fillsInside(shown, doc, args);
    const docFrame = { ...g, ...onStage(g, -w / 2, -Math.max(1, state.tf.h) / 2), k: g.k * (w / doc.size.w) };
    const clock = { ...t, cue: instanceCue(shown, doc.cues, animStart(shown.enter, t), t.cue) };
    const parts = doc.elements.map((c) => withOverride(c, shown.overrides?.[c.id]));
    return drawnInside(parts, want, clock, lib, fills, docFrame, `${path}/`, false, depth + 1);
  });
};

/**
 * Start an element as the same element ended in the scene that plays before it in the video, at the same place, size
 * and look on screen at the cut (both scenes' cameras allowed for), so a picture carried across a seam doesn't jump. The
 * match is the element with the same id, else one that shows the same thing (a pasted copy, a slot left on its default
 * or set to the same), on screen at the end. A type that says so (`continues.inside`: a card) also matches the same
 * thing drawn inside something: in a hand, or one an instance shows (a layout's slot). Its entrance goes: it is on screen from the cut.
 * It stacks as it did there, under what was drawn over it. A slot that shows what it showed there keeps this one's
 * fill, and a move or pulse on a cue only that scene places (a paste brought it) goes: it played there. What came in
 * on one (words a reveal mark held back, a table's rows) shows from the cut: it had come in there.
 */
export const continueFromPrevious = (path: string) => {
  const s = st();
  const lesson = s.doc.lesson;
  const sc = s.sceneId ? lesson?.scenes[s.sceneId] : undefined;
  const el = sc?.elements.find((e) => e.id === path);
  if (!lesson || !sc || !el || s.mode !== 'stage') return;
  // The clip before this one in the video. A scene left out of the video continues from the one before it that's in.
  const flow = flowOf(lesson);
  const here = flow.findIndex((c) => c.ref === s.sceneId && !c.insert);
  let i = here;
  if (i < 0) {
    const out = new Set(lesson.video.exclude ?? []);
    const before = lesson.order.slice(0, lesson.order.indexOf(s.sceneId as string)).filter((id) => !out.has(id));
    i = before.length ? flow.findIndex((c) => c.ref === before[before.length - 1] && !c.insert) + 1 : 0;
  }
  const clip = flow[i - 1];
  if (!clip) return s.flash('Nothing plays before this scene in the video');
  const prev = lesson.scenes[clip.ref];
  if (!prev) return s.flash(`A coded clip (${clip.ref.replace(/^comp:/, '')}) plays before this scene: there is no element to carry over`);
  const cueOf = (x: typeof sc) => (c: CueRef) => (c === null ? 0 : (x.timing.frames[c] ?? NEVER));
  const at = { frame: Math.max(0, prev.timing.end - 1), fps: lesson.fps, cue: cueOf(prev) };
  const ended: Ended[] = prev.elements
    .filter((e) => e.type === el.type)
    .map((e) => {
      const state = elementState(e, at);
      return { e, state, shown: applyProps(e, state.props) };
    })
    .filter((x) => x.state.visible);
  // One whose type says so (`continues.inside`: a card) also matches the same thing drawn inside something there.
  if (elementDef(el.type)?.continues?.inside) ended.push(...drawnInside(prev.elements, el.type, at, s.doc.library, {}, { x: 0, y: 0, a: 0, k: 1, o: 1 }, '', true));
  // The same element (copied over with its id) is the match, or nothing is: a look-alike would be someone else.
  if (prev.elements.some((e) => e.id === el.id && e.type === el.type) && !ended.some((x) => x.e.id === el.id))
    return s.flash(`It has left "${prev.title}" before the end: nothing to continue from`);
  const lib = s.doc.library;
  const mine = showsAs(el, lib);
  const alike = ended.filter((x) => showsAs(x.e, lib) === mine || showsAs(x.shown, lib) === mine || !!elementDef(el.type)?.continues?.same?.(x.shown as AnyElement, el as AnyElement));
  // Several alike: the one nearest where this one sits.
  const nearest = alike.sort((p, q) => Math.hypot(p.state.tf.x - el.x, p.state.tf.y - el.y) - Math.hypot(q.state.tf.x - el.x, q.state.tf.y - el.y))[0];
  const match = ended.find((x) => x.e.id === el.id) ?? nearest;
  if (!match) return s.flash(`Nothing on screen at the end of "${prev.title}" shows the same: copy it over from there, or make this one show the same`);
  const { state, shown } = match;
  const camA = cameraAt(prev.camera, at.frame, lesson.fps, cueOf(prev));
  const camB = cameraAt(sc.camera, 0, lesson.fps, cueOf(sc));
  // Where it sat on screen at the cut (an exit under way included), then back through this scene's opening camera.
  const { look } = state;
  const x = camB.x + ((state.tf.x + look.dx - camA.x) * camA.zoom) / camB.zoom;
  const y = camB.y + ((state.tf.y + look.dy - camA.y) * camA.zoom) / camB.zoom;
  const k = (camA.zoom / camB.zoom) * look.scale;
  // Where it stood in the stacking at the cut: under what was drawn over it, over what it covered. Each thing here that
  // is one of those keeps its side: the same id, one showing the same, or the same kind at the same place on screen (a
  // layout's part too), so one tucked under another there is under it here. One drawn inside something is over it.
  const top = (id: string) => prev.elements.findIndex((p) => p.id === id.split(/[/#]/)[0]);
  const z = top(match.e.id) + (/[/#]/.test(match.e.id) ? 0.5 : 0);
  const last = prev.elements.map((p, i) => ({ i, p, st: elementState(p, at) })).filter((q) => q.st.visible);
  const hereOf = ({ tf, look: lk }: ElementState) => ({
    x: camB.x + ((tf.x + lk.dx - camA.x) * camA.zoom) / camB.zoom,
    y: camB.y + ((tf.y + lk.dy - camA.y) * camA.zoom) / camB.zoom,
    w: (tf.w * tf.scale * lk.scale * camA.zoom) / camB.zoom,
  });
  const zOf = (o: DocElement): number | undefined => {
    const same = prev.elements.findIndex((p) => p.id === o.id);
    if (same >= 0) return same;
    const shows = showsAs(o, lib);
    const alike = last.find((q) => q.p.type === o.type && showsAs(applyProps(q.p, q.st.props), lib) === shows);
    if (alike) return alike.i;
    // An instance is the same kind only as one of the same doc: two full-stage layouts sit in the same place whatever they place.
    const refOf = (e: DocElement) => (e.type === 'instance' ? e.ref : undefined);
    const boxes = [{ type: o.type, ref: refOf(o), x: o.x, y: o.y, w: o.w * o.scale }];
    const doc = o.type === 'instance' && !o.rotation ? findLibraryDoc(lib, o.ref) : undefined;
    if (doc && o.type === 'instance') {
      const kk = o.w / doc.size.w;
      for (const c of doc.elements) {
        const p = withOverride(c, o.overrides?.[c.id]);
        boxes.push({ type: p.type, ref: refOf(p), x: o.x + o.scale * (p.x * kk - o.w / 2), y: o.y + o.scale * (p.y * kk - o.h / 2), w: p.w * p.scale * kk * o.scale });
      }
    }
    const near = (b: (typeof boxes)[number], q: (typeof last)[number]) => {
      const h = hereOf(q.st);
      return b.type === q.p.type && b.ref === refOf(q.p) && Math.abs(b.x - h.x) <= 3 && Math.abs(b.y - h.y) <= 3 && Math.abs(b.w - h.w) <= 3;
    };
    return last.find((q) => boxes.some((b) => near(b, q)))?.i;
  };
  let dropped = false;
  let restacked = false;
  let note = '';
  let played: string[] = [];
  let dropping = '';
  let droppedMany = false;
  let cameIn: string[] = [];
  let late: string[] = [];
  let ran: string[] = [];
  let ranKind = '';
  let clocked = '';
  withTarget((els, _t, d) => {
    const e = els.find((o) => o.id === path);
    if (!e) return;
    const had = cuesUsed([e], docsIn(d.library));
    // Its own fills, before the match's look is copied over (below).
    const ownArgs = e.type === 'instance' ? structuredClone(isDraft(e.args) ? current(e.args) : (e.args ?? {})) : undefined;
    const ownRef = e.type === 'instance' ? e.ref : undefined;
    // As it was before the match's look is copied over, for a plugin's element that finishes its own way (`continues.carry`).
    const before0 = structuredClone(isDraft(e) ? current(e) : e);
    e.x = Math.round(x);
    e.y = Math.round(y);
    e.rotation = state.tf.rotation;
    e.opacity = Math.round(state.tf.opacity * look.opacity * 100) / 100;
    if (fillsBySize(e.type)) {
      // Shown at the size it had (no zoom between the shots, no pop under way), it keeps that size to the decimal: one of
      // a fixed aspect is as tall as its width makes it (558.24, say, not 558).
      e.w = k === 1 ? state.tf.w : Math.round(state.tf.w * k);
      e.h = elementDef(e.type)?.heightFor ? boxHeight(e, e.w, e.h) : k === 1 ? state.tf.h : Math.round(state.tf.h * k);
      e.scale = state.tf.scale;
    } else e.scale = Math.round(state.tf.scale * k * 100) / 100;
    // How it looked there, its moves included: what it turned to show, dim, glow, what a plugin's element set. A look the match
    // doesn't draw goes, one it leaves unset included (a part not highlighted, say).
    const to = e as unknown as Record<string, unknown>;
    const from = shown as unknown as Record<string, unknown>;
    const PLACING = placingOf(e.type);
    const TIMING = timingOf(e.type);
    for (const key of Object.keys(to)) if (!PLACING.has(key) && key !== 'type' && key !== 'slot' && from[key] === undefined) delete to[key];
    for (const [key, v] of Object.entries(from)) if (!PLACING.has(key) && key !== 'type' && key !== 'slot' && v !== undefined) to[key] = structuredClone(v);
    // A slot that shows here what it showed there keeps how this one fills it: set to that value on purpose (one of the
    // asset kind's special values, or empty), or left on the doc's default. Only a slot that showed something else takes the match's fill.
    const doc = e.type === 'instance' && e.ref === ownRef ? findLibraryDoc(d.library, e.ref) : undefined;
    if (doc && e.type === 'instance' && ownArgs) {
      const [mine, theirs] = [fillsInside({ ...e, args: ownArgs }, doc, {}), fillsInside(e, doc, {})];
      const args = { ...(e.args ?? {}) };
      for (const p of doc.params) {
        if (JSON.stringify(mine[p.name]) !== JSON.stringify(theirs[p.name])) continue;
        if (ownArgs[p.name] === undefined) delete args[p.name];
        else args[p.name] = structuredClone(ownArgs[p.name]);
      }
      e.args = args;
    }
    // A plugin's element finishes its own way (`continues.carry`): a row's cards start where they ended there, say.
    const def = elementDef(e.type)?.continues;
    if (def?.carry && match.e.type === e.type) note = def.carry({ el: e as AnyElement, was: before0 as AnyElement, match: match.e as AnyElement, shown: shown as AnyElement, at, here: cueOf(sc) }) || '';
    // On screen from the cut: any entrance would show it arriving, or (on a cue this scene lacks) never at all.
    if (e.enter) {
      delete e.enter;
      dropped = true;
    }
    // A move or pulse on a cue only the scene before places (a paste from there brought it, timed to that scene's VO)
    // played there: what it did is the look this one starts with now, so it goes. Here it would wait on the shelf as
    // "before this scene starts", and never play.
    const placedHere = s.sceneId ? d.lesson?.scenes[s.sceneId]?.timing.frames : undefined;
    const before = (c: CueRef | undefined) => !!c && placedHere?.[c] === undefined && prev.timing.frames[c] !== undefined;
    const gone = [...(e.steps ?? []), ...(e.pulses ?? [])].filter((m) => before(m.cue)).map((m) => m.cue as string);
    played = [...new Set(gone)];
    const [moves, pulses] = [(e.steps ?? []).filter((m) => before(m.cue)).length, (e.pulses ?? []).filter((m) => before(m.cue)).length];
    dropping = [moves ? (moves > 1 ? 'moves' : 'move') : '', pulses ? (pulses > 1 ? 'pulses' : 'pulse') : ''].filter(Boolean).join(' and ');
    droppedMany = moves + pulses > 1;
    if (e.steps?.some((m) => before(m.cue))) {
      e.steps = e.steps.filter((m) => !before(m.cue));
      if (!e.steps.length) delete e.steps;
    }
    if (e.pulses?.some((m) => before(m.cue))) {
      e.pulses = e.pulses.filter((m) => !before(m.cue));
      if (!e.pulses.length) delete e.pulses;
    }
    // What came in on such a cue had come in by the cut, and is there from the start: words a reveal mark held back (in
    // a text's or a pill's words, or a slot's), a table's or a ledger's rows, a bar's blocks, a banner's rates. Left on
    // it, they would wait here for a cue that never comes. A row, block or rate with no cue is on with the element (from
    // the cut: its entrance is gone); with the start for its cue it would come on again. A mark goes, and its words
    // show with those before it. The rest (a ledger's total, an instance's map or clock) take the start.
    const docOf = docsIn(d.library);
    const lists = e.type === 'table' ? ['rows'] : (def?.lists ?? []);
    const items = (o: Record<string, unknown>) => lists.flatMap((k) => (Array.isArray(o[k]) ? (o[k] as { cue?: CueRef }[]) : []));
    // So did what came in on a cue both scenes place, there by the end, here later: this scene's beat would hide at the
    // cut what showed there. Only what it shows: this scene's own timing (TIMING) is judged below, against the match's.
    const placedThere = prev.timing.frames;
    const both = (c: CueRef | undefined): c is string => typeof c === 'string' && (placedHere?.[c] ?? 0) > 0 && placedThere[c] !== undefined && placedThere[c] <= at.frame;
    const came: string[] = [];
    // What the flash says of each cue it lets go: what came in on it (words, rows, a total, blocks, a result) shows
    // from the cut; an instance's doc cue mapped onto it has played by the cut (named by the doc's cue, as its inspector
    // lists them); one only this scene's own timing names, which it keeps (a pulse's beat), it doesn't name at all.
    const plain = <T,>(v: T): T => (isDraft(v) ? (structuredClone(current(v as never)) as T) : v);
    const fields = e as unknown as Record<string, unknown>;
    const mapOnly = new Set<string>(e.type === 'instance' ? Object.values(e.cueMap ?? {}).filter((v): v is string => typeof v === 'string' && !fillCues(e, docOf).includes(v)) : []);
    const ranHere: string[] = e.type === 'instance' ? Object.entries(e.cueMap ?? {}).flatMap(([k, v]) => (typeof v === 'string' && before(v) ? [k] : [])) : [];
    const untimed = Object.fromEntries(Object.entries(plain(fields)).filter(([k]) => !TIMING.includes(k))) as unknown as DocElement;
    const shownBesides = new Set(contentCues(untimed, docOf));
    for (const o of [e as unknown as Record<string, unknown>, ...(e.steps ?? []).map((m) => m.props ?? {})])
      for (const r of items(o))
        if (before(r.cue) || both(r.cue)) {
          came.push(r.cue as string);
          delete r.cue;
        }
    mapContentCues(e, (c) => (before(c) ? (mapOnly.has(c as string) || came.push(c as string), null) : c), docOf);
    const timing = TIMING.filter((k) => k in fields).map((k) => [k, plain(fields[k])] as const);
    // Of those, a cue only a field of this scene's own timing names is put back just below, and judged after that.
    mapContentCues(e, (c) => (both(c) ? (shownBesides.has(c) && came.push(c), null) : c), docOf);
    for (const [k, v] of timing) fields[k] = v;
    // This scene's own timing (TIMING: an instance's map, what a plugin's element times to its own cues) is kept,
    // but where it waits on a cue later here for what had played there by the end, the cut would show what was before
    // it. That part takes the start instead, and has played by the cut: a part of a plugin's element,
    // and an instance's doc cue that changes what its parts show.
    const ours = cueOf(sc);
    const hidden = (c: CueRef | undefined): c is string => typeof c === 'string' && ours(c) > 0;
    const shownBy = (c: CueRef | undefined, base: number) => (c === undefined ? base : at.cue(c)) <= at.frame;
    const waited: string[] = [];
    const kept = e.type === 'instance' && shown.type === 'instance' ? findLibraryDoc(d.library, e.ref) : undefined;
    if (kept) ranKind = kept.kind;
    if (kept && e.type === 'instance' && shown.type === 'instance') {
      const there = instanceCue(shown, kept.cues, animStart(shown.enter, at), at.cue);
      // Its doc's clock carries on from where it was there, frame 0 here the frame it ended on: what is on with the
      // entrance or on an auto cue had come in, or comes in as long after the cut as it was still to come there. A doc
      // cue mapped to a scene cue keeps that cue's frame.
      const delay = there(null) - at.frame;
      const own = e.clockFrom && { cue: e.clockFrom.cue, delay: e.clockFrom.delay ?? 0 };
      // One whose doc reads no clock (a chip) draws the same without: it gets none, keeps none, and the flash says nothing.
      const quiet = clockless(kept, d.library, e.overrides);
      const carry = delay < 0 && !quiet;
      if (carry) e.clockFrom = { cue: null, delay };
      else delete e.clockFrom;
      if (own && !quiet && (!carry || own.cue !== null || own.delay !== delay)) {
        const was = own.cue === null && own.delay < 0 ? `${-own.delay} f before` : `at ${clockName(own)}`;
        clocked = delay < 0 ? `; its ${kept.kind}'s clock carries on from the scene before: it started ${-delay} f before this scene, not ${was}` : `; its ${kept.kind}'s clock starts at the cut, not ${was}`;
      }
      // A doc cue that lands later here (mapped to a later cue, or left on auto where there it was mapped to an earlier
      // one), which there by the end had brought a part on, taken one off or moved one (an entrance, exit or move on it,
      // or its words, rows or zone): null puts it before frame 0 on the clock that carries on, so it has played by the
      // cut. One that only pulses a part leaves nothing changed after it, and keeps this beat.
      const here = instanceCue(e, kept.cues, 0, ours);
      const fills = fillsInside(e, kept, {});
      const parts = kept.elements.map((p) => withSlot(withOverride(p, e.overrides?.[p.id]), fills));
      const changes = (c: string) => parts.some((p) => p.enter?.cue === c || p.exit?.cue === c || !!p.steps?.some((m) => m.cue === c) || contentCues(p, docOf).includes(c));
      for (const c of kept.cues)
        if (there(c) <= at.frame && here(c) > 0 && changes(c)) {
          ranHere.push(c);
          e.cueMap = { ...(e.cueMap ?? {}), [c]: null };
        }
    }
    // A plugin's element lets go of its own timing the same way (`continues.late`): a part that lands on a cue of its own.
    if (def?.late && shown.type === e.type) waited.push(...def.late({ el: e as AnyElement, shown: shown as AnyElement, hidden, shownBy, at }));
    cameIn = [...new Set(came)];
    late = [...new Set(waited)];
    ran = kept ? kept.cues.filter((c) => ranHere.includes(c)) : [];
    // A shelf cue only its entrance waited on (put there by the paste that brought it) goes with it, as with a delete:
    // left, it would sit on the shelf with nothing waiting on it.
    const here = s.sceneId ? d.lesson?.scenes[s.sceneId] : undefined;
    if (here) dropUnplaced(here, had, Object.keys(here.timing.frames), docOf);
    // Back to its side of each thing it stood under or over (see above), moved no further than that takes.
    const was = els.indexOf(e);
    els.splice(was, 1);
    let [lo, hi] = [-1, els.length];
    els.forEach((o, i) => {
      const oz = zOf(o);
      if (oz === undefined || oz === z) return;
      if (oz < z) lo = Math.max(lo, i);
      else hi = Math.min(hi, i);
    });
    const now = lo >= hi || (was > lo && was <= hi) ? was : was <= lo ? lo + 1 : hi;
    els.splice(now, 0, e);
    restacked = now !== was;
  });
  // A dip or a fade at the seam hides the match: say so, and leave the call (it's the video's) to Video mode. Only for a
  // scene in the video, and as the seam plays: one too short to play is a cut.
  const seam = here > 0 ? transitionInto(lesson, flow, here) : null;
  const hides = seam ? ` The seam into this scene is a ${seam.kind}: set it to cut in Video so the match shows.` : '';
  const stack = restacked ? `; it stacks as it did there` : '';
  const cards = note ? `; ${note}` : '';
  const at_ = (cs: string[]) => cs.map((c) => `@${c}`).join(', ');
  const done = played.length ? `; its ${dropping} on ${at_(played)} played there, so ${droppedMany ? 'they are' : 'it is'} dropped` : '';
  const on = cameIn.length ? `; what came in on ${at_(cameIn)} shows from the cut` : '';
  const waits = late.length ? `; what waited here on ${at_(late)} shows from the cut` : '';
  const cut = ran.length ? `; its ${ranKind}'s ${at_(ran)} ${ran.length > 1 ? 'have' : 'has'} played by the cut` : '';
  s.flash(`Starts as it ended in "${prev.title}"${dropped ? '; its entrance is off, so it is there from the cut' : ''}${done}${on}${waits}${cut}${clocked}${cards}${stack}.${hides}`);
};

/** Entrance for several elements at once, staggered left to right by the middle of what each draws. */
export const setEnterMany = (paths: string[], preset: EnterPreset | null, cue: CueRef, stagger: number) => setAnimMany('enter', paths, preset, cue, stagger);

/** Clear the stage at a cue: the selection leaves together, staggered left to right like an entrance. */
export const setExitMany = (paths: string[], preset: EnterPreset | null, cue: CueRef, stagger: number) => setAnimMany('exit', paths, preset, cue, stagger);

/** How far apart, on the stage, the middles of two things staggered together can be and still count as one column. */
const COLUMN = 20;

/** A locked one keeps the entrance or exit it has, and the stagger runs over the rest. */
const setAnimMany = (which: 'enter' | 'exit', paths: string[], preset: EnterPreset | null, cue: CueRef, stagger: number) => {
  const s = st();
  const t = canvasTarget(s);
  if (!t) return;
  const tops = paths.filter((p) => !p.includes('/'));
  const ids = unlocked(t, tops);
  if (!ids.length) return saysLocked(t, tops, 'change');
  // Left to right as they stand at the cue, not where they started: cards that swapped places leave in their new order.
  // By the middle of what each draws, not of its box: a layout's box is the whole frame, so its middle is the frame's
  // whatever its cards show where, and a pill or a fan can run past its box to one side. Middles within COLUMN of the
  // column's first (its leftmost) are one column, which goes top to bottom (then by their boxes, as before): a card's
  // badges on one side move its middle that way, and a pill's is measured to a fraction of a pixel. Against the first,
  // not the one before, so a row of close steps doesn't chain into one column and run top to bottom.
  const placed = ids
    .map((id) => t.elements.find((e) => e.id === id))
    .filter((e): e is DocElement => !!e)
    .map((e) => {
      const pose = editPose(e, cue, t);
      return { id: e.id, tf: pose.tf, at: stageBox(e, pose, e.id, t.library), col: 0 };
    })
    .sort((a, b) => a.at.cx - b.at.cx);
  let first = -Infinity;
  let col = -1;
  for (const p of placed) {
    if (p.at.cx - first > COLUMN) [first, col] = [p.at.cx, col + 1];
    p.col = col;
  }
  const order = placed.sort((a, b) => a.col - b.col || a.at.cy - b.at.cy || a.tf.x - b.tf.x || a.tf.y - b.tf.y).map((e) => e.id);
  withTarget((els) => {
    order.forEach((id, i) => {
      const el = els.find((e) => e.id === id);
      if (!el) return;
      if (preset === null) delete el[which];
      else el[which] = { cue, preset, ...(stagger ? { delay: i * stagger } : {}) };
    });
  });
  // Parked on that cue, the playhead moves on to where the last of them has finished.
  if (s.parked === cue && !s.baseEdit) st().park(cue);
  // Staggered past the scene's end, the last ones are cut off at the seam (the render lint's "still playing"): say
  // which, and by how much. The stagger stays as asked.
  const end = t.kind === 'scene' ? currentScene(st())?.timing.end : undefined;
  const at = t.cueFrame(cue);
  if (end === undefined || preset === null || at >= NEVER) return;
  const dur = preset === 'none' ? 0 : DEFAULT_ENTER;
  const names = layerNames(t.elements, t.library, t.args);
  const late = order.flatMap((id, i) => {
    const over = Math.round(at + (stagger ? i * stagger : 0) + dur - end);
    return over > 0 ? [`${names.get(id) ?? id} by ${over} frame${over === 1 ? '' : 's'}`] : [];
  });
  if (!late.length) return;
  const doing = which === 'exit' ? 'leaving' : 'coming on';
  st().flash(
    `${late.length === 1 ? 'One is' : `${late.length} are`} still ${doing} when the scene ends, cut off at the seam: ${late.join(', ')}. ` +
      `A smaller stagger${cue ? ' or an earlier cue' : ''} fits ${late.length === 1 ? 'it' : 'them'} in.`,
  );
};

/**
 * Open another scene with one of its layers selected (a Layers filter match there), parked where its entrance plays
 * (cueToSee: a delay can start it after a later cue) so it is on the stage rather than a ghost. One on from the start,
 * or waiting on a cue still on the shelf, leaves the playhead at the start.
 */
export const openLayer = (sceneId: string, id: string) => {
  st().setScene(sceneId);
  const t = canvasTarget(st());
  const el = t?.elements.find((e) => e.id === id);
  const cue = t && el ? cueToSee(t, el) : null;
  if (cue) st().park(cue);
  st().select([id]);
};

/**
 * Open a scene that uses library doc `ref` (a "used in" link) with its instances of it selected, parked on the cue the
 * first comes on at, as openLayer does: at the scene's start it is often not on screen yet. A scene already open (the
 * one Edit master came from, parked where it was) keeps its playhead if the instance is on by then.
 */
export const openUse = (sceneId: string, ref: string) => {
  if (st().sceneId !== sceneId) st().setScene(sceneId);
  const t = canvasTarget(st());
  if (!t) return;
  const ids = instancesUsing(t.elements, ref, st().doc.library);
  const first = t.elements.find((e) => e.id === ids[0]);
  const cue = first ? cueToSee(t, first) : null;
  if (first?.enter && cue && st().frame < playFrame(first.enter, t.cueFrame)) st().park(cue);
  st().select(ids);
};

/**
 * A new internal cue on the doc being edited (+ cue). No use maps it yet, so each plays it just after the instance's
 * entrance, early: the flash says how many, and the "used in" list opens to go to them.
 */
export const addLibCue = async (cue: string) => {
  const s = st();
  const doc = currentLibDoc(s);
  if (!doc || doc.cues.includes(cue)) return;
  s.edit((d) => void d.library[doc.kind === 'layout' ? 'layouts' : 'components'][doc.id]?.cues.push(cue));
  const fetched = await api.libraryUsage(doc.id).then(
    (r) => r.uses,
    () => null,
  );
  const now = st();
  const n = allUses(doc.id, now.doc.lesson, now.doc.library, fetched).length;
  if (!n || currentLibDoc(now)?.id !== doc.id) return;
  now.flash(`${n === 1 ? "1 use doesn't" : `${n} uses don't`} map @${cue} yet, so there it plays just after the entrance. The "used in" list goes to ${n === 1 ? 'it' : 'each'}.`);
  useUsesMenu.setState({ open: true });
};

/* -------------------------------------------------------------- templates */

export const saveSceneAsTemplate = (name: string) => {
  const s = st();
  const sc = currentScene(s);
  const t = canvasTarget(s);
  if (!sc || !t) return;
  const tpl = sceneToTemplate(sc, name, t.cueOrder, s.doc.library, takenLibIds(s));
  s.edit((d) => {
    d.library.templates[tpl.id] = tpl;
  });
  s.flash(`Saved template "${name}"`);
};

/**
 * Drop a template's elements into the current scene. Its cues that this
 * scene's VO does not have yet go on the cue shelf, waiting to be dragged into
 * the text. Parked on a cue, its parts with no cue of their own (no entrance,
 * exit, move or pulse on one) enter on it, as anything else added there does;
 * the rest keep their timing. One undo step.
 */
export const applyTemplate = (ref: string) => {
  const s = st();
  const tpl = s.doc.library.templates[ref];
  const sceneId = s.sceneId;
  if (!tpl || !sceneId || s.mode !== 'stage') return s.flash('Templates apply to a scene: open the Stage tab.');
  // A second copy of a template in one scene gets its own cues (b1 -> b1-2), or both copies would play on the first's.
  const scene = currentScene(s);
  const names = freeCueNames(tpl.cues, cuesUsed(scene?.elements ?? [], docsIn(s.doc.library)), (x) => !!scene?.cues[x] || scene?.timing.frames[x] !== undefined);
  const els = tpl.elements.map(cloneFresh);
  renameCuesIn(els, names, docsIn(s.doc.library));
  // Taken before the cues it brings join the scene's, as addElements takes it.
  // Only a part that waits on no cue for anything: one with an exit, move or pulse on a cue of its own keeps its timing,
  // since an entrance at a later parked cue would come after it had gone. A row's or a reveal's cue times what the part
  // shows once it is on, so it doesn't count.
  const parked = activeCue(s, canvasTarget(s));
  const loose = els.filter((e) => !e.enter && !e.exit?.cue && !e.steps?.some((x) => x.cue) && !e.pulses?.some((x) => x.cue));
  for (const el of loose) enterOn(el, parked, s.doc.library);
  const cues = tpl.cues.map((c) => names[c]);
  const fresh = cues.filter((c) => !scene?.cues[c] && scene?.timing.frames[c] === undefined);
  s.edit((d) => {
    const sc = d.lesson?.scenes[sceneId];
    if (!sc) return;
    for (const c of cues) sc.cues[c] ??= {};
    if (!sc.elements.length) {
      sc.background = structuredClone(tpl.background);
      sc.camera = structuredClone(tpl.camera);
    }
    sc.elements.push(...els);
  });
  // Its cues it put on the shelf, as a paste's: a pick or a cue field that leaves one with nothing waiting takes it off.
  const put = currentScene(st())?.cues ?? {};
  for (const c of fresh) if (put[c]) pastedShelf.add(put[c]);
  s.select(els.map((e) => e.id));
  const placed = new Set(Object.keys(currentScene(st())?.timing.frames ?? {}));
  const waiting = cues.filter((c) => !placed.has(c));
  // A cue whose name the VO has already plays there. Names come from words (Ctrl+K's @the-2), so that cue may be about
  // something else: say which, and on what word.
  const sec = sceneSection(st().doc.script, sceneId);
  const bound = cues.filter((c) => placed.has(c));
  const words = bound.map((c) => {
    const w = sec ? landingWord(sec, c) : null;
    return w ? `“${w}”` : 'the end';
  });
  const msg = [
    bound.length === 1 ? `Its @${bound[0]} plays on the VO's cue of that name, on ${words[0]}.` : '',
    bound.length > 1 ? `Its ${listed(bound.map((c) => `@${c}`))} play on the VO's cues of those names, on ${listed(words)}.` : '',
    waiting.length ? `Drag its cues (${waiting.join(', ')}) from the shelf into the VO: onto a word, or onto a cue's chip to merge into it.` : '',
    parked && loose.length ? `What has no cue of its own in it enters on @${parked}.` : '',
  ].filter(Boolean);
  if (msg.length) s.flash(`Template applied. ${msg.join(' ')}`);
};
