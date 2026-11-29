// What a click on the stage picks when it doesn't drag. Run: node scripts/test.mjs editor/src/canvas/press
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { installStageProject } from '../test-plugin';
import { dragLineEnd, drawnRect, handleSpot, hitTest, lineEndsOf, nearStart, pickOnRelease, snapDrag, type HitRect, type Wrapper } from './press';

// The stage kit's rack says what it draws past its box (`ElementDef.bounds`); nothing of the core's does.
installStageProject();

test('a click on one of several selected picks that one alone', () => {
  assert.equal(pickOnRelease(['a', 'b'], 'b', null, false), 'b');
});

test('a click in the group box over something else picks it', () => {
  assert.equal(pickOnRelease(['a', 'b'], 'c', 'c', false), 'c');
});

test('Shift keeps the rest; a lone selection and an empty click have nothing to narrow', () => {
  assert.equal(pickOnRelease(['a', 'b'], 'b', null, true), null);
  assert.equal(pickOnRelease(['a'], 'a', null, false), null);
  assert.equal(pickOnRelease(['a', 'b'], null, null, false), null);
  // Not selected: the press already picked it.
  assert.equal(pickOnRelease(['c'], 'c', null, false), null);
});

describe('what a press hits', () => {
  const box = (x: number, ghost = false): HitRect => ({ x, y: 0, w: 100, h: 100, ghost });
  // A component of two pictures, both coming on at later cues: at the start, with ghosts on, only they are drawn, faintly.
  const order = ['pill', 'inst', 'inst/c1', 'inst/c2'];
  const rects = { pill: box(500), inst: box(0), 'inst/c1': box(0, true), 'inst/c2': box(100, true) };
  const els = [
    { id: 'pill', type: 'pill' },
    { id: 'inst', type: 'instance' },
  ];

  test('a ghosted part picks its instance, which draws nothing else to click', () => {
    assert.equal(hitTest(order, rects, els, 150, 50, null), 'inst');
    // Double-clicked into, or with Alt, the part itself.
    assert.equal(hitTest(order, rects, els, 150, 50, 'inst'), 'inst/c2');
    assert.equal(hitTest(order, rects, els, 150, 50, true), 'inst/c2');
    // A part of a nested instance, inside one double-clicked into: the part within reach that holds it.
    const nested = { ...rects, 'inst/n/c': box(200, true) };
    assert.equal(hitTest([...order, 'inst/n/c'], nested, els, 250, 50, 'inst'), 'inst/n');
  });

  test('something on screen under the press comes first, and a locked instance is never picked', () => {
    const over = { ...rects, pill: box(0) };
    assert.equal(hitTest(order, over, els, 50, 50, null), 'pill');
    assert.equal(hitTest(order, rects, [els[0], { ...els[1], locked: true }], 50, 50, null), null);
  });

  test('a drawn part picks its instance as before; nothing drawn there, nothing picked', () => {
    const shown = { ...rects, 'inst/c1': box(0) };
    assert.equal(hitTest(order, shown, els, 50, 50, null), 'inst');
    assert.equal(hitTest(order, rects, els, 350, 50, null), null);
  });
});

