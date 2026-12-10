import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clipId, clipStarts } from '../../src/doc/flow';
import { voTokens } from '../../src/doc/vo';
import type { ExportInput, ExporterDef } from '../../src/plugin/server';
import { sceneVO, scenesOf } from '../shared/script-md';
import { loadLesson } from './lessons';

/**
 * A video's data for an exporter, as saved: the scenes it plays, where each
 * starts in the stitched video, and every spoken word with the frames it is
 * said over (from the take's alignment, else the word clock), and the core's
 * own exporters built on it: subtitles and a transcript.
 */

/** A word's last frame: the frame before the next one starts, held no longer than this many frames after it began. */
const HOLD = 45;

export const exportInput = (id: string): ExportInput => {
  const { lesson, script } = loadLesson(id);
  const sections = new Map(scenesOf(script).map((s) => [s.id, s]));
  const scenes: ExportInput['scenes'] = [];
  for (const { clip, start, dur } of clipStarts(lesson)) {
    if (clipId(clip.ref) !== null) continue;
    const sc = lesson.scenes[clip.ref];
    const section = sections.get(clip.ref);
    if (!sc) continue;
    const vo = section ? sceneVO(section) : '';
    const { toks } = voTokens(vo);
    const at = sc.timing.wordFrames ?? [];
    // Where the voice stops: the take's end, else the scene's end less its tail.
    const voiceEnd = Math.max(0, sc.timing.end - Math.round(sc.tail ?? 30));
    const words = toks.map((text, i) => {
      const from = at[i] ?? 0;
      const next = at[i + 1] ?? voiceEnd;
      return { text, from, to: Math.max(from + 1, Math.min(next, from + HOLD)) };
    });
    scenes.push({ id: clip.ref, title: sc.title, start, frames: dur, text: toks.join(' '), words, cues: { ...sc.timing.frames }, elements: sc.elements, audio: sc.audio?.src });
  }
  return { id: lesson.id, title: lesson.title, fps: lesson.fps, scenes };
};

/* --------------------------------------------------------------- subtitles */

export interface Caption {
  /** Seconds in the stitched video. */
  from: number;
  to: number;
  text: string;
}

/** A caption holds this many characters at most, on up to two lines of half that. */
const MAX_CHARS = 84;
/** A pause this long in the voice (frames) starts a new caption. */
const PAUSE = 20;

/**
 * The video's captions: its words grouped into phrases, each up to MAX_CHARS, broken at a sentence's end or a pause in
 * the voice where one comes, each on screen from its first word to its last. Times are in the stitched video.
 */
export const captionsOf = (input: ExportInput): Caption[] => {
  const out: Caption[] = [];
  for (const sc of input.scenes) {
    let cur: { from: number; to: number; words: string[] } | null = null;
    const flush = () => {
      if (cur) out.push({ from: (sc.start + cur.from) / input.fps, to: (sc.start + cur.to) / input.fps, text: cur.words.join(' ') });
      cur = null;
    };
    for (const w of sc.words) {
      const len = cur ? cur.words.join(' ').length + 1 + w.text.length : w.text.length;
      if (cur && (len > MAX_CHARS || w.from - cur.to > PAUSE)) flush();
      if (!cur) cur = { from: w.from, to: w.to, words: [] };
      cur.words.push(w.text);
      cur.to = w.to;
      // A sentence that has run a while ends its caption, so the next one opens on a capital.
      if (/[.!?]["')\]]?$/.test(w.text) && cur.words.join(' ').length > MAX_CHARS / 3) flush();
    }
    flush();
  }
  // A caption never runs under the next one.
  for (let i = 0; i < out.length - 1; i++) out[i].to = Math.min(out[i].to, out[i + 1].from);
  return out;
};

/** A caption's text on up to two lines, broken nearest the middle. */
const twoLines = (text: string): string => {
  if (text.length <= MAX_CHARS / 2) return text;
  const mid = text.length / 2;
  const spaces = [...text.matchAll(/ /g)].map((m) => m.index);
  if (!spaces.length) return text;
  const at = spaces.reduce((a, b) => (Math.abs(b - mid) < Math.abs(a - mid) ? b : a));
  return `${text.slice(0, at)}\n${text.slice(at + 1)}`;
};

const stamp = (s: number, sep: ',' | '.') => {
  const ms = Math.max(0, Math.round(s * 1000));
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`;
};

/**
 * A caption's text as each format can hold it. WebVTT escapes `&`, `<` and `>`. SRT has no escapes, and players read
 * `<` as the start of a tag (`a < b and c > d` turns bold): there they become `‹` and `›`. Either way a `-->` in the
 * words can't end the caption.
 */
const srtText = (text: string) => text.replace(/</g, '‹').replace(/>/g, '›');
const vttText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const toSrt = (caps: Caption[]): string => caps.map((c, i) => `${i + 1}\n${stamp(c.from, ',')} --> ${stamp(c.to, ',')}\n${srtText(twoLines(c.text))}\n`).join('\n');

export const toVtt = (caps: Caption[]): string => `WEBVTT\n\n${caps.map((c) => `${stamp(c.from, '.')} --> ${stamp(c.to, '.')}\n${vttText(twoLines(c.text))}\n`).join('\n')}`;

/**
 * The chapters of a video as a streaming site's description takes them: `0:00 Title` per scene. The first is at 0:00
 * whatever comes before it (a cold open): a site ignores a list that starts later.
 */
export const toChapters = (input: ExportInput): string =>
  input.scenes
    .map((sc, i) => {
      const s = i ? Math.floor(sc.start / input.fps) : 0;
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} ${sc.title}`;
    })
    .join('\n');

const writes = (outDir: string, name: string, text: string) => {
  const file = join(outDir, name);
  writeFileSync(file, text.endsWith('\n') ? text : `${text}\n`);
  return file;
};

/** The exporters every project has, before any plugin's. */
export const CORE_EXPORTERS: ExporterDef[] = [
  { id: 'subtitles.srt', label: 'Subtitles (SRT)', run: async (input, outDir) => [writes(outDir, `${input.id}.srt`, toSrt(captionsOf(input)))] },
  { id: 'subtitles.vtt', label: 'Subtitles (WebVTT)', run: async (input, outDir) => [writes(outDir, `${input.id}.vtt`, toVtt(captionsOf(input)))] },
  {
    id: 'transcript',
    label: 'Transcript and chapters',
    run: async (input, outDir) => [
      writes(outDir, `${input.id}.transcript.txt`, input.scenes.map((sc) => `${sc.title}\n\n${sc.text}`).join('\n\n')),
      writes(outDir, `${input.id}.chapters.txt`, toChapters(input)),
    ],
  },
  { id: 'timing.json', label: 'Word and cue timings (JSON)', run: async (input, outDir) => [writes(outDir, `${input.id}.timing.json`, JSON.stringify(input, null, 2))] },
];
