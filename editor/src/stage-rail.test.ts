// Stage's left rail: the element editor needs a selection, and an asset pick borrows the Library tab and gives it back.
// Run: node scripts/test.mjs editor/src/stage-rail
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { railShown, useRail } from './stage-rail';

const at = () => {
  const { editor, tab, pickFrom } = useRail.getState();
  return { editor, tab, pickFrom };
};

test('the element editor is drawn only while something is selected', () => {
  assert.equal(railShown('element', 1), 'element');
  assert.equal(railShown('element', 3), 'element');
  assert.equal(railShown('element', 0), 'scene');
  assert.equal(railShown('scene', 2), 'scene');
});

test('an asset pick from the element editor shows the Library, and the pick ending goes back where it was', () => {
  const r = useRail.getState();
  r.setTab('scene');
  r.open('element');
  r.picking(true);
  assert.deepEqual(at(), { editor: 'scene', tab: 'library', pickFrom: { editor: 'element', tab: 'scene' } });
  // A chained pick (the next slot) keeps where it came from.
  r.picking(true);
  assert.deepEqual(at().pickFrom, { editor: 'element', tab: 'scene' });
  r.picking(false);
  assert.deepEqual(at(), { editor: 'element', tab: 'scene', pickFrom: null });
  // Picking a tab mid-pick is the person's choice: the pick ending doesn't take it back.
  r.picking(true);
  r.setTab('cue');
  r.picking(false);
  assert.deepEqual(at(), { editor: 'scene', tab: 'cue', pickFrom: null });
  // Already on the Library: nothing to give back.
  r.setTab('library');
  r.picking(true);
  assert.equal(at().pickFrom, null);
});

test('a row with one Tab stop (rovingKey): the arrows wrap round, Home and End go to the ends, other keys do nothing', async () => {
  const { rovingKey } = await import('./ui');
  assert.deepEqual(['ArrowRight', 'ArrowLeft', 'Home', 'End', 'Tab'].map((k) => rovingKey(k, 0, 7)), [1, 6, 0, 6, null]);
  assert.equal(rovingKey('ArrowRight', 6, 7), 0);
  assert.equal(rovingKey('ArrowRight', 0, 0), null);
});
