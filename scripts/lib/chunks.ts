/**
 * A video's stitched cut, in chunks that render on their own and join without re-encoding (scripts/render-video.ts).
 *
 * Chunks are frame ranges of the whole video composition (Ed-<Video>-Video, -master), never of a scene's own
 * composition, so the joined video is the video a straight render makes. They are cut at every clip's start and end,
 * so each transition is a chunk of its own, and a stretch longer than PIECE frames is cut every PIECE frames from its
 * clip's start. A crash costs one chunk, and each chunk starts with fresh browser tabs.
 *
 * A chunk's key is a hash of what it draws, not of where it sits: the clips it shows (each scene's drawn staging, the
 * library docs it places, its take's bytes), the frames of each it shows counted from the clip's start, the
 * transitions under it and how far into each, the ends fade where it reaches one, the frame size and rate, and the
 * renderer's code. A scene that gets longer moves every chunk after it, and none of them renders again. One edit to a
 * scene renders its chunks again and the transitions on either side.
 *
 * Not in the key: the files in public/ besides the takes (fonts, images, a plugin's assets). Changing one of those renders every
 * chunk again (render-video.ts compares them with the last run's), and so does --fresh.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { drawnScene } from '../../editor/server/overview';
import { clipStarts, videoDuration } from '../../src/doc/flow';
import type { LessonDoc, Library, SceneDoc, Transition } from '../../src/doc/types';

/** Frames in a chunk at the most: a crash costs no more, and the tabs drawing it start fresh. 30 s at 30 fps. */
export const PIECE = 900;
/** A cut every PIECE frames that would leave a chunk shorter than this next to another cut isn't made. */
export const MIN_PIECE = 30;
/**
 * How chunks are encoded, in every key: a chunk made otherwise can't join the others without re-encoding. Bump
 * `format` when what render-video.ts makes of a chunk changes.
 */
export const ENCODE = { format: 1, codec: 'h264-ts', audio: 'pcm_s16le', sampleRate: 48000 } as const;

export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

export interface Chunk {
  /** First frame of the video it draws. */
  from: number;
  /** The frame after its last. */
  to: number;
  key: string;
  /** For the log: the clips it shows, and which frames of the one when it shows one. */
  label: string;
  /** The scenes it shows (not coded clips), for checking their takes didn't change while it rendered. */
  scenes: string[];
}

/**
 * The library docs a scene draws through, nested ones too, with what doesn't change how they draw left out. Any
 * string in the scene that names a doc counts, so a doc placed in a slot (an instance's args) or an override counts as
 * well as an instance's own: a string that names one by chance only renders a chunk again that needn't.
 */
export const libraryOf = (scene: unknown, lib: Library): Record<string, unknown> => {
  const out = new Map<string, unknown>();
  const visit = (v: unknown) => {
    if (typeof v === 'string') {
      if (out.has(v)) return;
      const d = lib.components[v] ?? lib.layouts[v] ?? lib.templates?.[v];
      if (!d) return;
      out.set(v, { ...d, name: undefined, description: undefined, tags: undefined, folder: undefined });
      visit(d);
    } else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') Object.values(v).forEach(visit);
  };
  visit(scene);
  return Object.fromEntries([...out].sort(([a], [b]) => (a < b ? -1 : 1)));
};

/** What a clip draws, hashed: a scene's drawn staging, its library docs and its take's bytes; a coded clip's id. */
export const clipKey = (lesson: LessonDoc, ref: string, lib: Library, takes: Record<string, string | null>): string => {
  if (ref.startsWith('comp:')) return sha256(JSON.stringify({ coded: ref }));
  const sc: SceneDoc | undefined = lesson.scenes[ref];
  if (!sc) return sha256(JSON.stringify({ missing: ref }));
  return sha256(JSON.stringify({ scene: drawnScene(sc), lib: libraryOf(sc, lib), take: sc.audio ? (takes[sc.audio.src] ?? null) : null }));
};

const presentation = (t: Transition) => ({ kind: t.kind, direction: t.direction ?? 'from-right', dur: t.dur });

export interface PlanInput {
  lesson: LessonDoc;
  library: Library;
  /** The composition's frame: 1920x1080 for Ed-<Video>-Video, 2560x1440 for -master. */
  width: number;
  height: number;
  /** bundleCodeHash() of the render's bundle. */
  code: string;
  /** Each take a scene plays (`scene.audio.src`), by its sha256; null for one that isn't there. */
  takes: Record<string, string | null>;
}

