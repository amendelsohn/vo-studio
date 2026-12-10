import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { COMMENT_RE, TAG_RE, heardText, isTagged, lineWords } from '../../src/doc/vo';
import { projectConfig } from '../../src/plugin/registry';
import { PKG, PROJECT, REPO, SCRIPTS_DIR, TSX, fromRepo, isScriptName, repoRel } from './paths';
import { REVIEWED, escapePct, lessonFromFileName, lineKind, parseScript, scenesOf, voKey, type SceneSection, type ScriptBlock, type ScriptDoc } from '../shared/script-md';
import { lineKey } from '../shared/lock';

export { lineKey };

/**
 * Which VO lines the author has approved, for a project that switches the review workflow on (`review.approvals`):
 * a line is approved if it is in the project's file of approved lines, sits above a `--- reviewed at`
 * marker, or was last changed in a commit with no AI `Co-Authored-By` trailer.
 *
 * Blame here is marker-blind and move-aware: `%%…%%` comment markers (the
 * editor's cue and scene markers) are stripped before git compares versions,
 * and moved lines keep their commit. So placing a cue in a line, or dragging a
 * scene, never changes who wrote the words: an AI draft stays a draft after
 * the author cues it and commits, and the author's lines stay the author's after an agent does.
 *
 * The editor shows this as a badge per VO paragraph. The locked editor
 * (VO_STUDIO_LOCKED=1) also uses it to refuse changes to approved lines.
 */
export type Approval = 'approved' | 'draft' | 'uncommitted' | 'changed' | 'mixed';

/** A Co-Authored-By trailer naming an AI tool (a human co-author is not one). */
export const AI_TRAILER = /^co-authored-by:.*\b(claude|anthropic|codex|openai|gpt|copilot|gemini|cursor|aider)\b/im;

/** The words of a line, without markers or extra spaces: what approval is about. */
export const norm = (s: string) => s.replace(/%%[\s\S]*?%%/g, '').replace(/\s+/g, ' ').trim();

/**
 * A line as blame sees it: markers out, everything else exact, a trailing \r
 * included. The lock compares this, not `norm`, because blame is not
 * whitespace-blind: a line with one space collapsed is a new line to git, and
 * would lose its author. It is the blame filter's own function (`lineWords`).
 */
export const bare = lineWords;

/**
 * Line numbers (1-based) of the spoken lines: the ones the parser puts in a
 * scene's VO paragraphs, the plain lines it holds in a note or a list item
 * only because a `%%` there runs a comment on past it (`foldedLines`), which
 * Obsidian shows as VO when it doesn't read that `%%` as one, and the raw lines
 * Obsidian shows as paragraph text (`rawShown`). Approval is about these only;
 * a line in Open flags, a list, a fenced block or the preamble is not VO,
 * whoever wrote it.
 */
export const voLineNumbers = (text: string): Set<number> => {
  const out = new Set<number>();
  const lines = text.split('\n');
  for (const s of scenesOf(parseScript(text))) {
    for (const b of s.blocks) if (b.kind === 'vo' && b.line) for (let n = b.line; n < b.line + (b.lines ?? 1); n++) out.add(n);
    for (const n of foldedLines(s, lines)) out.add(n);
    for (const n of rawShown(s, lines).keys()) out.add(n);
  }
  return out;
};

/**
 * The lines of scene `s` the parser holds in a note or a raw block (a list item,
 * a heading, a table row) only because a `%%` on it opens a comment the parser
 * reads on past the block's own end, to the next `%%` (`> see \`%%\``, then a
 * paragraph): each line of a paragraph that starts, after a blank line, with a
 * line the parser reads as VO. Obsidian reads them as VO paragraphs when it
 * doesn't read that `%%` as a comment (in inline code, after a backslash). Not
 * a fenced block's lines, which are code to both, nor a line a note or a list
 * item runs on to.
 */
const foldedLines = (s: SceneSection, lines: string[]): number[] => {
  const out: number[] = [];
  for (const b of s.blocks) {
    if (b.kind === 'vo' || !b.line || isFence(lines[b.line - 1]) || /^\s*(~~~|<!--)/.test(lines[b.line - 1])) continue;
    let fence = false;
    let blank = false;
    let plain = false;
    for (let n = b.line + 1; n < b.line + (b.lines ?? 1); n++) {
      const l = lines[n - 1] ?? '';
      if (fence || isFence(l)) {
        fence = fence !== isFence(l);
        plain = false;
        continue;
      }
      if (!l.trim()) {
        blank = true;
        continue;
      }
      plain = lineKind(l) === 'vo' && (plain || blank);
      blank = false;
      if (plain) out.push(n);
    }
  }
  return out;
};

/**
 * The lines of scene `s` the parser reads as raw that Obsidian shows as text, each with the columns of it Obsidian
 * hides as HTML (`[from, to)`, 0-based): each raw line of a paragraph as Obsidian reads one (`blockAt`), as a line a
 * paragraph goes on over (a list item from 2, which can't start a list there, or a `|` line with no delimiter row under
 * it); and an HTML comment's last line with words after its `-->`. Not a list, a table or a paragraph a list item holds
 * (under one, as far in as its text: `inListItem`), which are lists and tables to both, nor a note.
 */
const rawShown = (s: SceneSection, lines: string[]): Map<number, [number, number][]> => {
  const out = new Map<number, [number, number][]>();
  const blocks = s.blocks.filter((b) => b.line);
  if (!blocks.length) return out;
  const top = (blocks[0].line as number) - 1;
  const last = blocks[blocks.length - 1];
  const body = lines.slice(top, (last.line as number) - 1 + (last.lines ?? 1));
  const raw = new Set<number>();
  for (const b of blocks) if (b.kind === 'raw') for (let n = b.line as number; n < (b.line as number) + (b.lines ?? 1); n++) raw.add(n - 1 - top);
  for (let i = 0; i < body.length; i++) {
    const l = body[i];
    const b = blockAt(body, i);
    if (HTML_OPEN.test(l) && !b.block && raw.has(b.z)) {
      // Raw HTML to the line holding `-->`, its own too: what follows the `-->` there shows, but another comment.
      // `<!-->` and `<!--->` are whole comments (`commentEnd`).
      const z = body[b.z];
      const e = z.indexOf('-->', b.z === i ? commentEnd(z) : 0) + 3;
      const hide: [number, number][] = [[0, e]];
      for (let c = z.indexOf('<!--', e); c >= 0; c = z.indexOf('<!--', c)) {
        const end = z.indexOf('-->', c + 2);
        hide.push([c, end < 0 ? z.length : end + 3]);
        c = end < 0 ? z.length : end + 3;
      }
      if (/[\p{L}\p{N}]/u.test([...z].filter((_, c) => !hide.some(([x, y]) => c >= x && c < y)).join(''))) out.set(top + b.z + 1, hide);
    } else if (b.read && !alone(l) && !depthOf(l) && !ITEM.test(l) && !tableAt(body, i) && !inListItem(body, i)) {
      for (let k = i; k <= b.z; k++) if (raw.has(k)) out.set(top + k + 1, []);
    }
    i = b.z;
  }
  return out;
};

/** A GFM table's cells in a row: its pipes not escaped, less one at each end. */
const cells = (l: string) => l.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/);
/**
 * Whether a table starts at line `i`: a delimiter row under it, with a pipe, as many cells as it has. One that would
 * break into a paragraph is read as the paragraph's, so new words in it need the tag.
 */
const tableAt = (lines: string[], i: number): boolean => {
  const d = lines[i + 1];
  return d !== undefined && d.includes('|') && cells(d).every((c) => /^\s*:?-+:?\s*$/.test(c)) && cells(d).length === cells(lines[i]).length;
};
/**
 * Whether a paragraph at line `i` (after a blank line or a block's end) is a list item's: indented, under a list item
 * with nothing less indented between, and as far in as the item's content column (its marker and the spaces after
 * it, one if five or more or none follow) where a blank line is above it or above any line between: there a line
 * less far in ends the item, and CommonMark reads it as a paragraph of its own. A tab after the marker counts as in.
 */
