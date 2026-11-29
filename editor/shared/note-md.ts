import { COMMENT_RE } from '../../src/doc/vo';

/**
 * A visual note's inline Markdown, as Obsidian draws it: `**bold**` or `__bold__`, `*italic*` or `_italic_`,
 * `***both***` or `___both___`, and `` `code` `` (in as many backticks as it needs). Stage's VO strip and the storyboard
 * draw a note from these runs, so neither shows the marks. A mark with no partner is text.
 *
 * Not read, since notes rarely use them: emphasis nested in emphasis other than `***a** b*` and `***a* b**`
 * (`*a **b** c*`, `**a *b***` and the like), and backslash escapes (`\*` is a backslash and a mark).
 */

export interface Run {
  text: string;
  bold?: true;
  italic?: true;
  code?: true;
}

/** Text as Obsidian shows it: its `%%comments%%` hidden, and the spaces they leave closed up. */
export const shown = (s: string) => s.replace(COMMENT_RE, '').replace(/[ \t]+/g, ' ').trim();

// A code span, as CommonMark reads one: a run of backticks to the next run of as many, so ``a ` b`` holds a backtick.
// A run with no partner is text.
const CODE = /(?<!`)(`+)(?!`)([\s\S]+?)(?<!`)\1(?!`)/g;
// An underscore mark only counts at a word's edge (snake_case is text).
const EDGE = ['(?<![\\p{L}\\p{N}_])', '(?![\\p{L}\\p{N}_])'];
// The longest marks first, so `***` is not read as `**` and a stray `*`: three on one side and two or one on the other
// are italics around bold (`***a** b*`) or bold around italics (`***a* b**`). An emphasis mark opens before a
// non-space and closes after one.
const MARKS = new RegExp(
  [
    /\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/.source,
    `${EDGE[0]}___(?=\\S)([\\s\\S]*?\\S)___${EDGE[1]}`,
    /\*\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)([\s\S]*?[^\s*])\*/.source,
    /\*\*\*(?=\S)([\s\S]*?\S)\*(?!\*)([\s\S]*?[^\s*])\*\*/.source,
    /\*\*(?=\S)([\s\S]*?\S)\*\*/.source,
    `${EDGE[0]}__(?=\\S)([\\s\\S]*?\\S)__${EDGE[1]}`,
    /\*(?=[^\s*])([\s\S]*?[^\s*])\*/.source,
    `${EDGE[0]}_(?=\\S)([\\s\\S]*?\\S)_${EDGE[1]}`,
  ].join('|'),
  'gu',
);

const as = (runs: Run[], mark: Omit<Run, 'text'>) => runs.map((r): Run => ({ ...r, ...mark }));

export const noteRuns = (s: string): Run[] => {
  // Code first, so marks inside a span stay as typed and none pairs with one outside it: while the marks are read, each
  // span stands in as one character the note doesn't have. Its line breaks are spaces, and one space is trimmed from
  // each end when it has both and more than spaces.
  let c = 0xe000;
  while (s.includes(String.fromCodePoint(c))) c++;
  const slot = String.fromCodePoint(c);
  const codes: string[] = [];
  const t = s.replace(CODE, (_m, _ticks: string, body: string) => {
    const b = body.replace(/\n/g, ' ');
    codes.push(/^ [\s\S]* $/.test(b) && /[^ ]/.test(b) ? b.slice(1, -1) : b);
    return slot;
  });
  let n = 0;
  const text = (x: string): Run[] =>
    x.split(slot).flatMap((part, i): Run[] => [...(i ? [{ text: codes[n++], code: true as const }] : []), ...(part ? [{ text: part }] : [])]);
  const runs = (x: string): Run[] => {
    const out: Run[] = [];
    let at = 0;
    for (const m of x.matchAll(MARKS)) {
      const i = m.index ?? 0;
      if (i > at) out.push(...text(x.slice(at, i)));
      const both = m[1] ?? m[2];
      const bold = m[7] ?? m[8];
      if (both !== undefined) out.push(...as(runs(both), { bold: true, italic: true }));
      else if (m[3] !== undefined) out.push(...as(runs(`**${m[3]}**${m[4]}`), { italic: true }));
      else if (m[5] !== undefined) out.push(...as(runs(`*${m[5]}*${m[6]}`), { bold: true }));
      else if (bold !== undefined) out.push(...as(runs(bold), { bold: true }));
      else out.push(...as(runs(m[9] ?? m[10]), { italic: true }));
      at = i + m[0].length;
    }
    if (at < x.length) out.push(...text(x.slice(at)));
    return out;
  };
  return runs(t);
};
