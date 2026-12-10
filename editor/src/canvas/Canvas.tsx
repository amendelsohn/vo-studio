import { Player, type PlayerRef } from '@remotion/player';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { applyProps, elementState, instanceCue } from '../../../src/doc/render/state';
import { instanceFills } from '../../../src/doc/render/slots';
import { assetKind, elementDef } from '../../../src/plugin/registry';
import type { AnyElement, DocElement, ShapeEl, Transform } from '../../../src/doc/types';
import { findLibraryDoc, withOverride } from '../../../src/doc/types';
import { addFromPayload, boxHeight, drawsOwnSize, dropAsset, dropImages, flashWhereEdited, groupOf, growWrapped, isNatural, lineShape, measurePass, ownDrawn, ownSize, partFrame, pastEdgesOver, patchElement, patchElements, placedBox, transformGroup, unlocked, withHandles, type Fills } from '../actions';
import { baseEl, cueToSee, editPose, resolvePath, scopeAt, splitPath } from '../doc-ops';
import { getDrag, hasDrag, hasFiles, tileDropping } from '../dnd';
import { snapsFor, stageOverlays } from '../extensions';
import { pickAt, pickOutline, picksOf } from '../picks';
import { activeCue, currentLibDoc, useStore, type AssetPick, type CanvasTarget } from '../store';
import { editsWhere } from '../edits-where';
import { tc, typing } from '../ui';
import { layerNames, tagName } from '../names';
import { partAt, pickPart } from './parts';
import { dragLineEnd, drawnRect, handlePos, handleSpot, hitTest, lineEndsOf, nearStart, pickOnRelease, snapDrag, type Handle, type HitRect, type LineOnStage, type OwnOnStage } from './press';
import { measureLoop, watchStage } from './measure-loop';
import { crowdedOver, tagSpots, tagWidth } from './tags';

/**
 * The WYSIWYG canvas. The Remotion Player draws the real composition; a
 * transparent overlay on top measures every `[data-el]` box the renderer drew
 * and puts selection, handles, snapping guides and drop targets on them. What
 * is selected is what was drawn, at the frame on screen.
 */

type Rect = HitRect;

const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
/** A group of several scales from its corners only, keeping its proportions; so does one element drawn at its own size. */
const GROUP_HANDLES: Handle[] = ['nw', 'ne', 'se', 'sw'];
/** The corner across from each corner: what a corner drag scales about. */
const OPPOSITE: Partial<Record<Handle, Handle>> = { nw: 'se', se: 'nw', ne: 'sw', sw: 'ne' };

/** What snaps onto another element's own points (a plugin's card and its corners, say, or the squares of a board): the small things. */
const SNAPS_TO_PARTS = new Set<string>(['pill', 'icon', 'text', 'shape', 'counter']);
/** A plugin's element says so itself (`ElementDef.snapsToParts`). */
const snapsToParts = (type: string) => SNAPS_TO_PARTS.has(type) || !!elementDef(type)?.snapsToParts;

/** View zoom levels: 1 fits the stage to the space. */
const VIEWS = [1, 1.5, 2, 3, 4];

/** Lines and arrows get a handle on each end instead of a box. */
const isLine = (el: DocElement | null | undefined) => el?.type === 'shape' && (el.shape === 'line' || el.shape === 'arrow');

const CURSOR: Record<Handle, string> = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize', rot: 'grab' };

export interface CanvasProps {
  /** Identity of what is shown (scene id, doc id): a new one gets a fresh Player. */
  playerKey: string;
  target: CanvasTarget;
  component: React.ComponentType<Record<string, unknown>>;
  inputProps: Record<string, unknown>;
  /** The camera at a frame (scenes), so drags move by stage pixels and drops land where they look. */
  cameraAt?: (frame: number) => { x: number; y: number; zoom: number };
  toolbar?: React.ReactNode;
  /** At the right end of the transport, after the zoom (Stage: the scene's length and its ⋯). */
  transportEnd?: React.ReactNode;
}