describe('the box the outline and the click go round', () => {
  const at = (left: number, top: number, w: number, h: number) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h });
  const wrapper = (type: string, box: ReturnType<typeof at>, inside: ReturnType<typeof at>[] = [], ghost = false): Wrapper => ({
    dataset: { type, ...(ghost ? { ghost: '1' } : {}) },
    getBoundingClientRect: () => box,
    firstElementChild: inside[0] ? { getBoundingClientRect: () => inside[0] } : null,
    querySelectorAll: () => inside.map((b) => ({ getBoundingClientRect: () => b })),
  });
  const o = { left: 10, top: 20 };

  test("one whose definition says it draws past its box (`bounds`) is its parts as drawn, past its box or well inside it, turning about the box's centre", () => {
    // A rack's box 1200 x 460, its four 380-wide pictures spilling past its top and sides, a corner tag and an empty node with them.
    const box = at(360, 320, 1200, 460);
    const parts = [at(300, 250, 380, 530), at(620, 200, 380, 530), at(940, 200, 380, 530), at(1260, 250, 380, 530), at(290, 240, 30, 30), at(700, 700, 0, 0)];
    assert.deepEqual(drawnRect(wrapper('test.rack', box, parts), o, false), { x: 280, y: 180, w: 1350, h: 580, ghost: false, c: { x: 950, y: 530 } });
    // A small row in a big box: the row alone, not the empty box round it.
    const small = drawnRect(wrapper('test.rack', at(0, 0, 1200, 900), [at(500, 300, 200, 280)]), o, false);
    assert.deepEqual([small.x, small.y, small.w, small.h], [490, 280, 200, 280]);
    // Nothing drawn in it: the box.
    assert.deepEqual(drawnRect(wrapper('test.rack', box, [], true), o, false), { x: 350, y: 300, w: 1200, h: 460, ghost: true });
    // The same parts in one that says nothing of the kind (a core image, a type no plugin has): its box, whatever is in it.
    for (const type of ['image', 'no.such'])
      assert.deepEqual(drawnRect(wrapper(type, box, parts), o, false), { x: 350, y: 300, w: 1200, h: 460, ghost: false }, type);
  });

  test('its handles sit on its own box, upright too, where a drag moves that edge: not on what it draws past it', () => {
    // The box 1200 x 460 about (950, 530), the row spilling past it as above.
    const row: HitRect = { x: 280, y: 180, w: 1350, h: 580, ghost: false, c: { x: 950, y: 530 } };
    const own = { hw: 600, hh: 230, deg: 0 };
    assert.deepEqual(handleSpot('e', row, own), { x: 1550, y: 530 });
    assert.deepEqual(handleSpot('nw', row, own), { x: 350, y: 300 });
    assert.deepEqual(handleSpot('rot', row, own), { x: 950, y: 274 });
    const turned = handleSpot('e', row, { ...own, deg: 90 });
    assert.deepEqual([Math.round(turned.x), Math.round(turned.y)], [950, 1130]);
    // Anything else upright, on its outline; turned, on its own box.
    const pic: HitRect = { x: 100, y: 100, w: 200, h: 279, ghost: false };
    assert.deepEqual(handleSpot('se', pic, { hw: 100, hh: 139.5, deg: 0 }), { x: 300, y: 379 });
    assert.deepEqual(handleSpot('rot', pic, { hw: 100, hh: 139.5, deg: 0 }), { x: 200, y: 74 });
    const side = handleSpot('e', pic, { hw: 100, hh: 139.5, deg: 90 });
    assert.deepEqual([Math.round(side.x), Math.round(side.y)], [200, 340]);
  });

  test('a counter is its box and its drawing; anything else is its box', () => {
    const drawing = [at(300, 330, 604, 60)];
    assert.deepEqual(drawnRect(wrapper('counter', at(470, 320, 260, 80), drawing), o, true), { x: 290, y: 300, w: 604, h: 80, ghost: false });
    assert.deepEqual(drawnRect(wrapper('image', at(100, 100, 200, 279), [at(0, 0, 900, 900)]), o, false), { x: 90, y: 80, w: 200, h: 279, ghost: false });
  });

  test('a pill, a component or anything else drawn at its own size is what it draws alone, turned with it, and its handles go round that', () => {
    // A verdict's pill drawing 815 by 100 in a box of 700 by 150 about (600, 380) on the overlay, at half size.
    const box = wrapper('instance', at(435, 362.5, 350, 75));
    const own = { box: { x0: -407.5, y0: -50, x1: 407.5, y1: 50 }, deg: 0, f: 0.5 };
    const r = drawnRect(box, o, false, null, own);
    assert.deepEqual(r, { x: 396.25, y: 355, w: 407.5, h: 50, ghost: false, c: { x: 600, y: 380 }, own: { c: { x: 600, y: 380 }, hw: 203.75, hh: 25, deg: 0 } });
    // Its corners are the drawing's, not the box's 175 either side.
    assert.deepEqual(handleSpot('se', r, { hw: 175, hh: 37.5, deg: 0 }), { x: 803.75, y: 405 });
    assert.deepEqual(handleSpot('rot', r, null), { x: 600, y: 329 });
    // One that draws a number rising above its box's centre: the outline is there, the box's centre kept for turning.
    const rise = drawnRect(wrapper('pill', at(510, 375, 80, 45)), o, false, null, { box: { x0: -40, y0: -130, x1: 40, y1: 30 }, deg: 0, f: 0.5 });
    assert.deepEqual([rise.y, rise.h, rise.c, rise.own?.c], [312.5, 80, { x: 540, y: 377.5 }, { x: 540, y: 352.5 }]);
    // Turned a quarter, about the box's centre: wide becomes tall, and the corners turn with it.
    const turned = drawnRect(box, o, false, null, { ...own, deg: 90 });
    assert.deepEqual([turned.w, turned.h], [50, 407.5]);
    const corner = handleSpot('se', turned, null);
    assert.deepEqual([Math.round(corner.x), Math.round(corner.y)], [575, 584]);
  });
});

