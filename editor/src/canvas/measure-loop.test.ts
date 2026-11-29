// The stage's measure loop: every frame while what is drawn moves, every 10th once it has been still, and back to
// every frame on the frame after anything pokes it; and what pokes it.
// Run: node scripts/test.mjs editor/src/canvas/measure-loop
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EVERY, SETTLE, measureLoop, watchStage, type LoopClock } from './measure-loop';

/** Animation frames 1000/60 ms apart and timers, run by the test: `run(n)` plays n frames. */
const fakeClock = () => {
  let now = 0;
  let id = 0;
  const frames = new Map<number, () => void>();
  const timers = new Map<number, { at: number; cb: () => void }>();
  const clock: LoopClock = {
    frame: (cb) => (frames.set(++id, cb), id),
    cancelFrame: (i) => void frames.delete(i),
    after: (ms, cb) => (timers.set(++id, { at: now + ms, cb }), id),
    cancel: (i) => void timers.delete(i),
  };
  /** One frame: the callbacks asked for before it run; a timer due by then fires just after, so a frame it asks for is the next. */
  const step = () => {
    now += 1000 / 60;
    const due = [...frames];
    frames.clear();
    for (const [i, t] of [...timers]) if (t.at <= now + 0.001) (timers.delete(i), t.cb());
    for (const [, cb] of due) cb();
  };
  return { clock, run: (n: number) => Array.from({ length: n }, step), pending: () => ({ frames: frames.size, timers: timers.size }) };
};

/** A loop whose measure reports `changes()`, counting the frames it measured on. */
const setup = (changes: () => boolean = () => false) => {
  const c = fakeClock();
  let frame = 0;
  const on: number[] = [];
  const loop = measureLoop(() => (on.push(frame), changes()), c.clock);
  const run = (n: number) => {
    for (let i = 0; i < n; i++) {
      frame++;
      c.run(1);
    }
  };
  return { loop, run, on, frame: () => frame, pending: c.pending };
};

test('measures every frame until the boxes have been the same SETTLE frames running', () => {
  const t = setup();
  t.run(SETTLE);
  assert.deepEqual(t.on, Array.from({ length: SETTLE }, (_, i) => i + 1));
});

test('then every EVERY-th frame, asleep in between: no frame asked for', () => {
  const t = setup();
  t.run(SETTLE);
  t.on.length = 0;
  t.run(EVERY * 5);
  assert.deepEqual(t.on, [1, 2, 3, 4, 5].map((k) => SETTLE + EVERY * k));
  t.run(1);
  assert.deepEqual(t.pending(), { frames: 0, timers: 1 });
});

test('a poke while asleep measures on the very next frame, and every frame after it until the boxes settle again', () => {
  const t = setup();
  t.run(SETTLE + 3);
  t.on.length = 0;
  t.loop.poke();
  t.run(SETTLE + EVERY);
  const start = SETTLE + 4;
  assert.deepEqual(t.on.slice(0, SETTLE), Array.from({ length: SETTLE }, (_, i) => start + i));
  assert.deepEqual(t.on.slice(SETTLE), [start + SETTLE - 1 + EVERY]);
});

test('a poke while measuring every frame keeps it there SETTLE more frames', () => {
  const t = setup();
  t.run(SETTLE - 1);
  t.loop.poke();
  t.run(SETTLE);
  assert.equal(t.on.length, 2 * SETTLE - 1, 'every frame of both stretches');
});

test('a change found on a slow frame puts it back on every frame', () => {
  let moved = false;
  const t = setup(() => moved);
  t.run(SETTLE + EVERY - 1);
  moved = true;
  t.run(1);
  moved = false;
  const at = t.frame();
  t.on.length = 0;
  t.run(5);
  assert.deepEqual(t.on, [at + 1, at + 2, at + 3, at + 4, at + 5]);
});

test('while what is drawn keeps changing, it never slows down', () => {
  const t = setup(() => true);
  t.run(SETTLE * 4);
  assert.equal(t.on.length, SETTLE * 4);
});

