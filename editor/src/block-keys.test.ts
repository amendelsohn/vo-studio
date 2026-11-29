// Paragraph keys that follow each paragraph through merges and typing.
// Run: node scripts/test.mjs editor/src/block-keys
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchKeys } from './block-keys';

const K = ['a', 'b', 'c'];
const T = ['Alpha.', 'Bravo.', 'Charlie being typed'];

test('typing in a paragraph keeps its key', () => {
  assert.deepEqual(matchKeys(T, K, ['Alpha.', 'Bravo.', 'Charlie being typed in']), K);
});

test('a paragraph the file adds above the one being typed in gets a new key; the others keep theirs', () => {
  const k = matchKeys(T, K, ['Alpha.', 'Inserted.', 'Bravo.', 'Charlie being typed']);
  assert.deepEqual([k[0], k[2], k[3]], K);
  assert.ok(typeof k[1] === 'string' && !K.includes(k[1]));
});

test('added above while typed in, in the same gap: the typed one still keeps its key', () => {
  const k = matchKeys(T, K, ['Alpha.', 'Bravo.', 'Inserted by the file.', 'Charlie being typed, more']);
  assert.deepEqual([k[0], k[1], k[3]], K);
  assert.ok(typeof k[2] === 'string' && !K.includes(k[2]));
});

test('a deleted paragraph takes its key with it', () => {
  assert.deepEqual(matchKeys(T, K, ['Alpha.', 'Charlie being typed']), ['a', 'c']);
});

test('two paragraphs that read the same each keep one key', () => {
  const k = matchKeys(['Same.', 'Same.'], ['a', 'b'], ['Same.', 'Same.', 'Same.']);
  assert.equal(new Set(k).size, 3);
  assert.deepEqual(k.slice(0, 2), ['a', 'b']);
});

test('every paragraph gets a key, the first time too', () => {
  const k = matchKeys([], [], ['One.', 'Two.', 'Three.']);
  assert.equal(k.length, 3);
  assert.ok(k.every((x) => typeof x === 'string'));
  assert.equal(new Set(k).size, 3);
});

const vo = (t: string) => `vo\u0001${t}`;

test('the file edits the paragraph, deletes one below it and adds one above: each keeps its own', () => {
  const k = matchKeys(
    [vo('Alpha opens.'), vo('Charlie explains painting a blue wall.'), vo('Delta wraps up.'), vo('Foxtrot ends.')],
    ['a', 'c', 'd', 'f'],
    [vo('Alpha opens.'), vo('Echo is new from the file.'), vo('Charlie explains painting a red wall.'), vo('Foxtrot ends.')],
  );
  assert.deepEqual([k[0], k[2], k[3]], ['a', 'c', 'f']);
  assert.ok(!['a', 'c', 'd', 'f'].includes(k[1]));
});

test('the NEW VO tag and the kind are not what makes two paragraphs alike', () => {
  const TAG = '[NEW VO: not approved] ';
  const k = matchKeys(
    [vo(`${TAG}Alpha opens.`), vo(`${TAG}Delta line.`), vo(`${TAG}Charlie line here.`), vo(`${TAG}Foxtrot ends.`)],
    ['a', 'd', 'c', 'f'],
    [vo(`${TAG}Alpha opens.`), vo(`${TAG}Charlie line, the file's words.`), vo(`${TAG}Foxtrot ends.`)],
  );
  assert.deepEqual(k, ['a', 'c', 'f']);
});

test('typed into from empty, or rewritten whole, a paragraph keeps its key', () => {
  assert.deepEqual(matchKeys([vo('Alpha.'), vo('')], ['a', 'b'], [vo('Alpha.'), vo('H')]), ['a', 'b']);
  assert.deepEqual(matchKeys([vo('Alpha.'), vo('Old words.'), vo('Bravo.')], ['a', 'o', 'b'], [vo('Alpha.'), vo('Something else entirely.'), vo('Bravo.')]), ['a', 'o', 'b']);
});

test('typed into until it reads the same as a neighbour, a paragraph keeps its key', () => {
  // Backspace empties the one above an empty one; or trims "Paint it." to read "Paint", as the one below does.
  assert.deepEqual(matchKeys([vo('Alpha.'), vo('x'), vo(''), vo('Foxtrot.')], ['a', 'x', 'e', 'f'], [vo('Alpha.'), vo(''), vo(''), vo('Foxtrot.')]), ['a', 'x', 'e', 'f']);
  assert.deepEqual(matchKeys([vo('Alpha.'), vo('Paint '), vo('Paint'), vo('Foxtrot.')], ['a', 'p', 'q', 'f'], [vo('Alpha.'), vo('Paint'), vo('Paint'), vo('Foxtrot.')]), ['a', 'p', 'q', 'f']);
});
