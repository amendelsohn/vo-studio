/**
 * A video's script (a Markdown file) as the editor sees it.
 *
 * The Markdown stays the file of record. The editor reads it into scenes and
 * blocks, lets whoever is editing change VO and cues, and writes back only the
 * sections that changed: an untouched section is emitted from its original text,
 * byte for byte, so a save never reformats lines nobody edited.
 *
 *   ## S3 · Compounding %%scene:compounding%%   a scene; the comment marker is its stable id
 *   > **Chart.** Draw the curve over ten years…  a visual note (blockquote)
 *   Leave it alone and %%cue:curve%%it doubles…  VO, with inline cues
 *   --- reviewed at 2026-03-14                      an approval marker
 *
 * A `##` section is a scene unless its heading is bookkeeping (Open flags,
 * Notes, …). Everything before the first `##` is the preamble, kept verbatim.
 */
import { COMMENT_RE, cueIdsIn } from '../../src/doc/vo';

export type BlockKind = 'vo' | 'note' | 'reviewed' | 'raw';

export interface ScriptBlock {
  kind: BlockKind;
  /** VO and raw: the text as written. Notes: without the `> ` prefixes. */
  text: string;
  /** 1-based first line in the file when parsed (absent on new blocks). */
  line?: number;
  /** Line count when parsed. */
  lines?: number;
}

export interface SceneSection {
  kind: 'scene';
  id: string;
  /** Heading text without `## ` and without the id comment. */
  heading: string;
  blocks: ScriptBlock[];
  /** Original text of the section, heading line included (absent on new scenes). */
  raw?: string;
  /** The file ended in this section when read: the last line of `raw` has no line ending. It travels with `raw`. */
  ends?: boolean;
  hadMarker?: boolean;
  /** The `raw` (and `ends`) of each scene merged into this one since it was read, in order: their blocks keep their bytes here. */
  merged?: { raw: string; ends?: boolean }[];
}

export interface RawSection {
  kind: 'raw';
  raw: string;
  ends?: boolean;
}

export type Section = SceneSection | RawSection;

export interface ScriptDoc {
  preamble: string;
  sections: Section[];
  /** The file had nothing before its first `##`. */
  noPreamble?: boolean;
  /** The file had no `##`: its last line, in the preamble, has no line ending. */
  preambleEnds?: boolean;
  /** The file's last line had no newline: a new line that ends the file gets none either. */
  noFinalNewline?: boolean;
  /** The file opened with a byte order mark (Notepad saves one): read past, and written back. */
  bom?: boolean;
  /** The ending most of the file's lines use: a new scene's lines take it. A line read keeps its own on write. */
  eol?: '\n' | '\r\n';
  /**
   * The `raw` (and `ends`) of each scene removed since the file was read, and of what was merged into it: a block
   * moved out of it first keeps its bytes where it went. A fresh parse has none.
   */
  gone?: { raw: string; ends?: boolean }[];
}