export const Canvas: React.FC<CanvasProps> = ({ playerKey, target, component, inputProps, cameraAt, toolbar, transportEnd }) => {
  const player = useRef<PlayerRef>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ w: 960, h: 540 });
  const [rects, setRects] = useState<Record<string, Rect>>({});
  const rectsRef = useRef(rects);
  rectsRef.current = rects;
  const [order, setOrder] = useState<string[]>([]);
  const [hover, setHover] = useState<string | null>(null);
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [playing, setPlaying] = useState(false);
  // The instance double-clicked into: clicks pick its children until the selection leaves it.
  const [deep, setDeep] = useState<string | null>(null);
  const frame = useStore((s) => s.frame);
  const selection = useStore((s) => s.selection);
  useEffect(() => {
    if (deep && !selection.some((p) => p.startsWith(`${deep}/`))) setDeep(null);
  }, [selection, deep]);
  const library = useStore((s) => s.doc.library);
  const setFrame = useStore((s) => s.setFrame);
  const select = useStore((s) => s.select);
  const scale = fit.w / target.size.w;
  // View zoom: 1 fits the stage to the space; more makes it bigger and lets it scroll. Edits are unaffected.
  const [view, setView] = useState(1);

  /* ---- fit the stage into the available space */
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      // Inside the wrap's padding (Stage's is its own, stage-layout.css), one margin all round.
      const cs = getComputedStyle(el);
      const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) || 28;
      const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) || 28;
      const k = Math.min((r.width - padX) / target.size.w, (r.height - padY) / target.size.h) * view;
      setFit({ w: Math.max(100, target.size.w * k), h: Math.max(56, target.size.h * k) });
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [target.size.w, target.size.h, view]);

  /* ---- zoom the view: = and - step it, 0 fits; zooming in centres on the selection */
  const zoomTo = useCallback((v: number) => {
    const next = Math.min(4, Math.max(1, v));
    setView((old) => {
      if (old === next) return old;
      // Keep the selection (or the middle of what's shown) under the same spot once the stage resizes.
      const w = wrap.current;
      const b = box.current;
      if (w && b) {
        const wr = w.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        const sel = useStore.getState().selection[0];
        const r = sel ? rectsRef.current[sel] : undefined;
        const fx = ((r ? r.x + r.w / 2 : wr.left + wr.width / 2 - br.left) / br.width) || 0.5;
        const fy = ((r ? r.y + r.h / 2 : wr.top + wr.height / 2 - br.top) / br.height) || 0.5;
        requestAnimationFrame(() => {
          const nb = b.getBoundingClientRect();
          w.scrollLeft = Math.max(0, fx * nb.width - w.clientWidth / 2 + 14);
          w.scrollTop = Math.max(0, fy * nb.height - w.clientHeight / 2 + 14);
        });
      }
      return next;
    });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A field takes the key only as App's keys give it one: a checkbox, the scrubber or a colour well clicked leaves
      // = - 0 to the zoom.
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
      // An open dialog or modal takes the keys, as it does App's.
      if (document.querySelector('.modal-back')) return;
      if (e.key === '=' || e.key === '+') zoomTo(VIEWS.find((v) => v > view) ?? view);
      else if (e.key === '-') zoomTo([...VIEWS].reverse().find((v) => v < view) ?? 1);
      else if (e.key === '0') zoomTo(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, zoomTo]);

  /* ---- keep the player and the store's playhead together, and stop it when it goes */
  // While it plays the store's frame follows the player's: `taken` is the last frame it took (or the one play began
  // at). A store frame that isn't it was sent from elsewhere (Home, To start, the slider, a park) for the player to go
  // to. `quiet` marks a pause made here, whose frame isn't taken.
  const taken = useRef<number | null>(null);
  const quiet = useRef(false);
  // A layout effect: its cleanup runs in the commit that takes this Player away (another scene or doc, another mode or
  // video, nothing to show), so nothing plays on in between.
  useLayoutEffect(() => {
    const p = player.current;
    if (!p) return;
    // The Player fires this from inside its own effects; updating the store
    // synchronously there feeds back into a seek and React aborts the nested
    // updates. Hand it to the next microtask instead. A frame sent from elsewhere since the last one taken wins.
    const take = (f: number) =>
      queueMicrotask(() => {
        const now = useStore.getState().frame;
        if (now !== taken.current) return;
        taken.current = f;
        if (now !== f) setFrame(f);
      });
    // Paused, the player (no controls of its own) moves only when the store seeks it, so what it reports then is an
    // echo. Two quick seeks (`.` twice) can echo back out of order: taken, they sent the store back and forth for good.
    const onFrame = (e: { detail: { frame: number } }) => {
      if (p.isPlaying()) take(e.detail.frame);
    };
    const onPlay = () => {
      taken.current = useStore.getState().frame;
      setPlaying(true);
    };
    const onPause = () => {
      setPlaying(false);
      if (!quiet.current) take(p.getCurrentFrame());
    };
    p.addEventListener('frameupdate', onFrame);
    p.addEventListener('play', onPlay);
    p.addEventListener('pause', onPause);
    return () => {
      p.removeEventListener('frameupdate', onFrame);
      p.removeEventListener('play', onPlay);
      p.removeEventListener('pause', onPause);
      // Remotion suspends a Player's AudioContext only on a pause: one taken away playing left its context running, and
      // the audio scheduled on it sounding. Its frame isn't taken (the listeners are off): the store has moved on to
      // what replaces it. The overlay comes back for the next one.
      if (p.isPlaying()) p.pause();
      setPlaying(false);
    };
  }, [setFrame, playerKey]);

  useEffect(() => {
    const p = player.current;
    if (!p) return;
    const f = Math.min(frame, target.duration - 1);
    if (p.isPlaying()) {
      // Its own frame, taken, or one already passed by: it plays on.
      if (frame === taken.current || frame !== useStore.getState().frame) return;
      taken.current = frame;
      // Sent from elsewhere: Home, To start and the slider seek it and it plays on, as Video's Home does. A park stops
      // it on the cue, where an edit is timed: playing on would leave the cue at the next frame.
      // Either way the pause it makes (Remotion's seekTo pauses a playing Player, then plays it on) isn't taken: its
      // frame is the one it played from.
      quiet.current = true;
      if (useStore.getState().parked !== null) p.pause();
      p.seekTo(f);
      quiet.current = false;
      return;
    }
    if (p.getCurrentFrame() !== f) p.seekTo(f);
  }, [frame, target.duration, playerKey]);

  useEffect(() => {
    const toggle = () => player.current?.toggle();
    window.addEventListener('vo-studio:toggle-play', toggle);
    return () => window.removeEventListener('vo-studio:toggle-play', toggle);
  }, []);

  /* ---- measure what the renderer drew (diffed): every animation frame while anything changes, every 10th once nothing
     has for half a second, and every frame again from the frame after a store change, a change to the player's DOM, a
     resize, a pointer event or a picture loading (measure-loop.ts).
     Not during playback: everything moves, so every frame would re-render the
     canvas for outlines nobody can click; the overlay hides until it stops. */
  const overlay = useRef<HTMLDivElement>(null);
  const drawn = useRef('');
  useEffect(() => {
    const b = box.current;
    if (!b || playing) return;
    const measure = () => {
      const o = b.getBoundingClientRect();
      const out: Record<string, Rect> = {};
      const ord: string[] = [];
      // One pass: a pill in a component, reached for itself and for its instance, is read once.
      measurePass(() =>
        b.querySelectorAll<HTMLElement>('[data-el]').forEach((n) => {
          // The outline and the click go round what is drawn: a pill wider than its box, a plugin's fan of cards, a line's stroke.
          const id = n.dataset.el as string;
          ord.push(id);
          const type = n.dataset.type ?? '';
          out[id] = drawnRect(n, o, isNatural(type), type === 'shape' ? lineRef.current(id) : null, ownSize(type) || type === 'instance' ? ownRef.current(id) : null);
        }),
      );
      // A text an edit just wrapped onto another line grows to hold it, now that it is drawn.
      growWrapped(b);
      const key = JSON.stringify(out);
      if (key === drawn.current) return false;
      drawn.current = key;
      setRects(out);
      setOrder(ord);
      return true;
    };
    const loop = measureLoop(measure);
    const unwatch = watchStage(b, overlay.current, loop.poke);
    // An edit, a seek, a selection, an undo: the playhead's moves come through the store too.
    const unsubscribe = useStore.subscribe(() => loop.poke());
    return () => {
      loop.stop();
      unwatch();
      unsubscribe();
    };
  }, [playing]);

  /* ---- hit testing */
  const hitAt = useCallback(
    /** `deepHit`: the instance whose children a click picks (one double-clicked into), or true for any (Alt). */
    (x: number, y: number, deepHit: string | boolean | null): string | null => hitTest(order, rects, target.elements, x, y, deepHit),
    [order, rects, target.elements],
  );

  const local = (e: { clientX: number; clientY: number }) => {
    const o = box.current!.getBoundingClientRect();
    return { x: e.clientX - o.left, y: e.clientY - o.top };
  };
  const camera = () => cameraAt?.(useStore.getState().frame) ?? { x: target.size.w / 2, y: target.size.h / 2, zoom: 1 };
  const zoom = () => camera().zoom;
  /** A stage point as the camera shows it (still in stage pixels): what the overlay draws at. */
  const onScreen = (p: { x?: number; y?: number }) => {
    const c = camera();
    return {
      x: p.x === undefined ? undefined : target.size.w / 2 + (p.x - c.x) * c.zoom,
      y: p.y === undefined ? undefined : target.size.h / 2 + (p.y - c.y) * c.zoom,
    };
  };
  const toStage = (p: { x: number; y: number }) => ({ x: p.x / scale, y: p.y / scale });

  /** Settled transform of a path at the current frame, in its own coordinate space. */
  /**
   * `k` and `turn`: the scale and rotation (degrees) of what it sits in, every instance around it at any depth, on top
   * of its own. `fills`: the slot fills in scope there, for what a component part draws.
   */
  const tfOf = (path: string): { tf: Transform; el: DocElement; k: number; turn: number; fills?: Fills } | null => {
    const s = useStore.getState();
    const { top, child } = splitPath(path);
    const el = target.elements.find((e) => e.id === top);
    if (!el) return null;
    if (!child) return { el, tf: editPose(el, activeCue(s, target), target).tf, k: 1, turn: 0 };
    // The top instance as it stands at the parked cue (a move there may have turned or resized it), the ones inside
    // where their doc places them.
    const frame = partFrame(target.elements, path, s.doc.library, activeCue(s, target), target, target.args);
    const c = resolvePath(target.elements, path, s.doc.library);
    if (!frame || !c) return null;
    return { el: c, tf: { x: c.x, y: c.y, w: c.w, h: c.h, rotation: c.rotation, scale: c.scale, opacity: c.opacity }, k: frame.k, turn: frame.turn, fills: frame.fills };
  };

  /**
   * A line or arrow as the stage draws it at the frame on screen (mid-move too), for drawnRect to put about its box's
   * centre: what it draws there, and the turn and scale the overlay shows it at. A part of an instance as tfOf has it.
   * Null for anything else.
   */
  const lineAt = (path: string): LineOnStage | null => {
    const info = tfOf(path);
    if (!info || !isLine(info.el)) return null;
    const s = useStore.getState();
    const now = path.includes('/') ? null : elementState(s.baseEdit ? baseEl(info.el) : info.el, { frame: s.frame, fps: 30, cue: target.cueFrame });
    const el = (now ? applyProps(info.el, now.props) : info.el) as ShapeEl;
    const tf = now?.tf ?? info.tf;
    // Base mode plays entrances instantly: nothing pops in.
    const pop = now && !s.baseEdit ? now.look.scale : 1;
    return { shape: lineShape(el, tf.w), deg: tf.rotation + info.turn, f: scale * zoom() * info.k * tf.scale * pop };
  };
  const lineRef = useRef(lineAt);
  lineRef.current = lineAt;

  /**
   * A pill, a component or any other element drawn at its own size, as the stage draws it at the frame on screen (mid-move too), for drawnRect to
   * outline about its box's centre: what it draws (ownDrawn), and the turn and scale the overlay shows it at. A part of
   * an instance as tfOf has it. Null for anything else.
   */
  const ownAt = (path: string): OwnOnStage | null => {
    const info = tfOf(path);
    const s = useStore.getState();
    if (!info || !drawsOwnSize(info.el, s.doc.library)) return null;
    const now = path.includes('/') ? null : elementState(s.baseEdit ? baseEl(info.el) : info.el, { frame: s.frame, fps: 30, cue: target.cueFrame });
    const el = now ? applyProps(info.el, now.props) : info.el;
    const tf = now?.tf ?? info.tf;
    // Base mode plays entrances instantly: nothing pops in.
    const pop = now && !s.baseEdit ? now.look.scale : 1;
    const box = ownDrawn(el, tf, path, s.doc.library, info.fills);
    return box && { box, deg: tf.rotation + info.turn, f: scale * zoom() * info.k * tf.scale * pop };
  };
  const ownRef = useRef(ownAt);
  ownRef.current = ownAt;

  /** Where a resize or rotate handle sits, in overlay pixels (handleSpot). */
  const handleAt = (h: Handle, path: string) => {
    const r = rects[path];
    const info = tfOf(path);
    if (!info) return handleSpot(h, r, null);
    const { tf, el } = info;
    const f = scale * zoom() * info.k * (tf.scale || 1);
    return handleSpot(h, r, { hw: (tf.w * f) / 2, hh: (boxHeight(el, tf.w, tf.h) * f) / 2, deg: tf.rotation + info.turn });
  };

  /**
   * What a click at a point offers an asset pick: a slot of a layout or component drawn there, or an empty place of an
   * element that takes assets (an empty place in a row of cards), or a place of one inside a layout (a slot's, or the layout's own
   * while empty). Clicking one points its asset library at it. Null where there is none; an element that is one place
   * on its own (a lone card) is picked from its inspector.
   */
  const slotAt = (x: number, y: number): AssetPick => {
    const path = hitAt(x, y, true);
    if (!path) return null;
    // The stage point under the pointer, where the camera shows it.
    const c = camera();
    const sp = toStage({ x, y });
    const [sx, sy] = [c.x + (sp.x - target.size.w / 2) / c.zoom, c.y + (sp.y - target.size.h / 2) / c.zoom];
    const cue = activeCue(useStore.getState(), target);
    // A part the body stamped (`data-part`) is the place, without asking where it is drawn.
    const part = partAt(box.current, x, y);
    const pick = pickAt(target, path, undefined, cue, sx, sy, false, part?.path === path ? part.key : undefined);
    return pick && !(pick.kind === 'element' && !pick.path.includes('/')) ? pick : null;
  };

  /**
   * The points of the elements on screen that small things snap onto (a plugin's `snaps`: a card's corners), as stage
   * points: an element on the stage, or one inside an upright instance, as each stands at the parked cue.
   */
  const snapPoints = (exclude: string[]): { x: number; y: number }[] => {
    const s = useStore.getState();
    const cue = activeCue(s, target);
    const out: { x: number; y: number }[] = [];
    // `inside`: a part of an instance, with the fills that use draws its doc with; else the fills the canvas is drawn with.
    const add = (el: DocElement, cx: number, cy: number, w: number, h: number, rotation: number, k: number, inside: boolean, args: Record<string, unknown>) => {
      const points = snapsFor(el.type)?.(el as AnyElement, { w, h }, { inside, args }) ?? [];
      const a = (rotation * Math.PI) / 180;
      for (const at of points) out.push({ x: cx + k * (at.x * Math.cos(a) - at.y * Math.sin(a)), y: cy + k * (at.x * Math.sin(a) + at.y * Math.cos(a)) });
    };
    const seen = (path: string) => rects[path] && !rects[path].ghost;
    for (const o of target.elements) {
      if (exclude.includes(o.id) || !seen(o.id)) continue;
      const pose = editPose(o, cue, target);
      const tf = pose.tf;
      if (snapsFor(o.type)) {
        // As it shows there: a layout's slotted part shows its slot's default, as the preview fills it, under whatever a
        // move turns it to.
        const field = picksOf(o) && o.slot && target.kind === 'library' ? currentLibDoc(s)?.params.find((p) => p.name === o.slot) : undefined;
        const filled = field?.default !== undefined ? ({ ...o, ...scopeAt([o], o.id, s.doc.library, { [o.slot as string]: field.default })?.el } as DocElement) : o;
        const shown = applyProps(filled, pose.props);
        add(shown, tf.x, tf.y, tf.w, boxHeight(shown, tf.w, tf.h), tf.rotation, tf.scale, false, target.args ?? {});
      }
      if (o.type !== 'instance' || tf.rotation) continue;
      const doc = findLibraryDoc(s.doc.library, o.ref);
      if (!doc) continue;
      const k = tf.w / doc.size.w;
      // Its parts as the renderer has them at the frame on screen, on the instance's own clock: its moves lift and scale
      // them. Parked, the playhead is where those moves are done.
      const start = o.enter ? target.cueFrame(o.enter.cue) + (o.enter.delay ?? 0) : target.cueFrame(null);
      const time = { frame: s.frame, fps: 30, cue: instanceCue(o, doc.cues, start, target.cueFrame) };
      const fills = instanceFills(doc.params, o.args, target.args ?? {}).args;
      for (const c0 of doc.elements) {
        const c = withOverride(c0, o.overrides?.[c0.id]);
        if (!snapsFor(c.type) || !seen(`${o.id}/${c.id}`)) continue;
        const cs = elementState(c, time);
        if (!cs.visible) continue;
        const ct = cs.tf;
        add(c, tf.x + (ct.x * k - tf.w / 2) * tf.scale, tf.y + (ct.y * k - tf.h / 2) * tf.scale, ct.w, boxHeight(c, ct.w, ct.h), ct.rotation, ct.scale * k * tf.scale, true, fills);
      }
    }
    return out;
  };
  /** The nearest of `points` within `reach` of (x, y), or null. */
  const nearest = (points: { x: number; y: number }[], x: number, y: number, reach: number) =>
    points.reduce<{ x: number; y: number; d: number } | null>((best, q) => {
      const d = Math.hypot(q.x - x, q.y - y);
      return d < reach && (!best || d < best.d) ? { ...q, d } : best;
    }, null);

  /* ---- the selection as a group */
  /**
   * Two or more selected: the group of the top-level ones not locked (groupOf), and its box in overlay pixels, drawn
   * where the stage shows it (through the camera, except in base mode).
   */
  const groupNow = () => {
    const s = useStore.getState();
    const g = groupOf(target, s.selection, activeCue(s, target));
    if (!g) return null;
    const a = onScreen({ x: g.box.x0, y: g.box.y0 });
    const b = onScreen({ x: g.box.x1, y: g.box.y1 });
    return { g, r: { x: a.x! * scale, y: a.y! * scale, w: (b.x! - a.x!) * scale, h: (b.y! - a.y!) * scale, ghost: false } };
  };

  /** A corner handle scales the group about the opposite corner, or about its centre with Shift. */
  const onGroupHandle = (h: Handle) => (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const now = groupNow();
    if (!now) return;
    const { g, r } = now;
    const p0 = local(e);
    const key = `resize-${Date.now()}`;
    const held = handlePos(h, r);
    const move = (ev: PointerEvent) => {
      const q = local(ev);
      const mid = ev.shiftKey;
      // The anchor on the overlay and on the stage.
      const ax = mid ? r.x + r.w / 2 : h.includes('w') ? r.x + r.w : r.x;
      const ay = mid ? r.y + r.h / 2 : h.includes('n') ? r.y + r.h : r.y;
      const sx = mid ? (g.box.x0 + g.box.x1) / 2 : h.includes('w') ? g.box.x1 : g.box.x0;
      const sy = mid ? (g.box.y0 + g.box.y1) / 2 : h.includes('n') ? g.box.y1 : g.box.y0;
      // How far the held corner has gone along its diagonal from the anchor: the group keeps its proportions.
      const vx = held.x - ax;
      const vy = held.y - ay;
      const px = held.x + q.x - p0.x - ax;
      const py = held.y + q.y - p0.y - ay;
      const f = Math.max(0.05, (px * vx + py * vy) / (vx * vx + vy * vy || 1));
      transformGroup(g, { f, ax: sx, ay: sy }, key);
      scaled = true;
    };
    let scaled = false;
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      useStore.getState().endCoalesce();
      if (scaled) flashWhereEdited(g.items.map((x) => x.id), { before: target.elements });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /* ---- drag to move */
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    // Leave the field being typed in before selecting: its commit on blur goes to the element it was typed for. The
    // browser's own blur comes after this handler, once the inspector already shows what the click picked.
    const focus = document.activeElement;
    if (focus instanceof HTMLElement && focus !== document.body && !box.current?.contains(focus)) focus.blur();
    if (player.current?.isPlaying()) player.current.pause();
    const p = local(e);
    const hit = hitAt(p.x, p.y, deep);
    // Alt-drag moves what a plain press picks, without snapping; an Alt-click that doesn't drag picks the part of an
    // instance under the pointer, once it lets go.
    const deepHit = e.altKey ? hitAt(p.x, p.y, true) : null;
    const altPick = deepHit !== hit ? deepHit : null;
    const s = useStore.getState();
    const before = s.selection;
    // A press inside the group's box drags the group, what the box is drawn round, over another element too. A click
    // there that doesn't drag picks the element under it, one of the group's own included.
    const grp = !e.shiftKey ? groupNow() : null;
    const inGroup = !!grp && p.x >= grp.r.x && p.x <= grp.r.x + grp.r.w && p.y >= grp.r.y && p.y <= grp.r.y + grp.r.h;
    const later = inGroup && hit && !grp!.g.items.some((x) => x.id === hit.split('/')[0]) ? hit : null;
    if (!hit && !inGroup) {
      if (!e.shiftKey) {
        select([]);
        s.setAssetPick(null);
      }
      setDeep(null);
      return;
    }
    // What the group box is round (unlocked, top-level) when the press is off the selection; on a member, all of it.
    // Either way a locked one stays put: it stays selected, but isn't dragged.
    let sel = inGroup && (!hit || later) ? grp!.g.items.map((x) => x.id) : s.selection;
    const pick = (hit: string, sel: string[]) => {
      // A part of the element (one its body stamped) is picked with it, for a plugin's stage tools; Shift on another adds it.
      const part = partAt(box.current, p.x, p.y);
      const addsPart = e.shiftKey && part?.path === hit && sel.includes(hit);
      if (e.shiftKey && !addsPart) sel = sel.includes(hit) ? sel.filter((x) => x !== hit) : [...sel, hit];
      else if (!sel.includes(hit)) sel = [hit];
      select(sel);
      pickPart(sel.includes(hit) ? part : null, hit, e.shiftKey);
      // A click on an asset slot of a layout or component opens the asset search for that slot; a drag just moves. The
      // selection is what holds it: the instance, a part of it, or an element of the layout's selected on its own.
      const slot = sel.length === 1 && !e.shiftKey ? slotAt(p.x, p.y) : null;
      s.setAssetPick(slot && splitPath(sel[0]).top === splitPath(slot.path).top ? slot : null);
      return sel;
    };
    if (hit && !later) sel = pick(hit, sel);
    const onRelease = pickOnRelease(sel, hit, later, e.shiftKey);
    const moving = unlocked(target, sel);
    const starts = moving.map((path) => ({ path, info: tfOf(path) })).filter((x) => x.info);
    // Nothing to drag (it is locked): an Alt press can only be a click.
    if (!starts.length) return void (altPick && pick(altPick, e.shiftKey ? before : []));
    const key = `move-${Date.now()}`;
    const z = zoom();
    // What to snap to: the other elements as they stand at this cue, not their base, and only those on screen. A locked
    // one selected with them stays put, so it is one of those.
    const cueNow = activeCue(s, target);
    // A pill, a component or any other element drawn at its own size by what it draws (placedBox), the rest by their boxes.
    const others = target.elements
      .filter((el) => !moving.includes(el.id) && rects[el.id] && !rects[el.id].ghost)
      .map((o) => {
        const b = placedBox(o, editPose(o, cueNow, target), s.doc.library);
        return { x: b.cx, y: b.cy, w: b.hw * 2, h: b.hh * 2 };
      });
    // The one dragged, measured the same way, where the drag began.
    const lead = starts[0].path.includes('/') ? null : placedBox(starts[0].info!.el, editPose(starts[0].info!.el, cueNow, target), s.doc.library);
    const parts = starts.length === 1 && snapsToParts(starts[0].info!.el.type) ? snapPoints(moving) : [];
    const target0 = (e.target as HTMLElement).setPointerCapture ? (e.target as HTMLElement) : null;
    target0?.setPointerCapture(e.pointerId);
    let moved = false;
    const move = (ev: PointerEvent) => {
      const q = local(ev);
      let dx = (q.x - p.x) / (scale * z);
      let dy = (q.y - p.y) / (scale * z);
      if (!moved && Math.hypot(dx, dy) < 2 / scale) return;
      if (!moved && useStore.getState().assetPick) useStore.getState().setAssetPick(null);
      moved = true;
      // Snap the first element's centre and edges to the stage centre and other elements. Only a top-level one: a
      // child's x and y are in its instance's own coordinates, not the stage's the snap points are in.
      const first = starts[0].info!;
      const snap = !ev.altKey && !starts[0].path.includes('/');
      let g: { x?: number; y?: number } = {};
      // A badge or pill near a point an element offers (a plugin's `snaps`: a card's corner, its name) lands on it, both ways at once,
      // unless brought back near where the drag began and no nearer the part than there.
      const part = snap ? nearest(parts, first.tf.x + dx, first.tf.y + dy, 12 / scale) : null;
      if (part && (part.d < Math.hypot(dx, dy) || !nearStart(dx, dy, 8 / scale))) {
        dx = part.x - first.tf.x;
        dy = part.y - first.tf.y;
        g.x = part.x;
        g.y = part.y;
      } else if (snap) {
        const xs = [target.size.w / 2, ...others.flatMap((o) => [o.x, o.x - o.w / 2, o.x + o.w / 2])];
        const ys = [target.size.h / 2, ...others.flatMap((o) => [o.y, o.y - o.h / 2, o.y + o.h / 2])];
        const at = lead ?? { cx: first.tf.x, cy: first.tf.y, hw: (first.tf.w * first.tf.scale) / 2, hh: (boxHeight(first.el, first.tf.w, first.tf.h) * first.tf.scale) / 2 };
        ({ dx, dy, g } = snapDrag({ x: at.cx, y: at.cy, hw: at.hw, hh: at.hh }, dx, dy, xs, ys, 8 / scale));
      }
      setGuides(onScreen(g));
      // One edit for the lot: a group of many, each its own edit, re-timed the video once per element per move.
      patchElements(
        starts.map(({ path, info }) => {
          // A child's x and y are in its instance's frame: the drag is turned back by the instance's turn, then scaled.
          const { k, turn } = info!;
          const t = (-turn * Math.PI) / 180;
          const lx = dx * Math.cos(t) - dy * Math.sin(t);
          const ly = dx * Math.sin(t) + dy * Math.cos(t);
          // By whole pixels, not onto them: an arrow whose end was dragged has its centre off them, and rounding that
          // moved both its ends up to half a pixel.
          return { path, patch: { tf: { x: info!.tf.x + Math.round(lx / k), y: info!.tf.y + Math.round(ly / k) } } };
        }),
        key,
      );
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setGuides({});
      useStore.getState().endCoalesce();
      if (altPick && !moved) pick(altPick, e.shiftKey ? before : []);
      else if (onRelease && !moved) pick(onRelease, []);
      if (moved && starts.length > 1) flashWhereEdited(starts.map((x) => x.path), { before: target.elements });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /* ---- resize and rotate */
  const onHandle = (h: Handle, path: string) => (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const info = tfOf(path);
    if (!info) return;
    const p0 = local(e);
    const key = `resize-${Date.now()}`;
    const z = zoom();
    const k = info.k;
    const { tf, el } = info;
    const def = elementDef(el.type);
    const keepAspect = el.type === 'instance' || el.type === 'image' || el.type === 'video' || !!def?.heightFor || !!def?.keepAspect;
    // One with a fixed aspect is drawn at the height its width gives it; its stored h is stale once a move sets only w.
    const h0 = boxHeight(el, tf.w, tf.h);
    const aspect = h0 / tf.w || 1;
    const r = rects[path];
    const centre = r ? (r.c ?? { x: r.x + r.w / 2, y: r.y + r.h / 2 }) : { x: 0, y: 0 };
    const angle = (q: { x: number; y: number }) => (Math.atan2(q.y - centre.y, q.x - centre.x) * 180) / Math.PI;
    const grab = angle(p0);
    // Drawn at its own size: a corner scales what it draws about the opposite corner (Shift: about its middle), as a
    // group's corner does. A pill by its scale, all that sizes it; a component by its w and h.
    const drawn = r?.own;
    const held = drawn ? handleSpot(h, r, null) : null;
    const far = drawn && OPPOSITE[h] ? handleSpot(OPPOSITE[h]!, r, null) : null;
    // The element's own axes: a drag is read along them, in its unscaled units, so a turned or scaled element's edge
    // follows the pointer and the opposite edge stays where it is. On screen they are turned by the instance it sits in
    // as well; its x and y are in that instance's frame, so the centre moves along its own turn only.
    const a = ((tf.rotation + info.turn) * Math.PI) / 180;
    const own = (tf.rotation * Math.PI) / 180;
    const S = tf.scale || 1;
    // A text's corner leaves its height to its words, as a side handle does, until the drag takes it up or down by a
    // few screen pixels: one dragged only sideways (a hand is never quite level), or let go where it began, sets no
    // height by hand (it would forget the height the box had before its words grew it, and stop it following them).
    let tallSet = false;
    const move = (ev: PointerEvent) => {
      const q = local(ev);
      if (h === 'rot') {
        // From where it was turned to, by how far the pointer has gone round: grabbing the handle doesn't jump it.
        let deg = tf.rotation + angle(q) - grab;
        if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
        deg = ((deg + 540) % 360) - 180;
        patchElement(path, { tf: { rotation: Math.round(deg * 10) / 10 } }, key);
        return;
      }
      if (drawn && held && far) {
        const anchor = ev.shiftKey ? drawn.c : far;
        // How far the held corner has gone along its diagonal from the anchor: it keeps its proportions.
        const [vx, vy] = [held.x - anchor.x, held.y - anchor.y];
        const [px, py] = [held.x + q.x - p0.x - anchor.x, held.y + q.y - p0.y - anchor.y];
        const f = Math.max(0.05, (px * vx + py * vy) / (vx * vx + vy * vy || 1));
        // The anchor holds still, so the box's centre goes f times as far from it: on the overlay, then into the frame
        // its x and y are in (an instance's, turned back and scaled).
        const ox = ((centre.x - anchor.x) * (f - 1)) / (scale * z);
        const oy = ((centre.y - anchor.y) * (f - 1)) / (scale * z);
        const t = (-info.turn * Math.PI) / 180;
        const x = tf.x + (ox * Math.cos(t) - oy * Math.sin(t)) / k;
        const y = tf.y + (ox * Math.sin(t) + oy * Math.cos(t)) / k;
        const size = el.type === 'instance' ? { w: Math.round(tf.w * f), h: Math.round(tf.h * f) } : { scale: Math.round(S * f * 1000) / 1000 };
        patchElement(path, { tf: { ...size, x: Math.round(x), y: Math.round(y) } }, key);
        return;
      }
      const sx = (q.x - p0.x) / (scale * z * k);
      const sy = (q.y - p0.y) / (scale * z * k);
      const dx = (sx * Math.cos(a) + sy * Math.sin(a)) / S;
      const dy = (-sx * Math.sin(a) + sy * Math.cos(a)) / S;
      let w = tf.w;
      let hh = h0;
      if (h.includes('e')) w = tf.w + dx;
      if (h.includes('w')) w = tf.w - dx;
      if (h.includes('s')) hh = h0 + dy;
      if (h.includes('n')) hh = h0 - dy;
      if (keepAspect || ev.shiftKey) {
        if (h === 'n' || h === 's') w = hh / aspect;
        else hh = w * aspect;
      }
      w = Math.max(8, w);
      hh = Math.max(8, hh);
      // The centre moves half the growth along the element's axes (none across them for a side handle that keeps
      // the aspect), turned and scaled back into the frame its x and y are in.
      const ox = h.includes('e') ? (w - tf.w) / 2 : h.includes('w') ? -(w - tf.w) / 2 : 0;
      const oy = h.includes('s') ? (hh - h0) / 2 : h.includes('n') ? -(hh - h0) / 2 : 0;
      const x = tf.x + (ox * Math.cos(own) - oy * Math.sin(own)) * S;
      const y = tf.y + (ox * Math.sin(own) + oy * Math.cos(own)) * S;
      // A text's side handle leaves its height to its words, which grow it as they wrap onto more lines (growWrapped).
      const byWords = el.type === 'text' && !el.fit && !ev.shiftKey && (h === 'e' || h === 'w');
      tallSet ||= Math.abs(hh - h0) * S * scale * z * k >= 4;
      const tall = byWords || (el.type === 'text' && !el.fit && !tallSet) ? {} : { h: Math.round(def?.heightFor ? boxHeight(el, w, hh) : hh) };
      patchElement(path, { tf: { w: Math.round(w), ...tall, x: Math.round(x), y: Math.round(y) } }, key);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      useStore.getState().endCoalesce();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /* ---- a line's or arrow's ends */
  /** Where a line's two ends are drawn, in overlay pixels: [tail, head]. */
  const lineEnds = (path: string): [{ x: number; y: number }, { x: number; y: number }] | null => {
    const info = tfOf(path);
    const r = rects[path];
    if (!info || !r) return null;
    const { tf } = info;
    const f = scale * zoom() * info.k;
    const half = (tf.w * tf.scale * f) / 2;
    // On screen the line is turned by the instance it sits in as well as its own rotation, about its box's centre: a
    // bent one's outline isn't centred on it.
    const a = ((tf.rotation + info.turn) * Math.PI) / 180;
    const c = r.c ?? { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    return [
      { x: c.x - half * Math.cos(a), y: c.y - half * Math.sin(a) },
      { x: c.x + half * Math.cos(a), y: c.y + half * Math.sin(a) },
    ];
  };

  /** Drag one end of a line or arrow; the other stays where it is. Shift keeps the angle to 15° steps. */
  const onEnd = (end: 0 | 1, path: string) => (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const info = tfOf(path);
    if (!info) return;
    const { tf } = info;
    const f = scale * zoom() * info.k;
    const p0 = local(e);
    const key = `ends-${Date.now()}`;
    const ends = lineEndsOf(tf);
    // A line in an instance has its ends in the instance's coordinates, not the stage's: it doesn't snap.
    const parts = path.includes('/') ? [] : snapPoints([path]);
    // The ends are in the frame the line's x and y are in: inside a turned instance, the drag is turned back into it.
    const t = (-info.turn * Math.PI) / 180;
    const move = (ev: PointerEvent) => {
      const q = local(ev);
      const sx = q.x - p0.x;
      const sy = q.y - p0.y;
      let mx = ends[end].x + (sx * Math.cos(t) - sy * Math.sin(t)) / f;
      let my = ends[end].y + (sx * Math.sin(t) + sy * Math.cos(t)) / f;
      // An end near a point an element offers (a plugin's `snaps`) lands on it, so an arrow points at exactly that.
      const part = ev.altKey || ev.shiftKey ? null : nearest(parts, mx, my, 12 / f);
      if (part) {
        mx = part.x;
        my = part.y;
      } else {
        // On whole pixels, so From and To read as whole numbers; within half a pixel of where it began, exactly there.
        mx = Math.abs(mx - ends[end].x) < 0.5 ? ends[end].x : Math.round(mx);
        my = Math.abs(my - ends[end].y) < 0.5 ? ends[end].y : Math.round(my);
      }
      patchElement(path, { tf: dragLineEnd(tf, end, { x: mx, y: my }, ev.shiftKey) }, key);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      useStore.getState().endCoalesce();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /* ---- drops from the palette, an asset library's panel, and files */
  const onDrop = (e: React.DragEvent) => {
    const p = getDrag(e);
    const files = p ? [] : [...e.dataTransfer.files];
    if (!p && !files.length) return;
    e.preventDefault();
    const q = local(e);
    const c = camera();
    // Undo the camera: a drop lands where it looks like it lands.
    const sp = toStage(q);
    const stage = { x: Math.round(c.x + (sp.x - target.size.w / 2) / c.zoom), y: Math.round(c.y + (sp.y - target.size.h / 2) / c.zoom) };
    if (!p) return void dropImages(files, hitAt(q.x, q.y, true), stage.x, stage.y);
    const part = partAt(box.current, q.x, q.y);
    if (p.kind === 'asset') {
      // Told before the drop changes anything, and again with how it ended (`onTileDrop`).
      const after = tileDropping(p.asset, p.id);
      void dropAsset(p.asset, p.id, part?.path ?? hitAt(q.x, q.y, true), stage.x, stage.y, part?.key).then(after, () => after(false));
    } else addFromPayload(p, stage.x, stage.y);
  };

  const cue = useStore((st) => activeCue(st, target));
  // The instance slot an asset pick fills, outlined where it is drawn.
  const assetPick = useStore((st) => st.assetPick);
  const pickNoun = (assetPick && assetKind(assetPick.asset)?.label.toLowerCase()) || 'asset';
  const slotBox =
    assetPick?.kind === 'arg'
      ? Object.keys(rects).find((id) => {
          if (!id.startsWith(`${assetPick.path}/`) || id.split('/').length !== 2) return false;
          const c = resolvePath(target.elements, id, library);
          return !!c && c.slot === assetPick.param && !!picksOf(c, assetPick.asset);
        })
      : undefined;
  // The place of an element it fills, outlined where it is drawn: in a layout, the place given that slot.
  const zonePick = slotBox || !assetPick || !rects[splitPath(assetPick.path).top] ? null : pickOutline(target, assetPick, cue);
  const zoneBox = (() => {
    if (!zonePick) return null;
    const ps = zonePick.corners.map((p) => onScreen(p));
    const [xs, ys] = [ps.map((p) => p.x! * scale), ps.map((p) => p.y! * scale)];
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  })();
  const baseMode = useStore((st) => st.baseEdit && target.kind === 'scene');
  // Parked on a cue (not base mode, which parks nowhere): the stage's frame is ringed in the cue colour.
  const parkedOn = useStore((st) => !st.baseEdit && st.parked !== null && activeCue(st, target) === st.parked);
  // One selected: its handles, unless it is locked (its outline only, as it stays as it is on the stage).
  const single = withHandles(target, selection);
  const group = selection.length > 1 ? groupNow() : null;
  // What a selection's tag calls it: as Layers does.
  const names = useMemo(() => layerNames(target.elements, library, target.args), [target.elements, library, target.args]);

  // The same element while what it draws is the same. The overlay re-renders the canvas on each hover, measure and
  // playhead move, and a new Player element drew the whole scene again each time. The playhead reaches it by seekTo.
  const stage = React.useMemo(
    () => (
      <Player
        key={playerKey}
        ref={player}
        component={component}
        inputProps={inputProps}
        durationInFrames={Math.max(1, target.duration)}
        compositionWidth={target.size.w}
        compositionHeight={target.size.h}
        fps={30}
        style={{ width: fit.w, height: fit.h }}
        controls={false}
        clickToPlay={false}
        doubleClickToFullscreen={false}
        spaceKeyToPlayOrPause={false}
        acknowledgeRemotionLicense
      />
    ),
    [playerKey, component, inputProps, target.duration, target.size.w, target.size.h, fit.w, fit.h],
  );

  return (
    <div className="center">
      {toolbar}
      <div ref={wrap} className={`stagewrap${baseMode ? ' base' : ''}${parkedOn ? ' parked' : ''}${view > 1 ? ' zoomed' : ''}`}>
        <div ref={box} className="stagebox" style={{ width: fit.w, height: fit.h }}>
          {stage}
          <div
            ref={overlay}
            className="overlay"
            style={playing ? { visibility: 'hidden' } : undefined}
            onPointerDown={onPointerDown}
            onDoubleClick={(e) => {
              const p = local(e);
              const hit = hitAt(p.x, p.y, true);
              if (hit?.includes('/')) {
                setDeep(splitPath(hit).top);
                select([hit]);
              }
            }}
            onPointerMove={(e) => {
              if (e.buttons) return;
              const p = local(e);
              setHover(hitAt(p.x, p.y, deep));
            }}
            onPointerLeave={() => setHover(null)}
            onDragOver={(e) => {
              if (hasDrag(e) || hasFiles(e)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                const p = local(e);
                const hit = hitAt(p.x, p.y, true);
                // A picture file lands on an image (it changes what that shows), and beside anything else.
                setHover(hasDrag(e) || (hit && resolvePath(target.elements, hit, library)?.type === 'image') ? hit : null);
              }
            }}
            onDrop={onDrop}
          >
            {(() => {
              // Outline what comes on next, so it can be found: the soonest entrance still to come (its delay counted),
              // and whatever else enters on its cue, so a stagger outlines together. Outlining everything still to come
              // stacked a busy scene's boxes over the frame; G draws the rest faintly, and the pointer outlines any of
              // them. What has already left stays out of the way.
              const ghosts = Object.entries(rects)
                .filter(([id, r]) => r.ghost && !id.includes('/') && !selection.includes(id))
                .map(([id, r]) => {
                  const el = target.elements.find((e) => e.id === id);
                  const on = el?.enter ? target.cueFrame(el.enter.cue) : Infinity;
                  const at = on + (el?.enter?.delay ?? 0);
                  // One whose entrance starts on this very frame is still to come: Home on a title that fades in outlines it.
                  return at >= frame ? { id, r, el, upcoming: true, on, at } : { id, r, el, upcoming: false, on: Infinity, at: Infinity };
                });
              const next = ghosts.reduce((a, g) => (g.at < a.at ? g : a), { on: Infinity, at: Infinity }).on;
              return ghosts.map(({ id, r, el, upcoming, on }) => {
                if (!(upcoming && on === next) && hover !== id) return null;
                return (
                  <div key={`g-${id}`} className="ghostbox" style={{ left: r.x, top: r.y, width: r.w, height: r.h }}>
                    {/* The cue to park on to see it: a delay can start its entrance after a later cue. */}
                    {hover === id && <span>{upcoming ? `enters @${(el && cueToSee(target, el)) ?? el?.enter?.cue}` : el?.hidden ? 'hidden' : 'off screen now'}</span>}
                  </div>
                );
              });
            })()}
            {hover && rects[hover] && !selection.includes(hover) && (
              <div className="selbox hover" style={{ left: rects[hover].x, top: rects[hover].y, width: rects[hover].w, height: rects[hover].h }} />
            )}
            {slotBox && assetPick?.kind === 'arg' && (
              <div className="selbox slot" style={{ left: rects[slotBox].x, top: rects[slotBox].y, width: rects[slotBox].w, height: rects[slotBox].h }}>
                <div className="tag">“{assetPick.param}”: pick a {pickNoun}</div>
              </div>
            )}
            {zoneBox && zonePick && (
              <div className="selbox slot" style={{ left: zoneBox.x, top: zoneBox.y, width: zoneBox.w, height: zoneBox.h }}>
                <div className="tag">{zonePick.label}: pick a {pickNoun}</div>
              </div>
            )}
            {(() => {
              const tags = selection.flatMap((path) => {
                const r = rects[path];
                if (!r) return [];
                const el = resolvePath(target.elements, path, library);
                // Cut off by the frame at any time it's on screen, a badge added after a fill included: say which edge, and
                // the cue when it isn't here.
                const { edges: past, at } = el && !path.includes('/') ? pastEdgesOver(el, target, cue, !r.ghost) : { edges: [] };
                const when = at === undefined ? '' : at === null ? ' at the start' : ` at @${at}`;
                // Its name, as Layers has it: the cue it records at is in the transport and the Cue tab. A warning about an
                // edge it runs past stays, as nothing else on the stage says so.
                const text =
                  (el ? tagName(path, el, names, library, scopeAt(target.elements, path, library, target.args)) : '') +
                  (past.length ? ` · past the ${past.join(' and ')} edge${when}` : '');
                return [{ path, r, past, when, text }];
              });
              // Two boxes with one corner would put one tag over the other: the later is stacked under it. One over the
              // top of the stage, over the rotate handle or over other content close above its box goes under its box.
              const rot = single && rects[single] && !isLine(resolvePath(target.elements, single, library)) ? handleAt('rot', single) : null;
              const spots = tagSpots(
                tags.map(({ path, r, text }) => {
                  const w = tagWidth(text);
                  // What else is on screen (not selected, not one of its own parts): close over its top, the tag goes under.
                  const others = Object.entries(rects).filter(([id, o]) => !o.ghost && !id.includes('/') && !selection.includes(id) && !path.startsWith(`${id}/`)).map(([, o]) => o);
                  return { x: r.x, y: r.y, w, h: r.h, avoid: path === single && rot ? rot : undefined, crowded: crowdedOver(r, w, others) };
                }),
                fit,
              );
              return tags.map(({ path, r, past, when, text }, i) => (
                <div key={path} className={`selbox${r.ghost ? ' ghost' : ''}`} style={{ left: r.x, top: r.y, width: r.w, height: r.h }}>
                  {/* The tag is kept whole on the stage when the box runs off any side, or the warning about that edge is cut
                      off with it. It sits in a layer the size of the stage (placed from inside the box's 1.5px border)
                      after a spacer each way, which shrinks when the tag would run past the right or the bottom. */}
                  <div className="tagspot" style={{ left: -r.x - 1.5, top: -r.y - 1.5, width: fit.w, height: fit.h }}>
                    <i style={{ flexBasis: spots[i].top }} />
                    <div>
                      <i style={{ flexBasis: spots[i].left }} />
                      <div
                        className={`tag${past.length ? ' past' : ''}${spots[i].below ? ' below' : ''}`}
                        title={past.length ? `Part of it is past the ${past.join(' and ')} edge of the frame${when} and won't be seen` : undefined}
                      >
                        {text}
                      </div>
                    </div>
                  </div>
                </div>
              ));
            })()}
            {single &&
              rects[single] &&
              isLine(resolvePath(target.elements, single, library)) &&
              lineEnds(single)?.map((p, i) => (
                <div
                  key={`end${i}`}
                  className="handle end"
                  style={{ left: p.x, top: p.y, cursor: 'move' }}
                  title={i ? 'Drag the head (Shift: 15° steps)' : 'Drag the tail (Shift: 15° steps)'}
                  onPointerDown={onEnd(i as 0 | 1, single)}
                />
              ))}
            {single &&
              rects[single] &&
              !isLine(resolvePath(target.elements, single, library)) &&
              [...(rects[single].own ? GROUP_HANDLES : HANDLES), 'rot' as Handle].map((h) => {
                const pos = handleAt(h, single);
                return (
                  <div
                    key={h}
                    className={`handle${h === 'rot' ? ' rot' : ''}`}
                    style={{ left: pos.x, top: pos.y, cursor: CURSOR[h] }}
                    title={rects[single].own && h !== 'rot' ? 'Scale what it draws (Shift: about its centre)' : undefined}
                    onPointerDown={onHandle(h, single)}
                  />
                );
              })}
            {stageOverlays().map((Overlay, i) => (
              <Overlay key={i} box={box} />
            ))}
            {group && <div className="selbox group" style={{ left: group.r.x, top: group.r.y, width: group.r.w, height: group.r.h }} />}
            {group &&
              GROUP_HANDLES.map((h) => {
                const pos = handlePos(h, group.r);
                return (
                  <div
                    key={`group-${h}`}
                    className="handle"
                    style={{ left: pos.x, top: pos.y, cursor: CURSOR[h] }}
                    title="Scale the group (Shift: about its centre)"
                    onPointerDown={onGroupHandle(h)}
                  />
                );
              })}
            {guides.x !== undefined && <div className="guide" style={{ left: guides.x * scale, top: 0, width: 1, height: fit.h }} />}
            {guides.y !== undefined && <div className="guide" style={{ top: guides.y * scale, left: 0, height: 1, width: fit.w }} />}
          </div>
        </div>
      </div>
      <Transport target={target} playing={playing} player={player} view={view} onView={zoomTo} end={transportEnd} />
    </div>
  );
};

/**
 * The base-mode button's labels: B on, and off before the first cue, where it says where edits go ("at Start", the
 * scene's start, as the Cue tab and the element editor call it) rather than a command. Past a cue it reads `Editing
 * @cue` (not "recording", which is the microphone's word). The sizers set its one width: the two short labels and
 * `Editing @` with a seven-letter cue. A longer cue name is cut short with …; the title says it whole.
 */
const BASE_LABELS = ['Base mode', 'at Start'] as const;
// The narrowest it gets: a short cue's label, so the row doesn't shift as the playhead crosses one. A longer name widens it.
const EDIT_SIZER = 'Editing @deals';
/** What each label means, for the title. */
const MODE_MEANS = {
  base: 'Base mode is on (B): edits change the base state, wherever the playhead is, and the stage shows it, its moves hidden. Parking on a cue turns it off.',
  start: 'Before the first cue: edits change the base state. B turns base mode on, to edit it from anywhere.',
  cue: 'Edits are recorded as a move at this cue. B turns base mode on instead: edits change the base state, its moves hidden.',
};

export const Transport: React.FC<{ target: CanvasTarget; playing: boolean; player: React.RefObject<PlayerRef | null>; view: number; onView: (v: number) => void; end?: React.ReactNode }> = ({
  target,
  playing,
  player,
  view,
  onView,
  end,
}) => {
  const setFrame = useStore((s) => s.setFrame);
  // Where the stage draws: a scene shortened under the playhead (a longer tail undone) shows its last frame.
  const frame = Math.min(useStore((s) => s.frame), Math.max(0, target.duration - 1));
  const baseEdit = useStore((s) => s.baseEdit);
  const setBaseEdit = useStore((s) => s.setBaseEdit);
  const cue = useStore((s) => activeCue(s, target));
  const parked = useStore((s) => s.parked);
  const ghosts = useStore((s) => s.ghosts);
  const setGhosts = useStore((s) => s.setGhosts);
  const fmt = (f: number) => tc(f, 30);
  const now = `${fmt(frame)} / ${fmt(target.duration)}`;
  const done = parked && cue === parked && target.cueFrame(parked) < frame ? ` · @${parked} +${frame - target.cueFrame(parked)}f, its moves done` : '';
  const mode = baseEdit ? BASE_LABELS[0] : cue ? `Editing @${cue}` : BASE_LABELS[1];
  // One element selected that isn't on yet at the cue: its edits go to how it comes on, not a move here (edits-where).
  const entrance = useStore((s) => {
    if (!cue || s.selection.length !== 1 || s.selection[0].includes('/')) return null;
    const el = target.elements.find((e) => e.id === s.selection[0]);
    const w = el && editsWhere(el, { cue, parked: s.parked, baseEdit: s.baseEdit, t: target });
    return w?.kind === 'entrance' ? (w.at ?? 'Start') : null;
  });
  // Said in place of the cue's line, not after it: the selection's edits aren't a move here.
  const means = entrance
    ? `Moves record at this cue, but the selection isn't on yet: its edits change its entrance (@${entrance}). B turns base mode on instead: edits change the base state, its moves hidden.`
    : MODE_MEANS[baseEdit ? 'base' : cue ? 'cue' : 'start'];
  return (
    <div className="transport">
      <button className="small sq" onClick={() => player.current?.toggle()} title="Play / pause (Space)" aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? '❚❚' : '▶'}
      </button>
      <button className="small ghost sq" onClick={() => setFrame(0)} title="To start (Home)" aria-label="To start">
        ⏮
      </button>
      <input type="range" min={0} max={Math.max(0, target.duration - 1)} value={frame} onChange={(e) => setFrame(Number(e.target.value))} />
      {/* The time only, at one width, so the slider keeps its width: the frame and the parked cue's detail are in the
          title (and the cue's in the Cue tab). */}
      <span className="tc" title={`${now} · frame ${frame}${done}`}>
        <span className="tc-now">{now}</span>
      </span>
      <button
        className={`small modebtn ${baseEdit ? 'on base' : cue ? `editing${entrance ? ' elsewhere' : ''}` : 'at-start'}`}
        onClick={() => setBaseEdit(!baseEdit)}
        title={`${mode}. ${means}`}
      >
        {/* At least one width whichever label it shows, so the row doesn't shift as the playhead crosses a cue: the
            sizers set it, unseen. A long cue name widens it, to a point, then is cut short with … (the title has it). */}
        {[...BASE_LABELS, EDIT_SIZER].map((l) => (
          <span key={l} className="sizer" aria-hidden="true">
            {l}
          </span>
        ))}
        <span className="label">
          {!baseEdit && !cue ? (
            <>
              <span className="pre">at</span> Start
            </>
          ) : (
            mode
          )}
        </span>
      </button>
      <button className={`small ${ghosts ? 'on' : ''}`} onClick={() => setGhosts(!ghosts)} title="G. Draw what isn't on screen at the playhead (entering later, gone already) faintly, to see and pick it. The render is unaffected.">
        ghosts
      </button>
      <select className="pill" value={view} onChange={(e) => onView(Number(e.target.value))} title="View zoom: = and - step it, 0 fits. Only the view changes." style={{ width: 'auto' }}>
        {VIEWS.map((v) => (
          <option key={v} value={v}>
            {v === 1 ? 'Fit' : `${Math.round(v * 100)}%`}
          </option>
        ))}
      </select>
      {end}
    </div>
  );
};
