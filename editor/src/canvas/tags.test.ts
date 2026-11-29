// Where the tags over a selection sit on the stage. Run: node scripts/test.mjs editor/src/canvas/tags
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TAG_PITCH, crowdedOver, tagSpots } from './tags';

const stage = { w: 640, h: 360 };
/** Two tags overlap when their boxes, each one row of tags high, cross. */
const overlap = (a: { left: number; top: number; w: number }, b: { left: number; top: number; w: number }) =>
  a.left < b.left + b.w && b.left < a.left + a.w && a.top < b.top + TAG_PITCH && b.top < a.top + TAG_PITCH;

test('a tag sits over its box\'s top-left corner, kept on the stage', () => {
  assert.deepEqual(tagSpots([{ x: 100, y: 80, w: 40 }], stage), [{ left: 100.5, top: 63.5 }]);
  // At the top edge it comes down onto the box; at the right it comes in, whole.
  assert.deepEqual(tagSpots([{ x: -20, y: 5, w: 40 }], stage), [{ left: 0, top: 0 }]);
  assert.deepEqual(tagSpots([{ x: 620, y: 80, w: 40 }], stage), [{ left: 600, top: 63.5 }]);
});

test('two boxes with one top-left corner: the second tag stacks under the first, so both read', () => {
  const spots = tagSpots([{ x: 100, y: 80, w: 40 }, { x: 100, y: 80, w: 42 }], stage);
  assert.deepEqual(spots, [{ left: 100.5, top: 63.5 }, { left: 100.5, top: 63.5 + TAG_PITCH }]);
  // A third goes under both; full-frame boxes at the stage's top-left corner too.
  const three = tagSpots([{ x: 0, y: 0, w: 60 }, { x: 0, y: 0, w: 60 }, { x: 0, y: 0, w: 60 }], stage);
  assert.deepEqual(three.map((s) => s.top), [0, TAG_PITCH, 2 * TAG_PITCH]);
});

test('a tag that would run into another one beside it stacks too; one clear of it stays put', () => {
  // A long tag from a box just left of another's corner covers where that one's tag would go.
  const near = tagSpots([{ x: 100, y: 80, w: 200 }, { x: 160, y: 84, w: 40 }], stage);
  assert.equal(near[1].top, near[0].top + TAG_PITCH);
  assert.ok(!overlap({ ...near[0], w: 200 }, { ...near[1], w: 40 }));
  const clear = tagSpots([{ x: 100, y: 80, w: 40 }, { x: 160, y: 80, w: 40 }], stage);
  assert.deepEqual(clear.map((s) => s.top), [63.5, 63.5]);
});

test('at the foot of the stage, where under is off it, a tag stacks over the one it would cover', () => {
  const spots = tagSpots([{ x: 10, y: 400, w: 40 }, { x: 10, y: 400, w: 40 }], stage);
  assert.deepEqual(spots.map((s) => s.top), [stage.h - TAG_PITCH, stage.h - 2 * TAG_PITCH]);
});

test('given its box, a tag that would run off the top, or onto the rotate handle, goes under the box instead', () => {
  // A box at the top edge: under it, not down over its own content.
  assert.deepEqual(tagSpots([{ x: 100, y: 5, w: 60, h: 80 }], stage), [{ left: 100.5, top: 86.5, below: true }]);
  // Room over it: over it, as before.
  assert.deepEqual(tagSpots([{ x: 100, y: 80, w: 60, h: 80 }], stage), [{ left: 100.5, top: 63.5 }]);
  // A narrow box: its rotate handle, above its top middle, is where the tag would be.
  assert.deepEqual(tagSpots([{ x: 100, y: 80, w: 60, h: 40, avoid: { x: 120, y: 67 } }], stage), [{ left: 100.5, top: 121.5, below: true }]);
  // A handle clear of it changes nothing.
  assert.deepEqual(tagSpots([{ x: 100, y: 80, w: 60, h: 40, avoid: { x: 300, y: 67 } }], stage), [{ left: 100.5, top: 63.5 }]);
  // No room under it either (a full-frame box): it stays inside, at the top.
  assert.deepEqual(tagSpots([{ x: 0, y: 0, w: 60, h: 360 }], stage), [{ left: 0.5, top: 0 }]);
});

test('other content close over a box (a picture just above a pill) takes the tag under the box, where there is room', () => {
  const picture = { x: 90, y: 20, w: 80, h: 50 };
  // The pill's top is 10px under the picture's foot: crowded. 40px under it is not, and nor is a picture off to the side.
  assert.equal(crowdedOver({ x: 100, y: 80 }, 60, [picture]), true);
  assert.equal(crowdedOver({ x: 100, y: 110 }, 60, [picture]), false);
  assert.equal(crowdedOver({ x: 200, y: 80 }, 60, [picture]), false);
  // Content starting under the box's top doesn't crowd what is over it, nor does a backdrop the box sits on.
  assert.equal(crowdedOver({ x: 100, y: 10 }, 60, [picture]), false);
  assert.equal(crowdedOver({ x: 100, y: 80 }, 60, [{ x: 0, y: 0, w: 640, h: 360 }]), false);
  assert.deepEqual(tagSpots([{ x: 100, y: 80, w: 60, h: 40, crowded: true }], stage), [{ left: 100.5, top: 121.5, below: true }]);
  // No room under it: over it, as before.
  assert.deepEqual(tagSpots([{ x: 100, y: 330, w: 60, h: 40, crowded: true }], stage), [{ left: 100.5, top: 313.5 }]);
});
