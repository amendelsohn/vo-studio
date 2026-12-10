import { existsSync } from 'node:fs';
import { emptyLibrary, type LessonDoc, type Library, type SceneDoc } from '../../src/doc/types';
import { COMMENT_RE, voTokens } from '../../src/doc/vo';
import { noteRuns, shown } from '../shared/note-md';
import { escapePct, type SceneSection } from '../shared/script-md';
import { sceneTarget, settleFrame } from '../shared/settle';
import { loadLesson, noSidecar, readSidecar, sidecarPath, type LoadedLesson } from './lessons';
import { lint } from './lint';
import { drawnScene } from './overview';

/**
 * What `vo-studio storyboard` (scripts/storyboard.mjs) reads: the video as the
 * editor finds it, and each scene's beats, one still per moment.
 */

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// What the sync writes and no render reads, so a script that only moved or had a heading retitled is in step: the
// script's path, the title from its file name, and of each scene what drawnScene leaves out.
const drawn = (l: LessonDoc) => ({ ...l, script: undefined, title: undefined, scenes: Object.fromEntries(Object.entries(l.scenes).map(([id, sc]) => [id, drawnScene(sc)])) });

/**
 * What `vo-studio sync` would change in the sidecar `disk` (as Remotion bundles
 * it: migrated, not synced) to make it `synced`, one line each. Empty when the
 * stills it renders show the script as it is.
 */
export const outOfStep = (disk: LessonDoc, synced: LessonDoc): string[] => {
  if (same(drawn(disk), drawn(synced))) return [];
  const out: string[] = [];
  const cues = (ids: string[]) => ids.map((c) => `@${c}`).join(', ');
  for (const id of synced.order) {
    const was = disk.order.includes(id) ? disk.scenes[id] : undefined;
    const now = synced.scenes[id].timing.frames;
    const added = was ? Object.keys(now).filter((c) => !(c in was.timing.frames)) : [];
    const gone = was ? Object.keys(was.timing.frames).filter((c) => !(c in now)) : [];
    if (!was) out.push(`scene ${id}: in the script, not in its staging`);
    else if (added.length || gone.length)
      out.push(`scene ${id}: ${[added.length ? `${cues(added)} in the script, not in its staging` : '', gone.length ? `${cues(gone)} in its staging, no longer in the script` : ''].filter(Boolean).join('; ')}`);
    else if (!same(drawnScene(was), drawnScene(synced.scenes[id]))) out.push(`scene ${id}: its staging no longer matches what the script times it to`);
  }
  for (const id of disk.order) if (!synced.order.includes(id)) out.push(`scene ${id}: in the staging, no longer in the script`);
  return out.length ? out : ['the scenes are in another order in the script'];
};

/**
 * Why `vo-studio check` calls the sidecar `disk` out of step with `synced`, one line each: what a render would get wrong
 * (`outOfStep`), or else what the sync rewrites that no render draws. The check holds the file to what the sync writes
 * byte for byte, so it catches a script changed outside the editor even where the renders wouldn't.
 */
export const whyOutOfStep = (disk: LessonDoc, synced: LessonDoc): string[] => {
  const off = outOfStep(disk, synced);
  if (off.length) return off;
  const out: string[] = [];
  if (disk.script !== synced.script) out.push(`the script is ${synced.script} now; the staging names ${disk.script}`);
  if (disk.title !== synced.title) out.push(`the title is "${synced.title}" now; the staging has "${disk.title}"`);
  for (const id of synced.order) {
    const was = disk.scenes[id];
    const now = synced.scenes[id];
    if (was.title !== now.title) out.push(`scene ${id}: heading "${now.title}" in the script, "${was.title}" in its staging`);
    const parts = [!same(was.cues, now.cues) ? 'its cue list' : '', !same(was.timing, now.timing) ? "its timing's word count, word frames or notes" : ''].filter(Boolean);
    if (parts.length) out.push(`scene ${id}: ${parts.join(' and ')}, which no render draws`);
  }
  return out.length ? out : ['nothing a render draws: the file is laid out as an older editor or a hand edit left it'];
};

/**
 * The video as the editor finds it, and what its sidecar on disk lacks of it (`outOfStep`). A render draws the
 * sidecar as it is on disk, so the storyboard and the editor's renders refuse a video while `off` has anything.
 */
export const lessonInStep = (id: string): { loaded: LoadedLesson; off: string[] } => {
  const side = sidecarPath(id);
  if (!existsSync(side)) throw new Error(noSidecar(id));
  const loaded = loadLesson(id);
  return { loaded, off: outOfStep(readSidecar(side), loaded.lesson) };
};