const SCENE_MARK = /\s*%%scene:([A-Za-z0-9_-]+)%%\s*/;
// The whole heading is the bookkeeping name, perhaps qualified after a bracket, colon or dash
// ("Open flags (for review)"): "Sources of income" or "Review the plan" is a scene.
const NON_SCENE = /^(open flags|flags|notes?|changelog|references|sources|todo|appendix|review|storyboard)\s*([(:\u2014\u2013-].*)?$/i;
export const REVIEWED = /^-{3}\s*(above\s+)?reviewed at\b/i;
const RAW_LINE = /^(#{1,6}\s|-{3,}\s*$|\*{3,}\s*$|[-*+]\s|\d+[.)]\s|\||<!--|```)/;
// Read as VO, but Obsidian shows them otherwise: a list item or heading with nothing after its marker, and a line that
// makes the line above it a heading (`===`, `-`, `--`).
const BARE_MARK = /^(\d+[.)]|[-*+]|#{1,6}|=+|--)\s*$/;
/** A thematic break, as RAW_LINE reads one. */
const RULE = /^\s*(-{3,}|\*{3,})\s*$/;

/**
 * The index of the rule scene `s` ends in, with a blank line above it, or -1. Right under a paragraph, a rule makes
 * that paragraph a heading in Obsidian, so that one is the paragraph's.
 */
export const endingRule = (s: SceneSection): number => {
  const k = s.blocks.findLastIndex((b) => b.text.trim());
  const b = s.blocks[k];
  const p = s.blocks.slice(0, k).findLast((x) => x.text.trim());
  if (b?.kind !== 'raw' || b.text.includes('\n') || !RULE.test(b.text)) return -1;
  return p?.line !== undefined && b.line !== undefined && p.line + (p.lines ?? 1) >= b.line ? -1 : k;
};

/** A name every object already has (`constructor`, `__proto__`): as a scene's id, its staging would be lost or land on every object. */
export const inherited = (id: string) => id in Object.prototype;

export const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/^s\d+\s*[·:.\-–—]\s*/, '')
    .replace(/['’.,!?()]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'scene';

/** What a single line parses as, outside a code fence. VO is everything that isn't a note, a marker or markdown structure. */
export const lineKind = (line: string): BlockKind => {
  const t = line.trim();
  if (t.startsWith('>')) return 'note';
  if (REVIEWED.test(t)) return 'reviewed';
  if (RAW_LINE.test(t)) return 'raw';
  return 'vo';
};

/**
 * A VO line that would read back as something else (a heading, a note, a list
 * item, a marker) or that Obsidian would show as one is written escaped as
 * Markdown escapes it, and read back without the escape: a leading backslash,
 * or for a list number one before its dot or bracket (`1\. First`, `1\)`),
 * since a backslash before a digit is no escape and Obsidian would show it.
 */
const needsEscape = (l: string): boolean => {
  const t = l.trimStart();
  return !!t && (lineKind(t) !== 'vo' || /^## /.test(t) || BARE_MARK.test(t) || (t.startsWith('\\') && needsEscape(t.slice(1))) || (/^\d+\\[.)]/.test(t) && needsEscape(t.replace('\\', ''))));
};
const escapeVO = (line: string) => (!needsEscape(line) ? line : /^\s*\d+[.)](\s|$)/.test(line) ? line.replace(/^(\s*\d+)([.)])/, '$1\\$2') : line.replace(/^(\s*)/, '$1\\'));
export const unescapeVO = (line: string) => {
  // Any character after it, a CR or a line separator too: an escape written is read back whatever the line holds.
  const m = /^(\s*)\\([\s\S]*)$/.exec(line);
  if (m && needsEscape(m[2])) return m[1] + m[2];
  const n = /^(\s*\d+)\\([.)][\s\S]*)$/.exec(line);
  return n && needsEscape(n[1] + n[2]) ? n[1] + n[2] : line;
};

/** What a cue or scene marker holds between its `%%`s. */
const MARK_ID = /^(?:cue|scene):[A-Za-z0-9_-]+$/;

/** A text's `%%`s left to right, a cue or scene marker one (`mark`), whole: its two `%%`s are its own. */
const pctToks = (text: string): { at: number; end: number; mark: boolean }[] => {
  const at = [...text.matchAll(/%%/g)].map((m) => m.index);
  const out: { at: number; end: number; mark: boolean }[] = [];
  for (let i = 0; i < at.length; i++)
    if (i + 1 < at.length && MARK_ID.test(text.slice(at[i] + 2, at[i + 1]))) out.push({ at: at[i], end: at[++i] + 2, mark: true });
    else out.push({ at: at[i], end: at[i] + 2, mark: false });
  return out;
};

interface PctPlan {
  /** The cue and scene markers, [start, end). */
  marks: [number, number][];
  /** Where the other `%%`s are literal, [start, end): in each stretch between markers, after its last pair. */
  lits: [number, number][];
}

/**
 * How a VO paragraph's `%%`s pair. A cue or scene marker is one mark, whole, wherever it stands. The others pair top
 * down, as Obsidian pairs them, but never across a marker, since in Obsidian a comment ends at the marker's first
 * `%%`: one left over before a marker, or at the end, is a literal `%%`, not half a comment. As half of one it would
 * hide the rest of the file in Obsidian, or pair with a marker's `%%` and break the marker.
 */
const pctPlan = (text: string): PctPlan => {
  const marks: [number, number][] = [];
  const lits: [number, number][] = [];
  let start = 0;
  let rest: number[] = [];
  const stretch = (end: number) => {
    const n = rest.length & ~1;
    lits.push([n ? rest[n - 1] + 2 : start, end]);
    rest = [];
  };
  for (const t of pctToks(text))
    if (!t.mark) rest.push(t.at);
    else {
      stretch(t.at);
      marks.push([t.at, t.end]);
      start = t.end;
    }
  stretch(text.length);
  return { marks, lits };
};

/**
 * Where the plan has a `%%` literal, each run of backslashes between two `%`s one longer (`escape`) or one shorter.
 * A `%` just before a marker counts: the marker's first `%` follows it.
 */
const pctRuns = (text: string, plan: PctPlan, escape: boolean) =>
  text.replace(escape ? /%(\\*)(?=%)/g : /%\\(\\*)(?=%)/g, (m: string, b: string, k: number) =>
    !plan.lits.some(([s, e]) => k >= s && k < e) ? m : escape ? `%\\${b}` : `%${b}`,
  );

/**
 * A VO paragraph as the file holds it: where a `%%` is left over (`pctPlan`), each run of backslashes between two
 * `%`s is written one longer (`%\%`, which Obsidian shows as `%%`) and read one shorter. So a `%%` left over is literal
 * in the file, and so is it to whatever reads the file's way (the word clock: `sceneVO`), and every marker is whole
 * there too. Text that reads otherwise was not written so, and is read as it is.
 */
export const escapePct = (text: string) => pctRuns(text, pctPlan(text), true);

/** Where an editor that paired a marker's `%%`s with the others stopped pairing: after the last pair of them all. */
const pairedBefore = (text: string): number => {
  const at = [...text.matchAll(/%%/g)].map((m) => m.index);
  return at.length < 2 ? 0 : at[(at.length & ~1) - 1] + 2;
};

const unescapePct = (text: string) => {
  const t = pctRuns(text, pctPlan(text), false);
  if (escapePct(t) === text) return t;
  // Written by an editor that paired the markers' `%%`s with the others (`50%% now %%cue:a%\%then`, its `%%` left
  // over the marker's last): read as it meant it, and written as above when the paragraph is.
  const o = pairedBefore(text);
  const u = text.slice(0, o) + text.slice(o).replace(/%\\(\\*)(?=%)/g, '%$1');
  const p = pairedBefore(u);
  return u.slice(0, p) + u.slice(p).replace(/%(\\*)(?=%)/g, '%\\$1') === text ? u : text;
};

/** The cues a VO paragraph places, read as its file and the word clock read it (`escapePct`). */
export const voCues = (text: string): string[] => cueIdsIn(escapePct(text));

/**
 * Each `%` of a VO paragraph that its file escapes (`escapePct`) swapped for `\u0001`, the length kept: read the raw
 * way (`%%…%%`, left to right, as `voTokens` and the editor's segments read text), the result pairs as the file
 * does, a `%%` left over literal and every marker whole. Offsets in it are offsets in `text`.
 */
export const pctMasked = (text: string): string => {
  const plan = pctPlan(text);
  return text.replace(/%(?=\\*%)/g, (m: string, k: number) => (plan.lits.some(([s, e]) => k >= s && k < e) ? '\u0001' : m));
};

/**
 * What a VO paragraph is known by, across edits that only move markers or spacing: its words, its comments out, paired
 * as its file pairs them (`pctMasked`). A `%%` left over stays, and a marker after it goes whole, as one added stays out.
 */
export const voKey = (text: string) => {
  let out = '';
  let at = 0;
  for (const m of pctMasked(text).matchAll(/%%[\s\S]*?%%/g)) {
    out += text.slice(at, m.index);
    at = (m.index ?? 0) + m[0].length;
  }
  return (out + text.slice(at)).replace(/\s+/g, ' ').trim();
};

/** A line that opens an HTML comment without closing it: the comment runs on to a later line's `-->`. */
const opensComment = (line: string) => {
  const t = line.trim();
  return t.startsWith('<!--') && !t.slice(4).includes('-->');
};

const isFence = (line: string) => line.trim().startsWith('```');

/**
 * Whether a line after `i` closes what line `i` opened (`closes` says which
 * line does) before the next heading with a scene marker. A fence or comment
 * never runs past one: a stray ``` or `%%` must not take the scenes after it
 * with it, and in Obsidian the marker's own `%%` would close a `%%` comment.
 */
const closedLater = (lines: string[], i: number, closes: (line: string) => boolean): boolean => {
  for (const x of lines.slice(i + 1)) {
    if (/^## /.test(x) && SCENE_MARK.test(x)) return false;
    if (closes(x)) return true;
  }
  return false;
};

/**
 * Whether a `%%` comment is open after line `i`, given whether one was open
 * coming into it. The `%%`s pair as a VO paragraph's do (`pctPlan`): top down,
 * as Obsidian pairs them, but a cue or scene marker is whole and no comment
 * runs past one. Only a comment that a later line closes counts: the first
 * `%%` after the line, before the next marked scene heading, isn't a marker.
 */
const openAfter = (lines: string[], i: number, open: boolean): boolean => {
  const toks = pctToks(lines[i]);
  let o = open;
  for (const t of toks) o = !t.mark && !o;
  if (!o || !toks.length) return o;
  for (const x of lines.slice(i + 1)) {
    if (/^## /.test(x) && SCENE_MARK.test(x)) return false;
    const t = pctToks(x)[0];
    if (t) return !t.mark;
  }
  return false;
};

/** Per line, whether it starts inside a `%%` comment: a block's lines that are hidden text, kept as written. */
export const inComment = (lines: string[]): boolean[] => {
  let open = false;
  return lines.map((_, i) => {
    const was = open;
    open = openAfter(lines, i, open);
    return was;
  });
};

/**
 * Per line, whether it is inside a code fence, an HTML comment or a `%%` comment that a line above opened, read top
 * down as `parseLines` reads them: such a line is what it is inside, whatever it starts with (`>` or `##`).
 */
export const enclosed = (lines: string[]): boolean[] => {
  let fence = false;
  let comment = false;
  let hidden = false;
  return lines.map((l, i) => {
    const was = fence || comment || hidden;
    if (comment) {
      if (l.includes('-->')) comment = false;
    } else if (fence) {
      if (isFence(l)) fence = false;
    } else if (hidden) hidden = openAfter(lines, i, true);
    else if (isFence(l)) fence = closedLater(lines, i, isFence);
    else if (opensComment(l)) comment = closedLater(lines, i, (x) => x.includes('-->'));
    else hidden = openAfter(lines, i, false);
    return was;
  });
};

/** Body lines (after the heading) -> blocks. Paragraphs split on blank lines and on a change of kind. */
const parseBlocks = (lines: string[], firstLine: number): ScriptBlock[] => {
  const blocks: ScriptBlock[] = [];
  let cur: { kind: BlockKind; lines: string[]; line: number } | null = null;
  let fence = false;
  let comment = false;
  let hidden = false;
  const flush = () => {
    if (!cur) return;
    const inside = inComment(cur.lines);
    // A note's bare `>` lines at its end are no text of its own, as `textLines` writes it: the file keeps their bytes.
    let n = cur.lines.length;
    while (cur.kind === 'note' && n > 1 && !inside[n - 1] && /^\s*>\s*$/.test(cur.lines[n - 1])) n--;
    const text =
      cur.kind === 'note'
        ? cur.lines
            .slice(0, n)
            .map((l, k) => (inside[k] ? l : l.replace(/^\s*>\s?/, '')))
            .join('\n')
        : cur.kind === 'vo'
          ? unescapePct(cur.lines.map((l, k) => (inside[k] ? l : unescapeVO(l))).join('\n'))
          : cur.lines.join('\n');
    blocks.push({ kind: cur.kind, text, line: cur.line, lines: cur.lines.length });
    cur = null;
  };
  lines.forEach((line, i) => {
    if (fence) {
      cur?.lines.push(line);
      if (isFence(line)) {
        fence = false;
        flush();
      }
      return;
    }
    if (comment) {
      cur?.lines.push(line);
      if (line.includes('-->')) {
        comment = false;
        flush();
      }
      return;
    }
    if (hidden) {
      // Inside a `%%` comment: hidden text, whatever it looks like (a heading, a fence, a note, a blank line), in the
      // block the comment opened in.
      cur?.lines.push(line);
      hidden = openAfter(lines, i, true);
      return;
    }
    if (!line.trim()) {
      flush();
      return;
    }
    let kind = lineKind(line);
    // A fence that never closes in the scene is a line of its own, not code to the end of the scene.
    if (isFence(line) && lines.slice(i + 1).some(isFence)) {
      flush();
      fence = true;
      kind = 'raw';
    } else if (opensComment(line)) {
      // An HTML comment over several lines is one raw block, blank lines and all, as a fence is: none of it is spoken.
      flush();
      comment = true;
      kind = 'raw';
    }
    // A reviewed marker and a raw line are each their own block.
    if (!cur || cur.kind !== kind || kind === 'reviewed' || (kind === 'raw' && !fence && cur.kind === 'raw' && /^#{1,6}\s/.test(line))) {
      flush();
      cur = { kind, lines: [], line: firstLine + i };
    }
    (cur as { lines: string[] }).lines.push(line);
    // A fence holds `%%` off (inside one it is code), as an HTML comment does.
    if (!fence && !comment) hidden = openAfter(lines, i, false);
    // A reviewed marker is a block of its own, with whatever a comment it opens hides.
    if (kind === 'reviewed' && !hidden) flush();
  });
  // An HTML comment left open runs to the end of the section, but not over the blank lines there: they part it from
  // the next heading, or are the file's final newline, so they change as the scene moves.
  const open = (comment as boolean) ? (cur as { lines: string[] } | null) : null;
  while (open && open.lines.length > 1 && !open.lines[open.lines.length - 1].trim()) open.lines.pop();
  flush();
  return blocks;
};

export const parseScript = (text: string): ScriptDoc => {
  const bom = text.startsWith('\uFEFF');
  const input = bom ? text.slice(1) : text;
  // The ending most lines use, for the lines of a new scene. Each line read is written back with its own.
  const crlf = (input.match(/\r\n/g) ?? []).length;
  const lf = (input.match(/\n/g) ?? []).length - crlf;
  const eol: '\n' | '\r\n' = crlf > lf ? '\r\n' : '\n';
  return { ...parseLines(input), eol, ...(bom ? { bom } : {}) };
};

/**
 * The doc from text split on `\n`. Lines are read without a `\r` ending, CRLF or LF alike; the raw text kept for
 * writing back (preamble, sections) keeps every line's ending, so a save rewrites no line it didn't change (git
 * would count it as new, and it would lose its author).
 */
const parseLines = (md: string): Omit<ScriptDoc, 'eol'> => {
  const raws = md.split('\n');
  const lines = raws.map((l) => l.replace(/\r$/, ''));
  // A heading inside a code fence, an HTML comment or a `%%` comment is hidden. Read top down, as Obsidian reads
  // them: whichever opens first holds the others off, so a fence inside a `%%` comment is hidden text and a `%%`
  // inside a fence is code. Only one that closes before the next marked heading counts (`closedLater`).
  const heads: number[] = [];
  let fence = false;
  let comment = false;
  let hidden = false;
  lines.forEach((l, i) => {
    if (comment) {
      if (l.includes('-->')) comment = false;
    } else if (fence) {
      if (isFence(l)) fence = false;
    } else if (hidden) hidden = openAfter(lines, i, true);
    else if (isFence(l)) fence = closedLater(lines, i, isFence);
    else if (opensComment(l)) comment = closedLater(lines, i, (x) => x.includes('-->'));
    else {
      if (/^## /.test(l)) heads.push(i);
      hidden = openAfter(lines, i, false);
    }
  });
  const preamble = raws.slice(0, heads[0] ?? raws.length).join('\n');
  const sections: Section[] = [];
  // Ids written in the file are claimed first, so a new heading's slug can never take one.
  const used = new Set<string>(heads.map((h) => SCENE_MARK.exec(lines[h])?.[1]).filter((x): x is string => !!x));
  const taken = new Set<string>();
  heads.forEach((h, k) => {
    const end = heads[k + 1] ?? lines.length;
    const raw = raws.slice(h, end).join('\n');
    const ends = end === lines.length ? { ends: true } : {};
    const headLine = lines[h].slice(3);
    const mark = SCENE_MARK.exec(headLine);
    const heading = headLine.replace(SCENE_MARK, ' ').trim();
    if (!mark && NON_SCENE.test(heading)) {
      sections.push({ kind: 'raw', raw, ...ends });
      return;
    }
    let id = mark?.[1];
    // A marker already taken by a scene above (a scene pasted twice, marker and all): this one is a new scene, and
    // gets its own id the way a heading with no marker does. Two scenes with one id break every render. So does one
    // every object already has (`inherited`).
    const again = !!id && (taken.has(id) || inherited(id));
    if (!id || again) {
      id = again ? id! : slug(heading);
      if (used.has(id) || inherited(id)) for (let n = 2; ; n++) if (!used.has(`${id}-${n}`)) { id = `${id}-${n}`; break; }
      used.add(id);
    }
    taken.add(id);
    sections.push({ kind: 'scene', id, heading, blocks: parseBlocks(lines.slice(h + 1, end), h + 2), raw, ...ends, hadMarker: !!mark && !again });
  });
  return { preamble, sections, noPreamble: heads[0] === 0, ...(heads.length ? {} : { preambleEnds: true }), ...(md && !md.endsWith('\n') ? { noFinalNewline: true } : {}) };
};

/** A block's line written fresh, or null for none (a blank VO line). One inside a `%%` comment is hidden text: written as it is, blank or not, with no `> ` or escape added. */
const lineText = (kind: BlockKind, l: string, inside: boolean): string | null =>
  inside || (kind !== 'note' && kind !== 'vo') ? l : kind === 'note' ? (l ? `> ${l}` : '>') : l.trim() ? escapeVO(l) : null;

/** Per line of a block, whether it is inside a `%%` comment. Only notes and VO read any: other blocks are written as they are. */
const hiddenLines = (kind: BlockKind, lines: string[]): boolean[] => (kind === 'note' || kind === 'vo' ? inComment(lines) : lines.map(() => false));

/**
 * The lines a block is written from: VO with its stray `%%` escaped. A note's empty lines at its end go (an Enter
 * typed there writes no bare `>` line), but one a `%%` comment holds, and a blank line inside the note, stay.
 */
const textLines = (b: ScriptBlock): string[] => {
  const lines = (b.kind === 'vo' ? escapePct(b.text) : b.text).split('\n');
  if (b.kind !== 'note') return lines;
  const inside = inComment(lines);
  let n = lines.length;
  while (n > 1 && !lines[n - 1].trim() && !inside[n - 1]) n--;
  return lines.slice(0, n);
};

const blockText = (b: ScriptBlock): string => {
  const lines = textLines(b);
  const inside = hiddenLines(b.kind, lines);
  return lines.flatMap((l, k) => lineText(b.kind, l, inside[k]) ?? []).join('\n');
};

/** Two runs of blocks that read the same: kinds and texts, whatever the file's line numbers. */
export const sameBlocks = (a: ScriptBlock[], b: ScriptBlock[]) =>
  a.length === b.length && a.every((x, i) => x.kind === b[i].kind && x.text === b[i].text);

const headingLine = (s: SceneSection) => `## ${s.heading} %%scene:${s.id}%%`;

/**
 * For each line of `a`, the index of the line of `b` it pairs with in a longest common subsequence of the two, or -1.
 * Of the longest, the one with the most pairs that are `likely` (where two lines alike were).
 */
const lcs = (a: string[], b: string[], likely?: (i: number, j: number) => boolean): number[] => {
  const one = likely ? Math.min(a.length, b.length) + 1 : 1;
  const w = (i: number, j: number) => (a[i] !== b[j] ? 0 : one + (likely?.(i, j) ? 1 : 0));
  const L = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) L[i][j] = Math.max(w(i, j) && L[i + 1][j + 1] + w(i, j), L[i + 1][j], L[i][j + 1]);
  const out = new Array<number>(a.length).fill(-1);
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (w(i, j) && L[i][j] === L[i + 1][j + 1] + w(i, j)) out[i++] = j++;
    else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  return out;
};

/** Each line with the paragraph (the run of non-blank lines) it is in. */
const inParagraph = (ls: string[]) =>
  ls.map((l, i) => {
    if (!l.trim()) return l;
    let from = i;
    let to = i;
    while (ls[from - 1]?.trim()) from--;
    while (ls[to + 1]?.trim()) to++;
    return `${l}\n${ls.slice(from, to + 1).join('\n')}`;
  });

/**
 * For each line of `a`, the index of the line of `b` it pairs with, in order, or -1. The lines of a paragraph left as
 * it was pair first, so a `%%` line after a deleted paragraph pairs with its own line, not the deleted one's; then the
 * lines between those pairs, an edited paragraph's among them.
 */
const alignLines = (a: string[], b: string[]): number[] => {
  const out = lcs(inParagraph(a), inParagraph(b));
  for (let i = 0, i0 = 0, j0 = 0; i <= a.length; i++) {
    if (i < a.length && out[i] < 0) continue;
    const j = i < a.length ? out[i] : b.length;
    lcs(a.slice(i0, i), b.slice(j0, j)).forEach((k, n) => k >= 0 && (out[i0 + n] = j0 + k));
    i0 = i + 1;
    j0 = j + 1;
  }
  return out;
};

/** A line's ending as read: `''` for the line the file ended on, which had none. */
type Eol = '\r\n' | '\n' | '';

/** A line to write, with the ending it had when read. A new line has none yet: it takes the one most of its scene's lines have. */
interface Out {
  text: string;
  eol?: Eol;
}

/** A scene's text as read: its lines with their endings, its heading, and its blocks (`line` counted from the heading). */
interface Part {
  lines: Out[];
  heading?: string;
  id?: string;
  blocks: ScriptBlock[];
  ends: boolean;
}

/** A scene's `raw` read on its own, as the file's parse read that section. */
const readPart = (raw: string, ends: boolean): Part => {
  const raws = raw.split('\n');
  const lines: Out[] = raws.map((l, i) => ({ text: l.replace(/\r$/, ''), eol: ends && i === raws.length - 1 ? '' : l.endsWith('\r') ? '\r\n' : '\n' }));
  const head = /^## /.test(lines[0].text) ? lines[0].text.slice(3) : undefined;
  if (head === undefined) return { lines, blocks: [], ends };
  return { lines, heading: head.replace(SCENE_MARK, ' ').trim(), id: SCENE_MARK.exec(head)?.[1], blocks: parseBlocks(lines.slice(1).map((l) => l.text), 2), ends };
};

/** Whether a scene's new lines end in CRLF: as most of the lines it was read with do, or the file's lines for a new scene. */
const usualCR = (parts: Part[], doc: ScriptDoc): boolean => {
  const known = parts.flatMap((p) => p.lines.flatMap((l) => (l.eol ? [l.eol === '\r\n'] : [])));
  const cr = known.filter(Boolean).length;
  return !known.length || cr * 2 === known.length ? doc.eol === '\r\n' : cr * 2 > known.length;
};

/**
 * A changed scene's lines written with their endings: each line read keeps the
 * one it had, and a new line takes the scene's usual one (`cr`). So does a line
 * the file ended on that no longer ends it. When `last`, the last line stands
 * for what follows the file's final newline. It goes when the line before it
 * is the one the file ended on and had none, or is new in a file that had none.
 */
const writeLines = (lines: Out[], cr: boolean, last: boolean, doc: ScriptDoc): string[] => {
  const ended = last ? lines.length - 1 : lines.length;
  const end = ended - 1;
  const bare = last && end >= 0 && !!lines[end].text.trim() && (lines[end].eol !== undefined ? lines[end].eol === '' : !!doc.noFinalNewline);
  const out = lines.map((l, i) => (i < ended && !(bare && i === end) && (l.eol === '\r\n' || (l.eol !== '\n' && cr)) ? `${l.text}\r` : l.text));
  return bare ? out.slice(0, -1) : out;
};

/**
 * A scene written fresh, with its endings. Each line is paired with a line
 * of the scene as read, in order, so an edit doesn't shift the pairs after it;
 * a line moved past others pairs with a leftover line of its text, and the
 * blank lines keep their places. A line written back as it was keeps the
 * ending it had, and a new or edited one takes the ending most of the scene's
 * lines had, or the file's for a new scene. When `last`, the empty last line
 * stands for the file's final newline. It goes when the line before it was
 * the file's last and had none, or is new or edited in a file that had none.
 */
const withEndings = (lines: string[], s: SceneSection, doc: ScriptDoc, last: boolean): string[] => {
  // The scene as read: each line and whether it ended in \r\n; null for the one the file ended on.
  const was = (s.raw?.split('\n') ?? []).map((l, i, all) => ({ text: l.replace(/\r$/, ''), cr: s.ends && i === all.length - 1 ? null : l.endsWith('\r') }));
  // A file that ends in a newline has nothing after it: no line.
  if (s.ends && was.at(-1)?.text === '') was.pop();
  const known = was.flatMap((w) => (w.cr === null ? [] : [w.cr]));
  const cr = known.filter(Boolean).length;
  const usual = !known.length || cr * 2 === known.length ? doc.eol === '\r\n' : cr * 2 > known.length;
  // The lines that get an ending: all but the one the file ends on.
  const ended = last ? lines.slice(0, -1) : lines;
  const at = alignLines(ended, was.map((w) => w.text));
  const paired = new Set(at);
  const left = new Map<string, number[]>();
  was.forEach((w, j) => paired.has(j) || left.set(w.text, [...(left.get(w.text) ?? []), j]));
  const pair = ended.map((l, i) => (at[i] >= 0 ? at[i] : (left.get(l)?.shift() ?? -1)));
  // A blank line has no text to follow: when paragraphs swap, the blank lines between them stay where they were.
  const blank = pair.flatMap((j, i) => (j >= 0 && !ended[i].trim() ? [i] : []));
  const slots = blank.map((i) => pair[i]).sort((x, y) => x - y);
  blank.forEach((i, k) => (pair[i] = slots[k]));
  const end = ended.length - 1;
  const bare = last && !!ended[end]?.trim() && (pair[end] >= 0 ? was[pair[end]].cr === null : !!doc.noFinalNewline);
  const out = lines.map((l, i) => (i < ended.length && !(bare && i === end) && (was[pair[i]]?.cr ?? usual) ? `${l}\r` : l));
  return bare ? out.slice(0, -1) : out;
};

/** Block `k` of a scene as read (`p`), and whether a block is it as it was (`same`) or an edit of it. */
interface Pair {
  p: Part;
  k: number;
  same: boolean;
}

/**
 * For each block of each scene, the block as read that it is, or none for a new one. A scene's own blocks are those
 * of its text as read (`own`: its `raw`, then what scenes merged into it brought). Blocks left as they were pair
 * first, in order, then one moved; then one as it was in another scene, moved there (a split, a paragraph moved
 * across a scene's edge), that scene removed since (`gone`) or not. Then a block between two that kept their order is an edit of a leftover of its kind
 * between theirs, and last a VO paragraph is one whose words a leftover anywhere has, its cues renamed or moved.
 */
const pairBlocks = (scenes: SceneSection[], own: Part[][], gone: Part[]): (Pair | undefined)[][] => {
  const key = (b: ScriptBlock) => `${b.kind}\0${b.text}`;
  const blocks = (ps: Part[]) => ps.flatMap((p) => p.blocks.map((b, k) => ({ p, k, b })));
  const was = own.map(blocks);
  const all = [...was.flat(), ...blocks(gone)];
  const used = new Set<ScriptBlock>();
  const pairs: (Pair | undefined)[][] = scenes.map((s) => s.blocks.map(() => undefined));
  const pair = (si: number, i: number, w: { p: Part; k: number; b: ScriptBlock }, same: boolean) => {
    pairs[si][i] = { p: w.p, k: w.k, same };
    used.add(w.b);
  };
  // Of blocks alike, the one read where this one was is likely it. A block's `line` counts from the file's top, a
  // part's from its heading: where each part sat in the file is what most of its blocks still in the doc say.
  const read = new Map<string, typeof all>();
  for (const w of all) read.set(key(w.b), [...(read.get(key(w.b)) ?? []), w]);
  const votes = new Map<Part, Map<number, number>>();
  for (const s of scenes)
    for (const b of s.blocks)
      for (const w of (b.line !== undefined && read.get(key(b))) || []) {
        const v = votes.get(w.p) ?? new Map<number, number>();
        const d = (b.line as number) - (w.b.line as number);
        votes.set(w.p, v.set(d, (v.get(d) ?? 0) + 1));
      }
  const top = new Map([...votes].map(([p, v]) => [p, [...v].sort((x, y) => y[1] - x[1])[0][0]]));
  const where = (b: ScriptBlock, w: { p: Part; b: ScriptBlock }) => b.line !== undefined && b.line === (w.b.line as number) + (top.get(w.p) ?? NaN);
  const kept = scenes.map((s, si) => lcs(s.blocks.map(key), was[si].map((w) => key(w.b)), (i, j) => where(s.blocks[i], was[si][j])));
  kept.forEach((at, si) => at.forEach((j, i) => j >= 0 && pair(si, i, was[si][j], true)));
  // The first leftover that `fits` each block not paired yet, in its own scene or (`anywhere`) in its own scene first;
  // of those, first one read where it was.
  const take = (fits: (b: ScriptBlock, w: ScriptBlock) => boolean, same: boolean, anywhere: boolean) =>
    scenes.forEach((s, si) =>
      s.blocks.forEach((b, i) => {
        const can = pairs[si][i] ? [] : (anywhere ? [...was[si], ...all] : was[si]).filter((x) => !used.has(x.b) && fits(b, x.b));
        const w = can.find((x) => where(b, x)) ?? can[0];
        if (w) pair(si, i, w, same);
      }),
    );
  const exact = (b: ScriptBlock, w: ScriptBlock) => key(b) === key(w);
  take(exact, true, false);
  // A blank block from elsewhere only if it was read: a new one is a paragraph not typed into yet, written nowhere.
  take((b, w) => exact(b, w) && (!!b.text.trim() || b.line !== undefined), true, true);
  scenes.forEach((s, si) => {
    let from = -1;
    s.blocks.forEach((b, i) => {
      if (kept[si][i] >= 0) from = kept[si][i];
      if (pairs[si][i] || !b.text.trim()) return;
      const to = kept[si].slice(i + 1).find((j) => j >= 0) ?? was[si].length;
      for (let j = from + 1; j < to; j++)
        if (!used.has(was[si][j].b) && was[si][j].b.kind === b.kind) {
          pair(si, i, was[si][j], false);
          from = j;
          break;
        }
    });
  });
  const words = (b: ScriptBlock) => (b.kind === 'vo' ? voKey(b.text) : '');
  take((b, w) => !!words(b) && words(b) === words(w), false, true);
  return pairs;
};

/** A line's `%`s with the backslashes after each: two VO lines alike in it pair their `%%`s alike. */
const pctShape = (l: string) => (l.match(/%\\*/g) ?? []).join('');

/**
 * An edited block's lines: one whose text reads as it did keeps its bytes (`>No space.`, an old escape), the rest are
 * written fresh. A VO line whose `%%`s are escaped otherwise than its paragraph now escapes them (a `%%` typed in
 * Obsidian that a cue after it leaves over) is written fresh too, so the file pairs them as the editor does. A line
 * written fresh keeps the ending of the line it took the place of: the next one between the lines kept around it.
 * One more than were there is new.
 */
const editedLines = (b: ScriptBlock, was: ScriptBlock, src: Out[]): Out[] => {
  const lines = textLines(b);
  const inside = hiddenLines(b.kind, lines);
  const wasInside = hiddenLines(was.kind, src.map((l) => l.text));
  const at = lcs(lines, textLines(was));
  const keep = lines.map((l, k) => at[k] >= 0 && inside[k] === wasInside[at[k]] && (b.kind !== 'vo' || pctShape(src[at[k]].text) === pctShape(l)));
  let free = 0;
  return lines.flatMap((l, k) => {
    if (keep[k]) {
      free = at[k] + 1;
      return [src[at[k]]];
    }
    const text = lineText(b.kind, l, inside[k]);
    if (text === null) return [];
    const next = keep.indexOf(true, k + 1);
    return [{ text, eol: free < (next < 0 ? src.length : at[next]) ? src[free++].eol : undefined }];
  });
};

/** A scene's lines written fresh, without their endings: the heading, and its blocks a blank line apart. */
const freshLines = (s: SceneSection): string[] =>
  [headingLine(s), '', ...s.blocks.filter((b) => b.text.trim()).map(blockText).flatMap((t, i) => (i ? ['', t] : [t])), ''].join('\n').split('\n');

/**
 * A changed scene's lines, each with the ending it was read with; when `last`,
 * the one after the file's final newline ends them. What the edit didn't
 * change is written as it was read, wherever it went: the heading, a block left
 * as it was (moved or not, into another scene too), the blank lines under the
 * heading, at the end and between two blocks that still follow each other, and
 * an edited block's lines that read as they did. Only the rest is written
 * fresh: a new or edited line, and one blank line between blocks that were not
 * neighbours. Kept bytes that would read back as anything but the fresh scene
 * does give way to it: then null. `own` is the scene's text as read (`main`,
 * its `raw`, then what scenes merged into it brought), `pairs` its blocks'.
 */
const sceneLines = (s: SceneSection, main: Part | undefined, own: Part[], pairs: (Pair | undefined)[], last: boolean): Out[] | null => {
  if (main && main.heading === undefined) return null;
  const first = (p: Part, k: number) => (p.blocks[k].line as number) - 1;
  const after = (p: Part, k: number) => first(p, k) + (p.blocks[k].lines as number);
  const lines = (q: Pair) => q.p.lines.slice(first(q.p, q.k), after(q.p, q.k));
  // The blank lines before block k as read, and with k past the last block, those after it.
  const gap = (p: Part, k: number) => p.lines.slice(k ? after(p, k - 1) : 1, k < p.blocks.length ? first(p, k) : p.lines.length);
  // A blank block is written only as it was read: a new one is a paragraph not typed into yet.
  const out = s.blocks.flatMap((b, i) => (b.text.trim() || pairs[i]?.same ? [i] : []));
  const blank: Out = { text: '' };
  // The blank lines written between blocks that were not neighbours.
  const seps: Out[] = [];
  const sep = () => {
    const x: Out = { text: '' };
    seps.push(x);
    return [x];
  };
  const written: Out[] = [main && main.heading === s.heading && main.id === s.id ? main.lines[0] : { text: headingLine(s), eol: main?.lines[0].eol }];
  out.forEach((i, n) => {
    const q = pairs[i];
    const prev = n ? pairs[out[n - 1]] : undefined;
    const from = prev ? own.indexOf(prev.p) : -1;
    // The blank lines under the heading are kept whatever comes first. A scene that had no blocks has only those at its
    // end: they stay there. Between the last block of a scene and the first of the one merged into it after it, those
    // that were before the heading that went, or one blank line if the heading came right after the block.
    if (!n) written.push(...(main?.blocks.length ? gap(main, 0) : sep()));
    else if (q && prev && q.p === prev.p && q.k === prev.k + 1) written.push(...gap(q.p, q.k));
    else if (q && prev && from >= 0 && own[from + 1] === q.p && !q.k && prev.k === prev.p.blocks.length - 1 && !prev.p.ends && gap(prev.p, prev.p.blocks.length).length)
      written.push(...gap(prev.p, prev.p.blocks.length));
    else written.push(...sep());
    written.push(...(!q ? blockText(s.blocks[i]).split('\n').map((text) => ({ text })) : q.same ? lines(q) : editedLines(s.blocks[i], q.p.blocks[q.k], lines(q))));
  });
  // So are those before the next heading, or the file's end, while the scene ends where it did.
  const end = own.at(-1);
  const tail = end && !!end.ends === last ? gap(end, end.blocks.length) : [blank];
  written.push(...(last && !tail.length ? [blank] : tail));
  // Each of those takes the ending of a blank line of the scene no longer written, in order: when paragraphs swap,
  // the blank lines between them stay where they were.
  const kept = new Set(written);
  const slots = own.flatMap((p) => {
    const inBlock = new Set(p.blocks.flatMap((_, k) => Array.from({ length: after(p, k) - first(p, k) }, (_, n) => first(p, k) + n)));
    return p.lines.filter((l, i) => i > 0 && !inBlock.has(i) && !kept.has(l) && l.eol);
  });
  seps.forEach((x, k) => k < slots.length && (x.eol = slots[k].eol));
  const reads = (ls: string[]) => {
    const x = parseLines(ls.join('\n')).sections[0];
    return x?.kind === 'scene' && [x.heading, x.id, ...x.blocks.filter((b) => b.text.trim()).map((b) => `${b.kind}\0${b.text}`)].join('\0\0');
  };
  return reads(written.map((l) => l.text)) === reads(freshLines(s)) ? written : null;
};

/**
 * Write the doc back. A scene whose heading and blocks match what was parsed
 * keeps its original text (only its heading line gains the id comment if it
 * lacked one). A changed one keeps the bytes of what didn't change in it
 * (`sceneLines`), so a save rewrites only the lines that were edited.
 */
export const serializeScript = (doc: ScriptDoc): string => {
  // Each part's text, and whether its last line has no ending of its own (it ended the file when read).
  const parts: { text: string; ends: boolean }[] = doc.noPreamble && !doc.preamble ? [] : [{ text: doc.preamble, ends: !!doc.preambleEnds }];
  // Every scene's text as read, so a block that went to another scene is written there as it was.
  const scenes = scenesOf(doc);
  const mains = scenes.map((s) => (s.raw === undefined ? undefined : readPart(s.raw, !!s.ends)));
  const own = scenes.map((s, i) => [...(mains[i] ? [mains[i]] : []), ...(s.merged ?? []).map((m) => readPart(m.raw, !!m.ends))]);
  const pairs = pairBlocks(scenes, own, (doc.gone ?? []).map((g) => readPart(g.raw, !!g.ends)));
  doc.sections.forEach((s, k) => {
    if (s.kind === 'raw') {
      parts.push({ text: s.raw, ends: !!s.ends });
      return;
    }
    const i = scenes.indexOf(s);
    const p = mains[i];
    if (s.raw !== undefined && p?.heading === s.heading && sameBlocks(p.blocks, s.blocks)) {
      const rawLines = s.raw.split('\n');
      // The heading line as written if it carries this id already; else the id goes on, and the line keeps its ending.
      if (p.id !== s.id) rawLines[0] = headingLine(s) + (rawLines[0].endsWith('\r') ? '\r' : '');
      parts.push({ text: rawLines.join('\n'), ends: !!s.ends });
      return;
    }
    const last = k === doc.sections.length - 1;
    const lines = sceneLines(s, p, own[i], pairs[i], last);
    parts.push({ text: (lines ? writeLines(lines, usualCR(own[i], doc), last, doc) : withEndings(freshLines(s), s, doc, last)).join('\n'), ends: last });
  });
  // The parts are joined by newlines, so a part's last line is ended by where it now sits. One the file ended on
  // that has a part after it now takes the ending of the line before it. One that had a part after it and now ends
  // the file keeps its last line's newline: git would count the line changed without it, and give it to whoever
  // commits. An empty line there, before the heading that followed, goes: it stood for that newline. A line of spaces
  // is a line like any other.
  return (doc.bom ? '\uFEFF' : '') + parts
    .map(({ text, ends }, k) => {
      const last = k === parts.length - 1;
      const ls = text.split('\n');
      if (ends && !last) return !text.endsWith('\r') && (ls.length > 1 ? ls[ls.length - 2].endsWith('\r') : doc.eol === '\r\n') ? `${text}\r` : text;
      if (!ends && last) return ls[ls.length - 1].replace(/\r$/, '') ? `${text}\n` : text.replace(/\r$/, '');
      return text;
    })
    .join('\n');
};

export const scenesOf = (doc: ScriptDoc): SceneSection[] => doc.sections.filter((s): s is SceneSection => s.kind === 'scene');

/** The text a scene was read as: its `raw`, then what scenes merged into it brought. */
const readAs = (s: SceneSection): { raw: string; ends?: boolean }[] => [...(s.raw === undefined ? [] : [{ raw: s.raw, ...(s.ends ? { ends: true } : {}) }]), ...(s.merged ?? [])];

/** Scene `from` merged into `to`: the text it was read as goes along with its blocks, so they keep their bytes there. */
export const mergeRaw = (to: SceneSection, from: SceneSection): void => {
  const brought = readAs(from);
  if (brought.length) to.merged = [...(to.merged ?? []), ...brought];
};

/** Scene `s` taken out of the script: the text it was read as stays with the doc, for a block moved out of it first. */
export const goneRaw = (doc: ScriptDoc, s: SceneSection): void => {
  const was = readAs(s);
  if (was.length) doc.gone = [...(doc.gone ?? []), ...was];
};

/**
 * Comments that look like a scene or cue marker but that the parser passes over, so nothing says they went wrong: a
 * heading's `%%scene:Odd Name%%` is read as part of its title, and a cue the timing doesn't read as one
 * (`%%cue:bot.tom%%`, `%%cue: spaced%%`) times nothing. One line each, with its line in the file and the marker as it
 * would be read. Read as the parser reads them: a heading by `SCENE_MARK`, a scene's VO (`sceneVO`) comment by comment
 * as `cueIdsIn` does.
 */
export const badMarkers = (doc: ScriptDoc): string[] => {
  const out: string[] = [];
  const id = (m: string) => m.slice(2, -2).replace(/^\s*\w+\s*:/, '').trim().replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || '<id>';
  /** `text` is `parts` joined by a blank line, each with its first line in the file. */
  const each = (parts: { text: string; line: number }[], kind: 'scene' | 'cue', ok: (m: string) => boolean, why: string) => {
    const look = new RegExp(`^%%\\s*${kind}\\s*:`, 'i');
    let start = 0;
    const at = parts.map((p) => {
      const x = { ...p, start };
      start += p.text.length + 2;
      return x;
    });
    for (const m of parts.map((p) => p.text).join('\n\n').matchAll(COMMENT_RE)) {
      // A marker is one line; a comment over several hides VO, whatever it holds.
      if (m[0].includes('\n') || !look.test(m[0]) || ok(m[0])) continue;
      const p = at.findLast((x) => x.start <= m.index);
      if (!p) continue;
      const line = p.line + (p.text.slice(0, m.index - p.start).match(/\n/g) ?? []).length;
      out.push(`line ${line}: ${m[0]} is no ${kind === 'cue' ? 'cue' : 'scene marker'} (an id is letters, digits, - and _), so ${why}: write %%${kind}:${id(m[0])}%%`);
    }
  };
  let line = doc.noPreamble ? 1 : doc.preamble.split('\n').length + 1;
  for (const s of doc.sections) {
    const raw = s.raw ?? '';
    if (s.kind === 'scene') {
      each([{ text: raw.split('\n')[0], line }], 'scene', (m) => SCENE_MARK.exec(m)?.[0].trim() === m, 'the heading reads it as part of its title');
      // As `sceneVO` holds them. Escaping adds no line break, so the lines count the same.
      const vo = s.blocks.filter((b) => b.kind === 'vo').map((b) => ({ text: escapePct(b.text), line: b.line ?? 0 }));
      each(vo, 'cue', (m) => cueIdsIn(m).length > 0, 'nothing is timed to it');
    }
    line += raw.split('\n').length;
  }
  return out;
};

/**
 * VO paragraphs whose `%%`s Obsidian pairs otherwise than the editor and the word clock (`pctPlan`). Obsidian pairs
 * every `%%` top down, a marker's too; the editor keeps a marker whole and reads a `%%` left over before it as literal.
 * The file the editor writes pairs the same both ways (`%\%`); one typed in Obsidian may not (`%%see%%cue:k%%later%%`),
 * and then a marker shows as words there, or words show in one and hide in the other. One line each, with its first
 * line in the file and the words that differ. `md`: the file, as it is.
 */
export const pairedApart = (md: string): string[] => {
  const out: string[] = [];
  const file = md.split('\n').map((l) => l.replace(/\r$/, ''));
  const words = (t: string) => t.split(/\s+/).filter(Boolean);
  for (const s of scenesOf(parseScript(md)))
    for (const b of s.blocks) {
      if (b.kind !== 'vo' || !b.line) continue;
      // The paragraph's lines as the file has them, a line's own escape aside. Obsidian shows `%\%` as `%%`, and a `%%`
      // it can't pair here as it is (it runs on into what follows).
      const raw = file.slice(b.line - 1, b.line - 1 + (b.lines ?? 1)).map(unescapeVO).join('\n');
      const a = words(raw.replace(/%%[\s\S]*?%%/g, ' ').replace(/%\\(\\*)(?=%)/g, '%$1'));
      let heard = '';
      let at = 0;
      for (const m of pctMasked(b.text).matchAll(/%%[\s\S]*?%%/g)) {
        heard += `${b.text.slice(at, m.index)} `;
        at = (m.index ?? 0) + m[0].length;
      }
      const e = words(heard + b.text.slice(at));
      if (a.join(' ') === e.join(' ')) continue;
      let i = 0;
      while (i < a.length && i < e.length && a[i] === e[i]) i++;
      let j = 0;
      while (j < a.length - i && j < e.length - i && a[a.length - 1 - j] === e[e.length - 1 - j]) j++;
      const quote = (ws: string[]) => (ws.length ? `"${ws.length > 6 ? `${ws.slice(0, 5).join(' ')} …` : ws.join(' ')}"` : 'nothing');
      out.push(
        `line ${b.line ?? 0}: Obsidian pairs this paragraph's %% otherwise than the editor and the word clock: Obsidian shows ${quote(a.slice(i, a.length - j))} where the clock reads ${quote(e.slice(i, e.length - j))}. Write a %% meant as text %\\%, and end a comment before a marker.`,
      );
    }
  return out;
};

/**
 * The VO lines the reviewed markers approve, by their words: every VO line
 * above the file's last marker, read as the approval check reads the file.
 * Sorted, so an edit that only reorders them compares the same.
 */
export const reviewedVO = (doc: ScriptDoc): string[] => {
  const text = serializeScript(doc);
  let last = 0;
  text.split('\n').forEach((l, i) => {
    if (REVIEWED.test(l.trim())) last = i + 1;
  });
  const out: string[] = [];
  for (const s of scenesOf(parseScript(text)))
    for (const b of s.blocks) if (b.kind === 'vo' && b.line && b.line < last) out.push(...b.text.split('\n').map(voKey).filter(Boolean));
  return out.sort();
};

/**
 * The scene's VO paragraphs, joined, each as its file holds it (`escapePct`): a `%%` one leaves over is literal
 * (`%\%`), not half a comment that hides the words up to the next `%%`, a cue's included. What the word clock and the
 * aligner read.
 */
export const sceneVO = (s: SceneSection): string =>
  s.blocks
    .filter((b) => b.kind === 'vo')
    .map((b) => escapePct(b.text))
    .join('\n\n');

/**
 * The script down to its last reviewed marker, line by line as the locked
 * server compares it (`%%…%%` comments and spacing aside). The locked editor
 * may not change any of it, moving a line included. Empty with no marker.
 */
export const aboveReview = (doc: ScriptDoc): string => {
  const lines = serializeScript(doc).split('\n');
  let last = -1;
  lines.forEach((l, i) => REVIEWED.test(l.trim()) && (last = i));
  return lines
    .slice(0, last + 1)
    .map((l) => l.replace(/^\s*>\s?/, '> ').replace(/%%[\s\S]*?%%/g, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
};

/** A scene title as typed, less an `S<n> ·` prefix ("S1b · ", "S2: "): `renumber` gives a scene its number. */
export const bareTitle = (title: string): string => title.trim().replace(/^S\d+[a-z]*\s*[·:.\-–—]\s*/i, '').trim();

/** A scene title that names a section the script keeps apart from its scenes (Open flags, Notes): not a scene's. */
export const bookkeepingTitle = (title: string): boolean => NON_SCENE.test(bareTitle(title));

/** A heading's `S<n> · ` prefix, as `renumber` reads one: none for an unnumbered scene (Introduction) or an "S2a". */
export const sNumber = (heading: string): string | undefined => /^S\d+\s*[·:.\-–—]\s*/.exec(heading)?.[0];

/**
 * Renumber `S<n> ·` headings in order, leaving unnumbered scenes (Introduction) alone. From the `from`th scene on:
 * the ones before it keep their numbers (a gap there stays, so headings above a reviewed marker don't change), and
 * the count goes on from the last of them. So does a heading `keep` says to leave as it is (one the locked editor
 * must keep), wherever it is. Returns those of them whose number is out of order now.
 */
export const renumber = (doc: ScriptDoc, from = 0, keep: (s: SceneSection) => boolean = () => false): string[] => {
  let n = 0;
  const held: string[] = [];
  scenesOf(doc).forEach((s, i) => {
    const m = /^S(\d+)(\s*[·:.\-–—]\s*)/.exec(s.heading);
    if (!m) return;
    if (i >= from && keep(s) && Number(m[1]) !== n + 1) held.push(s.heading);
    if (i < from || keep(s)) n = Number(m[1]);
    else s.heading = `S${++n}${m[2]}${s.heading.slice(m[0].length)}`;
  });
  return held;
};

/**
 * A video's id and title from its script's file name. A name that opens with a code (a token with a digit in it:
 * `E12 Bond yields.md`, `S2E3 Pilot.md`, `2024-03 Recap.md`) has that code as its id and the rest as its title; any
 * other is its own title, and its id the title as a slug (`how-bond-yields-work`). A trailing ` - Script` is left out,
 * for a folder that keeps other notes beside its scripts.
 */
export const lessonFromFileName = (name: string): { id: string; title: string } => {
  const base = name.replace(/\.md$/i, '').replace(/\s*[—–-]\s*Script$/i, '').trim();
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)\s+(.+)$/.exec(base);
  // An id is letters, digits and dashes (it names files and compositions): a code's dots and underscores become dashes.
  if (m && /\d/.test(m[1])) return { id: m[1].replace(/[._]+/g, '-').replace(/^-+|-+$/g, '') || slug(base), title: m[2] };
  // A title with nothing an id can be made from (one in another script, say) gets one from its own characters.
  const made = slug(base);
  return { id: made === 'scene' && !/scene/i.test(base) ? `video-${[...base].reduce((h, c) => (Math.imul(h, 31) + c.codePointAt(0)!) >>> 0, 7).toString(36)}` : made, title: base };
};

/** Videos in order by id, numbers read as numbers (E2 before E10). */
export const lessonOrder = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true });

/**
 * After a save: take the server's fresh parse (original text and line numbers)
 * for every scene whose blocks it agrees on, and keep the editor's own version
 * of the rest. An empty paragraph just added in the editor is not in the file yet,
 * so a plain swap would make it vanish under the cursor.
 */
export const mergeParsed = (mine: ScriptDoc, theirs: ScriptDoc): ScriptDoc => {
  const byId = new Map(scenesOf(theirs).map((s) => [s.id, s]));
  return {
    preamble: theirs.preamble,
    noPreamble: theirs.noPreamble,
    preambleEnds: theirs.preambleEnds,
    noFinalNewline: theirs.noFinalNewline,
    bom: theirs.bom,
    eol: theirs.eol,
    sections: mine.sections.map((s) => {
      if (s.kind !== 'scene') return s;
      const t = byId.get(s.id);
      if (!t) return s;
      // The file has what was merged into it now.
      return t.heading === s.heading && sameBlocks(t.blocks, s.blocks) ? t : { ...s, raw: t.raw, ends: t.ends, hadMarker: t.hadMarker, merged: undefined };
    }),
  };
};
