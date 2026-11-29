import { COMMENT_RE, lineWords } from '../../src/doc/vo';
import { parseScript, scenesOf, serializeScript, voKey, type ScriptDoc } from './script-md';

/**
 * The locked editor's rules for the lines it must keep, shared by the server,
 * which refuses a save that breaks them (server/api.ts `lockRefusal`), and the
 * editor, which checks a scene merge, split or staging move against them first
 * rather than make a save the server would refuse.
 */

/** What a line that isn't spoken is known by, as the parser writes it back: words only, and `>note` is `> note`. */
export const lineKey = (s: string) => voKey(s.replace(/^\s*>\s?/, '> '));

/** A cue marker: staging, not words. Added to a kept line, moved in it or taken out of it, it changes nothing kept. */
const CUE = /^%%cue:[A-Za-z0-9_-]+%%$/;

/**
 * `now` is `was` with its cue markers added, moved or taken out, and some of
 * its other whole `%%…%%` comments taken out, and nothing else changed.
 */
export const lessComments = (was: string, now: string): boolean => {
  if (lineWords(now) !== lineWords(was)) return false;
  // Each comment but a cue with where it sits in the line's words; `now`'s must be some of `was`'s, in order.
  const comments = (l: string) => {
    let cut = 0;
    return [...l.matchAll(COMMENT_RE)].flatMap((m) => {
      const at = `${(m.index ?? 0) - cut}:${m[0]}`;
      cut += m[0].length;
      return CUE.test(m[0]) ? [] : [at];
    });
  };
  const had = comments(was);
  let i = 0;
  return comments(now).every((c) => {
    while (i < had.length && had[i] !== c) i++;
    return i++ < had.length;
  });
};

/** Approvals as the server sends them: `#protected` holds the VO paragraphs to keep, `#kept` the other lines (a heading, a note), by `lineKey`. */
type Kept = Record<string, Record<string, string>>;

/** A scene heading the locked editor must keep as it is: someone else wrote it, and nobody has committed it. */
export const keptHeading = (approvals: Kept, heading: string): boolean => !!approvals['#kept']?.[lineKey(`## ${heading}`)];

/**
 * The lines `before` has that `after` drops or changes and the locked editor
 * must keep, by their words: a line of a protected VO paragraph, which may
 * gain, move or lose cue markers and lose a whole comment, and nothing else, and a line in `#kept`, which must stay, by
 * its words. What the server would refuse, so empty means the save goes in.
 */
export const keptChanged = (approvals: Kept, before: ScriptDoc, after: ScriptDoc): string[] => {
  const kept = approvals['#kept'] ?? {};
  const prot = approvals['#protected'] ?? {};
  const text = serializeScript(before);
  const was = text.split('\n');
  const now = serializeScript(after).split('\n');
  const vo = new Set<number>();
  for (const s of scenesOf(parseScript(text)))
    for (const b of s.blocks) if (b.kind === 'vo' && b.line && prot[voKey(b.text)]) for (let n = b.line; n < b.line + (b.lines ?? 1); n++) vo.add(n);
  const keep = was.flatMap((l, i) => (vo.has(i + 1) ? [{ l, vo: true }] : lineKey(l) && kept[lineKey(l)] ? [{ l, vo: false }] : []));
  const taken = new Set<number>();
  const find = (ok: (l: string) => boolean) => {
    const i = now.findIndex((l, k) => !taken.has(k) && ok(l));
    if (i >= 0) taken.add(i);
    return i >= 0;
  };
  // Lines kept exactly go first, so one left as it was never stands in for another that changed.
  return keep
    .filter((k) => !find((l) => l === k.l))
    .filter((k) => !find((l) => (k.vo ? lessComments(k.l, l) : lineKey(l) === lineKey(k.l))))
    .map((k) => voKey(k.l));
};