/**
 * The video to storyboard. Its script is found as the editor finds it
 * (`loadLesson`: the one that claims the video now, wherever the scripts folder has
 * it, and the one the sidecar names if two do). A sidecar out of step with
 * that script is refused, as `vo-studio check` refuses it: the stills are
 * renders, and a render draws the sidecar as it is on disk, so syncing it here
 * would put the script's new cues and scenes beside stills that lack them. So
 * is one with render errors (`lint`), as the editor's renders refuse it. The
 * lint's warnings come with it (something still playing as its scene ends, a
 * cue waiting on the shelf), for the page and the editor's job to show, as a
 * render's job shows them.
 */
export const storyboardLesson = (id: string): LoadedLesson & { warnings: string[] } => {
  const { loaded, off } = lessonInStep(id);
  if (off.length)
    throw new Error(
      [
        `${id}: its staging is out of step with ${loaded.lesson.script}, so its stills would not show the script as it is:`,
        ...off.map((l) => `  ${l}`),
        `Run \`vo-studio sync ${id}\` or open it in the editor, then make the storyboard again.`,
      ].join('\n'),
    );
  // As a render refuses them, in one line: an asset or library doc that isn't there draws nothing in the stills. Video
  // mode's Export storyboard flashes a failed job's first line, so the errors go on it.
  const { errors, warnings } = lint(loaded.lesson);
  if (errors.length)
    throw new Error(`Not making the storyboard of ${id}: ${errors.join('; ')}\nFix them in the editor (\`vo-studio check ${id}\` lists them too), then make the storyboard again.`);
  return { ...loaded, warnings };
};

/** The lint's warnings at the top of the page, or nothing when there are none. */
export const warningsHtml = (warnings: string[]): string =>
  warnings.length
    ? `<div class="warn"><strong>${warnings.length === 1 ? 'A warning' : `${warnings.length} warnings`} from the render lint, as a render of the video would give them:</strong><ul>${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>`
    : '';

/** How wide each still is rendered unless `--width` says otherwise: twice its column, so it is sharp when a click opens it full size. */
export const STILL_WIDTH = 960;
/** How wide a column of stills is at the least; a still asked for narrower gets a column its own width. */
export const STILL_COLUMN = 480;

/**
 * One still on the page, in its column, with its caption. A click on it opens it full size and another puts it back:
 * the image is the label of a checkbox just before it (`stillsCss`), so the page needs no script. The label keeps the
 * still's shape while it is open, so the page under it doesn't move. `name` is what a screen reader calls the checkbox
 * (its scene and cue).
 */
export const stillHtml = (id: string, jpeg: string, width: number, height: number, caption: string, name: string) => `
        <figure>
          <input type="checkbox" id="${id}" class="zoom" aria-label="Full size: ${esc(name).replace(/"/g, '&quot;')}">
          <label for="${id}" style="aspect-ratio: ${width} / ${height}" title="Click to open full size"><img src="data:image/jpeg;base64,${jpeg}" width="${width}" height="${height}" alt=""></label>
          <figcaption>
            ${caption}
          </figcaption>
        </figure>`;

/** The page's grid of stills, and the full-size view a click on one opens (`stillHtml`). */
export const stillsCss = (width: number) => `
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(${Math.min(width, STILL_COLUMN)}px, 1fr)); gap: 18px; }
  img { display: block; width: 100%; height: auto; }
  .zoom { position: absolute; opacity: 0; pointer-events: none; }
  .zoom + label { display: block; cursor: zoom-in; }
  .zoom:focus-visible + label { outline: 2px solid #b48cff; outline-offset: -2px; }
  .zoom:checked + label { cursor: zoom-out; }
  .zoom:checked + label::before { content: ''; position: fixed; inset: 0; z-index: 10; background: rgba(8, 10, 14, 0.92); }
  .zoom:checked + label img { position: fixed; inset: 0; z-index: 11; margin: auto; width: auto; height: auto; max-width: calc(100% - 32px); max-height: calc(100% - 32px); }`;

/**
 * What the page adds with script on; it works without: Enter on a still opens and shuts it, as Space does; opening a
 * still closes any other one open (Tab and Space reach the stills under it); and Escape closes the one open and puts the
 * focus back on it.
 */
export const stillsJs = `
document.addEventListener('change', (e) => {
  const t = e.target;
  if (!t.checked || !t.classList || !t.classList.contains('zoom')) return;
  for (const o of document.querySelectorAll('.zoom:checked')) if (o !== t) o.checked = false;
});
document.addEventListener('keydown', (e) => {
  const t = e.target;
  // Held down, or with Ctrl, Alt or Meta, it isn't a press of the still's: a repeat would open and shut it in turn.
  if (e.key === 'Enter' && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey && t && t.classList && t.classList.contains('zoom')) {
    e.preventDefault();
    t.click();
    return;
  }
  if (e.key !== 'Escape') return;
  for (const o of document.querySelectorAll('.zoom:checked')) {
    o.checked = false;
    o.focus({ preventScroll: true });
  }
});
`;