describe('where a drag snaps', () => {
  // A picture 440 wide at x 640: its left edge, at 420, is 11 px from another element's right edge at 409. At half size
  // the reach is 16 stage px, so that edge is in reach of where the picture stands; the start's own reach is 6 (3 on screen).
  const at = { x: 640, y: 540, hw: 220, hh: 307 };
  const drag = (dx: number, dy = 0) => snapDrag(at, dx, dy, [409], [], 16);

  test('let go back where it began, it is exactly there: no step, though an edge is in reach', () => {
    assert.deepEqual(drag(0), { dx: 0, dy: 0, g: {} });
    // A pixel or two off, as a person brings it back.
    assert.deepEqual(drag(2, -1), { dx: 0, dy: 0, g: {} });
    assert.deepEqual(drag(-3), { dx: 0, dy: 0, g: {} });
    // As near the edge as the start: the start wins.
    assert.deepEqual(drag(-5.5), { dx: 0, dy: 0, g: {} });
  });

  test('nearer an edge than the start, it snaps to the edge, guide and all', () => {
    assert.deepEqual(drag(-8), { dx: -11, dy: 0, g: { x: 409 } });
  });

  test('out of reach of the start and of every line, it goes where the pointer does', () => {
    assert.deepEqual(drag(40, 30), { dx: 40, dy: 30, g: {} });
    // Far from the start, a centre on a line snaps as before.
    assert.deepEqual(snapDrag(at, 315, 0, [960], [], 16), { dx: 320, dy: 0, g: { x: 960 } });
  });

  test('a nudge of a few pixels moves by that: only under 3 screen px does it land back at the start', () => {
    // At 100%, a picture far from the stage's centre lines.
    const pic = { x: 700, y: 500, hw: 100, hh: 140 };
    assert.deepEqual(snapDrag(pic, 6, 3, [960], [540], 8), { dx: 6, dy: 3, g: {} });
    assert.deepEqual(snapDrag(pic, 100, 5, [960], [540], 8), { dx: 100, dy: 5, g: {} });
    assert.deepEqual(snapDrag(pic, 2.5, -1, [960], [540], 8), { dx: 0, dy: 0, g: {} });
    // At half size, 6 stage px is 3 on screen: it moves.
    assert.deepEqual(drag(6), { dx: 6, dy: 0, g: {} });
  });

  test("past the start's reach, a line nearer than the reach snaps though the start is nearer", () => {
    // 7 right: its right edge, at 867, is 8 from a line at 875, and 7 from where it was.
    assert.deepEqual(snapDrag(at, 7, 0, [409, 875], [], 16), { dx: 15, dy: 0, g: { x: 875 } });
  });

  test('whether a drag is near where it began, for something small put on a part of something else: under 3 screen px, the whole way the pointer went', () => {
    assert.equal(nearStart(2, 2, 8), true);
    assert.equal(nearStart(3, 0, 8), false);
    // At half size.
    assert.equal(nearStart(4, 3, 16), true);
  });
});

describe("a line's end dragged", () => {
  // From and To as the inspector shows them: to a tenth.
  const r1 = (p: { x: number; y: number }) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10];
  // An arrow from 620,600 to 900,450, as From and To typed it.
  const arrow = { x: 760, y: 525, w: Math.hypot(280, 150), scale: 1, rotation: (Math.atan2(-150, 280) * 180) / Math.PI };

  test('leaves the other end exactly where it was, drag after drag', () => {
    assert.deepEqual(lineEndsOf(arrow).map(r1), [[620, 600], [900, 450]]);
    let tf = arrow;
    for (const to of [{ x: 1013, y: 333 }, { x: 700, y: 900 }, { x: 251, y: 517 }, { x: 1440, y: 222 }]) {
      tf = { ...tf, ...dragLineEnd(tf, 1, to, false) };
      const [tail, head] = lineEndsOf(tf);
      assert.ok(Math.hypot(tail.x - 620, tail.y - 600) < 1e-9, `tail at ${tail.x},${tail.y}`);
      assert.deepEqual(r1(head), [to.x, to.y]);
    }
    // The tail dragged instead: the head stays.
    const moved = { ...arrow, ...dragLineEnd(arrow, 0, { x: 400, y: 640 }, false) };
    assert.deepEqual(r1(lineEndsOf(moved)[1]), [900, 450]);
    assert.deepEqual(r1(lineEndsOf(moved)[0]), [400, 640]);
  });

  test('with Shift, at 15° steps from the end that stays; never shorter than 8', () => {
    const snapped = { ...arrow, ...dragLineEnd(arrow, 1, { x: 900, y: 590 }, true) };
    assert.equal(snapped.rotation, 0);
    assert.deepEqual(r1(lineEndsOf(snapped)[0]), [620, 600]);
    const short = { ...arrow, ...dragLineEnd(arrow, 1, { x: 621, y: 600 }, false) };
    assert.equal(short.w, 8);
    assert.deepEqual(r1(lineEndsOf(short)[0]), [620, 600]);
  });

  test('let go where it began, the box is the one it had, not one a float off', () => {
    const own = ({ x, y, w, rotation }: typeof arrow) => ({ x, y, w, rotation });
    for (const tf of [{ x: 600, y: 400, w: 300, scale: 1, rotation: 30 }, { x: 1060, y: 142.5, w: 597.85, scale: 1.5, rotation: -14.036 }, arrow])
      for (const end of [0, 1] as const) assert.deepEqual(dragLineEnd(tf, end, lineEndsOf(tf)[end], false), own(tf));
    // With Shift, on a turn already at a 15° step.
    const at30 = { x: 600, y: 400, w: 300, scale: 1, rotation: 30 };
    assert.deepEqual(dragLineEnd(at30, 1, lineEndsOf(at30)[1], true), own(at30));
  });
});
