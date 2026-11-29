import { useEffect, useState } from 'react';
import { continueRender, delayRender } from 'remotion';
import { inlineBox } from '../../components/blocks/InlineIcon';
import { chalkLoaded, interLoaded } from '../../lib/fonts';
import { theme } from '../../lib/theme';
import { plainText } from './tones';

let ctx: CanvasRenderingContext2D | null = null;

/**
 * Waits for a font before text is measured in it. `useLoaded` draws the calling
 * component again once `loaded` settles, and until then holds a render on the
 * frame (delayRender), so a still is never sized from a fallback font's metrics.
 * Once the font is in it does nothing.
 */
export const fontWait = (loaded: Promise<unknown>) => {
  let done = false;
  const settled = loaded.then(
    () => void (done = true),
    // A font that fails to load fails the render through its own delayRender; nothing here waits on it.
    () => void (done = true),
  );
  const useLoaded = (): boolean => {
    const [ready, setReady] = useState(done);
    // As long as the font's own wait (60 s), so a slow font fails as the font, not as this.
    const [hold] = useState(() => (done ? null : delayRender('Measuring text once its font has loaded', { timeoutInMilliseconds: 60_000 })));
    useEffect(() => {
      if (ready) return;
      let live = true;
      void settled.then(() => live && setReady(true));
      return () => {
        live = false;
      };
    }, [ready]);
    // The frame goes once it has been drawn again with the font, or when the component goes first.
    useEffect(() => {
      if (hold !== null && ready) continueRender(hold);
    }, [hold, ready]);
    useEffect(
      () => () => {
        if (hold !== null) continueRender(hold);
      },
      [hold],
    );
    return ready;
  };
  return { settled, useLoaded };
};

/** For a component that measures its text (fit-to-box text, table cells): measured again once Inter is in. */
export const { useLoaded: useInterLoaded } = fontWait(interLoaded());

let chalkWait: ReturnType<typeof fontWait> | null = null;
/** For text in the chalk face: loads the face on first call, and measures again once it is in. */
export const useChalkLoaded = (): boolean => (chalkWait ??= fontWait(chalkLoaded())).useLoaded();

/**
 * How wide a line of text draws in the series' font, in px. Measured on a canvas
 * with Inter itself, so the editor and a render agree once the font has loaded
 * (a component that measures calls `useInterLoaded`). `family` is for text in
 * another face (the chalk style), which waits for its own. Null outside a browser.
 */
export const textWidth = (text: string, size: number, weight = 700, letterSpacing = 0, family: string = theme.fontUi): number | null => {
  ctx ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!ctx) return null;
  ctx.font = `${weight} ${size}px ${family}`;
  return ctx.measureText(text).width + letterSpacing * text.length;
};

/** Where an icon stood while the text was split into lines: the object replacement character. */
const ICON_AT = '\uFFFC';

/**
 * How wide each line of marked-up text draws (`richText`), in px: its words as
 * `textWidth` measures them, and each icon at its own width. `upper` measures
 * the words in capitals, as `text-transform` draws them. Null outside a browser.
 */
export const lineWidths = (text: string, size: number, weight = 700, letterSpacing = 0, upper = false, family: string = theme.fontUi): number[] | null => {
  const icons: number[] = [];
  const lines = plainText(text, (name) => (icons.push(inlineBox(name)?.w ?? 0), ICON_AT)).split('\n');
  const widths: number[] = [];
  for (const line of lines) {
    const parts = line.split(ICON_AT);
    const words = parts.join('');
    const drawn = textWidth(upper ? words.toUpperCase() : words, size, weight, letterSpacing, family);
    if (drawn === null) return null;
    // The line's icons are the next ones in order, one fewer than its parts.
    const ems = icons.splice(0, parts.length - 1).reduce((a, b) => a + b, 0);
    widths.push(drawn + ems * size);
  }
  return widths;
};
