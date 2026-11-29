// Stage's Cue tab: the word a cue lands on, its place in the order, and what the staging does at it.
// Run: node scripts/test.mjs editor/src/cue-tab
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CameraShot, DocElement } from '../../src/doc/types';
import { parseScript, scenesOf } from '../shared/script-md';
import { atCue, cuePlace, cueWord, eventDetail } from './cue-tab';

const blocks = scenesOf(parseScript('## S1 · One %%scene:one%%\n\nThese short notes cover %%cue:strategic%%strategic planning. %%cue:end%%\n\n%%cue:next%%Next paragraph %%cue:strategic%%again.\n'))[0].blocks;

test("a cue's word is the one after its first marker, across a paragraph's end too", () => {
  assert.equal(cueWord(blocks, 'strategic'), 'strategic');
  assert.equal(cueWord(blocks, 'end'), 'Next');
  assert.equal(cueWord(blocks, 'next'), 'Next');
  assert.equal(cueWord(blocks, 'shelf'), null);
});

test("a cue's place in the order; the start and a cue not in it have none", () => {
  assert.deepEqual(cuePlace(['a', 'b', 'c'], 'b'), { n: 2, of: 3 });
  assert.equal(cuePlace(['a'], null), null);
  assert.equal(cuePlace(['a'], 'z'), null);
});

const el = (id: string, extra: Partial<DocElement>) => ({ id, type: 'text', x: 0, y: 0, w: 10, h: 10, text: id, ...extra }) as unknown as DocElement;

test('what happens at a cue: entrances, moves, pulses and exits top layer first, then the camera', () => {
  const els = [
    el('under', { enter: { cue: 'a', preset: 'fade', dur: 12 } }),
    el('over', { enter: { cue: null, preset: 'none' }, steps: [{ id: 's1', cue: 'a', set: { x: 5, y: 6 }, dur: 18, delay: -4 }], pulses: [{ cue: 'a', kind: 'pop' }], exit: { cue: 'a', preset: 'fade' } }),
    el('other', { enter: { cue: 'b', preset: 'pop' } }),
  ];
  const camera: CameraShot[] = [{ id: 'c1', cue: 'a', x: 1, y: 1, zoom: 2 }];
  const at = atCue(els, camera, 'a');
  assert.deepEqual(at.map((e) => [e.kind, e.id]), [['moves', 'over'], ['pulse', 'over'], ['leaves', 'over'], ['enters', 'under'], ['camera', 'c1']]);
  assert.deepEqual(at.map(eventDetail), ['x, y · 18 frames · -4f', 'pop', 'fade', 'fade · 12 frames', 'zoom 2']);
  // The start: what is on from the first frame. Moves and pulses need a cue.
  assert.deepEqual(atCue(els, camera, null).map((e) => [e.kind, e.id]), [['enters', 'over']]);
  assert.deepEqual(atCue(els, camera, 'z'), []);
});
