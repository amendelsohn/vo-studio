import React from 'react';
import { registryVersion, symbolDef, symbolNames } from '../../plugin/registry';
import { Icon, ICONS, type IconName } from './Icon';

/**
 * An icon set in a line of text, for the text markup's `{name}`: "2 {check}
 * of 3", "+1 {up}". A line icon of the core's, or a symbol a plugin registered
 * (a game's own marks, currency signs, annotation glyphs).
 *
 * Sized in em, so it follows the text it sits in at any size, a shrunk-to-fit
 * line or a table cell included. Its middle sits on the middle of the text's
 * cap ink (`0.5cap` up from the baseline), the line the pills and plates centre
 * their words on, so the words and the icon centre as one unit in whatever
 * holds them. A line icon draws in the text's own colour; a plugin's symbol
 * draws itself.
 */

export type InlineIconName = IconName | (string & {});

/** An icon's box in em: `w` is how much of the line it takes (what measuring counts), `h` its height. */
export type InlineBox = { w: number; h: number };

/** A line icon gets a 1.15 box, since its strokes sit inside the grid. */
const LINE: InlineBox = { w: 1.15, h: 1.15 };

const isLine = (name: string): name is IconName => (ICONS as readonly string[]).includes(name);

/** The box of the icon `{name}` draws, or undefined when no icon has the name (the braces then stay as written). */
export const inlineBox = (name: string): InlineBox | undefined => {
  if (isLine(name)) return LINE;
  const s = symbolDef(name);
  return s ? { w: s.w, h: s.h } : undefined;
};

let names: { at: number; list: string[] } | null = null;
/** Every name `{name}` draws an icon for: the line icons, then the registered symbols. */
export const inlineNames = (): string[] => {
  if (names?.at !== registryVersion()) names = { at: registryVersion(), list: [...ICONS, ...symbolNames().filter((n) => !isLine(n))] };
  return names.list;
};

/** The style of an inline box of `w` by `h` em, centred on the cap ink of the line it is in. */
export const inlineStyle = ({ w, h }: InlineBox): React.CSSProperties => ({ display: 'inline-block', width: `${w}em`, height: `${h}em`, verticalAlign: `calc(0.5cap - ${h / 2}em)` });

export const InlineIcon: React.FC<{ name: InlineIconName }> = ({ name }) => {
  if (isLine(name))
    return (
      <span style={inlineStyle(LINE)}>
        <Icon name={name} color="currentColor" size="100%" inline />
      </span>
    );
  const s = symbolDef(name);
  return s ? <>{s.render(inlineStyle(s), 'inline')}</> : null;
};

/**
 * A registered symbol drawn `size` px high beside a word or a number (a pill's
 * symbol, a counter's watermark): its own aspect kept. Null for a name nothing
 * registered.
 */
export const SymbolArt: React.FC<{ name: string; size: number; style?: React.CSSProperties }> = ({ name, size, style }) => {
  const s = symbolDef(name);
  if (!s) return null;
  return <>{s.render({ display: 'block', height: size, width: 'auto', flex: 'none', ...style }, 'beside')}</>;
};