/** What is read of a heading or a visual note: its `%%…%%` comment markers hidden (Stage's VO strip hides them too). */
export { shown };

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A visual note on the page: its bold, italics and code drawn as such (noteRuns), not as marks, and its lines kept. */
export const noteHtml = (note: string): string =>
  noteRuns(note)
    .map((r) => {
      let h = esc(r.text).replace(/\n/g, '<br>');
      if (r.code) h = `<code>${h}</code>`;
      if (r.italic) h = `<em>${h}</em>`;
      return r.bold ? `<strong>${h}</strong>` : h;
    })
    .join('');

/** When the page was made, on this machine's clock, with its offset from UTC: "2026-10-11 14:05 UTC-07:00". */
export const madeAt = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const utc = `UTC${off < 0 ? '-' : '+'}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} ${utc}`;
};

/**
 * What the still at `i` says when it has no words under it: in a scene with no VO at all, that; after the scene's last
 * word, that none comes after it; otherwise that none comes before the next cue.
 */
export const noWords = (beats: Beat[], i = -1) =>
  !beats.some((b) => b.words.length) ? '(this scene has no VO)' : beats.slice(i + 1).some((b) => b.words.length) ? '(no VO before the next cue)' : '(no VO after it)';

const tc = (f: number, fps: number) => {
  const s = f / fps;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
};

/**
 * Each still's caption on the page, for a scene's beats: its cues and time, its visual notes (each drawn on its own, a
 * line each, and not one already up on the still before), and every word of its VO, since this is the page the VO is
 * reviewed on.
 */
export const captions = (beats: Beat[], fps: number): string[] => {
  let up = '';
  return beats.map((b, i) => {
    const notes = b.notes[0] === up ? b.notes.slice(1) : b.notes;
    up = b.notes.at(-1) ?? up;
    const cues = b.cue ? [...b.also, b.cue].map((c) => `@${esc(c)}`).join(', ') : '';
    return [
      `<div class="cue">${b.cue ? `${cues} · f${b.at} (${tc(b.at, fps)})` : 'scene start'}</div>`,
      notes.length ? `<div class="note">${notes.map(noteHtml).join('<br>')}</div>` : '',
      `<div class="vo">${esc(b.words.join(' ')) || `<span class="dim">${noWords(beats, i)}</span>`}</div>`,
    ]
      .filter(Boolean)
      .join('\n');
  });
};

/**
 * A scene's VO paragraphs as they read within the scene's whole VO, which is
 * what the timing reads (`sceneVO`, each paragraph as its file holds it,
 * `escapePct`): a comment that runs on from one paragraph
 * into the next (VO commented out with `%%`) is blanked in each, its line
 * breaks kept. Read one at a time by `voTokens`, they give the timing's words
 * and cues.
 */
const inScene = (texts: string[]): string[] => {
  const lines = texts
    .join('\n\n')
    .replace(COMMENT_RE, (m) => (m.includes('\n\n') ? m.replace(/[^\n]/g, '') : m))
    .split('\n');
  let at = 0;
  return texts.map((t) => {
    const n = t.split('\n').length;
    at += n + 1;
    return lines.slice(at - n - 1, at - 1).join('\n');
  });
};

export interface Beat {
  /** null: the scene before its first cue. */
  cue: string | null;
  /** The cue's frame. */
  at: number;
  /** The still's frame: where the cue's moves have settled, as Stage parks on it (the opening: `settle` frames in, before the first cue). */
  frame: number;
  /** The VO said while the still is up: each word said from its cue on, until the next still's cue. */
  words: string[];
  /**
   * The visual notes up on the still, in script order, as the script has them (comments hidden, bold and code still
   * marked, for noteHtml to draw): the ones that go on it, or when none do, the one already up.
   */
  notes: string[];
  /** Cues folded into this still, before `cue`: ones that come on its frame. */
  also: string[];
}

/**
 * Per scene: the beats to show, one still per moment, in time order. The scene before its first cue, then one per cue,
 * each with the VO said while it is up: a word goes under the latest still to have come by the frame it is said on
 * (the timing's word frames, so a take's timing when it has one). A lag moves the words said before its cue lands
 * under the still before; a lead moves the words said after it lands under it. Every word is under one still, in order.
 *
 * No visual note is lost. A paragraph's notes (and under the scene's last paragraph, the notes after it) go on the
 * still its first word is said under. A paragraph that is only cues has its first cue's, kept between the paragraphs
 * around it so the notes stay in script order, and one that is only a comment is no paragraph. A still with no note
 * of its own has the one already up.
 *
 * A cue's still is the frame Stage parks on for it (`settleFrame`), so a camera push or an entrance is shown landed,
 * not part way; `library` has the docs the scene's instances place, whose own beats count. A cue settles before the
 * next one comes, so the stills' frames are in the cues' order, and cues on one frame (two on one word) are one still
 * naming them all.
 *
 * The opening still is `settle` frames in, or the frame before the first cue when that comes sooner. It is no moment
 * of its own when no VO is said before the first cue and the cue comes `settle` frames in or sooner (on the first
 * word, or after a seam's lead): then its notes go on the first cue's. A first cue held back past that keeps the
 * scene's opening on screen a while, so it gets its still, with the words said before the cue (none after a lead).
 */