const inListItem = (lines: string[], i: number): boolean => {
  if (!/^\s/.test(lines[i])) return false;
  for (let k = i - 1; k >= 0; k--) {
    if (!lines[k].trim() || /^\s/.test(lines[k])) continue;
    const m = /^(?:[-*+]|\d{1,9}[.)])( *)(\t?)/.exec(lines[k]);
    if (!m || !ITEM.test(lines[k])) return false;
    if (m[2]) return true;
    const w = m[0].length - (m[1].length > 4 || !lines[k].slice(m[0].length).trim() ? m[1].length - 1 : 0);
    for (let j = k + 1; j <= i; j++) if (lines[j].trim() && !lines[j - 1].trim() && columns(lines[j]) < w) return false;
    return true;
  }
  return false;
};
/** How far in a line starts, in columns: a tab to the next multiple of four. */
const columns = (l: string) => [.../^[ \t]*/.exec(l)![0]].reduce((c, ch) => (ch === '\t' ? c + 4 - (c % 4) : c + 1), 0);

/**
 * A VO line (1-based) as a listener gets it, in one reading (`Reading`). `text`:
 * the line as the parser reads it (`b.text`, its `%\%` and line-start escapes
 * undone). `heard`: what is heard of it in that reading, by `heardText`: empty
 * for a line wholly inside a comment, and without the NEW VO tag. `visible`: the
 * same with the tag left in, so whether the tag is seen. `close`: where in
 * `text` a comment that a line above opened closes, or -1 when the line starts
 * outside every comment. `seen`: the line as written, as Obsidian shows it: its
 * scene's VO lines as the file has them, comments out, the tag left in.
 * Obsidian shows `%\%` as text, so a comment the editor reads through an
 * escaped `%%` is one it doesn't hide.
 */
export interface VoLine {
  text: string;
  heard: string;
  visible: string;
  close: number;
  seen: string;
}

/**
 * How a VO paragraph's `%%`s are read. `editor`: as its file holds it
 * (`escapePct`), which is how the word clock, the teleprompter and the aligner
 * read it (`sceneVO`): a `%%` the paragraph leaves over, before a marker or at
 * its end, is literal, and a cue or scene marker is whole. `obsidian`: its lines
 * as the file has them, as Obsidian pairs them (`obsidianPct`, over the
 * scene's lines, notes and all): every `%%` top down, a marker's too, but none
 * in inline code or after a backslash, and `%\%` as text. The two part where a
 * `%%` typed as it is, not written by the editor, is left over before a marker:
 * Obsidian pairs it with the marker's first `%%` and hides what lies between;
 * and where the parser reads a `%%` Obsidian doesn't as a comment (one in a
 * note's inline code, `> see \`%%\``), which shifts every pair below it and can
 * fold paragraphs into the note that Obsidian shows as VO (`foldedLines`). And
 * Obsidian shows some lines the parser reads as raw as paragraph text
 * (`rawShown`): `2. words` under a paragraph, a `|` line that starts no table,
 * words after an HTML comment's `-->`.
 */
export type Reading = 'editor' | 'obsidian';

/**
 * Each VO line of `md` in one reading (`Reading`; the editor's, as `sceneVO`
 * reads it, unless told otherwise), in order: each scene's VO paragraphs (the
 * parser's; a fence inside a `%%` comment is hidden text, and its lines stay in
 * the paragraph). The editor's: each paragraph read that way, joined, read as
 * one text. Obsidian's: the scene's lines as the file has them, read as Obsidian
 * pairs their `%%`s, with the lines it shows as VO the parser folds into a note
 * (`foldedLines`) or reads as raw (`rawShown`). A `%%` comment, even one
 * spanning lines or paragraphs, hides what is inside it, and a comment never
 * runs past its scene.
 */
export const voReading = (md: string, reading: Reading = 'editor'): Map<number, VoLine> => {
  const lines = md.split('\n');
  const out = new Map<number, VoLine>();
  for (const s of scenesOf(parseScript(md))) {
    const text = sceneLines(s, lines, (b) => b.text);
    const read = reading === 'editor' ? readScene(text, sceneLines(s, lines, (b) => escapePct(b.text)), lines) : obsidianScene(s, text, lines);
    for (const [n, l] of read) out.set(n, l);
  }
  return out;
};

/**
 * A scene's VO lines in order, a paragraph's text (`text`) split into its
 * lines: `parts`, with '' between paragraphs, and `nums`, each one's line in
 * the file (1-based; 0 between paragraphs). A paragraph whose text has
 * another count of lines than the file gives it reads as the file has it.
 */
const sceneLines = (s: SceneSection, lines: string[], text: (b: ScriptBlock) => string): { nums: number[]; parts: string[] } => {
  const nums: number[] = [];
  const parts: string[] = [];
  for (const b of s.blocks) {
    if (b.kind !== 'vo' || !b.line) continue;
    if (parts.length) {
      parts.push('');
      nums.push(0);
    }
    const count = b.lines ?? 1;
    const own = text(b).split('\n');
    for (let k = 0; k < count; k++) {
      parts.push(own.length === count ? own[k] : (lines[b.line + k - 1] ?? ''));
      nums.push(b.line + k);
    }
  }
  return { nums, parts };
};

/** An offset `o` in line `r` as a reading takes it, in the parser's line `t`: a reading only adds characters to it (an escape's backslash). */
const back = (r: string, t: string, o: number) => {
  let j = 0;
  for (let i = 0; i < o && i < r.length; i++) if (r[i] === t[j]) j++;
  return j;
};

/**
 * Each of a scene's VO lines as `VoLine` reads it: `text` from the parser's lines, the rest from the same lines as
 * the reading takes them (`read`), their comments read over the scene's lines joined.
 */
const readScene = (text: { parts: string[] }, { nums, parts }: { nums: number[]; parts: string[] }, lines: string[]): Map<number, VoLine> => {
  const out = new Map<number, VoLine>();
  const blank = (t: string) => t.replace(COMMENT_RE, (m) => m.replace(/[^\n]/g, '')).split('\n');
  const joined = parts.join('\n');
  const comments = [...joined.matchAll(COMMENT_RE)].map((m) => [m.index, m.index + m[0].length]);
  const heard = heardText(joined).split('\n');
  const visible = blank(joined);
  const seen = blank(nums.map((n) => (n ? (lines[n - 1] ?? '') : '')).join('\n'));
  let at = 0;
  parts.forEach((r, i) => {
    const c = comments.find(([a, z]) => a < at && z > at);
    const t = text.parts[i];
    if (nums[i]) out.set(nums[i], { text: t, heard: heard[i], visible: visible[i], close: c ? back(r, t, c[1] - at) : -1, seen: seen[i] });
    at += r.length + 1;
  });
  return out;
};

/**
 * Each of scene `s`'s VO lines as Obsidian shows it (`Reading`): its VO paragraphs' lines (`text`, as the parser reads
 * them), the lines it folds into a note (`foldedLines`) and the raw lines Obsidian shows as text (`rawShown`), each as
 * the file has it with what Obsidian hides out: an HTML comment, and its `%%` comments, read over all the scene's
 * lines, notes and raw blocks too, by `obsidianPct`, from the scene's first block down. A `%%` nothing in the scene
 * closes is text here, as in the editor's reading: Obsidian pairs it with one past the scene, which `strayPct` reads
 * (`pct`).
 */
const obsidianScene = (s: SceneSection, text: { nums: number[]; parts: string[] }, lines: string[]): Map<number, VoLine> => {
  const out = new Map<number, VoLine>();
  const blocks = s.blocks.filter((b) => b.line);
  if (!blocks.length) return out;
  const top = (blocks[0].line as number) - 1;
  const last = blocks[blocks.length - 1];
  const body = lines.slice(top, (last.line as number) - 1 + (last.lines ?? 1));
  // Per line of `body`, the columns its comments cover: [from, to), and whether the comment opened on a line above.
  const hid = body.map(() => [] as [number, number, boolean][]);
  const { at } = obsidianPct(body);
  for (let k = 0; k + 1 < at.length; k += 2) {
    const [[a, c], [z, e]] = [at[k], at[k + 1]];
    for (let i = a; i <= z; i++) hid[i].push([i === a ? c : 0, i === z ? e + 2 : Infinity, i > a]);
  }
  const parser = new Map(text.nums.map((n, i) => [n, text.parts[i]]));
  const shown = rawShown(s, lines);
  for (const n of [...new Set([...text.nums.filter(Boolean), ...foldedLines(s, lines), ...shown.keys()])].sort((x, y) => x - y)) {
    const raw = lines[n - 1] ?? '';
    const h = [...(hid[n - 1 - top] ?? []), ...(shown.get(n) ?? []).map(([x, y]): [number, number, boolean] => [x, y, false])];
    const visible = [...raw].filter((_, c) => !h.some(([x, y]) => c >= x && c < y)).join('');
    const t = parser.get(n) ?? raw;
    const open = h.find(([, , above]) => above);
    out.set(n, { text: t, heard: visible.replace(TAG_RE, ''), visible, close: open ? back(raw, t, Math.min(open[1], raw.length)) : -1, seen: visible });
  }
  return out;
};

