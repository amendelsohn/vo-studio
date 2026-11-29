/**
 * The pace of the stage's measure loop: how often it looks at what the renderer drew. Every frame while anything is
 * moving. Once the boxes have come out the same SETTLE frames running, only every EVERY-th frame, sleeping in between,
 * until a poke (a store change, a change to the player's DOM, a resize, a pointer event, a picture or a font loading:
 * the store's from Canvas, the rest from watchStage) brings it back to every frame from the next one. The slow measure
 * is a backstop for anything the pokes miss. Measuring every frame of an idle stage cost 1 to 3% of a core.
 */

/** Frames of the same boxes before the loop slows down. */
export const SETTLE = 30;
/** Slowed down, it measures every this many frames. */
export const EVERY = 10;
const FRAME_MS = 1000 / 60;

/** What the loop waits with: animation frames, and a timer for the frames it sleeps through. */
export interface LoopClock {
  frame(cb: () => void): number;
  cancelFrame(id: number): void;
  after(ms: number, cb: () => void): number;
  cancel(id: number): void;
}

const browserClock: LoopClock = {
  frame: (cb) => requestAnimationFrame(cb),
  cancelFrame: (id) => cancelAnimationFrame(id),
  after: (ms, cb) => window.setTimeout(cb, ms),
  cancel: (id) => window.clearTimeout(id),
};

/**
 * Runs `measure` on the next animation frame and keeps it running, at the pace above. `measure` says whether what it
 * found differs from the last time. `poke` puts it back on every frame, measuring on the next one if it was asleep;
 * `stop` ends it.
 */
export const measureLoop = (measure: () => boolean, clock: LoopClock = browserClock, settle = SETTLE, every = EVERY) => {
  let frame: number | null = null;
  let sleep: number | null = null;
  let same = 0;
  const next = () => {
    frame = clock.frame(tick);
  };
  const tick = () => {
    frame = null;
    same = measure() ? 0 : same + 1;
    if (same < settle) return next();
    sleep = clock.after((every - 1) * FRAME_MS, () => {
      sleep = null;
      next();
    });
  };
  next();
  return {
    poke: () => {
      same = 0;
      if (sleep === null) return;
      clock.cancel(sleep);
      sleep = null;
      next();
    },
    stop: () => {
      if (frame !== null) clock.cancelFrame(frame);
      if (sleep !== null) clock.cancel(sleep);
      frame = sleep = null;
    },
  };
};

const POINTER = ['pointerdown', 'pointermove', 'pointerup'] as const;

/**
 * Calls `poke` on whatever can move what the stage shows without the store changing: a change to the player's DOM, the
 * stage box resized, a picture or a font loading, a pointer event anywhere in the window. The overlay's own changes
 * (the boxes drawn from the last measure) are left out, or every measure that found something would poke the next.
 * Returns what stops it.
 */
export const watchStage = (box: HTMLElement, overlay: Node | null, poke: () => void) => {
  const mo = new MutationObserver((records) => {
    if (records.some((r) => !overlay?.contains(r.target))) poke();
  });
  mo.observe(box, { subtree: true, childList: true, attributes: true, characterData: true });
  const ro = new ResizeObserver(() => poke());
  ro.observe(box);
  // A picture's drawn size is known once it has loaded (or failed to); neither event bubbles, both are captured.
  box.addEventListener('load', poke, true);
  box.addEventListener('error', poke, true);
  const fonts = document.fonts as FontFaceSet | undefined;
  fonts?.addEventListener('loadingdone', poke);
  const win = window;
  const opts = { capture: true, passive: true };
  for (const t of POINTER) win.addEventListener(t, poke, opts);
  return () => {
    mo.disconnect();
    ro.disconnect();
    box.removeEventListener('load', poke, true);
    box.removeEventListener('error', poke, true);
    fonts?.removeEventListener('loadingdone', poke);
    for (const t of POINTER) win.removeEventListener(t, poke, opts);
  };
};
