// Go to (Ctrl+P): what a few letters find, and in what order. Run: node scripts/test.mjs editor/src/goto
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { match, score, type Place } from './goto';

const place = (kind: Place['kind'], label: string): Place => ({ kind, label, detail: kind, go: () => {} });

test('letters in order match, ignoring case and spaces; out of order they do not', () => {
  assert.notEqual(score('png', 'S5 · Painting'), null);
  assert.notEqual(score('S5 PAI', 'S5 · Painting'), null);
  assert.equal(score('gnp', 'S5 · Painting'), null);
  assert.equal(score('', 'anything'), 0);
});

test('a run of letters and a word start beat letters strewn about', () => {
  assert.ok(score('pai', 'S5 · Painting')! > score('pai', 'Spa air')!);
});

test("this video's scene comes before a library doc that matches as well", () => {
  const all = [place('layout', 'Paint split'), place('scene', 'S5 · Painting & colors'), place('lesson', 'T3 Brushes')];
  assert.deepEqual(
    match(all, 'paint').map((p) => p.label),
    ['S5 · Painting & colors', 'Paint split'],
  );
});

test('nothing typed lists every place in its own order', () => {
  const all = [place('scene', 'B'), place('lesson', 'A')];
  assert.deepEqual(match(all, '  ').map((p) => p.label), ['B', 'A']);
});