/** What a listener hears of each VO line (1-based): `voReading`'s `heard`, in the editor's reading or `reading`. */
export const spokenByLine = (md: string, reading: Reading = 'editor'): Map<number, string> => new Map([...voReading(md, reading)].map(([n, l]) => [n, l.heard]));

/** The words heard in `md` (in the editor's reading, or `reading`) on lines without the NEW VO tag: heard there, they are not new in a save of it. */
export const heardUntagged = (md: string, reading: Reading = 'editor'): Set<string> => {
  const lines = md.split('\n');
  return new Set([...voReading(md, reading)].flatMap(([n, l]) => (isTagged(lines[n - 1]) ? [] : [l.heard])));
};

/**
 * The first VO line of `next` with words (letters or digits) new to what is
 * heard (not heard untagged in `before`) that doesn't carry the NEW VO tag
 * where it is seen: first in the line's words, and outside every comment as
 * the line is heard. The locked editor tags every such line (`tagNewVO`); one
 * it couldn't is refused, so a line it placed wrong is never saved as the
 * author's. A line `before` has as it is, seen the same (its tag shown or
 * hidden as it was), is not this save's doing. In the editor's reading, which
 * the tagging follows, or `reading`: in Obsidian's, a `%%` typed before a
 * marker pairs with the marker's first half, and a tag at the start of the
 * marker's line is inside that comment; below a `%%` only one of the two
 * reads as a comment, every pair shifts; and a paragraph the parser folds
 * into a note (`foldedLines`) or a line it reads as raw that Obsidian shows as
 * text (`rawShown`) is VO, which the tagging doesn't reach.
 */
export const untaggedNewVO = (before: string, next: string, reading: Reading = 'editor'): string | undefined => {
  const had = heardUntagged(before, reading);
  const was = before.split('\n');
  const same = new Set([...voReading(before, reading)].map(([n, l]) => `${was[n - 1]}\n${l.visible}`));
  const lines = next.split('\n');
  for (const [n, l] of voReading(next, reading)) {
    if (!/[\p{L}\p{N}]/u.test(norm(l.heard)) || had.has(l.heard) || same.has(`${lines[n - 1]}\n${l.visible}`)) continue;
    if (!isTagged(lines[n - 1]) || !/^\s*\[NEW VO[^\]\n]*\]/.test(l.visible)) return lines[n - 1];
  }
};

/**
 * The same, as Obsidian shows the file (`seen`): the first VO line of `next`
 * showing words there (letters or digits) that `before` neither shows without
 * the tag first nor hears on an untagged line, and that doesn't show the NEW
 * VO tag first. A backstop to `untaggedNewVO` in Obsidian's reading, looser
 * about which words are new. Words are compared without `%` and backslashes,
 * which the editor writes escaped or not by where a line sits in its
 * paragraph. A line `before` has as it is, shown the same, is not this save's
 * doing. Read scene by scene, as the parser reads a comment, so the author's
 * own stray `%%` in a title or another scene doesn't hold up an agent's save
 * below it.
 */
export const unseenNewVO = (before: string, next: string): string | undefined => {
  const words = (s: string) => s.replace(TAG_RE, '').replace(/[\\%]/g, '').replace(/\s+/g, ' ').trim();
  const was = before.split('\n');
  const had = new Set<string>();
  const same = new Set<string>();
  const tagFirst = (seen: string) => /^\s*\[NEW VO[^\]\n]*\]/.test(seen);
  for (const [n, l] of voReading(before)) {
    if (!tagFirst(l.seen)) had.add(words(l.seen));
    if (!isTagged(was[n - 1])) had.add(words(l.heard));
    same.add(`${was[n - 1]}\n${l.seen}`);
  }
  const lines = next.split('\n');
  for (const [n, l] of voReading(next)) {
    const w = words(l.seen);
    if (!/[\p{L}\p{N}]/u.test(w) || had.has(w) || same.has(`${lines[n - 1]}\n${l.seen}`)) continue;
    if (!tagFirst(l.seen)) return lines[n - 1];
  }
};

const isFence = (line: string) => line.trim().startsWith('```');
const opensHtmlComment = (line: string) => line.trim().startsWith('<!--') && !line.trim().slice(4).includes('-->');

/** Where a `%%` sits in a run of lines: [line, column], both 0-based. */
type At = [number, number];

/**
 * The `%%` of `lines` that open or close a comment, read top down from outside
 * every comment as the parser reads a section's body. A fenced block (opened
 * outside a comment, and closed by a later line) is code, and an HTML comment
 * over several lines (opened outside one, and running to its `-->` or the end)
 * is raw HTML: the `%%` in them are none. Every other `%%` opens or closes,
 * whatever is around it. All of them, a last one nothing below closes too,
 * which the editor reads as text. Each fenced block it reads goes in `fences`:
 * its opening line and the line that closes it.
 */
const parserPct = (lines: string[], fences: [number, number][] = []): At[] => {
  const at: At[] = [];
  let fence = false;
  let html = false;
  lines.forEach((l, i) => {
    const open = at.length % 2 === 1;
    if (fence) {
      fence = !isFence(l);
      if (!fence) fences[fences.length - 1][1] = i;
    } else if (html) html = !l.includes('-->');
    else if (!open && isFence(l) && lines.slice(i + 1).some(isFence)) {
      fence = true;
      fences.push([i, -1]);
    }
    else if (!open && opensHtmlComment(l)) html = true;
    else for (const m of l.matchAll(/%%/g)) at.push([i, m.index]);
  });
  return at;
};

/**
 * Inline HTML as CommonMark reads it from a `<` (a tag, a closing tag, a
 * comment, a processing instruction, a declaration, CDATA), and an autolink (a
 * URI or an email address in `<>`).
 */
const INLINE_HTML = new RegExp(
  [
    '<!-->|<!--->|<!--[\\s\\S]*?-->',
    '<\\?[\\s\\S]*?\\?>',
    '<![A-Za-z][^>]*>',
    '<!\\[CDATA\\[[\\s\\S]*?\\]\\]>',
    '<[A-Za-z][A-Za-z0-9-]*(?:\\s+[A-Za-z_:][\\w.:-]*(?:\\s*=\\s*(?:[^\\s"\'=<>`]+|\'[^\']*\'|"[^"]*"))?)*\\s*/?>',
    '</[A-Za-z][A-Za-z0-9-]*\\s*>',
    '<[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\\s<>]*>',
    "<[\\w.!#$%&'*+/=?^`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*>",
  ].join('|'),
  'y',
);
/** Where inline HTML or an autolink that starts at `c` in `text` ends, or -1. */
const htmlEnd = (text: string, c: number): number => {
  INLINE_HTML.lastIndex = c;
  return INLINE_HTML.test(text) ? INLINE_HTML.lastIndex : -1;
};

/**
 * Where the `%%` in `text` (a paragraph's lines joined) open or close a
 * comment as Obsidian reads them, read from outside a comment, and whether one
 * is still open at its end. Inside a comment, the next `%%` closes it, whatever
 * is around it. Outside, a backslash before ASCII punctuation makes it text
 * (`\%%` is a `%` and a `%`, as `%\%` is, which the editor writes for a stray
 * one), and inline code holds them off: a run of backticks to the next run of as
 * many in the paragraph, over its line breaks. A run nothing closes is text.
 * With `markup`, inline HTML, an autolink and `$$` math (to the next `$$`) hold
 * them off too, as code does: which of those Obsidian reads first, they or a
 * `%%`, is not known, so the check reads both ways.
 */
