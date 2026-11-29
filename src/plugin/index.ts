/**
 * `vo-studio/plugin`: what a plugin and a project's config import.
 *
 *   import { definePlugin, defineElement } from 'vo-studio/plugin';
 *
 * Types and the two `define` helpers come from ./types. The rest are the
 * pieces a plugin's element is usually built from: the theme, the text markup,
 * the timing helpers and the core's own blocks.
 */
export * from './types';
export { assetKind, assetKinds, clipDef, elementDef, installProject, projectConfig, symbolDef } from './registry';

export type * from '../doc/types';
export { NEVER, findLibraryDoc, withOverride, isCoreElement } from '../doc/types';

// Drawing
export { theme, withAlpha, themeTokens } from '../lib/theme';
// The faces every render has, and a promise that the project's registered ones are in (to measure text after).
export { fontsLoaded, handFamily, interFamily } from '../lib/fonts';
export { tone, toneColor, toneNames, richText, plainText } from '../doc/render/tones';
export { textWidth, lineWidths, useInterLoaded } from '../doc/render/measure';
export { appear, vanish, phase, springAt, SPRING, journey, ramp, type Pos } from '../lib/motion';
export { Pill } from '../components/blocks/Pill';
export { Icon, ICONS, type IconName } from '../components/blocks/Icon';
export { InlineIcon, SymbolArt, inlineStyle } from '../components/blocks/InlineIcon';
export { Counter } from '../components/blocks/Counter';
export { Table } from '../components/blocks/Table';
export { ElementsLayer, ElementView, type RenderCtx } from '../doc/render/Elements';

// Timing
export { animStart, applyProps, elementState, partAt, progress, turnAt, bow, LANDED, DEFAULT_ENTER, DEFAULT_STEP, type TimeCtx, type CueClock, type ElementState } from '../doc/render/state';
export { REVEAL_FRAMES } from '../doc/reveal';

// Editing at a cue: what an element's editing hooks (`picks.set`, `picks.add`) record a move with, as the editor's own
// edits do. Pure functions of an element and a clock (no store, no DOM), so they load wherever the plugin does.
export { dropIfEmpty, editsBase, newId, ownStep, poseBefore, showingStep, startsIn, stepAt } from '../../editor/src/doc-ops';

// The script: a line of narration as it is heard, its cue markers and comments left out
export { heardText } from '../doc/vo';

/** Write `v` to `o[k]` only if it differs: what `ElementDef.cues` writes back with, so a frozen document is never touched. */
export const putIfChanged = <T extends object, K extends keyof T>(o: T, k: K, v: T[K]): void => {
  if (o[k] !== v) o[k] = v;
};
