import { onInstall, themeOverrides } from '../plugin/registry';
import type { ThemeTokens } from '../plugin/types';
import { handFamily, interFamily } from './fonts';

/**
 * A theme hex at a given alpha, as an 8-digit hex.
 *
 * Use this instead of respelling a theme colour as `rgba(r,g,b,a)`: once a
 * token is written out as numbers, grep stops finding it and the token stops
 * being the source of truth. Exactly equivalent to the `rgba()` it replaces:
 * Chromium quantizes an `rgba()` alpha to 8 bits anyway, so an alpha byte lands
 * on the identical computed colour for every input.
 */
export const withAlpha = (hex: string, a: number): string =>
  hex + Math.round(Math.min(1, Math.max(0, a)) * 255).toString(16).padStart(2, '0');

/** The theme a project starts from: a dark slate stage, warm white text, a brass accent. */
export const DEFAULT_THEME: ThemeTokens = {
  bgTop: '#1c2333',
  bgBottom: '#0b0e16',
  text: '#e8e4d8',
  textDim: '#9aa3b5',
  ink: '#151313',
  accent: '#e0a83c',
  good: '#5fbf77',
  warn: '#e6803a',
  bad: '#d64545',
  plateRgb: '10,13,20',
  font: `${interFamily}, sans-serif`,
  fontHand: `${handFamily}, sans-serif`,
};

const build = (t: ThemeTokens) => ({
  bg: { top: t.bgTop, bottom: t.bgBottom },
  text: t.text,
  textDim: t.textDim,
  /** Text that sits ON a bright fill: a solid verdict, a lit chip. The inverse of `text`. */
  ink: t.ink,
  /** The accent: "look here", and the neutral stamp. */
  accent: t.accent,
  good: t.good,
  /** Caution: it works, and you are paying for it. Sits between the accent and `bad` so it reads as neither. */
  warn: t.warn,
  bad: t.bad,
  /** The hairline of a dashed region outline: the text colour at 18%. */
  zoneStroke: withAlpha(t.text, 0.18),
  /**
   * The surface under every pill, banner and caption. A function, not a string, because it is never used opaque: its
   * job is to sit over the stage and let it read through, so the alpha is the parameter and the colour the token.
   */
  plate: (alpha: number) => `rgba(${t.plateRgb},${alpha})`,
  /** The one face everything is set in. */
  fontUi: t.font,
  /** The handwritten face, opt-in per text (`font: 'chalk'`). */
  fontChalk: t.fontHand,
});

export type Theme = ReturnType<typeof build>;

/**
 * The theme in use. One object, read at draw time (`theme.accent`), and
 * rewritten in place when a project installs its own tokens, so a value read
 * inside a component follows the project. A module-level `const x =
 * theme.accent` would not: read it where it is drawn.
 */
export const theme: Theme = build(DEFAULT_THEME);

/** The tokens in use: the defaults with the plugins' and the project's over them. */
export const themeTokens = (): ThemeTokens => ({ ...DEFAULT_THEME, ...themeOverrides() });

onInstall(() => void Object.assign(theme, build(themeTokens())));