const pctIn = (text: string, markup: boolean): { at: number[]; open: boolean } => {
  const at: number[] = [];
  let open = false;
  for (let c = 0; c < text.length; ) {
    if (open) {
      const j = text.indexOf('%%', c);
      if (j < 0) break;
      at.push(j);
      open = false;
      c = j + 2;
    } else if (text[c] === '\\' && /[!-/:-@[-`{-~]/.test(text[c + 1] ?? '')) {
      c += 2;
    } else if (markup && text[c] === '<' && htmlEnd(text, c) > c) {
      c = htmlEnd(text, c);
    } else if (markup && text.startsWith('$$', c)) {
      const e = text.indexOf('$$', c + 2);
      c = e < 0 ? c + 2 : e + 2;
    } else if (text[c] === '`') {
      const n = /^`+/.exec(text.slice(c))![0].length;
      const runs = /`+/g;
      runs.lastIndex = c + n;
      let end = c + n;
      for (let m = runs.exec(text); m; m = runs.exec(text))
        if (m[0].length === n) {
          end = m.index + n;
          break;
        }
      c = end;
    } else if (text.startsWith('%%', c)) {
      at.push(c);
      open = true;
      c += 2;
    } else c++;
  }
  return { at, open };
};

/**
 * A fence as CommonMark opens one: up to three spaces, then three or more
 * backticks with none after them on the line, or three or more tildes. Four
 * spaces in, it is no fence (the parser's `isFence` reads it as one).
 */
const FENCE_OPEN = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;
/** Whether line `l` closes a fence opened with `run`: as many of its character or more, and nothing else but spaces. */
const closesFence = (l: string, run: string) => new RegExp(`^ {0,3}${run[0]}{${run.length},}\\s*$`).test(l);
/** An HTML block comment as CommonMark opens one: up to three spaces in. It runs to the line holding `-->`, its own too. */
const HTML_OPEN = /^ {0,3}<!--/;
/**
 * Where in line `l` to look for the `-->` that closes the comment its `<!--` opens: from that `<!--`'s dashes, so
 * `<!-->` and `<!--->` close on their own line, as CommonMark and HTML read them. The parser reads them as opening one
 * that runs on (script-md.ts `opensComment`), and so does the editor's reading here (`opensHtmlComment`).
 */
const commentEnd = (l: string) => l.indexOf('<!--') + 2;

const indentOf = (l: string) => /^ */.exec(l)![0].length;

/**
 * The last line of a ``` (or `~~~`) block that opens at line `i` of `lines`
 * four or more spaces in, or -1. `FENCE_OPEN` reads none there, but Obsidian
 * reads code: a fence if a list item holds it (in Open flags, `- **Proposed:**`,
 * a blank line, then a ``` four spaces in), else an indented code block. Read
 * only where it is code either way, whatever item holds it or none: after a
 * blank line, closed by a run of its character as long or longer exactly as far
 * in, every line to that one blank or at least as far in, and none between a
 * run that might close it.
 */
const indentedFence = (lines: string[], i: number): number => {
  const n = indentOf(lines[i]);
  const run = n >= 4 && i > 0 && !lines[i - 1].trim() ? FENCE_OPEN.exec(lines[i].slice(n))?.[1] : undefined;
  if (!run) return -1;
  const closing = new RegExp(`^ *${run[0]}{${run.length},}\\s*$`);
  for (let j = i + 1; j < lines.length; j++) {
    if (!lines[j].trim()) continue;
    if (indentOf(lines[j]) < n) return -1;
    if (closing.test(lines[j])) return indentOf(lines[j]) === n ? j : -1;
  }
  return -1;
};

/** A line's `>` markers (a note's, a quote's), all of them. */
const QUOTE = /^(?: {0,3}> ?)+/;
/** How many `>` a line is in. */
const depthOf = (l: string) => (QUOTE.exec(l)?.[0].match(/>/g) ?? []).length;
/** A line inside its `>` markers. */
const inner = (l: string) => l.replace(QUOTE, '');
/** A line with its `>` markers as spaces, so its columns stay. */
const unquote = (l: string) => l.replace(QUOTE, (m) => ' '.repeat(m.length));

const ATX = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const RULE_LINE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;
/** A list item's first line, and one with words after its marker (`ITEM_TEXT`: the number, if ordered). */
const ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const ITEM_TEXT = /^ {0,3}(?:[-*+]|(\d{1,9})[.)])[ \t]+\S/;
/** An HTML block CommonMark opens even under a paragraph (its kinds 1 to 6). */
const HTML_BLOCK = new RegExp(
  '^ {0,3}<(?:!--|\\?|![A-Za-z]|!\\[CDATA\\[|(?:pre|script|style|textarea)(?:[\\s>]|$)|/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\\s|/?>|$))',
  'i',
);

/**
 * Whether `t`, a line inside its `>` markers, ends the paragraph above it
 * rather than going on with it: blank, or a heading, fence, HTML block, rule,
 * setext underline or list item, which CommonMark starts there (an ordered one
 * only from 1, unless the paragraph is a list item's own). A line four or more
 * spaces in goes on with it.
 */
const interrupts = (t: string, list: boolean): boolean => {
  if (!t.trim() || ATX.test(t) || FENCE_OPEN.test(t) || HTML_BLOCK.test(t) || RULE_LINE.test(t) || SETEXT.test(t)) return true;
  const n = ITEM_TEXT.exec(t);
  return !!n && (n[1] === undefined || list || Number(n[1]) === 1);
};

/**
 * The last line of the paragraph that starts at line `i`. A line goes on with
 * it unless it `interrupts` it or opens a quote deeper than the paragraph's;
 * under a note, a line with no `>` goes on with the note's paragraph (a lazy
 * line), as one with fewer `>` does.
 */
const paraEnd = (lines: string[], i: number): number => {
  const depth = depthOf(lines[i]);
  const list = ITEM.test(inner(lines[i]));
  let z = i;
  for (let k = i + 1; k < lines.length; k++) {
    if (depthOf(lines[k]) > depth || interrupts(inner(lines[k]), list)) break;
    z = k;
  }
  return z;
};

/**
 * A line that is a block of its own where a block starts: a heading, a rule,
 * HTML, a fence in a note, or a line four or more spaces in (code); or a list
 * item that opens with one of those (its text one space past the marker).
 */
const alone = (l: string): boolean => {
  const t = inner(l);
  const own = (s: string) => /^(?: {4}| {0,3}\t)/.test(s) || ATX.test(s) || RULE_LINE.test(s) || HTML_BLOCK.test(s) || FENCE_OPEN.test(s);
  return own(t) || (ITEM.test(t) && own(t.replace(/^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]?/, '')));
};

/**
 * The block that starts at line `i`, outside every comment: its last line `z`,
 * and whether Obsidian reads its text for inline code and `%%` (`read`: a
 * paragraph, its lines as one text, or a line `alone`). Not read: a blank line,
 * a fence or an HTML comment opened there (`FENCE_OPEN`, `HTML_OPEN`, one line
 * or several), or a fence four or more spaces in (`indentedFence`). `block`: a
 * fence or HTML comment nothing below closes, which runs on to the end.
 */
const blockAt = (lines: string[], i: number): { z: number; read: boolean; block?: 'fence' | 'html' } => {
  const l = lines[i];
  const fence = FENCE_OPEN.exec(l);
  const html = !fence && HTML_OPEN.test(l);
  if (fence || html) {
    if (html && l.slice(commentEnd(l)).includes('-->')) return { z: i, read: false };
    for (let k = i + 1; k < lines.length; k++) if (fence ? closesFence(lines[k], fence[1]) : lines[k].includes('-->')) return { z: k, read: false };
    return { z: lines.length - 1, read: false, block: fence ? 'fence' : 'html' };
  }
  const code = indentedFence(lines, i);
  if (code > i) return { z: code, read: false };
  if (!l.trim()) return { z: i, read: false };
  return { z: alone(l) ? i : paraEnd(lines, i), read: true };
};

/**
 * The `%%` of `lines` that open or close a comment as Obsidian reads them,
 * block by block (`blockAt`), each paragraph's lines read as one text by
 * `pctIn`, a note's lazy lines with it: all of them, in `at`. `open`: the line
 * of a last one nothing in `lines` closes, which Obsidian pairs with the next `%%` further down the
 * file, hiding what lies between; -1 when every one pairs. Inside a comment,
 * the next `%%` closes it, in a block or not; the rest of its line and
 * paragraph is read on from there. A fence or an HTML comment opened outside a
 * comment holds them off and runs on until a line closes it, whether one does
 * in `lines` or not: past them, Obsidian runs it on down the file, over the
 * headings, to the next fence or `-->`. `block` is the one nothing in `lines`
 * closes, if any. `markup`: inline HTML, autolinks and `$$` math hold them off
 * too (`pctIn`). Not read: an indented code block (its lines read one by one
 * as text), a fence or code inside a note or under a list item's first line,
 * and HTML blocks but a comment.
 */
