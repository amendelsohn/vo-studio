// What the actions tests (`actions-*.test.mts`) stand on: the real store under a stand-in browser, the stage kit's
// elements installed as a project would install a plugin, and the fixtures every one of those files builds a video
// from. Tests only.
import './test-browser.ts';
import type { DocElement, LessonDoc, LibraryDoc, SceneDoc } from '../../src/doc/types.ts';
import { PRINT_KIND, installStageProject, registerPrints, type GaugeEl, type PosterEl, type PuffEl, type RackEl } from './test-plugin.ts';

// So the stage kit's elements are `DocElement`s here, as a plugin's are in a project that uses it.
declare module '../../src/doc/types.ts' {
  interface ElementTypeMap {
    'test.poster': PosterEl;
    'test.rack': RackEl;
    'test.gauge': GaugeEl;
    'test.puff': PuffEl;
  }
}

installStageProject();
// The prints the project has: any other key is one it has no file for.
registerPrints({ oak: 'Oak', elm: 'Elm' });

export const A = await import('./actions.ts');
export const S = await import('./store.ts');
export const O = await import('./doc-ops.ts');
export const PK = await import('./picks.ts');
export const ST = await import('../../src/doc/render/state.ts');
export const N = await import('./nav.ts');
export const MD = await import('../shared/script-md.ts');
export const SY = await import('../shared/sync.ts');
export const SO = await import('./scene-ops.ts');
export const VOO = await import('./vo-ops.ts');
export const LK = await import('../shared/lock.ts');
export const F = await import('../../src/doc/flow.ts');
export const D = await import('./dialog.tsx');
export const PR = await import('./canvas/press.ts');
export const SE = await import('../shared/settle.ts');
export const { docsIn, noLibrary } = await import('../../src/doc/cues.ts');

export { BLANK, RACK_RAISE, TAG_LAP, TAG_RISE, posterHeight, puffBox, rackPlace } from './test-plugin.ts';
export type { Corner, GaugeEl, PosterEl, PuffEl, RackEl } from './test-plugin.ts';

/** The asset kind a poster and a rack take (`test.print`). */
export const PIC = PRINT_KIND;

export const base = { rotation: 0, scale: 1, opacity: 1 };

export const poster = (id: string, x: number, y: number, key: string | null, extra: Partial<PosterEl> = {}): PosterEl => ({ id, type: 'test.poster', x, y, w: 200, h: 279, ...base, pic: key, tags: [], ...extra });

export const rack = (id: string, posters: RackEl['posters'], extra: Partial<RackEl> = {}): RackEl => ({ id, type: 'test.rack', x: 960, y: 800, w: 900, h: 300, ...base, posters, ...extra });

export const gauge = (id: string, extra: Partial<GaugeEl> = {}): GaugeEl => ({ id, type: 'test.gauge', x: 960, y: 900, w: 1000, h: 220, ...base, value: 7, marks: [], ...extra });

export const scene = (elements: DocElement[], frames: Record<string, number> = {}, extra: Partial<SceneDoc> = {}): SceneDoc =>
  ({ title: 'T', background: { kind: 'color' }, camera: [], cues: Object.fromEntries(Object.keys(frames).map((c) => [c, {}])), elements, timing: { source: 'clock', frames, end: 300, words: 0 }, ...extra }) as SceneDoc;

export const lesson = (scenes: Record<string, SceneDoc>, order = Object.keys(scenes), video: Partial<LessonDoc['video']> = {}): LessonDoc =>
  ({ version: 1, id: 'L', title: 'L', script: 'x', fps: 30, width: 1920, height: 1080, wpm: 150, scenes, order, video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: null, inserts: [], endsFade: 0, ...video } }) as LessonDoc;

type Shelves = Partial<{ components: Record<string, LibraryDoc>; layouts: Record<string, LibraryDoc>; templates: Record<string, unknown> }>;

/**
 * A way to open a video in the store, its flashes handed to `onFlash`. Opened as a video's load is: parked nowhere
 * first, so the new doc isn't taken for an edit at the last test's cue.
 */
export const opener =
  (onFlash: (m: string) => void) =>
  (l: LessonDoc, at: Record<string, unknown> = {}, library: Shelves = {}) => {
    S.useStore.setState({ parked: null } as never);
    S.useStore.setState({
      doc: { lesson: l, script: null, library: { components: {}, layouts: {}, templates: {}, ...library } },
      mode: 'stage',
      sceneId: l.order[0],
      lessonId: 'L',
      frame: 0,
      parked: null,
      baseEdit: false,
      selection: [],
      cuePick: null,
      past: [],
      future: [],
      flash: onFlash,
      ...at,
    } as never);
  };

/**
 * Run `fn` with the stage as the browser draws it: each listed element's drawing (a pill's capsule) w by h, centred on
 * its box. A part of an instance is listed under its path (`i/v`), as the render stamps it.
 */
export const drawnAs = <T,>(sizes: Record<string, { w: number; h: number }>, els: DocElement[], fn: () => T): T => {
  const g = globalThis as Record<string, unknown>;
  const d = g.document as Record<string, unknown>;
  d.querySelector = (sel: string) => {
    const e = els.find((x) => x.id === /data-el="([^"]+)"/.exec(sel)?.[1]);
    const k = e && sizes[e.id];
    return e && k ? { dataset: { type: e.type }, offsetWidth: e.w, offsetHeight: e.h, firstElementChild: { offsetLeft: e.w / 2, offsetTop: e.h / 2, offsetWidth: k.w, offsetHeight: k.h, k } } : null;
  };
  g.getComputedStyle = (c: { k: { w: number; h: number } }) => ({ transform: `matrix(1, 0, 0, 1, ${-c.k.w / 2}, ${-c.k.h / 2})`, transformOrigin: `${c.k.w / 2}px ${c.k.h / 2}px` });
  try {
    return fn();
  } finally {
    delete d.querySelector;
    delete g.getComputedStyle;
  }
};

export const doc = () => S.useStore.getState().doc;
export const sc = (id: string) => doc().lesson!.scenes[id];
