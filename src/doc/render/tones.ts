import React from 'react';
import { InlineIcon, inlineNames } from '../../components/blocks/InlineIcon';
import { pluginTones, registryVersion } from '../../plugin/registry';
import { theme } from '../../lib/theme';
import type { CoreTone, ToneName } from '../types';
import { REVEAL } from '../reveal';

export { REVEAL, mapRevealCues, revealCues } from '../reveal';

/** The theme's named colours. Read at draw time, so a project's theme applies. */
const CORE_TONES: Record<CoreTone, () => string> = {
  accent: () => theme.accent,
  good: () => theme.good,
  warn: () => theme.warn,
  bad: () => theme.bad,
  dim: () => theme.textDim,
  text: () => theme.text,
  ink: () => theme.ink,
};

/** Every tone name an element may use: the theme's, then the plugins'. Tokens only: no hex in documents. */
export const toneNames = (): string[] => [...Object.keys(CORE_TONES), ...pluginTones().keys()];

/** The colour of a named tone, or undefined for a name nothing has. */
export const toneColor = (t: string): string | undefined => (CORE_TONES as Record<string, (() => string) | undefined>)[t]?.() ?? pluginTones().get(t);

export const tone = (t: ToneName | undefined, fallback: ToneName = 'text'): string => toneColor(t ?? fallback) ?? toneColor(fallback) ?? theme.text;

/** The markup's patterns, rebuilt when what is registered changes: the icon and tone names come from the plugins too. */
let patterns: { at: number; ICON: RegExp; SPAN: RegExp } | null = null;
const pat = () => {
  if (patterns?.at === registryVersion()) return patterns;
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Longest first, so a name that starts another (`up`, `upkeep`) never shadows it.
  const names = inlineNames().map(esc).sort((x, y) => y.length - x.length).join('|');
  const tones = toneNames().map(esc).sort((x, y) => y.length - x.length).join('|');
  // An icon is a known name in braces, no colon: `{check}`. Any other name stays as written.
  const ICON = new RegExp(`\\{(${names})\\}`, 'g');
  // A tone's words may hold icons; a `}` anywhere else ends them, as it always has.
  const SPAN = new RegExp(`\\{(${tones}):((?:\\{(?:${names})\\}|[^}])*)\\}|\\*([^*\\n]+)\\*|\\{(${names})\\}`, 'g');
  return (patterns = { at: registryVersion(), ICON, SPAN });
};

/** `text` cut at each match of `re`: a match becomes `mark(m)`, the words between go through `words`. */
const cut = (text: string, re: RegExp, mark: (m: RegExpExecArray) => React.ReactNode, words: (s: string) => React.ReactNode): React.ReactNode[] => {
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(words(text.slice(last, m.index)));
    out.push(mark(m));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(words(text.slice(last)));
  return out;
};

const drawIcon = (name: string, key: number) => React.createElement(InlineIcon, { key, name });

/**
 * A text element's own markup: `*3*` draws the 3 in the accent colour,
 * `{good:+1}` draws +1 in a named tone, `{check}` draws an icon in the line
 * (a line icon, or a symbol a plugin registered; see `InlineIcon`). Everything else is plain text, and goes through `words`: a
 * pill lifts its math glyphs there. With `reveal`, the words after a `{@cue}`
 * mark are drawn at the opacity it gives that cue, keeping their place; without
 * it, the marks are dropped and everything shows.
 */
export const richText = (text: string, words: (s: string) => React.ReactNode = (s) => s, reveal?: (cue: string) => number): React.ReactNode => {
  if (text.includes('{@')) {
    // split() with a capture interleaves the cue names: [words, cue, words, cue, words].
    const parts = text.split(/\{@([A-Za-z0-9_-]+)\}/);
    if (parts.length > 1)
      return parts
        .map((p, i) => (i % 2 ? null : i === 0 ? React.createElement(React.Fragment, { key: i }, richText(p, words)) : React.createElement('span', { key: i, style: { opacity: reveal ? reveal(parts[i - 1]) : 1 } }, richText(p, words))))
        .filter((x) => x !== null);
  }
  if (!text.includes('*') && !text.includes('{')) return words(text);
  const { ICON, SPAN } = pat();
  return cut(
    text,
    SPAN,
    (m) => {
      if (m[4]) return drawIcon(m[4], m.index);
      const inner = m[2] ?? m[3];
      const name = (m[1] ?? 'accent') as ToneName;
      return React.createElement('span', { key: m.index, style: { color: tone(name, 'accent') } }, inner.includes('{') ? cut(inner, ICON, (i) => drawIcon(i[1], i.index), words) : words(inner));
    },
    words,
  );
};

/** The text with its markup taken out, as it reads. An icon reads as its name, or as `icon` spells it. */
export const plainText = (text: string, icon: (name: string) => string = (name) => name): string => {
  const { ICON, SPAN } = pat();
  return text.replace(REVEAL, '').replace(SPAN, (_, _t, a, b, name) => (name ? icon(name) : (a ?? b).replace(ICON, (_m: string, n: string) => icon(n))));
};