export const obsidianPct = (lines: string[], { markup = false } = {}): { at: At[]; open: number; block?: { kind: 'fence' | 'html'; line: number } } => {
  const at: At[] = [];
  let block: { kind: 'fence' | 'html'; line: number } | undefined;
  let open = false;
  /** Lines `a` to `z` as one text, from column `c` of line `a`. */
  const read = (a: number, c: number, z: number) => {
    const rows = lines.slice(a, z + 1).map((l, k) => (k ? unquote(l) : ' '.repeat(c) + unquote(l).slice(c)));
    const starts: number[] = [];
    rows.reduce((s, r) => (starts.push(s), s + r.length + 1), 0);
    const r = pctIn(rows.join('\n'), markup);
    for (const x of r.at) {
      let k = starts.length - 1;
      while (starts[k] > x) k--;
      at.push([a + k, x - starts[k]]);
    }
    open = r.open;
  };
  for (let i = 0; i < lines.length; i++) {
    if (open) {
      const j = lines[i].indexOf('%%');
      if (j < 0) continue;
      at.push([i, j]);
      const z = alone(lines[i]) ? i : paraEnd(lines, i);
      read(i, j + 2, z);
      i = z;
      continue;
    }
    const b = blockAt(lines, i);
    if (b.block) block = { kind: b.block, line: i };
    if (b.read) read(i, 0, b.z);
    i = b.z;
  }
  return { at, open: at.length % 2 ? at[at.length - 1][0] : -1, block };
};

/**
 * A line opening a block that may run on past a blank line: a fence, `$$` math, or HTML only its own end closes, in
 * a note or a list item (`- ````) or not.
 */
