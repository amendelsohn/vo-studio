/**
 * The reveal mark in a text: `{@b}` and the words after it show from cue @b on,
 * in the place they were laid out for. Kept apart from the drawing code so the
 * server's lint can read the cues.
 */

export const REVEAL = /\{@([A-Za-z0-9_-]+)\}/g;

/** How long the words after a mark take to fade in from its cue, in frames. */
export const REVEAL_FRAMES = 10;

/** The cues a text's `{@cue}` marks name, in order. */
export const revealCues = (text: string): string[] => [...text.matchAll(REVEAL)].map((m) => m[1]);

/** A text's `{@cue}` marks with each cue as `fn` maps it; a cue mapped to null (the start) takes its mark out. */
export const mapRevealCues = (text: string, fn: (c: string) => string | null): string =>
  text.replace(REVEAL, (_, c: string) => {
    const to = fn(c);
    return to === null ? '' : `{@${to}}`;
  });