/** The video's chunks in order, with its length. Their lengths add up to it. */
export const planChunks = ({ lesson, library, width, height, code, takes }: PlanInput): { total: number; chunks: Chunk[] } => {
  const total = videoDuration(lesson);
  const clips = clipStarts(lesson);
  const keys = clips.map((c) => clipKey(lesson, c.clip.ref, library, takes));
  const within = (f: number) => Math.min(total, Math.max(0, f));
  const cuts = new Set([0, total]);
  for (const c of clips) {
    cuts.add(within(c.start));
    cuts.add(within(c.start + c.dur));
  }
  // Long stretches cut every PIECE frames from their clip's start: where they fall moves with nothing but that clip.
  for (const c of clips)
    for (let f = c.start + PIECE; f < c.start + c.dur - MIN_PIECE; f += PIECE) if ([...cuts].every((x) => Math.abs(x - f) >= MIN_PIECE)) cuts.add(f);
  const at = [...cuts].sort((a, b) => a - b);
  const fade = lesson.video.endsFade;
  const chunks: Chunk[] = [];
  for (let n = 0; n + 1 < at.length; n++) {
    const [a, b] = [at[n], at[n + 1]];
    const parts: unknown[] = [];
    const shown: string[] = [];
    clips.forEach((c, i) => {
      // The transition into clip i plays over its first frames, the clip before it held under them.
      if (c.transition && a < c.start + c.transition.dur && b > c.start) parts.push({ transition: presentation(c.transition), from: a - c.start, to: b - c.start });
      if (a < c.start + c.dur && b > c.start) {
        parts.push({ clip: keys[i], from: a - c.start, to: b - c.start });
        shown.push(c.clip.ref);
      }
    });
    // DocVideo's EndsFade: black over the first `fade` frames and the last, counted from the end.
    if (fade > 0 && a <= fade) parts.push({ fadeIn: fade, from: a, to: Math.min(b, fade + 1) });
    if (fade > 0 && b > total - 1 - fade) parts.push({ fadeOut: fade, from: total - a, to: total - b });
    const one = clips.find((c) => c.clip.ref === shown[0]);
    const label = shown.length === 1 && one ? `${shown[0]} ${a - one.start}–${b - one.start}` : shown.join(' → ');
    chunks.push({
      from: a,
      to: b,
      key: sha256(JSON.stringify({ encode: ENCODE, width, height, fps: lesson.fps, code, parts })),
      label,
      scenes: shown.filter((r) => !r.startsWith('comp:')),
    });
  }
  return { total, chunks };
};

const walk = (dir: string, keep: (rel: string) => boolean, root = dir, out: string[] = []): string[] => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    const rel = relative(root, p);
    if (e.isDirectory()) walk(p, keep, root, out);
    else if (e.isFile() && keep(rel)) out.push(rel);
  }
  return out;
};

/**
 * The code a render draws with, hashed: each file its bundle was built from, as the bundle's source map lists them
 * (the renderer, the packages it takes in, the project's config and plugins), and `also` (what shapes the bundle
 * without being in it). A file no render draws with (a script, a plugin's server half, a test, the docs) changes
 * nothing. Each is named from the package or the project, a package's own from its node_modules folder, never by
 * where they are on the disk, so the same code in another folder keeps the chunks. With no source map, or one whose
 * files can't be found (the entry point among them), the bundle itself: it holds the content too, so then every save
 * renders every chunk again, which is slow but never wrong.
 */
export const bundleCodeHash = (bundleDir: string, roots: { pkg: string; project: string }, also: string[] = []): string => {
  const h = createHash('sha256');
  const whole = () => h.update(readFileSync(join(bundleDir, 'bundle.js'))).digest('hex');
  const map = join(bundleDir, 'bundle.js.map');
  if (!existsSync(map)) return whole();
  // Webpack names each source from its context: the folder of the package's package.json, as Remotion's bundle() sets it.
  const sources = (JSON.parse(readFileSync(map, 'utf8')) as { sources?: string[] }).sources ?? [];
  const files = [...new Set([...sources.map((src) => resolve(roots.pkg, src)), ...also])].filter((f) => existsSync(f) && statSync(f).isFile());
  if (!files.includes(join(roots.pkg, 'src', 'index.ts'))) return whole();
  const inside = (root: string, f: string) => {
    const rel = relative(root, f);
    return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : null;
  };
  const name = (f: string) => {
    const nm = f.lastIndexOf(`${sep}node_modules${sep}`);
    if (nm >= 0) return f.slice(nm + 1);
    const own = inside(roots.project, f);
    if (own) return `project/${own}`;
    const pkg = inside(roots.pkg, f);
    return pkg ? `vo-studio/${pkg}` : f;
  };
  const named = files.map((f) => [name(f), f] as const).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [n, f] of named) h.update(n).update('\0').update(readFileSync(f)).update('\0');
  return h.digest('hex');
};

/** Every file in public/ but the takes (public/vo/), by its size and change time. */
export const assetStamps = (pub: string): Record<string, string> =>
  Object.fromEntries(
    walk(pub, (rel) => !rel.startsWith(`vo/`))
      .sort()
      .map((rel) => {
        const st = statSync(join(pub, rel));
        return [rel, `${st.size}:${Math.round(st.mtimeMs)}`];
      }),
  );

/**
 * The files of `before` that are gone or changed in `now`: a chunk rendered then may have drawn them as they were.
 * A file added since changes nothing rendered before it was there.
 */
export const changedAssets = (before: Record<string, string>, now: Record<string, string>): string[] => Object.keys(before).filter((rel) => now[rel] !== before[rel]);