const RUNS_ON = /^[\s>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(?:```|~~~|\$\$|<(?:!--|\?|![A-Za-z]|!\[CDATA\[|(?:pre|script|style|textarea)(?:[\s>]|$)))/i;

/**
 * Whether line `l` may hold inline code that runs on over a line break: a run of backticks no run as long after it
 * on the line closes, read from its start as CommonMark reads code spans (a backslash before a backtick makes it
 * text). A line whose every run its line closes holds its code to itself, read from the paragraph's first line
 * down: each run pairs with the first as long after it, which is on its own line. With inline HTML or an autolink
 * on the line too, which may hold a backtick off, any backtick counts.
 */
const openTicks = (l: string): boolean => {
  if (!l.includes('`')) return false;
  if (/<[A-Za-z/!?]/.test(l)) return true;
  for (let c = 0; c < l.length; ) {
    if (l[c] === '\\') c += 2;
    else if (l[c] !== '`') c++;
    else {
      const n = /^`+/.exec(l.slice(c))![0].length;
      const runs = /`+/g;
      runs.lastIndex = c + n;
      let end = -1;
      for (let m = runs.exec(l); m; m = runs.exec(l))
        if (m[0].length === n) {
          end = m.index + n;
          break;
        }
      if (end < 0) return true;
      c = end;
    }
  }
  return false;
};

/**
 * Whether a comment the editor reads from line `i` of `lines` to line `j` stays
 * where nothing can be code to Obsidian that `obsidianPct` doesn't read as
 * code. Checked: each `%%`'s line and the lines above it in its paragraph,
 * which decide what holds it (a note it is a lazy line of, a list item, HTML),
 * for a backtick its line doesn't close (`openTicks`: inline code over a line
 * break), `~~~` or `$$` (a fence, math), a `>` line (a fence or code in
 * a note), a line four or more spaces in (code, after a blank line), a raw line
 * (a list item, so one that opens with code, `-     %%`, a heading, a table row,
 * `<!--`, ```) or a line HTML starts; and each line between, for a block that
 * may run on to the closing `%%` (`RUNS_ON`). Any other line between can't
 * change how the two read: any `%%` on it would end the comment. So a note
 * commented out with the paragraph under it is fine, as is a blank line between
 * (the editor writes a comment pasted across one in one VO paragraph, and
 * Obsidian runs a comment on over it). Kept simple on purpose: a comment over
 * several lines anywhere else counts, though Obsidian may read it as the editor
 * does.
 */
const plainSpan = (lines: string[], i: number, j: number): boolean => {
  const upTo = (k: number) => {
    let a = k;
    while (a > 0 && lines[a - 1].trim()) a--;
    // A paragraph indented under a list item is the item's, past blank lines: up to the item's first line, which
    // decides what holds it (`- ````, `- <pre>`).
    if (/^\s/.test(lines[a])) {
      while (a > 0 && (!lines[a - 1].trim() || /^\s/.test(lines[a - 1]))) a--;
      a = Math.max(0, a - 1);
    }
    return lines.slice(a, k + 1);
  };
  const plain = (l: string) => !openTicks(l) && !/~~~|\$\$|^\s*>|^( {4}| {0,3}\t)|^ {0,3}<[A-Za-z/!?]/.test(l) && lineKind(l) !== 'raw';
  return [...upTo(i), ...upTo(j)].every(plain) && !lines.slice(i + 1, j).some((l) => RUNS_ON.test(l));
};

/**
 * A line whose `%%` Obsidian reads otherwise than the editor. `pct`: one
 * nothing after it in its section closes (in a `##` title, `title`: one nothing
 * on its line closes), which Obsidian pairs with the next `%%` down the file.
 * `fence`, `html`: a ``` or `<!--` nothing after it in its section closes,
 * which Obsidian runs on past the section's end. `text`: one the editor pairs
 * with another and Obsidian reads as text (in inline code, after a backslash,
 * in a ``` or `<!--` four spaces in), or the other way round, so the two hide
 * different words. `span`: a comment the editor reads from this line to
 * another over lines where Obsidian may read code the model here doesn't
 * (`plainSpan`). `code`: a ``` four or more spaces in that the editor reads
 * as a fence, holding the lines to the next ``` as code, where Obsidian reads
 * no code block over them all (an indented one only after a blank line, and
 * only over lines as far in), so it shows text the editor doesn't read as VO.
 * `place` names its section for a flash: "its
 * scene", "the preamble", "the Open flags section". `section` tells it from the
 * others: `scene:<id>`, `preamble`, or a raw section's heading. `context`: for
 * a line with no letters or digits (a lone `%%`, a ```), the next line in its
 * section that has some, so a flash can say where it is.
 */
export interface StrayPct {
  line: string;
  context?: string;
  title: boolean;
  kind: 'pct' | 'fence' | 'html' | 'text' | 'span' | 'code';
  place: string;
  section: string;
}

/**
 * Each line of `md` whose `%%`, ``` or `<!--` Obsidian reads otherwise than
 * the editor (`StrayPct`), section by section, as the parser reads each: the
 * preamble, a `##` title on its own, and a section's body (notes, VO and raw
 * blocks alike). Only a scene's body is read by the editor for its comments,
 * so only there can a pairing differ (`text`) or a comment run on over code
 * Obsidian may read (`span`), and only above a ``` or `<!--` nothing below it
 * in the scene closes: the preamble and the other sections are written as they
 * are.
 */
export const strayPct = (md: string): StrayPct[] => {
  const doc = parseScript(md);
  const out: StrayPct[] = [];
  const add = (lines: string[], at: { place: string; section: string }, o: { title?: boolean; scene?: boolean } = {}) => {
    // Each line once per kind, from either reading: with inline HTML, autolinks and `$$` math read as text, and as
    // code (`pctIn`'s `markup`).
    const found = new Map<string, [number, StrayPct]>();
    const words = (l: string) => /[\p{L}\p{N}]/u.test(l);
    const put = (i: number, kind: StrayPct['kind'], title = false) => {
      if (found.has(`${kind}|${i}`)) return;
      const context = words(lines[i]) ? undefined : lines.slice(i + 1).find(words);
      found.set(`${kind}|${i}`, [i, { line: lines[i], ...(context ? { context } : {}), title, kind, ...at }]);
    };
    for (const markup of [false, true]) {
      const seen = obsidianPct(lines, { markup });
      if (seen.block) put(seen.block.line, seen.block.kind);
      if (seen.open >= 0) put(seen.open, 'pct', !!o.title);
      if (!o.scene) continue;
      // Below a block nothing in the section closes, Obsidian reads the rest of the file as code or a comment, so
      // there the two can't pair differently: only the block counts, as the file already has it or as new.
      const fences: [number, number][] = [];
      const all = parserPct(lines, fences).filter(([i]) => i < (seen.block?.line ?? Infinity));
      for (const [a, z] of fences) if (a < (seen.block?.line ?? Infinity) && !FENCE_OPEN.test(lines[a]) && indentedFence(lines, a) !== z) put(a, 'code');
      // The editor reads a last `%%` nothing below closes as text: it pairs the rest.
      const last = all.length % 2 ? String(all[all.length - 1]) : '';
      const ed = last ? all.slice(0, -1) : all;
      // Not a pair the editor reads on a single note line where Obsidian reads neither `%%` (in inline code, after a
      // backslash): a note naming a cue, `%%cue:rate%%`. The editor hides part of that line, Obsidian shows it all, and
      // nothing else moves: a note is no VO, the line starts outside the editor's comments (so a `>` line is a note to
      // the parser), and Obsidian reads the lines around it as before.
      const delim = new Set(seen.at.map(String));
      const noteOnly = (k: number) =>
        ed[k][0] === ed[k + 1][0] &&
        /^\s*>/.test(lines[ed[k][0]]) &&
        (k === 0 || ed[k - 1][0] < ed[k][0]) &&
        seen.open !== ed[k][0] &&
        !delim.has(String(ed[k])) &&
        !delim.has(String(ed[k + 1]));
      const mine = new Set<string>();
      for (let k = 0; k + 1 < ed.length; k += 2) if (!noteOnly(k)) mine.add(String(ed[k])).add(String(ed[k + 1]));
      // Every `%%` one reads as a delimiter and the other doesn't, by where it sits: the line that holds it is where
      // the two part, and below a pairing the file already has otherwise (the author's), a new one still counts. Pairs
      // aren't compared: one `%%` either reads otherwise shifts every pair below it, and a line the save didn't touch
      // would take the blame. The editor's last, which it reads as text, is left out of both: where Obsidian pairs it
      // with nothing in the section it is `pct`, and otherwise the `%%` that tips the count is the one that differs.
      const theirs = new Set(seen.at.map(String).filter((p) => p !== last));
      const differ = new Set<number>();
      for (const p of mine) if (!theirs.has(p)) differ.add(Number(p.split(',')[0]));
      for (const p of theirs) if (!mine.has(p)) differ.add(Number(p.split(',')[0]));
      for (const i of [...differ].sort((x, y) => x - y)) put(i, 'text');
      for (let k = 0; k + 1 < ed.length; k += 2) if (ed[k][0] !== ed[k + 1][0] && !plainSpan(lines, ed[k][0], ed[k + 1][0])) put(ed[k][0], 'span');
    }
    // A `%%` read otherwise first, then a block, then a comment left open, which one read otherwise above it may
    // cause, then a span; each kind top down.
    const rank = { text: 0, fence: 1, html: 1, code: 1, pct: 2, span: 3 };
    out.push(...[...found.values()].sort(([i, p], [j, q]) => rank[p.kind] - rank[q.kind] || i - j).map(([, p]) => p));
  };
  if (!doc.noPreamble) add(doc.preamble.split('\n'), { place: 'the preamble', section: 'preamble' });
  for (const s of doc.sections) {
    const [head, ...body] = (s.raw ?? '').split('\n');
    const at =
      s.kind === 'scene'
        ? { place: 'its scene', section: `scene:${s.id}` }
        : { place: `the ${head.replace(/^##\s+/, '').trim()} section`, section: head.trim() };
    add([head], at, { title: true });
    add(body, at, { scene: s.kind === 'scene' });
  }
  return out;
};

/**
 * The first line of `next` whose `%%` Obsidian reads otherwise than the editor
 * (`strayPct`), where `before` doesn't have it so, as it is and in that section
 * (counted, so a copy of one is new; a title without its `S<n> ·`, so
 * renumbering a scene doesn't make the author's new). Moved to another section,
 * the author's is new: there it hides or shows other text. Obsidian would hide
 * text with it that the editor shows, or show text the editor hides: a tag on
 * new words below, the author's lines, new words. The editor writes a VO
 * paragraph with its stray `%%` escaped, but a note and a title as typed, and
 * text sent as it is as it is.
 */
export const newStrayPct = (before: string, next: string): StrayPct | undefined => {
  const key = (p: StrayPct) => `${p.section}\n${p.kind}\n${p.title ? p.line.replace(/^##\s+S\d+[a-z]*\s*[·:.\-–—]\s*/i, '## ') : p.line}`;
  const had = new Map<string, number>();
  for (const p of strayPct(before)) had.set(key(p), (had.get(key(p)) ?? 0) + 1);
  for (const p of strayPct(next)) {
    const k = had.get(key(p)) ?? 0;
    if (!k) return p;
    had.set(key(p), k - 1);
  }
};

/**
 * Lines approved outside any script: the project's file of them (`review.approvedLines`, a path from the project
 * folder), read after its first `---` rule. For a project that keeps a sample of the author's own lines.
 */
const sampleLines = (): Set<string> => {
  const rel = projectConfig().review?.approvedLines;
  const file = rel ? join(PROJECT, rel) : null;
  if (!file || !existsSync(file) || !statSync(file).isFile()) return new Set();
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const rule = lines.findIndex((l) => /^-{3,}\s*$/.test(l));
  return new Set(rule < 0 ? [] : lines.slice(rule + 1).map(norm).filter(Boolean));
};

/** A gitattributes file that routes .md through the marker-stripping textconv. */
let attrs: string | null = null;
const attributesFile = () => {
  if (!attrs) {
    const dir = join(tmpdir(), 'vo-studio-editor');
    mkdirSync(dir, { recursive: true });
    attrs = join(dir, 'gitattributes');
    writeFileSync(attrs, '*.md diff=vostudiovo\n');
  }
  return attrs;
};

/** The empty tree's id in the repository's hash. */
let empty = '';
const emptyTree = () => (empty ||= spawnSync('git', ['hash-object', '-t', 'tree', '--stdin'], { cwd: REPO, encoding: 'utf8', input: '' }).stdout?.trim() ?? '');

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const FILTER = join(PKG, 'editor', 'server', 'blame-filter.ts');

/**
 * The textconv git runs on every version of a script it blames: blame-filter.ts
 * (each line's `lineWords`) under the Node that runs the editor, which runs .ts
 * as is. Starting Node for every version on every blame is slow, and a version's
 * words never change, so they are kept in tmp by the blob's hash, in a folder
 * named for the filter and vo.ts as they are now: a change to either starts
 * afresh. Node runs only for a version it hasn't seen.
 */
let conv: { cmd: string; for: string } | null = null;
const textconv = () => {
  const src = createHash('sha1').update(readFileSync(FILTER)).update(readFileSync(join(PKG, 'src', 'doc', 'vo.ts'))).digest('hex');
  if (conv?.for !== src) {
    const dir = join(tmpdir(), 'vo-studio-editor', `words-${src.slice(0, 16)}`);
    mkdirSync(dir, { recursive: true });
    // Through tsx's loader: Node won't read TypeScript from a package installed under node_modules on its own.
    const node = `${shq(process.execPath)} --import ${shq(TSX)} ${shq(FILTER)}`;
    const cmd = `cuevo() { c=${shq(dir)}/$(git hash-object --no-filters "$1") || return 1; [ -f "$c" ] || { ${node} "$1" > "$c.$$" && mv "$c.$$" "$c"; } || { rm -f "$c.$$"; return 1; }; cat "$c"; }; cuevo`;
    conv = { cmd, for: src };
  }
  return conv.cmd;
};

/** Blame results, by HEAD, path and what was blamed: a save and the approvals it returns blame the same text. */
const blames = new Map<string, string[]>();

/**
 * Commit per line (1-based), marker-blind and move-aware. `rev`: that revision.
 * `text`: the working tree as the caller read it, so the lines blamed are the
 * lines it checks, even if the file changes meanwhile.
 */
const blameShas = (rel: string, of: { rev: string } | { text: string }): string[] => {
  const head = spawnSync('git', ['rev-parse', '-q', '--verify', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).stdout?.trim() ?? '';
  const key = [head, rel, 'rev' in of ? of.rev : createHash('sha1').update(of.text).digest('hex')].join('\0');
  const hit = blames.get(key);
  if (hit) return hit;
  const args = [
    '-c', `core.attributesFile=${attributesFile()}`,
    '-c', `diff.vostudiovo.textconv=${textconv()}`,
    'blame', '-M10', '--textconv', '--line-porcelain',
    // Git runs no textconv on contents read from stdin: they go in already filtered.
    ...('rev' in of ? [of.rev] : ['--contents', '-']), '--', rel,
  ];
  const input = 'text' in of ? of.text.split('\n').map(lineWords).join('\n') : undefined;
  // The project's own .gitattributes ranks above core.attributesFile, and a `*.md diff=markdown` in it would take the
  // textconv away: attributes are read from the empty tree instead (git 2.40 on; an older git ignores it).
  const r = spawnSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 << 20, input, env: { ...process.env, ...(emptyTree() && { GIT_ATTR_SOURCE: emptyTree() }) } });
  const shaOf: string[] = [];
  if (r.status !== 0) return shaOf;
  for (const l of r.stdout.split('\n')) {
    const m = /^([0-9a-f]{40}) \d+ (\d+)/.exec(l);
    if (m) shaOf[Number(m[2])] = m[1];
  }
  if (blames.size > 40) blames.clear();
  blames.set(key, shaOf);
  return shaOf;
};

