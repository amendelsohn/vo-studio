// Cue labels on Voiceover's waveform and Stage's ruler: two cues close together go on rows of their own, and once every
// row is taken, a label is cut short where the next on its row starts.
// Run: node scripts/test.mjs editor/src/label-rows
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitLabel, labelRoom, labelRows } from './label-rows';

test('labels far apart share the top row', () => {
  assert.deepEqual(labelRows([{ x: 0, w: 50 }, { x: 100, w: 50 }, { x: 200, w: 50 }], 6, 3), [0, 0, 0]);
});

test('a label that would print over the one before goes under it, and back up once there is room', () => {
  // @open at 0, @stamp 30 px on (about 1.4 s on a wide waveform), @next well clear of both.
  assert.deepEqual(labelRows([{ x: 0, w: 50 }, { x: 30, w: 50 }, { x: 40, w: 50 }, { x: 300, w: 50 }], 6, 3), [0, 1, 2, 0]);
});

test('in any order, by where they sit', () => {
  assert.deepEqual(labelRows([{ x: 30, w: 50 }, { x: 0, w: 50 }], 6, 3), [1, 0]);
});

test('past the rows there are, the row that ends soonest', () => {
  assert.deepEqual(labelRows([{ x: 0, w: 50 }, { x: 10, w: 80 }, { x: 20, w: 50 }], 6, 2), [0, 1, 0]);
});

test('with every row taken, a label is cut where the next on its row starts, not printed over', () => {
  // Three rows, a fourth label close behind: it goes on the row that frees up soonest (row 0), so the one there before
  // it has only the room up to it, less the gap.
  const { row, room } = labelRoom([{ x: 0, w: 50 }, { x: 10, w: 80 }, { x: 20, w: 50 }, { x: 30, w: 50 }], 6, 3);
  assert.deepEqual(row, [0, 1, 2, 0]);
  assert.deepEqual(room, [24, Infinity, Infinity, Infinity]);
});

test('labels that fit keep all the room after them', () => {
  const { room } = labelRoom([{ x: 0, w: 50 }, { x: 100, w: 50 }], 6, 3);
  assert.deepEqual(room, [94, Infinity]);
});

test('a label cut to its room ends in an ellipsis, and is left out when not even a character fits', () => {
  const w = (s: string) => s.length * 6;
  assert.equal(fitLabel('@cur-resource', Infinity, w), '@cur-resource');
  assert.equal(fitLabel('@cur-resource', 40, w), '@cur-…');
  assert.equal(fitLabel('@cur-resource', 17, w), '');
});

test('with flip, a tight cluster pairs up: leftwards then rightwards on each row, none of them cut', () => {
  // @fundamental @one @zero @wins about a second apart, after a quiet stretch: two rows, every label whole.
  const at = [{ x: 400, w: 70 }, { x: 415, w: 40 }, { x: 430, w: 40 }, { x: 445, w: 40 }];
  const { row, left, room } = labelRoom(at, 6, 3, { flip: 8 });
  assert.deepEqual(row, [0, 0, 1, 1]);
  assert.deepEqual(left, [true, false, true, false]);
  assert.deepEqual(room, [Infinity, Infinity, Infinity, Infinity]);
});

test('with flip, labels with room to the right still draw rightwards', () => {
  const { left, row } = labelRoom([{ x: 0, w: 50 }, { x: 100, w: 50 }], 6, 3, { flip: 8 });
  assert.deepEqual(left, [false, false]);
  assert.deepEqual(row, [0, 0]);
});

test('a label never flips off the start, and flips rather than run past the end', () => {
  // At 10 px there is no room to its left, so it draws rightwards and the next goes under it.
  assert.deepEqual(labelRoom([{ x: 10, w: 50 }, { x: 20, w: 50 }], 6, 3, { flip: 8 }).left, [false, false]);
  assert.deepEqual(labelRoom([{ x: 960, w: 60 }], 6, 3, { flip: 8, max: 1000 }).left, [true]);
});