test('stop leaves nothing waiting, and a poke after it starts nothing', () => {
  const t = setup();
  t.run(SETTLE + 2);
  t.loop.stop();
  assert.deepEqual(t.pending(), { frames: 0, timers: 0 });
  t.loop.poke();
  assert.deepEqual(t.pending(), { frames: 0, timers: 0 });
  const n = t.on.length;
  t.run(EVERY * 2);
  assert.equal(t.on.length, n);
});

/** The observers watchStage makes, run by the test. */
class FakeObserver {
  static made: FakeObserver[] = [];
  watching: unknown = null;
  constructor(readonly cb: (records: { target: unknown }[]) => void) {
    FakeObserver.made.push(this);
  }
  observe(target: unknown) {
    this.watching = target;
  }
  disconnect() {
    this.watching = null;
  }
}

/**
 * An event target that takes a listener off as a browser does. Node's own reads only `{ capture }` when a listener is
 * removed, so one added with a bare `true` (the stage's capture listeners) would stay on.
 */
class DomTarget extends EventTarget {
  removeEventListener(type: string, cb: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) {
    super.removeEventListener(type, cb, typeof options === 'boolean' ? { capture: options } : options);
  }
}

/** watchStage on a stage box with the overlay in it, a window and the document's fonts, counting its pokes. */
const watched = () => {
  const g = globalThis as Record<string, unknown>;
  const was = { MutationObserver: g.MutationObserver, ResizeObserver: g.ResizeObserver, window: g.window, document: g.document };
  FakeObserver.made = [];
  g.MutationObserver = g.ResizeObserver = FakeObserver;
  const win = new DomTarget();
  const fonts = new DomTarget();
  g.window = win;
  g.document = { fonts };
  const box = new DomTarget() as EventTarget & HTMLElement;
  const inOverlay = { name: 'a selection box' };
  const overlay = { contains: (n: unknown) => n === overlay || n === inOverlay } as unknown as Node;
  let pokes = 0;
  try {
    const stop = watchStage(box, overlay, () => pokes++);
    const [mo, ro] = FakeObserver.made;
    return { box, win, fonts, mo, ro, overlay, inOverlay, stop, pokes: () => pokes };
  } finally {
    Object.assign(g, was);
  }
};

test("a change to the player's DOM pokes; the overlay's own changes alone don't", () => {
  const w = watched();
  assert.equal(w.mo.watching, w.box);
  w.mo.cb([{ target: w.inOverlay }, { target: w.overlay }]);
  assert.equal(w.pokes(), 0, 'the boxes drawn from the last measure');
  w.mo.cb([{ target: w.inOverlay }, { target: { name: 'a picture the player drew' } }]);
  assert.equal(w.pokes(), 1);
});

test('the stage resized, a picture loading or failing, a font loading and a pointer event each poke', () => {
  const w = watched();
  assert.equal(w.ro.watching, w.box);
  w.ro.cb([]);
  assert.equal(w.pokes(), 1, 'resized');
  w.box.dispatchEvent(new Event('load'));
  w.box.dispatchEvent(new Event('error'));
  assert.equal(w.pokes(), 3, 'a picture loaded, another failed');
  w.fonts.dispatchEvent(new Event('loadingdone'));
  assert.equal(w.pokes(), 4, 'a font');
  for (const t of ['pointerdown', 'pointermove', 'pointerup']) w.win.dispatchEvent(new Event(t));
  assert.equal(w.pokes(), 7, 'pointer events anywhere in the window');
});

test('stopped, it watches nothing', () => {
  const w = watched();
  w.stop();
  assert.equal(w.mo.watching, null);
  assert.equal(w.ro.watching, null);
  w.box.dispatchEvent(new Event('load'));
  w.fonts.dispatchEvent(new Event('loadingdone'));
  w.win.dispatchEvent(new Event('pointermove'));
  assert.equal(w.pokes(), 0);
});