type LineStatus = 'approved' | 'draft' | 'uncommitted' | 'changed';

/** Status per line (1-based) of `text`, given each line's commit. `markers` false: as if it had no reviewed marker. */
const statusOf = (text: string, shaOf: string[], markers = true): Map<number, LineStatus> => {
  const out = new Map<number, LineStatus>();
  const lines = text.split('\n');
  let lastMarker = -1;
  lines.forEach((l, i) => {
    if (markers && REVIEWED.test(l.trim())) lastMarker = i + 1;
  });
  const sample = sampleLines();
  const vo = voLineNumbers(text);
  const shas = [...new Set(shaOf.filter((s) => s && !/^0+$/.test(s)))];
  const ai = new Set<string>();
  const when = new Map<string, number>();
  if (shas.length) {
    const log = spawnSync('git', ['log', '--no-walk', '--format=%H%x1f%ct%x1f%B%x1e', ...shas], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 << 20 });
    for (const rec of log.stdout.split('\x1e')) {
      const [sha, time, body] = rec.trim().split('\x1f');
      if (!sha) continue;
      when.set(sha, Number(time));
      if (AI_TRAILER.test(body ?? '')) ai.add(sha);
    }
  }
  // When the last marker went in: an AI commit to a line above it after that is flagged as a change since review.
  const markerSha = lastMarker > 0 ? shaOf[lastMarker] : undefined;
  const markerTime = markerSha && when.has(markerSha) ? (when.get(markerSha) as number) : undefined;
  lines.forEach((l, i) => {
    const n = i + 1;
    if (!vo.has(n) || !norm(l)) return;
    if (isTagged(l)) return out.set(n, 'draft');
    // The file of approved lines settles it by the words alone, wherever the line sits and whoever touched it.
    if (sample.has(norm(l))) return out.set(n, 'approved');
    const sha = shaOf[n];
    if (sha === undefined || /^0+$/.test(sha)) return out.set(n, 'uncommitted');
    if (n < lastMarker) {
      const changedSince = ai.has(sha) && markerTime !== undefined && (when.get(sha) ?? 0) > markerTime;
      return out.set(n, changedSince ? 'changed' : 'approved');
    }
    out.set(n, ai.has(sha) ? 'draft' : 'approved');
  });
  return out;
};

/**
 * HEAD paths a working-tree script came from when it was renamed or moved and
 * not committed yet: a staged rename, or a script deleted from its HEAD path.
 */
const renameSources = (rel: string): string[] => {
  const staged = spawnSync('git', ['diff', '--cached', '--name-status', '-M', 'HEAD'], { cwd: REPO, encoding: 'utf8' });
  const out = new Set<string>();
  for (const l of staged.stdout?.split('\n') ?? []) {
    const [st, from, to] = l.split('\t');
    if (st?.startsWith('R') && to === rel) out.add(from);
  }
  const deleted = spawnSync('git', ['ls-files', '--deleted', '-z', '--', repoRel(SCRIPTS_DIR) || '.'], { cwd: REPO, encoding: 'utf8' });
  for (const f of deleted.stdout?.split('\0') ?? []) if (f.endsWith('.md')) out.add(f);
  return [...out];
};

const headText = (rel: string): string | null => {
  const r = spawnSync('git', ['show', `HEAD:${rel}`], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 << 20 });
  return r.status === 0 ? r.stdout : null;
};

/** Lines (as `bare` text) approved in HEAD: in the file's own HEAD version, or, renamed and uncommitted, in the one it came from. */
const headApproved = (rel: string): string[] => {
  const out: string[] = [];
  const paths = headText(rel) !== null ? [rel] : renameSources(rel);
  for (const p of paths) {
    const text = headText(p);
    if (text === null) continue;
    const lines = text.split('\n');
    for (const [n, st] of statusOf(text, blameShas(p, { rev: 'HEAD' }))) if (st === 'approved' || st === 'changed') out.push(bare(lines[n - 1]));
  }
  return out;
};

/** Status per VO line (1-based) of `text`, the working-tree script `file` as read. */
export const lineStatus = (file: string, text: string): Map<number, LineStatus> => statusOf(text, blameShas(repoRel(file), { text }));

/**
 * A line the locked editor must keep: where it is in the text it was read from, its text, and what is heard of it
 * (null: nothing) in the editor's reading (`heard`) and in Obsidian's (`shown`; see `Reading`).
 */
export interface KeptLine {
  n: number;
  text: string;
  heard: string | null;
  shown: string | null;
}

/**
 * What the locked editor must keep of `text`, the script `file` as the save
 * read it, line by line:
 *  - every line approved in HEAD (a "changed since review" line counts, as the
 *    rule says) that is still in the file, read from HEAD so moving lines
 *    first can't make them look uncommitted; for a script renamed and not yet
 *    committed, from the HEAD file it came from;
 *  - every VO line approved now, and every uncommitted VO line without a NEW
 *    VO tag: someone other than the locked editor wrote it (the author in
 *    another editor, or in the unlocked one), so it is the author's until a commit says otherwise. An
 *    untracked script is all uncommitted, so the lock fails closed on it;
 *  - every line in the project's file of approved lines;
 *  - every other uncommitted line with words in it (a note, an Open flags
 *    line, the preamble) that isn't one of `mine`, the lines the locked editor
 *    wrote itself (by `lineKey`, counted). Markers alone are not words.
 * The locked editor may change only AI drafts, its own tagged lines, and its
 * own uncommitted notes.
 */
export const protectedLines = (file: string, text: string, mine: ReadonlyMap<string, number> = new Map()): KeptLine[] => {
  const rel = repoRel(file);
  const lines = text.split('\n');
  const shaOf = blameShas(rel, { text });
  const status = statusOf(text, shaOf);
  const heard = spokenByLine(text);
  const shown = spokenByLine(text, 'obsidian');
  const keep = new Set<number>();
  // A line approved in HEAD is the line here with the same words, a spoken one first.
  const byWords = new Map<string, number[]>();
  lines.forEach((l, i) => {
    const at = byWords.get(bare(l)) ?? [];
    at.push(i + 1);
    byWords.set(bare(l), at);
  });
  for (const at of byWords.values()) at.sort((a, b) => Number(!heard.get(a)?.trim()) - Number(!heard.get(b)?.trim()) || a - b);
  for (const b of headApproved(rel)) {
    const n = byWords.get(b)?.shift();
    if (n) keep.add(n);
  }
  // Every VO line but a draft: approved, changed since review, or uncommitted without the tag (`statusOf` calls
  // a tagged line a draft before anything else). An uncommitted one a `%%` comment hides whole, in both readings, has
  // nothing heard to tag: it goes by who wrote it, as a note does.
  const unheard = (n: number) => status.get(n) === 'uncommitted' && !norm(heard.get(n) ?? '') && !norm(shown.get(n) ?? '');
  for (const [n, st] of status) if (st !== 'draft' && !unheard(n)) keep.add(n);
  const left = new Map(mine);
  lines.forEach((l, i) => {
    const n = i + 1;
    const sha = shaOf[n];
    const k = lineKey(l);
    if (!k || keep.has(n) || (status.has(n) && !unheard(n)) || (sha !== undefined && !/^0+$/.test(sha))) return;
    const m = left.get(k) ?? 0;
    if (m > 0) left.set(k, m - 1);
    else keep.add(n);
  });
  return [...keep]
    .sort((a, b) => a - b)
    .map((n) => {
      const of = (m: Map<number, string>) => {
        const h = m.get(n);
        return h !== undefined && norm(h) ? h : null;
      };
      return { n, text: lines[n - 1], heard: of(heard), shown: of(shown) };
    });
};

/** The line (1-based) of the last reviewed marker in `text`; 0 with none. */
const lastReviewed = (text: string): number => text.split('\n').reduce((at, l, i) => (REVIEWED.test(l.trim()) ? i + 1 : at), 0);

/**
 * The lines down to the last reviewed marker that aren't spoken (a heading, a note, the marker itself), by
 * `lineKey`: the locked editor changes none of them, committed or not. The spoken ones are `#protected`.
 */
export const reviewedKept = (text: string): string[] => {
  const heard = spokenByLine(text);
  return text
    .split('\n')
    .slice(0, lastReviewed(text))
    .flatMap((l, i) => (norm(heard.get(i + 1) ?? '') || !lineKey(l) ? [] : [lineKey(l)]));
};

