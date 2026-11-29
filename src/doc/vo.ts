/**
 * VO text as the editor stores it in the script's Markdown.
 *
 * A scene's VO is its paragraphs, with cues as inline comment markers:
 * `%%cue:chart%%`. A `%%…%%` marker is a comment in Obsidian's Markdown, hidden in
 * its reading view, so the script still reads clean there, and the marker
 * travels with the words around it when the text is edited. A cue lands on the
 * word that follows it.
 *
 * Not spoken, and so not counted: every `%%…%%` comment, and the
 * `[NEW VO: not approved]` provenance tag.
 *
 * This file is also run by plain `node` (the blame filter, editor/server/
 * blame-filter.ts), so it imports nothing and uses only types Node can strip.
 */

export const COMMENT_RE = /%%[\s\S]*?%%/g;
/** A comment that is a cue, whole: `%%%cue:x%%` is a comment holding `%cue:x`, as the `%%`s pair from the left, not cue x. */
const CUE = /^%%cue:([A-Za-z0-9_-]+)%%$/;
/** The provenance tag. It ends on its own line: an unclosed `[NEW VO` hides nothing after it. */
export const TAG_RE = /\[NEW VO[^\]\n]*\]/g;

export const cueMarker = (id: string) => `%%cue:${id}%%`;

/**
 * The words of one line, as blame and the locked editor compare it: its
 * `%%…%%` comments out, everything else exact (spaces, a trailing \r). The blame
 * filter runs this very function, so an edit the lock lets through as "only
 * markers" is one blame can't see either.
 */
export const lineWords = (line: string): string => line.replace(COMMENT_RE, '');

/** A line that carries the provenance tag: first in its words and closed on the line. A tag inside a comment is not one. */
export const isTagged = (line: string): boolean => /^\s*\[NEW VO[^\]\n]*\]/.test(lineWords(line));

/** A line with a `[NEW VO` it never closes, outside comments: the start of a tag that tags nothing. */
export const hasOpenTag = (line: string): boolean => lineWords(line).replace(TAG_RE, '').includes('[NEW VO');

/**
 * What is heard of VO text: every comment out, then the provenance tag. A
 * comment that spans lines keeps its line breaks, so line n of the result is
 * what is heard of line n. The renderer, the word clock, the teleprompter and
 * the locked editor all hear this.
 */
export const heardText = (text: string): string => text.replace(COMMENT_RE, (m) => m.replace(/[^\n]/g, '')).replace(TAG_RE, '');

export interface VoTokens {
  /** Spoken whitespace tokens, in order. */
  toks: string[];
  /** Each cue and the index of the token it lands on (toks.length = after the last word). */
  cues: { id: string; tok: number }[];
}

/** Split VO (paragraphs joined) into spoken tokens and cue positions. */
export const voTokens = (text: string): VoTokens => {
  const toks: string[] = [];
  const cues: { id: string; tok: number }[] = [];
  // As `heardText` hears it, with each comment left as a mark where it was: a cue lands on the token after its
  // mark, and a comment ends the word before it. A tag that held a comment gives back its mark.
  const MARK = '\0';
  const comments: string[] = [];
  const marked = text
    .replace(COMMENT_RE, (m) => (comments.push(m), MARK + m.replace(/[^\n]/g, '')))
    .replace(TAG_RE, (m) => m.replace(/[^\0]/g, ''));
  marked.split(MARK).forEach((seg, i) => {
    const cue = i ? CUE.exec(comments[i - 1]) : null;
    if (cue) cues.push({ id: cue[1], tok: toks.length });
    for (const t of seg.split(/\s+/)) if (t) toks.push(t);
  });
  return { toks, cues };
};

/** The spoken text only: what a teleprompter or an aligner gets. */
export const spokenText = (text: string): string =>
  heardText(text).replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();

/** The cues in VO text, in order, read as `voTokens` reads them: comment by comment. */
export const cueIdsIn = (text: string): string[] => [...text.matchAll(COMMENT_RE)].flatMap((m) => CUE.exec(m[0])?.[1] ?? []);

/** A fresh cue id not in `taken`: c1, c2, ... */
export const nextCueId = (taken: Iterable<string>, base = 'c'): string => {
  const set = new Set(taken);
  for (let i = 1; ; i++) if (!set.has(`${base}${i}`)) return `${base}${i}`;
};