export const beatsOf = (sec: SceneSection, scene: SceneDoc, settle: number, library: Library = emptyLibrary()): Beat[] => {
  const open: Beat = { cue: null, at: 0, frame: 0, words: [], notes: [], also: [] };
  const cued: Beat[] = [];
  // The scene's words; each cue's word (its index in them); and each paragraph: the notes above it, and where it
  // starts, at its first word or, with no words, at its first cue.
  const toks: string[] = [];
  const tokOf = new Map<Beat, number>();
  const paras: { notes: string[]; tok?: number; cue?: Beat }[] = [];
  let pending: string[] = [];
  // A cue written twice is timed to the first.
  const seen = new Set<string>();
  const vo = inScene(sec.blocks.filter((b) => b.kind === 'vo').map((b) => escapePct(b.text)));
  let k = 0;
  for (const b of sec.blocks) {
    if (b.kind === 'note') {
      const text = shown(b.text);
      if (text) pending.push(text);
      continue;
    }
    if (b.kind !== 'vo') continue;
    const v = voTokens(vo[k++]);
    let cue: Beat | undefined;
    for (const c of v.cues) {
      const at = scene.timing.frames[c.id];
      if (at === undefined || seen.has(c.id)) continue;
      seen.add(c.id);
      const x: Beat = { cue: c.id, at, frame: 0, words: [], notes: [], also: [] };
      cued.push(x);
      tokOf.set(x, toks.length + c.tok);
      cue ??= x;
    }
    if (!v.toks.length && !cue) continue;
    paras.push(v.toks.length ? { notes: pending, tok: toks.length } : { notes: pending, cue });
    pending = [];
    toks.push(...v.toks);
  }
  (paras.at(-1)?.notes ?? open.notes).push(...pending);
  const target = sceneTarget(scene, library);
  for (const x of cued) x.frame = settleFrame(target, x.cue!);
  // In time order; cues on one frame in the order the text has them.
  const line = [open, ...[...cued].sort((a, b) => a.at - b.at || a.frame - b.frame)];
  // When each word is said: the timing's word frames, or for a sidecar without them, the frame of the latest cue
  // before it in the text.
  const said =
    scene.timing.wordFrames?.length === toks.length ? scene.timing.wordFrames : toks.map((_, g) => Math.max(0, ...cued.filter((x) => tokOf.get(x)! <= g).map((x) => x.at)));
  let up = 0;
  const under = toks.map((t, g) => {
    while (line[up + 1] && line[up + 1].at <= said[g]) up++;
    line[up].words.push(t);
    return up;
  });
  // Each paragraph's still; one that is only cues no later than the next with words, nor sooner than the one before.
  const on = paras.map((p) => (p.tok !== undefined ? under[p.tok] : line.indexOf(p.cue!)));
  for (let j = paras.length - 1, next = Infinity; j >= 0; j--) {
    if (paras[j].tok !== undefined) next = on[j];
    else on[j] = Math.min(on[j], next);
  }
  paras.forEach((p, j) => {
    if (j) on[j] = Math.max(on[j], on[j - 1]);
    line[on[j]].notes.push(...p.notes);
  });
  /** `x` folded into `into`, the still after it: its cues, words and notes go first. */
  const fold = (x: Beat, into: Beat) => {
    if (x.cue) into.also = [...x.also, x.cue, ...into.also];
    into.words = [...x.words, ...into.words];
    into.notes = [...x.notes, ...into.notes];
  };
  const cues = line.slice(1);
  const stills: Beat[] = [];
  for (const [j, x] of cues.entries()) {
    if (cues[j + 1]?.frame === x.frame) fold(x, cues[j + 1]);
    else stills.push(x);
  }
  const first = cues[0]?.at ?? Infinity;
  const keepOpen = !stills.length || open.words.length > 0 || first > settle;
  if (keepOpen) open.frame = Math.max(0, Math.min(settle, first - 1, scene.timing.end - 1));
  else fold(open, stills[0]);
  const kept = keepOpen ? [open, ...stills] : stills;
  let last = '';
  for (const x of kept) {
    const own = x.notes.filter((s, i, a) => !i || s !== a[i - 1]);
    x.notes = own.length ? own : last ? [last] : [];
    last = x.notes.at(-1) ?? '';
  }
  return kept;
};