/**
 * The HEAD scripts the working-tree script `rel` was renamed or moved from, not committed yet: the same video's
 * scripts that HEAD has and the working tree doesn't. Commit… takes their deletion too, so git sees the rename and
 * blame follows it.
 */
export const scriptRenamedFrom = (rel: string): string[] => {
  if (headText(rel) !== null) return [];
  const id = lessonFromFileName(basename(rel)).id;
  const r = spawnSync('git', ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', repoRel(SCRIPTS_DIR)], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 << 20 });
  return (r.stdout ?? '').split('\0').filter((p) => isScriptName(basename(p)) && lessonFromFileName(basename(p)).id === id && !existsSync(fromRepo(p)));
};

/**
 * A commit of `text` as the script `rel`, with `from` deleted, made only to be blamed: what the author's commit will
 * make of a renamed script, which git follows only when the two versions are alike enough. It is on no branch, so gc
 * takes it in time. Null if git won't make one.
 */
const previewCommit = (rel: string, text: string, from: string[]): string | null => {
  const dir = join(tmpdir(), 'vo-studio-editor');
  mkdirSync(dir, { recursive: true });
  const index = join(dir, `preview-index-${process.pid}`);
  const run = (args: string[], input?: string) => spawnSync('git', args, { cwd: REPO, encoding: 'utf8', input, env: { ...process.env, GIT_INDEX_FILE: index } });
  rmSync(index, { force: true });
  try {
    if (run(['read-tree', 'HEAD']).status !== 0) return null;
    const blob = run(['hash-object', '-w', '--stdin', `--path=${rel}`], text).stdout?.trim();
    if (!blob || run(['update-index', '--force-remove', '--', ...from]).status !== 0) return null;
    if (run(['update-index', '--add', '--cacheinfo', `100644,${blob},${rel}`]).status !== 0) return null;
    const tree = run(['write-tree']).stdout?.trim();
    const c = tree ? run(['commit-tree', '--no-gpg-sign', '-p', 'HEAD', '-m', 'preview of an editor commit', tree]) : null;
    return c?.status === 0 ? c.stdout.trim() : null;
  } finally {
    rmSync(index, { force: true });
  }
};

/**
 * A VO line a commit makes the committer's, and what the committer should know of it. `draft`: its words are an AI draft's in
 * HEAD, moved or copied where blame can't follow (a line of under 10 letters and digits, or a script renamed and
 * rewritten past what git takes for a rename), or with its NEW VO tag taken off. `marker`: the reviewed marker that
 * signs it off, an AI draft by who last changed it. `scene`: the heading of the scene it is in (S2 · Results; empty
 * for a heading cleared), and `sceneId` that scene's id, since two scenes can have the same heading.
 */
export interface BecomesYours {
  text: string;
  scene?: string;
  sceneId?: string;
  draft?: 'moved' | 'tag';
  marker?: string;
}

/**
 * The VO lines of `text` (the working-tree script `file`, as read) that count as approved once committed and
 * aren't in HEAD: what the Commit dialog asks the committer to read. New and changed lines, and AI drafts that a reviewed
 * marker added or moved signs off. A script renamed and not committed is blamed as the commit will record it.
 */
export const becomeYours = (file: string, text: string): BecomesYours[] => {
  const rel = repoRel(file);
  const from = scriptRenamedFrom(rel);
  const preview = from.length ? previewCommit(rel, text, from) : null;
  const shaOf = preview ? blameShas(rel, { rev: preview }) : blameShas(from[0] ?? rel, { text });
  // Uncommitted lines are the committer's once committed: every VO line but a draft counts as the committer's.
  const after = statusOf(text, shaOf);
  const unmarked = statusOf(text, shaOf, false);
  // What HEAD has: its approved lines by their text, each standing for one line here, and its drafts by their words.
  const was = new Map<string, number>();
  const drafts = new Map<string, boolean>();
  for (const p of from.length ? from : [rel]) {
    const head = headText(p);
    if (head === null) continue;
    const lines = head.split('\n');
    const heard = spokenByLine(head);
    for (const [n, st] of statusOf(head, blameShas(p, { rev: 'HEAD' }))) {
      const words = norm(heard.get(n) ?? '');
      if (st !== 'draft') was.set(bare(lines[n - 1]), (was.get(bare(lines[n - 1])) ?? 0) + 1);
      else if (words) drafts.set(words, isTagged(lines[n - 1]));
    }
  }
  const lines = text.split('\n');
  const heard = spokenByLine(text);
  const marker = lines[lastReviewed(text) - 1]?.trim();
  const scenes = scenesOf(parseScript(text));
  const sceneAt = (n: number) => scenes.find((s) => s.blocks.some((b) => b.line !== undefined && n >= b.line && n < b.line + (b.lines ?? 1)));
  const out: BecomesYours[] = [];
  for (const [n, st] of after) {
    if (st === 'draft') continue;
    const b = bare(lines[n - 1]);
    const left = was.get(b) ?? 0;
    if (left) {
      was.set(b, left - 1);
      continue;
    }
    const sc = sceneAt(n);
    const at = { text: norm(lines[n - 1]), ...(sc ? { scene: sc.heading.trim(), sceneId: sc.id } : {}) };
    if (marker && unmarked.get(n) === 'draft') {
      out.push({ ...at, marker });
      continue;
    }
    const tagged = drafts.get(norm(heard.get(n) ?? ''));
    out.push({ ...at, ...(tagged === undefined ? {} : { draft: tagged ? ('tag' as const) : ('moved' as const) }) });
  }
  return out;
};

/**
 * Scene id -> VO paragraph (by its words, `voKey`) -> status, for the working
 * tree (`text`, the file as the caller read it; read here if not given). Keyed
 * by text, not position, so the editor's own block list (an empty paragraph not
 * saved yet, a split it hasn't re-read) can't shift the badges.
 */
export type Approvals = Record<string, Record<string, Approval>>;
/**
 * `kept`, from the locked editor: the lines it must keep (`protectedLines`, by line number). An uncommitted VO line
 * not among them is one it wrote itself that nothing of is heard (a heard one is always kept): it goes by who wrote
 * it, as the lock has it, so it neither badges nor guards the paragraph as the author's.
 */
export const approvals = (file: string, doc: ScriptDoc, text = readFileSync(file, 'utf8'), kept?: ReadonlySet<number>): Approvals => {
  const rel = repoRel(file);
  const shas = blameShas(rel, { text });
  const status = statusOf(text, shas);
  // Renamed and not committed yet, git can't blame it: a line approved under its old name still is.
  if (!shas.length && headText(rel) === null) {
    const was = new Set(headApproved(rel));
    const lines = text.split('\n');
    for (const [n, st] of status) if (st === 'uncommitted' && was.has(bare(lines[n - 1]))) status.set(n, 'approved');
  }
  const out: Approvals = {};
  const guarded: Record<string, Approval> = {};
  // Nothing above the last reviewed marker changes in the locked editor (`lockRefusal` compares it whole), a draft
  // there included. Its badge stays what it is.
  const above = lastReviewed(text);
  for (const s of scenesOf(doc)) {
    const byKey: Record<string, Approval> = {};
    for (const b of s.blocks) {
      // A paragraph with no words outside its comments (one commented out) has nothing to badge or keep, and its
      // empty key would stand for every empty paragraph.
      if (b.kind !== 'vo' || !b.line || !voKey(b.text)) continue;
      const seen = new Set<string>();
      for (let n = b.line; n < b.line + (b.lines ?? 1); n++) {
        const st = status.get(n);
        if (st && !(st === 'uncommitted' && kept && !kept.has(n))) seen.add(st);
      }
      if (seen.size === 0) continue;
      // Approved, changed since review, or uncommitted without the tag (someone else wrote it).
      if (seen.has('approved') || seen.has('changed') || seen.has('uncommitted') || b.line < above) guarded[voKey(b.text)] = 'approved';
      const a = seen.size === 1 ? ([...seen][0] as Approval) : 'mixed';
      const k = voKey(b.text);
      // The same words twice in a scene: the stricter reading wins.
      byKey[k] = byKey[k] && byKey[k] !== a ? 'mixed' : a;
    }
    out[s.id] = byKey;
  }
  // The paragraphs the locked editor leaves alone, by their words: it can't type in them, so their words
  // stay the file's, and a paragraph it moved or that moved under it is still found.
  out['#protected'] = guarded;
  return out;
};
