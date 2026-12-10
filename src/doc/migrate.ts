import { migrateElementRaw, migrateParamRaw, projectConfig } from '../plugin/registry';
import type { Background, LessonDoc, LibraryDoc, SceneTemplateDoc, Transition } from './types';

/**
 * Bring a saved video sidecar up to the current shape. Every reader (the
 * editor server, the Remotion bundle, the CLI) goes through this, so a field
 * added later never crashes on an older file.
 *
 *   v1: `video.clips` was an explicit flow list.
 *   v2: the flow is the script order; `video.transitions` by scene id,
 *       `video.exclude`, `video.outro` (on by default).
 *   v3: `video.outro` names a registered clip, or is null. Elements go through
 *       the plugins' own migrations (a type a plugin renamed).
 */
export const LESSON_VERSION = 3;

/** The backdrop a scene with none gets: the project's, else the theme's gradient. */
export const defaultBackground = (): Background => ({ ...(projectConfig().background ?? { kind: 'color' }) }) as Background;

/** Every element of a list, and the ones in an instance's overrides, as the plugins' migrations leave them. */
const migrateElements = (els: unknown[]): unknown[] =>
  els.map((e) => {
    if (!e || typeof e !== 'object') return e;
    const out = migrateElementRaw(e as Record<string, unknown>);
    const ov = out.overrides;
    if (ov && typeof ov === 'object') for (const [id, part] of Object.entries(ov as Record<string, unknown>)) if (part && typeof part === 'object' && 'type' in part) (ov as Record<string, unknown>)[id] = migrateElementRaw(part as Record<string, unknown>);
    return out;
  });

type RawVideo = Omit<Partial<LessonDoc['video']>, 'outro'> & { clips?: { ref: string; transition?: Transition }[]; outro?: string | null | boolean };
type Raw = Omit<Partial<LessonDoc>, 'video'> & { video?: RawVideo };

export const migrateLesson = (raw: unknown): LessonDoc => {
  const d = structuredClone(raw ?? {}) as Raw;
  if (!d.id || typeof d.id !== 'string') throw new Error('a video staging file has no id');
  if ((d.version ?? 1) > LESSON_VERSION) throw new Error(`video ${d.id} was saved by a newer editor (v${d.version}; this one reads up to v${LESSON_VERSION}): update VO Studio`);
  const frame = projectConfig().frame;
  d.fps ??= frame?.fps ?? 30;
  d.width ??= frame?.width ?? 1920;
  d.height ??= frame?.height ?? 1080;
  d.wpm ??= projectConfig().wpm ?? 150;
  d.scenes ??= {};
  d.order ??= [];
  const v: RawVideo = (d.video ??= {});
  v.defaultTransition ??= { kind: 'dip', dur: 24 };
  v.endsFade ??= 12;
  v.transitions ??= {};
  v.exclude ??= [];
  if (v.clips) {
    for (const c of v.clips) if (c.transition) v.transitions[c.ref] = c.transition;
    if (v.clips.length) {
      const kept = new Set(v.clips.map((c) => c.ref));
      v.exclude = d.order.filter((id) => !kept.has(id));
      v.outro ??= kept.has('comp:Outro');
    }
    delete v.clips;
  }
  // Before v3 the outro was on or off, and there was one: the project's. Now it is a clip by name.
  if (typeof v.outro === 'boolean' || v.outro === undefined) {
    const was = v.outro ?? true;
    const renamed = (ref: string) => (ref === 'comp:Outro' && projectConfig().outro ? `comp:${projectConfig().outro}` : ref);
    v.outro = was ? (projectConfig().outro ?? null) : null;
    v.transitions = Object.fromEntries(Object.entries(v.transitions).map(([k, t]) => [renamed(k), t]));
  }
  v.inserts ??= [];
  for (const sc of Object.values(d.scenes)) {
    sc.cues ??= {};
    sc.camera ??= [];
    sc.elements = migrateElements(sc.elements ?? []) as typeof sc.elements;
    sc.background ??= defaultBackground();
    sc.timing ??= { source: 'clock', frames: {}, end: 30, words: 0 };
  }
  d.version = LESSON_VERSION;
  return d as LessonDoc;
};

/** Library docs (components, layouts, templates) have their own version. v1 is the first cut. */
export const LIBRARY_VERSION = 1;

export const migrateLibraryDoc = <T extends LibraryDoc | SceneTemplateDoc>(raw: unknown): T => {
  type Loose = { id?: string; version?: number; kind?: string; cues?: string[]; elements?: unknown[]; params?: unknown[]; size?: { w: number; h: number }; background?: unknown; camera?: unknown[] };
  const d = structuredClone(raw ?? {}) as Loose;
  if (!d.id || typeof d.id !== 'string') throw new Error('library doc has no id');
  if ((d.version ?? 1) > LIBRARY_VERSION) throw new Error(`library doc ${d.id} was saved by a newer editor (v${d.version}): update VO Studio`);
  d.cues ??= [];
  d.elements = migrateElements(d.elements ?? []);
  if (d.kind !== 'template') {
    d.params = (d.params ?? []).map((p) => (p && typeof p === 'object' ? migrateParamRaw(p as Record<string, unknown>) : p));
    d.size ??= { w: 1920, h: 1080 };
  } else {
    d.background ??= defaultBackground();
    d.camera ??= [];
  }
  d.version = LIBRARY_VERSION;
  return d as unknown as T;
};
