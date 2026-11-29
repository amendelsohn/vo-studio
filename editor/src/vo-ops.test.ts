// Editing VO paragraphs: joins and their NEW VO tags, cues when a new paragraph goes in, naming and placing cues,
// and blocks moved into the next scene. Run:
//   node scripts/test.mjs editor/src/vo-ops.test.ts
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { produce } from 'immer';
import type { DocElement } from '../../src/doc/types';
import { emptyLibrary } from '../../src/doc/types';
import { escapePct, mergeParsed, parseScript, sceneVO, scenesOf, serializeScript, voCues, voKey, type ScriptBlock, type ScriptDoc } from '../shared/script-md';
import { keptChanged } from '../shared/lock';
import { newLesson, syncLesson } from '../shared/sync';
import { voTokens } from '../../src/doc/vo';
import { noLibrary } from '../../src/doc/cues';
import { elementState } from '../../src/doc/render/state';
import { sceneTarget, settleFrame } from '../shared/settle';
import { editsBase, playFrame, poseAt, setTransform } from './doc-ops';
import type { Docs } from './store';
import { installTestProject } from './test-plugin';
import { addCueAt, arrivedText, arrivingNames, cueMerge, cuesLeft, endsRun, noteEdge, freeCueName, joinLineAt, joinParagraphs, joinWhy, keepTrailingCues, landingWord, leftVOText, liftedText, markerRenameWhy, moveBlockAcross, moveBlockWithin, movedWhy, ownLineAbove, pastedNames, placeCue, renameCueInScene, renameMarkerAt, renameWhy, lineOf, pasteIn, pasteOver, pastedBlocks, pastedParagraphs, dropText, sameWord, sceneSection, segments, shiftText, stagedOn, typedOver, unplaceCue } from './vo-ops';

const T = '[NEW VO: not approved]';
const vo = (text: string): ScriptBlock => ({ kind: 'vo', text });
/** Each cue and the word it lands on, the scene's VO paragraphs read as one. */
const landings = (blocks: ScriptBlock[]) => {
  const v = voTokens(blocks.filter((b) => b.kind === 'vo').map((b) => b.text).join('\n\n'));
  return Object.fromEntries(v.cues.map((c) => [c.id, v.toks[c.tok] ?? '(end)']));
};
/** A new empty paragraph at `at`, the cue fix-up, then words typed into it. */
const enterAndType = (blocks: ScriptBlock[], at: number, typed: string, ownLine?: (b: ScriptBlock) => boolean) => {
  blocks.splice(at, 0, vo(''));
  keepTrailingCues(blocks, at, ownLine);
  blocks[at].text = typed;
  return blocks;
};

describe('keepTrailingCues', () => {
  test("Enter at a paragraph's end: its trailing cue still lands on the next paragraph's first word", () => {
    const blocks = [vo('Every resource buys one power.%%cue:rate%%'), vo('Annual Statement costs three.')];
    assert.deepEqual(landings(blocks), { rate: 'Annual' });
    enterAndType(blocks, 1, 'So the ladder holds.');
    assert.deepEqual(landings(blocks), { rate: 'Annual' });
    assert.deepEqual(blocks.map((b) => b.text), ['Every resource buys one power.', 'So the ladder holds.', '%%cue:rate%%Annual Statement costs three.']);
  });
  test('Enter at the start of the next paragraph, with a note between', () => {
    const blocks: ScriptBlock[] = [vo('One power. %%cue:a%%%%cue:b%%'), { kind: 'note', text: 'Ladder.' }, vo('Annual Statement.')];
    enterAndType(blocks, 2, 'New words.');
    assert.deepEqual(landings(blocks), { a: 'Annual', b: 'Annual' });
    assert.equal(blocks[0].text, 'One power. ');
  });
  test('a cue on a line of its own at the end goes with its line', () => {
    const blocks = [vo('One power.\n%%cue:a%%'), vo('Annual.')];
    enterAndType(blocks, 1, 'New.');
    assert.deepEqual(blocks.map((b) => b.text), ['One power.', 'New.', '%%cue:a%%Annual.']);
  });
  test('the line they leave keeps its spaces, as the lock compares it: only the comments go', () => {
    const blocks = [vo('Approved line. %%cue:a%% %%cue:b%%\n%%cue:c%%'), vo('Annual.')];
    enterAndType(blocks, 1, 'New.');
    assert.deepEqual(blocks.map((b) => b.text), ['Approved line.  ', 'New.', '%%cue:a%%%%cue:b%%%%cue:c%%Annual.']);
  });
  test('a comment after them (an aside written as a `%%` comment) stays where it is: only the cue markers move', () => {
    const blocks = [vo('One power. %%cue:a%% %% aside %%'), vo('Annual.')];
    enterAndType(blocks, 1, 'New.');
    assert.deepEqual(blocks.map((b) => b.text), ['One power.  %% aside %%', 'New.', '%%cue:a%%Annual.']);
    const own = [vo('One power. %%cue:a%%\n%% aside %%\n%%cue:b%%'), vo('Annual.')];
    enterAndType(own, 1, 'New.');
    assert.deepEqual(own.map((b) => b.text), ['One power. \n%% aside %%', 'New.', '%%cue:a%%%%cue:b%%Annual.']);
    // A comment that only looks like a cue to the eye (`%%%cue:a%%` holds `%cue:a`) is not one, and isn't cut in two.
    const odd = [vo('One power. %%%cue:a%%'), vo('Annual.')];
    enterAndType(odd, 1, 'New.');
    assert.deepEqual(odd.map((b) => b.text), ['One power. %%%cue:a%%', 'New.', 'Annual.']);
  });
  test('with a `%%` left over before them, a comment after them that would pair with it once they go: refused, saying why, and nothing moves', () => {
    for (const p of ['Fifty %% off %%cue:x%% %% aside %%', 'Fifty %% off %%cue:x%%\n%%aside\nmore%%']) {
      const blocks = [vo(p), vo(''), vo('Annual.')];
      const why = keepTrailingCues(blocks, 1);
      assert.match(why ?? '', /^A new paragraph here, which takes @x on to the next paragraph's first word, would pair a `%%` left over with another and hide "%% off" and make "aside (more)?%%" heard\. Take that `%%` out first\.$/);
      assert.deepEqual(blocks.map((b) => b.text), [p, '', 'Annual.']);
    }
  });
  test('after the NEW VO tag the next paragraph opens with', () => {
    const blocks = [vo('One power.%%cue:a%%'), vo(`${T} Agent line.`)];
    enterAndType(blocks, 1, 'New.');
    assert.equal(blocks[2].text, `${T} %%cue:a%%Agent line.`);
    assert.deepEqual(landings(blocks), { a: 'Agent' });
  });
  test('on a line of its own above a paragraph whose lines stay as they are', () => {
    const blocks = [vo('One power.%%cue:a%%'), vo('Approved line.')];
    enterAndType(blocks, 1, 'New.', () => true);
    assert.equal(blocks[2].text, '%%cue:a%%\nApproved line.');
    assert.deepEqual(landings(blocks), { a: 'Approved' });
  });
  test('an empty paragraph in the way is skipped', () => {
    const blocks = [vo('One power.%%cue:a%%'), vo(''), vo('Annual on.')];
    enterAndType(blocks, 1, 'New.');
    assert.deepEqual(landings(blocks), { a: 'Annual' });
  });
  test('a cue at the end of the VO stays put', () => {
    const blocks = [vo('Last words.%%cue:end%%')];
    enterAndType(blocks, 1, '');
    assert.equal(blocks[0].text, 'Last words.%%cue:end%%');
  });
  test('a cue inside the paragraph is not touched', () => {
    const blocks = [vo('One %%cue:a%%power.'), vo('Annual.')];
    enterAndType(blocks, 1, 'New.');
    assert.deepEqual(blocks.map((b) => b.text), ['One %%cue:a%%power.', 'New.', 'Annual.']);
  });
});

describe('joinParagraphs', () => {
  test('one space between the two', () => {
    assert.deepEqual(joinParagraphs('First.  ', '  Second.'), { text: 'First. Second.', at: 7 });
  });
  test('a tagged line joined by a tagged one keeps one tag', () => {
    assert.equal(joinParagraphs(`${T} Agent one.`, `${T} Agent two.`).text, `${T} Agent one. Agent two.`);
  });
  test('a tag on a later line of the second paragraph stays', () => {
    assert.equal(joinParagraphs(`${T} Agent one.`, `${T} Agent two.\n${T} Agent three.`).text, `${T} Agent one. Agent two.\n${T} Agent three.`);
  });
  test("the author's line joined to a tagged one keeps the tag on the agent's line below it", () => {
    assert.equal(joinParagraphs(`${T} Agent one.`, `Fixed line.\n${T} Agent two.`).text, `${T} Agent one. Fixed line.\n${T} Agent two.`);
  });
  test('an untagged line keeps the tag of the paragraph joined to it', () => {
    assert.equal(joinParagraphs('Fixed line.', `${T} Agent line.`).text, `Fixed line. ${T} Agent line.`);
  });
  test('a tag behind a cue the second opens with goes as one in front of it does; the cue stays on its word', () => {
    assert.deepEqual(joinParagraphs(`${T} Some words.`, `%%cue:zebra%%${T} Kite one.`), { text: `${T} Some words. %%cue:zebra%%Kite one.`, at: T.length + 13 });
    assert.equal(joinParagraphs(`${T} Some words.`, `%%cue:a%% %%cue:b%%${T} Kite one.\n${T} Kite two.`).text, `${T} Some words. %%cue:a%% %%cue:b%%Kite one.\n${T} Kite two.`);
    assert.equal(joinParagraphs('Fixed line.', `%%cue:zebra%%${T} Kite one.`).text, `Fixed line. %%cue:zebra%%${T} Kite one.`);
  });
  test('an empty side joins without a space', () => {
    assert.deepEqual(joinParagraphs('', 'Words.'), { text: 'Words.', at: 0 });
    assert.deepEqual(joinParagraphs('Words.', ''), { text: 'Words.', at: 6 });
  });
});

/** A lesson's script and staging, synced as the editor keeps them. */
const docs = (md: string): Docs => {
  const script = parseScript(md);
  const lesson = newLesson({ id: 'T', title: 't', script: 't.md' });
  syncLesson(lesson, script, () => undefined);
  return { script, lesson, library: emptyLibrary() };
};
/** An edit as the store makes it: the recipe, then the staging synced to the script. */
const edit = (d: Docs, fn: (x: Docs) => void): Docs =>
  produce(d, (x) => {
    fn(x);
    if (x.lesson && x.script) syncLesson(x.lesson, x.script, () => undefined);
  });
const texts = (d: Docs, id: string) => sceneSection(d.script, id)?.blocks.map((b) => b.text);
/** Each cue in a scene and the word it lands on, '(end)' after the last word. */
const lands = (d: Docs, id: string) => {
  const sec = sceneSection(d.script, id);
  if (!sec) return {};
  const v = voTokens(sceneVO(sec));
  return Object.fromEntries(v.cues.map((c) => [c.id, v.toks[c.tok] ?? '(end)']));
};
const textEl = (id: string, cue: string) => ({ id, type: 'text', x: 0, y: 0, text: id, enter: { cue, preset: 'fade' } }) as unknown as DocElement;
/** A new cue at `at` (an offset, or where a string first starts) in the scene's VO block `i`; its id. */
const newCue = (d: Docs, i: number, at: number | string, how?: 'own-line') => {
  let id: string | null = null;
  const next = edit(d, (x) => {
    const b = sceneSection(x.script, 'one')!.blocks[i];
    id = addCueAt(x, 'one', i, typeof at === 'number' ? at : b.text.indexOf(at), how);
  });
  return { d: next, id: id as string | null };
};

describe('addCueAt names a cue after its word', () => {
  const one = (vo: string) => docs(`## S1 · One %%scene:one%%\n\n${vo}\n`);
  test('a number in digits names its cue as the VO says it, spelled out; a second cue there gets a number (dogfood132)', () => {
    let r = newCue(one('We get 4 coins. Then 13 more.\n\nValue of it all.'), 0, '4');
    assert.equal(r.id, 'four');
    r = newCue(r.d, 0, '13');
    assert.equal(r.id, 'thirteen');
    assert.deepEqual(lands(r.d, 'one'), { four: '4', thirteen: '13' });
    r = newCue(r.d, 0, '4');
    assert.equal(r.id, 'four-2');
    // Past 100, or not a whole number, it is passed over: "777" would be a name of 24 letters (rv133).
    const big = one('It is 0, then 20, (7), 100. Or 101 coins, 777 more, 4th, 1.5 more and 3/4 of them.');
    for (const [w, id] of [['0', 'zero'], ['20', 'twenty'], ['(7)', 'seven'], ['100', 'onehundred'], ['101', 'coins'], ['777', 'more'], ['4th', 'more'], ['1.5', 'more'], ['3/4', 'more']] as const)
      assert.equal(newCue(big, 0, w).id, id, w);
  });
  test('so does a number spelled out, as an Alt-click on it in the Stage strip puts it; a little word before it is passed over for it (dogfood132)', () => {
    const d = one('The two resources we pay, and twenty-one coins. No one else.');
    assert.equal(newCue(d, 0, 'two').id, 'two');
    assert.equal(newCue(d, 0, 'twenty').id, 'twentyone');
    // "No" is a little word, and so is "one", mostly a pronoun: named after the word on from them (rv133).
    assert.equal(newCue(d, 0, 'No').id, 'else');
    assert.equal(newCue(one('Pick this one to stack.'), 0, 'one').id, 'stack');
    assert.equal(newCue(one('Draw 1 coin.'), 0, '1').id, 'coin');
    // As the dogfood had them: "five", "seven" and "at four".
    const dog = one('Five make it. Then seven stack. Swing at four for the finish.');
    assert.equal(newCue(dog, 0, 'Five').id, 'five');
    assert.equal(newCue(dog, 0, 'seven').id, 'seven');
    assert.equal(newCue(dog, 0, 'at four').id, 'four');
    // A word that only starts like one is a name.
    assert.equal(newCue(one('Often enough.'), 0, 'Often').id, 'often');
    assert.equal(newCue(one('Tens of coins.'), 0, 'Tens').id, 'tens');
  });
  test("a word last in its paragraph names its cue, not the next paragraph's first word", () => {
    const d = one('Then it costs six.\n\nCoin after that.');
    assert.equal(newCue(d, 0, 'six').id, 'six');
    assert.equal(newCue(one('Then 13\n\nMore words.'), 0, '13').id, 'thirteen');
    assert.equal(newCue(one('Then it costs it.\n\nCoin after that.'), 0, 'it.').id, 'costs');
    // Past the paragraph's last word it lands on the next paragraph's first, and is named from there.
    assert.equal(newCue(d, 0, 'Then it costs six.'.length).id, 'coin');
    assert.equal(newCue(one('Then 13\n\nA few more words.'), 0, 'Then 13'.length).id, 'few');
  });
  test('a cue is named from its own sentence: the next word up to "." "!" "?" or the paragraph end, then the nearest before it in that sentence, then a numbered name', () => {
    // Not the next sentence's word: the one before it in its own.
    assert.equal(newCue(one('My plan has it. Paint the rest.'), 0, 'it.').id, 'plan');
    // Not the sentence before's word: none in its own, so a numbered name, though "coins" is taken there.
    let r = newCue(one('That is all coins for me. They have them.'), 0, 'all');
    assert.equal(r.id, 'coins');
    r = newCue(r.d, 0, 'them');
    assert.equal(r.id, 'c1');
    assert.deepEqual(lands(r.d, 'one'), { coins: 'all', c1: 'them.' });
    // The next word in its sentence, never one past its end.
    const gap = one('That is a gap of it. Divide by that and I get some more coins on the count.');
    assert.equal(newCue(gap, 0, 'it.').id, 'gap');
    assert.equal(newCue(gap, 0, 'that and').id, 'get');
    assert.equal(newCue(one('So the count is up to us. I am ahead by 5.'), 0, 'up').id, 'count');
    assert.equal(newCue(one('Is it so? Then launch!'), 0, 'so?').id, 'c1');
    assert.equal(newCue(one('Stack with "that." Coins stay.'), 0, '"that').id, 'stack');
  });
  test('a paragraph of signs, single letters and little words only: a numbered name, each cue its own', () => {
    const text = 'x = y + z.';
    for (const w of ['x', '=', 'y', '+', 'z']) assert.equal(newCue(one(text), 0, w).id, 'c1', w);
    let r = newCue(one(text), 0, 'x');
    r = newCue(r.d, 0, 'y');
    assert.equal(r.id, 'c2');
    r = newCue(r.d, 0, 'z');
    assert.equal(r.id, 'c3');
    assert.deepEqual(lands(r.d, 'one'), { c1: 'x', c2: 'y', c3: 'z.' });
    assert.equal(newCue(one('So it is all of them.'), 0, 'it').id, 'c1');
    // A word in it after all: named after that. A number is one.
    assert.equal(newCue(one('x = y coins.'), 0, '=').id, 'coins');
    assert.equal(newCue(one('Paint x = y.'), 0, 'y').id, 'paint');
    const sum = one('4 x 3 = 12.');
    for (const [w, id] of [['4', 'four'], ['x', 'three'], ['=', 'twelve']]) assert.equal(newCue(sum, 0, w).id, id, w);
  });
  test('a little word (an article, pronoun, preposition, conjunction or auxiliary, or only, just, so, there) is passed over for the next word in its paragraph that is not one; the cue stays on the word picked', () => {
    const text = 'So there is only a coin that stacks at the end of the turn.';
    const d = one(text);
    const at = (w: string) => (text.startsWith(`${w} `) ? 0 : text.indexOf(` ${w} `) + 1);
    const want: [string, string][] = [['So', 'coin'], ['there', 'coin'], ['is', 'coin'], ['only', 'coin'], ['a', 'coin'], ['that', 'stacks'], ['at', 'end'], ['the', 'end'], ['of', 'turn'], ['stacks', 'stacks']];
    for (const [w, id] of want) assert.equal(newCue(d, 0, at(w)).id, id, w);
    let r = newCue(d, 0, at('a'));
    assert.deepEqual(lands(r.d, 'one'), { coin: 'a' });
    // Two on little words before the same word: the second is numbered, and each stays where it was put.
    r = newCue(r.d, 0, at('only'));
    assert.equal(r.id, 'coin-2');
    assert.deepEqual(lands(r.d, 'one'), { coin: 'a', 'coin-2': 'only' });
    // Contractions, their apostrophes gone, and capitals are little words too.
    assert.equal(newCue(one("It's just what they'd paint."), 0, 0).id, 'paint');
    assert.equal(newCue(one("Don't stack."), 0, 0).id, 'stack');
    const little = ['also', 'very', 'each', 'every', 'any', 'some', 'no', 'all', 'well', "we'd", "let's", "that's", "it's", "you're", "we're", "don't", "can't", 'x', '+', '='];
    for (const w of little) assert.equal(newCue(one(`So ${w} stacks.`), 0, 0).id, 'stacks', w);
  });
  test("any contraction of a little word is one, by rule: here's, where's, how'll, any n't; a noun's possessive is a name", () => {
    // Dogfood101: Ctrl+K on "Here's" named the cue @heres.
    assert.equal(newCue(one("Here's the plan."), 0, 0).id, 'plan');
    assert.equal(newCue(one('Here’s the plan.'), 0, 0).id, 'plan');
    const little = ["here's", "where's", "where'd", "how's", "how'll", "why'd", "who's", "what're", "there'll", "that'd", "shouldn't", "haven't", "mustn't", "one's"];
    for (const w of little) assert.equal(newCue(one(`So ${w} stacks.`), 0, 0).id, 'stacks', w);
    // A possessive, or a word that only holds an apostrophe, names the cue.
    assert.equal(newCue(one("The coin's power."), 0, 'coin').id, 'coins');
    assert.equal(newCue(one("Robin's hammer."), 0, 0).id, 'robins');
    assert.equal(newCue(one("At five o'clock."), 0, "o'clock").id, 'oclock');
  });
  test('no word left after it that is not one: the nearest before it in the paragraph, so a cue at the end of the text is named', () => {
    const text = 'Paint it to pay for the launch.';
    let r = newCue(one(text), 0, text.length);
    assert.equal(r.id, 'launch');
    assert.deepEqual(lands(r.d, 'one'), { launch: '(end)' });
    r = newCue(r.d, 0, text.length);
    assert.equal(r.id, 'launch-2');
    assert.equal(newCue(one('Paint it to pay for it.'), 0, 'Paint it to pay for '.length).id, 'pay');
    // Past a paragraph's end it lands on the next paragraph's first word, and is named from that paragraph.
    assert.equal(newCue(one('Paint it.\n\nThe coin stacks.'), 0, 'Paint it.'.length).id, 'coin');
  });
  test('on a line of its own, little words at the start of the line are passed over too', () => {
    const r = newCue(one('At the start, 4 coins.'), 0, 'coins', 'own-line');
    assert.equal(r.id, 'start');
    assert.deepEqual(texts(r.d, 'one'), ['%%cue:start%%\nAt the start, 4 coins.']);
  });
  test("on a line of its own: after the line's first word, a number too", () => {
    const r = newCue(one('4 coins x 3 = 12.'), 0, 'x', 'own-line');
    assert.equal(r.id, 'four');
    assert.deepEqual(texts(r.d, 'one'), ['%%cue:four%%\n4 coins x 3 = 12.']);
  });
});

describe('placeCue', () => {
  const d = docs('## S1 · One %%scene:one%%\n\n%%cue:a%%\nFixed line here.\n');
  test('a cue dropped where it already is changes nothing: the same doc, so no undo step', () => {
    assert.equal(edit(d, (x) => placeCue(x, 'one', 'a', 0, '%%cue:a%%\nFixed '.length, 'own-line')), d);
    assert.equal(edit(d, (x) => placeCue(x, 'one', 'a', 0, '%%cue:a%%\n'.length, 'own-line')), d);
  });
  test('dropped on another word, it moves', () => {
    assert.deepEqual(texts(edit(d, (x) => placeCue(x, 'one', 'a', 0, '%%cue:a%%\nFixed '.length)), 'one'), ['Fixed %%cue:a%%line here.']);
  });
  test('on a line of its own, above a line a comment runs on into: above the line the comment opens on, the comment whole', () => {
    const c = docs('## S1 · One %%scene:one%%\n\nStack now %% hidden\nstill %% Let us paint.\n');
    const t = sceneSection(c.script, 'one')!.blocks[0].text;
    const r = newCue(c, 0, 'Let', 'own-line');
    assert.equal(r.id, 'stack');
    assert.deepEqual(texts(r.d, 'one'), ['%%cue:stack%%\nStack now %% hidden\nstill %% Let us paint.']);
    assert.deepEqual(lands(r.d, 'one'), { stack: 'Stack' });
    assert.ok(serializeScript(r.d.script!).includes('\n%%cue:stack%%\nStack now %% hidden\nstill %% Let us paint.\n'));
    // Moved there, the same.
    const m = edit(r.d, (x) => placeCue(x, 'one', 'stack', 0, '%%cue:stack%%\n'.length + t.indexOf('Let'), 'own-line'));
    assert.equal(m, r.d);
  });
  test('landingWord: the word as spoken, without its punctuation; null at the end', () => {
    const sec = sceneSection(docs('## S1 · One %%scene:one%%\n\nFixed, %%cue:a%%"line" here.%%cue:end%%\n').script, 'one')!;
    assert.equal(landingWord(sec, 'a'), 'line');
    assert.equal(landingWord(sec, 'end'), null);
  });
});

describe('moveBlockWithin: ↑ or ↓ inside a scene, its cues landing where they did', () => {
  const run = (paras: string[], i: number, j: number, ownLine?: (b: ScriptBlock) => boolean) => {
    const d = docs(`## S1 · One %%scene:one%%\n\n${paras.join('\n\n')}\n`);
    const after = edit(d, (x) => moveBlockWithin(sceneSection(x.script, 'one')!.blocks, i, j, ownLine));
    return { was: lands(d, 'one'), now: lands(after, 'one'), texts: texts(after, 'one') };
  };
  test('up: a cue after the last word of the paragraph it passes landed on its first word, and goes with it', () => {
    const r = run(['One. %%cue:x%%', 'Two.', 'Three.'], 1, 0);
    assert.deepEqual(r.texts, ['%%cue:x%%Two.', 'One. ', 'Three.']);
    assert.deepEqual(r.now, r.was);
  });
  test("down: cues after its last word stay on the word they landed on; those above it go with it", () => {
    const r = run(['One. %%cue:x%%', 'Two. %%cue:y%%', 'Three.'], 1, 2);
    assert.deepEqual(r.texts, ['One. ', '%%cue:y%%Three.', '%%cue:x%%Two. ']);
    assert.deepEqual(r.now, r.was);
    const s = run(['%%cue:a%%One. %%cue:x%%', 'Two.'], 0, 1);
    assert.deepEqual(s.texts, ['%%cue:x%%Two.', '%%cue:a%%One. ']);
    assert.deepEqual(s.now, s.was);
  });
  test('a cue at the end of the VO stays at the end, after the last words', () => {
    const r = run(['One.', 'Two. %%cue:end%%'], 1, 0);
    assert.deepEqual(r.texts, ['Two. ', 'One.%%cue:end%%']);
    assert.deepEqual(r.now, { end: '(end)' });
  });
  test('a note moved changes no landing, and a paragraph of cues only takes its cues with it', () => {
    assert.deepEqual(run(['One. %%cue:x%%', '> A note.', 'Two.'], 1, 0).texts, ['A note.', 'One. %%cue:x%%', 'Two.']);
    const r = run(['One.', '%%cue:x%%', 'Two.'], 1, 0);
    assert.deepEqual(r.texts, ['%%cue:x%%', 'One.', 'Two.']);
    assert.deepEqual(r.now, { x: 'One.' });
  });
  test('onto a paragraph whose lines stay as written (the locked editor), a cue goes on a line of its own', () => {
    const r = run(['One. %%cue:x%%', 'Two.', 'Three.'], 1, 0, (b) => b.text === 'Two.');
    assert.deepEqual(r.texts, ['%%cue:x%%\nTwo.', 'One. ', 'Three.']);
    assert.deepEqual(r.now, r.was);
  });
  test('a comment after the cues at the end of a paragraph stays where it is; the cue markers move', () => {
    const r = run(['Alpha one. %%cue:a%% %% aside %%', 'Beta two.', 'Gamma three.'], 1, 2);
    assert.deepEqual(r.texts, ['Alpha one.  %% aside %%', 'Gamma three.', '%%cue:a%%Beta two.']);
    assert.deepEqual(r.now, r.was);
    const s = run(['Alpha one. %%cue:a%%\n%% aside %%\n%%cue:b%%', 'Beta two.', 'Gamma three.'], 1, 2);
    assert.deepEqual(s.texts, ['Alpha one. \n%% aside %%', 'Gamma three.', '%%cue:a%%%%cue:b%%Beta two.']);
    assert.deepEqual(s.now, s.was);
  });
  test('with a `%%` left over before the cues, a comment after them that would pair with it once they go: the move is refused, saying why', () => {
    const d = docs('## S1 · One %%scene:one%%\n\nFifty %\\% off %%cue:x%% %% aside %%\n\nBeta two.\n\nGamma three.\n');
    const after = edit(d, (x) => moveBlockWithin(sceneSection(x.script, 'one')!.blocks, 1, 2));
    const why = 'Moving this paragraph would pair a `%%` left over with another and hide "%% off" and make "aside %%" heard. Take that `%%` out first.';
    assert.equal(movedWhy(d.script!, after.script!, 'Moving this paragraph'), why);
  });
  test('a cue at the end of the VO put after a word ending in `%` gets a space before it, so it stays a marker', () => {
    const r = run(['Cut 50%', 'Two. %%cue:end%%'], 1, 0);
    assert.deepEqual(r.texts, ['Two. ', 'Cut 50% %%cue:end%%']);
    assert.deepEqual(r.now, { end: '(end)' });
  });
});

describe('moveBlockAcross', () => {
  const md = `## S1 · One %%scene:one%%

> One.

First words %%cue:a%%here.

Second paragraph %%cue:b%%moves down.

## S2 · Two %%scene:two%%

> Two.

%%cue:a%%Two opens here.

Two goes on.
`;
  const move = (d: Docs, id: string, dir: -1 | 1, ownLine?: (b: ScriptBlock) => boolean) => {
    let r: ReturnType<typeof moveBlockAcross> = null;
    const next = edit(d, (x) => {
      const sec = sceneSection(x.script, id)!;
      r = moveBlockAcross(x, id, dir > 0 ? sec.blocks.length - 1 : 0, dir, ownLine);
    });
    return { d: next, r: r as ReturnType<typeof moveBlockAcross> };
  };

  test('down: the last block goes to the start of the next scene, with its cue', () => {
    const { d, r } = move(docs(md), 'one', 1);
    assert.deepEqual(texts(d, 'one'), ['One.', 'First words %%cue:a%%here.']);
    assert.deepEqual(texts(d, 'two'), ['Second paragraph %%cue:b%%moves down.', 'Two.', '%%cue:a%%Two opens here.', 'Two goes on.']);
    assert.deepEqual(r, { to: 'two', cues: [{ id: 'b', as: 'b' }], waiting: [], found: [], lifted: [] });
    assert.deepEqual(lands(d, 'two'), { b: 'moves', a: 'Two' });
    // The scene left drops a cue nothing there used; the scene it went to has it.
    assert.equal(d.lesson?.scenes.one.cues.b, undefined);
    assert.deepEqual(d.lesson?.scenes.two.cues.b, {});
  });

  test('down: cues at the end of the paragraph above go with it, and a comment after them stays', () => {
    const aside = '## S1 · A %%scene:a%%\n\nFirst words. %%cue:x%% %% aside %%\n\nMoves down.\n\n## S2 · B %%scene:b%%\n\nTwo opens.\n';
    const { d } = move(docs(aside), 'a', 1);
    assert.deepEqual(texts(d, 'a'), ['First words.  %% aside %%']);
    assert.deepEqual(lands(d, 'b'), { x: 'Moves' });
  });

  test('up: the first block goes to the end of the scene before; a cue name taken there gets a number', () => {
    // Two's first block is its note: up it goes, then the paragraph with @a.
    const { d, r } = move(move(docs(md), 'two', -1).d, 'two', -1);
    assert.deepEqual(r?.cues, [{ id: 'a', as: 'a-2' }]);
    assert.deepEqual(texts(d, 'one')?.slice(-2), ['Two.', '%%cue:a-2%%Two opens here.']);
    assert.deepEqual(lands(d, 'one'), { a: 'here.', b: 'moves', 'a-2': 'Two' });
    assert.deepEqual(texts(d, 'two'), ['Two goes on.']);
  });

  test('a paragraph with a cue twice, its name taken there: one new name, on both markers, and that one reported', () => {
    const twice = '## S1 · A %%scene:a%%\n\n%%cue:math%%Three %%cue:math%%four.\n\n## S2 · B %%scene:b%%\n\nOne %%cue:math%%two.\n';
    const { d, r } = move(docs(twice), 'a', 1);
    assert.deepEqual(r?.cues, [{ id: 'math', as: 'math-2' }]);
    assert.deepEqual(texts(d, 'b'), ['%%cue:math-2%%Three %%cue:math-2%%four.', 'One %%cue:math%%two.']);
  });

  test("staging in the scene left timed to a cue that went waits on that scene's shelf; the cue's offset goes with it", () => {
    const d = edit(docs(md), (x) => {
      const sc = x.lesson!.scenes.one;
      sc.elements.push(textEl('t1', 'b'));
      sc.cues.b = { offset: -6 };
    });
    const { d: after, r } = move(d, 'one', 1);
    assert.deepEqual(r?.waiting, ['b']);
    const one = after.lesson!.scenes.one;
    assert.deepEqual(one.cues.b, { offset: -6 });
    assert.equal(one.timing.frames.b, undefined, 'not in its VO any more: on the shelf');
    assert.deepEqual(after.lesson!.scenes.two.cues.b, { offset: -6 });
    assert.notEqual(after.lesson!.scenes.two.timing.frames.b, undefined);
  });

  test("renamed in a protected line, a cue goes on a line of its own and lands on the line's first word: it says so", () => {
    const md2 = '## S1 · One %%scene:one%%\n\n%%cue:x%%One.\n\n## S2 · Two %%scene:two%%\n\nTwo three %%cue:x%%four %%cue:x%%five.\n\nSix.\n';
    const { d, r } = move(docs(md2), 'two', -1, () => true);
    assert.deepEqual(r?.lifted, ['x-2']);
    // Both markers of the name are kept, as the paragraph had them.
    assert.deepEqual(texts(d, 'one'), ['%%cue:x%%One.', '%%cue:x-2%%%%cue:x-2%%\nTwo three four five.']);
    assert.equal(liftedText(r!.lifted), "@x-2 went on a line of its own above a protected line, so it lands on that line's first word now.");
    // Not protected: renamed where it was.
    assert.deepEqual(move(docs(md2), 'two', -1).r?.lifted, []);
    assert.deepEqual(texts(move(docs(md2), 'two', -1).d, 'one'), ['%%cue:x%%One.', 'Two three %%cue:x-2%%four %%cue:x-2%%five.']);
  });

  test("a cue waiting on the other scene's shelf is placed by it", () => {
    const d = edit(docs(md), (x) => void x.lesson!.scenes.two.elements.push(textEl('t2', 'b')));
    assert.equal(d.lesson!.scenes.two.timing.frames.b, undefined);
    const { d: after, r } = move(d, 'one', 1);
    assert.deepEqual(r?.cues, [{ id: 'b', as: 'b' }]);
    assert.deepEqual(r?.found, ['b']);
    assert.notEqual(after.lesson!.scenes.two.timing.frames.b, undefined);
  });

  test("up and back down again, a cue nothing waits on: the scene's cue list in the order it had (dogfood107)", () => {
    const three = '## S1 · One %%scene:one%%\n\nOne %%cue:x%%words.\n\n## S2 · Two %%scene:two%%\n\nFirst %%cue:p%%moves up.\n\nThen %%cue:q%%stays %%cue:r%%here.\n';
    const d = docs(three);
    assert.deepEqual(Object.keys(d.lesson!.scenes.two.cues), ['p', 'q', 'r']);
    const up = move(d, 'two', -1);
    assert.deepEqual(Object.keys(up.d.lesson!.scenes.two.cues), ['q', 'r']);
    const back = move(up.d, 'one', 1);
    assert.equal(serializeScript(back.d.script!), serializeScript(d.script!));
    assert.equal(JSON.stringify(back.d.lesson), JSON.stringify(d.lesson));
  });

  test("a cue list not in VO order (Ctrl+K adds a cue at its end): as it was where staging waits on the cue, in VO order where nothing does", () => {
    const three = '## S1 · One %%scene:one%%\n\nOne %%cue:x%%words.\n\n## S2 · Two %%scene:two%%\n\nFirst %%cue:p%%moves up.\n\nThen %%cue:q%%stays %%cue:r%%here.\n';
    const added = (timed: boolean) =>
      edit(docs(three), (x) => {
        const sc = x.lesson!.scenes.two;
        sc.cues = { q: sc.cues.q, r: sc.cues.r, p: sc.cues.p };
        if (timed) sc.elements.push(textEl('t', 'p'));
      });
    const round = (d: Docs) => Object.keys(move(move(d, 'two', -1).d, 'one', 1).d.lesson!.scenes.two.cues);
    // Waited on, it stays on two's list while away, where it was.
    assert.deepEqual(round(added(true)), ['q', 'r', 'p']);
    // Nothing waited on it: it left the list, with nothing kept of where it sat, and comes back where the VO has it.
    assert.deepEqual(round(added(false)), ['p', 'q', 'r']);
  });

  test('down and back up again: the script and staging as they were', () => {
    const d = edit(docs(md), (x) => {
      x.lesson!.scenes.one.elements.push(textEl('t1', 'b'));
      x.lesson!.scenes.one.cues.b = { offset: -6 };
    });
    const down = move(d, 'one', 1);
    assert.deepEqual(down.r?.waiting, ['b']);
    const up = move(down.d, 'two', -1);
    assert.deepEqual(up.r, { to: 'one', cues: [{ id: 'b', as: 'b' }], waiting: [], found: ['b'], lifted: [] });
    assert.equal(serializeScript(up.d.script!), serializeScript(d.script!));
    assert.deepEqual(up.d.lesson, d.lesson);
  });

  test('renamed on its way in, a cue takes its name back on the way home, where staging waits on it', () => {
    const d = edit(
      docs('## S1 · One %%scene:one%%\n\nA %%cue:coin%%coin is about three.\n\n## S2 · Two %%scene:two%%\n\nThe %%cue:coin%%coin is three, and it %%cue:hits%%hits for seven.\n\nTwo goes on.\n'),
      (x) => {
        x.lesson!.scenes.one.elements.push(textEl('price', 'coin'));
        x.lesson!.scenes.two.elements.push(textEl('pill', 'coin'));
        x.lesson!.scenes.two.cues.coin = { offset: 4 };
      },
    );
    const up = move(d, 'two', -1);
    assert.deepEqual(up.r?.cues, [{ id: 'coin', as: 'coin-2' }, { id: 'hits', as: 'hits' }]);
    assert.deepEqual(up.r?.waiting, ['coin']);
    const down = move(up.d, 'one', 1);
    assert.deepEqual(down.r, { to: 'two', cues: [{ id: 'coin-2', as: 'coin' }, { id: 'hits', as: 'hits' }], waiting: [], found: ['coin'], lifted: [] });
    assert.equal(serializeScript(down.d.script!), serializeScript(d.script!));
    assert.deepEqual(down.d.lesson, d.lesson);
  });

  test('arrivingNames: a number only where the name is placed; its own name back only where staging waits on that', () => {
    const sc = edit(docs('## S1 · One %%scene:one%%\n\nWords.\n'), (x) => {
      x.lesson!.scenes.one.elements.push(textEl('a', 'coin'), textEl('b', 'hits-2'));
    }).lesson!.scenes.one;
    assert.deepEqual(arrivingNames(sc, ['coin-2', 'paint-3', 'plan'], ['plan'], noLibrary), [
      { id: 'coin-2', as: 'coin' },
      { id: 'paint-3', as: 'paint-3' },
      { id: 'plan', as: 'plan-2' },
    ]);
    // Its own staging waits on it: it keeps its name. Its own name placed already, or arriving with it: no change.
    assert.deepEqual(arrivingNames(sc, ['hits-2'], [], noLibrary), [{ id: 'hits-2', as: 'hits-2' }]);
    assert.deepEqual(arrivingNames(sc, ['coin-2'], ['coin'], noLibrary), [{ id: 'coin-2', as: 'coin-2' }]);
    assert.deepEqual(arrivingNames(sc, ['coin', 'coin-2'], [], noLibrary), [{ id: 'coin', as: 'coin' }, { id: 'coin-2', as: 'coin-2' }]);
  });

  test('a cue at the end of the paragraph above, landing on its first word, goes with it', () => {
    const { d, r } = move(docs('## S1 · One %%scene:one%%\n\nOne power.%%cue:rate%%\n\nAnnual Statement costs three.\n\n## S2 · Two %%scene:two%%\n\nTwo words.\n'), 'one', 1);
    assert.deepEqual(r?.cues, [{ id: 'rate', as: 'rate' }]);
    assert.deepEqual(texts(d, 'one'), ['One power.']);
    assert.deepEqual(lands(d, 'two'), { rate: 'Annual' });
    // After a space, the space stays: the line is as it was less a whole comment.
    const spaced = move(docs('## S1 · One %%scene:one%%\n\nOne power. %%cue:rate%%\n\nAnnual Statement costs three.\n\n## S2 · Two %%scene:two%%\n\nTwo words.\n'), 'one', 1).d;
    assert.deepEqual(texts(spaced, 'one'), ['One power. ']);
  });

  test('cues after its last word keep timing what they did in the scene they were in', () => {
    // Down: a cue after the last word timed the end of One's VO, and still does.
    const down = move(docs('## S1 · One %%scene:one%%\n\nStays here.\n\nGoes down.%%cue:end%%\n\n## S2 · Two %%scene:two%%\n\nTwo words.\n'), 'one', 1).d;
    assert.deepEqual(texts(down, 'one'), ['Stays here.%%cue:end%%']);
    assert.deepEqual(lands(down, 'one'), { end: '(end)' });
    // Up: one after the last word landed on Two's next paragraph, and still does; One's end cue stays at its end.
    const up = move(docs('## S1 · One %%scene:one%%\n\nOne words.%%cue:fin%%\n\n## S2 · Two %%scene:two%%\n\nGoes up.%%cue:next%%\n\nTwo stays.\n'), 'two', -1).d;
    assert.deepEqual(lands(up, 'two'), { next: 'Two' });
    assert.deepEqual(texts(up, 'one'), ['One words.', 'Goes up.%%cue:fin%%']);
    assert.deepEqual(lands(up, 'one'), { fin: '(end)' });
  });

  test('a paragraph whose lines stay as written: cues added or renamed in it go on lines of their own', () => {
    const keep = (b: ScriptBlock) => b.text.includes('Fixed');
    const { d } = move(
      docs('## S1 · One %%scene:one%%\n\nDraft words.%%cue:x%%\n\nFixed line with %%cue:a%%a cue.\n\n## S2 · Two %%scene:two%%\n\n%%cue:a%%Two words.\n'),
      'one',
      1,
      keep,
    );
    assert.deepEqual(texts(d, 'two'), ['%%cue:x%%\n%%cue:a-2%%\nFixed line with a cue.', '%%cue:a%%Two words.']);
    // The author's line is as it was, less a whole comment, which the locked editor may take out.
    assert.ok(serializeScript(d.script!).includes('\nFixed line with a cue.\n'));
    assert.deepEqual(lands(d, 'two'), { x: 'Fixed', 'a-2': 'Fixed', a: 'Two' });
  });

  test('in the file it keeps its bytes, the blank lines between its lines and its line endings: only the blank line before or after it is new', () => {
    const file = (text: string, id: string, dir: -1 | 1) => serializeScript(move(docs(text), id, dir).d.script!);
    // A note as typed, with no space after its `>`, and a bare `>` line, up into the scene before.
    const notes = '## S1 · One %%scene:one%%\n\nOne.\n\n## S2 · Two %%scene:two%%\n\n>No space.\n  > Indented.\n>\n\nTwo.\n';
    assert.equal(file(notes, 'two', -1), '## S1 · One %%scene:one%%\n\nOne.\n\n>No space.\n  > Indented.\n>\n\n## S2 · Two %%scene:two%%\n\nTwo.\n');
    // VO with an old escape, two blank lines above it, down into the next scene.
    const escaped = '## S1 · One %%scene:one%%\n\nOne.\n\n\n\\1. Paint the blue.\n\n## S2 · Two %%scene:two%%\n\nTwo.\n';
    assert.equal(file(escaped, 'one', 1), '## S1 · One %%scene:one%%\n\nOne.\n\n## S2 · Two %%scene:two%%\n\n\\1. Paint the blue.\n\nTwo.\n');
    // A CRLF note into an LF scene keeps its CRLF.
    const mixed = '## S1 · One %%scene:one%%\n\nOne.\n\n## S2 · Two %%scene:two%%\r\n\r\n> Note.\r\n\r\nTwo.\r\n';
    assert.equal(file(mixed, 'two', -1), '## S1 · One %%scene:one%%\n\nOne.\n\n> Note.\r\n\n## S2 · Two %%scene:two%%\r\n\r\nTwo.\r\n');
    // Its cue renamed on the way in: only the line with the cue is written anew.
    const cued = '## S1 · One %%scene:one%%\n\n%%cue:a%%One.\n\n## S2 · Two %%scene:two%%\n\n\\1. Paint the blue.\nThen %%cue:a%%block.\n\nTwo.\n';
    assert.equal(file(cued, 'two', -1), '## S1 · One %%scene:one%%\n\n%%cue:a%%One.\n\n\\1. Paint the blue.\nThen %%cue:a-2%%block.\n\n## S2 · Two %%scene:two%%\n\nTwo.\n');
    // Down next to a paragraph just like it: that one keeps the blank lines it had after it.
    const twins = '## S1 · One %%scene:one%%\n\nOne.\n\n>\n\n## S2 · Two %%scene:two%%\n\n>\n  \n> Two.\n';
    assert.equal(file(twins, 'one', 1), '## S1 · One %%scene:one%%\n\nOne.\n\n## S2 · Two %%scene:two%%\n\n>\n\n>\n  \n> Two.\n');
  });

  test('no scene that way, or not the block at the edge: nothing moves', () => {
    const d = docs(md);
    assert.equal(move(d, 'one', -1).r, null);
    assert.equal(move(d, 'two', 1).r, null);
    assert.equal(edit(d, (x) => void moveBlockAcross(x, 'one', 1, 1)), d);
    assert.equal(scenesOf(d.script!).length, 2);
  });
});

describe('pastedNames: a paragraph cut from one scene and pasted into another', () => {
  const d = edit(
    docs('## S1 · One %%scene:one%%\n\nA %%cue:coin%%coin is worth 3.\n\nGive it %%cue:lift%%power.\n\n## S2 · Two %%scene:two%%\n\nNow %%cue:hold%%hold the blue.\n'),
    (x) => void x.lesson!.scenes.two.elements.push(textEl('pill', 'coin')),
  );
  test("a name the scene's VO has gets a number, as ↑ and ↓ give it; another scene having it doesn't count", () => {
    const names = pastedNames(d, 'one', 3, ['coin', 'hits', 'hold'], '');
    assert.deepEqual(names, [{ id: 'coin', as: 'coin-2' }, { id: 'hits', as: 'hits' }, { id: 'hold', as: 'hold' }]);
    assert.equal(arrivedText(d.lesson!.scenes.one, names, noLibrary), "@coin came in as @coin-2: this scene's VO has that name already.");
  });
  test('the rest of the paragraph pasted into counts; the paragraph it replaces does not', () => {
    assert.deepEqual(pastedNames(d, 'one', 1, ['lift', 'coin'], 'Give it %%cue:lift%%'), [{ id: 'lift', as: 'lift-2' }, { id: 'coin', as: 'coin-2' }]);
    assert.deepEqual(pastedNames(d, 'one', 1, ['lift'], ''), [{ id: 'lift', as: 'lift' }]);
  });
  test('pasted back where its staging waits, a numbered cue takes its name back and the staging plays', () => {
    const names = pastedNames(d, 'two', 1, ['coin-2'], '');
    assert.deepEqual(names, [{ id: 'coin-2', as: 'coin' }]);
    assert.equal(arrivedText(d.lesson!.scenes.two, names, noLibrary), '@coin-2 came in as @coin, the name staging here waits on. What waited on @coin plays on it now.');
    assert.equal(arrivedText(d.lesson!.scenes.two, [{ id: 'hold', as: 'hold' }], noLibrary), null);
  });
});

describe('cues taken out of the VO by editing', () => {
  const d = edit(docs('## S1 · One %%scene:one%%\n\nNow the pendulum %%cue:swings%%swings Wandering Blue at us for %%cue:four%%4.\n'), (x) => {
    x.lesson!.scenes.one.elements.push(textEl('blow', 'swings'), textEl('pill', 'swings'));
    x.lesson!.scenes.one.camera.push({ id: 'cam', cue: 'four', x: 960, y: 540, zoom: 2 });
  });
  const typed = (fn: (t: string) => string) => edit(d, (x) => void (sceneSection(x.script, 'one')!.blocks[0].text = fn(sceneSection(x.script, 'one')!.blocks[0].text)));

  test('select-all and Backspace: the flash names what waits on the shelf for each', () => {
    const after = typed(() => '');
    assert.deepEqual(cuesLeft(d, after, 'one'), ['swings', 'four']);
    assert.equal(leftVOText(after, 'one', cuesLeft(d, after, 'one')), '@swings and @four left the VO; “blow”, “pill” and the camera wait on the shelf. Ctrl+Z puts them back.');
  });

  test("an element only part of which waits is named by that part: a table's row, what a plugin's element calls its parts, an instance's own cue", () => {
    // A table whose rows come on at @l1 to @l3, a plugin's row whose items land on @l2 and @l3 (its `waits` names
    // them), and an instance that maps two cues of its own.
    installTestProject();
    const parts = edit(docs('## S1 · One %%scene:one%%\n\nEvery %%cue:launch%%line.\n'), (x) => {
      const els = x.lesson!.scenes.one.elements;
      els.push({ id: 'lines', type: 'table', x: 0, y: 0, w: 800, h: 300, cols: 2, rows: [{ cells: ['a', '1'], cue: 'l1' }, { cells: ['b', '2'], cue: 'l2' }, { cells: ['c', '3'], cue: 'l3' }] } as unknown as DocElement);
      els.push({ id: 'pics', type: 'test.row', x: 0, y: 0, w: 600, h: 200, items: [{ pic: null, cue: 'l2' }, { pic: null, cue: 'l2' }, { pic: null, cue: 'l3' }] } as unknown as DocElement);
      els.push({ id: 'lad', type: 'instance', ref: 'ly-x', x: 0, y: 0, w: 10, h: 10, args: {}, cueMap: { r1: 'l1', r2: 'l3' } } as unknown as DocElement);
    });
    const name = (id: string) => stagedOn(edit(parts, (x) => void (x.lesson!.scenes.one.elements = x.lesson!.scenes.one.elements.filter((e) => e.id === id))), 'one', ['l1', 'l2', 'l3'])[0].replace(/^.* of “(.*)”$/, '$1');
    const [table, row, ladder] = ['lines', 'pics', 'lad'].map(name);
    assert.equal(row, 'row');
    assert.deepEqual(stagedOn(parts, 'one', ['l1']), [`row 1 of “${table}”`, `@r1 of “${ladder}”`]);
    assert.deepEqual(stagedOn(parts, 'one', ['l2']), [`row 2 of “${table}”`, `item 1 of “${row}”`, `item 2 of “${row}”`]);
    assert.deepEqual(stagedOn(parts, 'one', ['l3']), [`row 3 of “${table}”`, `item 3 of “${row}”`, `@r2 of “${ladder}”`]);
    assert.equal(leftVOText(parts, 'one', ['l1']), `@l1 left the VO; row 1 of “${table}” and @r1 of “${ladder}” wait on the shelf. Ctrl+Z puts it back.`);
    // One that comes on there, leaves, moves or pulses is the element itself, its rows with it, its name in quotes too,
    // so its comma doesn't read as the list's.
    const whole = edit(parts, (x) => void (x.lesson!.scenes.one.elements[0].enter = { cue: 'l1', preset: 'fade' }));
    assert.deepEqual(stagedOn(whole, 'one', ['l1']), [`“${table}”`, `@r1 of “${ladder}”`]);
    assert.equal(leftVOText(whole, 'one', ['l1']), `@l1 left the VO; “table, 3 rows” and @r1 of “${ladder}” wait on the shelf. Ctrl+Z puts it back.`);
    const moved = edit(parts, (x) => void (x.lesson!.scenes.one.elements[0].steps = [{ id: 's', cue: 'l2', set: { x: 5 } }]));
    assert.deepEqual(stagedOn(moved, 'one', ['l2']), [`“${table}”`, `item 1 of “${row}”`, `item 2 of “${row}”`]);
  });

  test("an instance whose slot words hold back for it is named by those words, and keeps it on the shelf", () => {
    const d = edit(docs('## S1 · One %%scene:one%%\n\nTake the coins and %%cue:divide%%divide.\n'), (x) => {
      x.lesson!.scenes.one.elements.push({ id: 'eq', type: 'instance', ref: 'cp-equation', name: 'arrival sum', x: 0, y: 0, w: 10, h: 10, args: { sum: '20 {@divide}÷ 4' } } as unknown as DocElement);
    });
    const after = edit(d, (x) => void (sceneSection(x.script, 'one')!.blocks[0].text = 'Take the coins.'));
    assert.equal(leftVOText(after, 'one', cuesLeft(d, after, 'one')), '@divide left the VO; the words held for @divide of “arrival sum” waits on the shelf. Ctrl+Z puts it back.');
    assert.deepEqual(after.lesson!.scenes.one.cues.divide, {});
  });

  test("a pill's words held back for a cue are named as a text's are", () => {
    const d = edit(docs('## S1 · One %%scene:one%%\n\nTake the coins and %%cue:divide%%divide.\n'), (x) => {
      x.lesson!.scenes.one.elements.push({ id: 'p', type: 'pill', name: 'stamp', x: 0, y: 0, w: 10, h: 10, text: 'GO {@divide}AGAIN' } as unknown as DocElement);
    });
    assert.deepEqual(stagedOn(d, 'one', ['divide']), ['the words held for @divide of “stamp”']);
  });

  test('a cue nothing is timed to goes without a word; one still placed elsewhere in the scene has not left', () => {
    const bare = docs('## S1 · One %%scene:one%%\n\nOne %%cue:a%%word.\n\nTwo %%cue:a%%words.\n');
    const after = edit(bare, (x) => void (sceneSection(x.script, 'one')!.blocks[0].text = 'One word.'));
    assert.deepEqual(cuesLeft(bare, after, 'one'), []);
    assert.equal(leftVOText(after, 'one', ['a']), null);
  });

  test('typing over a phrase that holds a chip keeps the chip, in front of the new words', () => {
    const t = 'Now the pendulum %%cue:swings%%swings Wandering Blue at us.';
    const start = t.indexOf('%%cue');
    const end = t.indexOf(' at us');
    assert.deepEqual(typedOver(t, start, end, 'a'), { text: 'Now the pendulum %%cue:swings%%a at us.', at: start + '%%cue:swings%%a'.length });
    assert.equal(typedOver(t, 0, 3, 'Then'), null);
  });
});

describe('pasteOver: what a paste into a VO paragraph leaves', () => {
  const T2 = `${T} `;
  const t = `${T2}Alpha one %%cue:alpha%%begins the paragraph.`;
  const [start, end] = [t.indexOf('one'), t.indexOf(' the')];
  // As the editor names pasted cues without a scene: a marker the paragraph has already goes.
  const own = (ids: string[], outside: string) => Object.fromEntries(ids.filter((id) => !outside.includes(`%%cue:${id}%%`)).map((id) => [id, id]));
  test('pasted over a phrase that holds a chip, the chip stays in front of what is pasted, as when typed over', () => {
    const got = pasteOver(t, start, end, start, 'uno empieza', own);
    assert.deepEqual(got, { text: `${T2}Alpha %%cue:alpha%%uno empieza the paragraph.`, at: start + '%%cue:alpha%%uno empieza'.length });
    assert.deepEqual(got && 'text' in got && got.text, typedOver(t, start, end, 'uno empieza')?.text);
  });
  test('a paste that brings the marker back puts it where the paste has it, once', () => {
    assert.deepEqual(pasteOver(t, start, end, start, 'one %%cue:alpha%%begins', own), { text: t, at: end });
  });
  test('paragraphs pasted over it: the first holds the chip', () => {
    assert.deepEqual(pasteOver(t, start, end, start, 'uno\n\nDos.', own), { parts: ['%%cue:alpha%%uno', 'Dos.'] });
  });
  test("the paste's cues are named against what the paragraph keeps, the chip included", () => {
    const seen: string[] = [];
    pasteOver(t, start, end, start, 'x %%cue:b%%y', (ids, outside) => (seen.push(outside), own(ids, outside)));
    assert.deepEqual(seen, [`${T2}Alpha %%cue:alpha%% the paragraph.`]);
  });
  test('one paragraph copied with the blank lines around it goes in as words: no blank line inside, its spaces kept', () => {
    const p = `${T2}Kilo eleven.`;
    const at = p.indexOf('eleven');
    assert.deepEqual(pasteOver(p, at, at, at, '\n\nzero \n\n', own), { text: `${T2}Kilo zero eleven.`, at: at + 'zero '.length });
    assert.deepEqual(pasteOver(p, at, at, at, '\r\n\r\nzero \r\n', own), { text: `${T2}Kilo zero eleven.`, at: at + 'zero '.length });
    assert.deepEqual(pasteOver(p, at, at, at, 'one\ntwo \n\n', own), { text: `${T2}Kilo one\ntwo eleven.`, at: at + 'one\ntwo '.length });
    assert.equal(pasteOver(p, at, at, at, '\n\n', own), null);
  });
  test('a lone CR in the paste (old Mac text) is a line break, as CRLF is: none is left in the paragraph', () => {
    const p = `${T2}Kilo eleven.`;
    const at = p.indexOf('eleven');
    assert.deepEqual(pasteOver(p, at, at, at, '\r\rzero \r', own), { text: `${T2}Kilo zero eleven.`, at: at + 'zero '.length });
    assert.deepEqual(pasteOver(p, at, at, at, 'one\rtwo ', own), { text: `${T2}Kilo one\ntwo eleven.`, at: at + 'one\ntwo '.length });
    assert.deepEqual(pasteOver(p, at, at, at, 'Alpha.\r\rBravo ', own), { parts: [`Alpha.`, 'Bravo '] });
    // At the end of the paragraph, the CR it ends with doesn't give the line a CRLF ending in the file.
    const d = parseScript(`## S1 · A %%scene:a%%\n\n${p}\n\nThree.\n`);
    const b = scenesOf(d)[0].blocks[0];
    const got = pasteOver(b.text, b.text.length, b.text.length, b.text.length, ' pasted\r', own);
    b.text = got && 'text' in got ? got.text : '';
    assert.equal(serializeScript(d), `## S1 · A %%scene:a%%\n\n${p} pasted\n\nThree.\n`);
  });
  test('a NEW VO tag pasted into the middle of a line goes; one that opens a line stays', () => {
    const p = `${T2}Kilo eleven.\n`;
    const at = p.indexOf('eleven');
    // Into words: the line has its tag already.
    assert.deepEqual(pasteOver(p, at, at, at, `${T2}Bravo second `, own), { text: `${T2}Kilo Bravo second eleven.\n`, at: at + 'Bravo second '.length });
    assert.deepEqual(pasteOver(p, at, at, at, `x ${T2}y `, own), { text: `${T2}Kilo x y eleven.\n`, at: at + 'x y '.length });
    // The paste's later lines open lines: theirs stay.
    assert.deepEqual(pasteOver(p, at, at, at, `${T2}a\n${T2}b `, own), { text: `${T2}Kilo a\n${T2}b eleven.\n`, at: at + `a\n${T2}b `.length });
    // Onto an empty line, the first opens it too.
    assert.deepEqual(pasteOver(p, p.length, p.length, p.length, `${T2}Lima.`, own), { text: `${p}${T2}Lima.`, at: p.length + `${T2}Lima.`.length });
    // Paragraphs: each after the first opens its own.
    assert.deepEqual(pasteOver(p, at, at, at, `${T2}a\n\n${T2}b ${T2}c`, own), { parts: ['a', `${T2}b c`] });
  });
  test('copied with the blank lines above it, the first line still goes into the middle of this one: its tag goes', () => {
    const p = `${T2}Kilo eleven.`;
    const at = p.indexOf('eleven');
    assert.deepEqual(pasteOver(p, at, at, at, `\n\n${T2}zero \n\n`, own), { text: `${T2}Kilo zero eleven.`, at: at + 'zero '.length });
    assert.deepEqual(pasteOver(p, at, at, at, `\r\n\r\n${T2}zero \r\n`, own), { text: `${T2}Kilo zero eleven.`, at: at + 'zero '.length });
    assert.deepEqual(pasteOver(p, at, at, at, `\n\n${T2}a\n\n${T2}b`, own), { parts: ['a', `${T2}b`] });
    // A line of nothing but a tag tags nothing: the line after it is still the first.
    assert.deepEqual(pasteOver(p, at, at, at, `${T2}\n\n${T2}zero `, own), { text: `${T2}Kilo zero eleven.`, at: at + 'zero '.length });
    // Onto an empty line it opens the line, blank lines or not.
    assert.deepEqual(pasteOver('', 0, 0, 0, `\n\n${T2}Lima.\n\n`, own), { text: `${T2}Lima.`, at: `${T2}Lima.`.length });
  });
  test('a copied line with a line break in it is lines: it runs into no word either side, and a line it opens keeps its tag', () => {
    const p = `${T2}Kilo eleven.`;
    const at = p.indexOf('eleven');
    const one = `\n${T2}Copy one words.`;
    assert.deepEqual(pasteOver(p, at, at, at, one, own), { text: `${T2}Kilo ${one} eleven.`, at: at + `${one} `.length });
    assert.deepEqual(pasteOver(p, at, at, at, 'Copy one words.\n', own), { text: `${T2}Kilo Copy one words.\neleven.`, at: at + 'Copy one words.\n'.length });
    const k = p.indexOf(' eleven');
    assert.deepEqual(pasteOver(p, k, k, k, 'one\ntwo', own), { text: `${T2}Kilo one\ntwo eleven.`, at: k + ' one\ntwo'.length });
    // With no line break, words go in as they were copied.
    assert.deepEqual(pasteOver(p, at, at, at, 'zero', own), { text: `${T2}Kilo zeroeleven.`, at: at + 'zero'.length });
    // Paragraphs: the first opens its own line too.
    assert.deepEqual(pasteOver(p, at, at, at, `\n${T2}a\n\n${T2}b`, own), { parts: [`\n${T2}a`, `${T2}b`] });
  });
  test('a line break that would leave a line with nothing on it goes, as the file keeps none', () => {
    // Into an empty paragraph, or onto an empty line.
    assert.deepEqual(pasteOver('', 0, 0, 0, `\n${T2}Lima.`, own), { text: `${T2}Lima.`, at: `${T2}Lima.`.length });
    assert.deepEqual(pasteOver('', 0, 0, 0, `${T2}Lima.\n`, own), { text: `${T2}Lima.`, at: `${T2}Lima.`.length });
    assert.deepEqual(pasteOver('Kilo.\n', 6, 6, 6, '\nLima.', own), { text: 'Kilo.\nLima.', at: 'Kilo.\nLima.'.length });
    assert.deepEqual(pasteOver('', 0, 0, 0, `\n${T2}a\n\n${T2}b`, own), { parts: [`${T2}a`, `${T2}b`] });
    // At the end of a line with one after it, the paste's own line break would leave an empty line there.
    const p = `${T2}Kilo eleven.\nLima.`;
    const end = p.indexOf('\n');
    assert.deepEqual(pasteOver(p, end, end, end, `\n${T2}Copy.\n`, own), { text: `${T2}Kilo eleven.\n${T2}Copy.\nLima.`, at: end + `\n${T2}Copy.`.length });
  });
  test('a tag with cues in front of it opens its line as well (the server reads past them), and the cues stay', () => {
    const line = `%%cue:x%%${T2}Words here.`;
    assert.deepEqual(pasteOver('', 0, 0, 0, line, own), { text: line, at: line.length });
    assert.deepEqual(pasteOver('', 0, 0, 0, `%%cue:x%% %%cue:y%%${T2}a\n%%cue:z%%${T2}b`, own), { text: `%%cue:x%% %%cue:y%%${T2}a\n%%cue:z%%${T2}b`, at: `%%cue:x%% %%cue:y%%${T2}a\n%%cue:z%%${T2}b`.length });
    // In the middle of a line the tag goes and the cue stays where it was.
    const p = `${T2}Kilo eleven.`;
    const at = p.indexOf('eleven');
    assert.deepEqual(pasteOver(p, at, at, at, `${line} `, own), { text: `${T2}Kilo %%cue:x%%Words here. eleven.`, at: at + '%%cue:x%%Words here. '.length });
  });
});

describe('pasteIn: a paste as the editor makes it', () => {
  const own = (ids: string[], outside: string) => Object.fromEntries(ids.filter((id) => !outside.includes(`%%cue:${id}%%`)).map((id) => [id, id]));
  const T2 = `${T} `;
  const t = `Alpha one.\n${T2}Kilo eleven.`;
  const line = t.indexOf(T2);
  const words = line + T2.length;
  test('with the caret in front of a line\'s tag, words go after the tag', () => {
    assert.deepEqual(pasteIn(t, line, line, 'zero ', own), { text: `Alpha one.\n${T2}zero Kilo eleven.`, at: words + 'zero '.length });
  });
  test('and paragraphs go over the range after the tag, so it stays where it opens the line', () => {
    assert.deepEqual(pasteIn(t, line, line, 'Bravo.\n\nCharlie', own), { parts: ['Bravo.', 'Charlie'], start: words, end: words });
  });
  test('over a selection, paragraphs go over the selection', () => {
    const [start, end] = [t.indexOf('one'), t.indexOf('.')];
    assert.deepEqual(pasteIn(t, start, end, 'Bravo.\n\nCharlie', own), { parts: ['Bravo.', 'Charlie'], start, end });
  });
  test('a tag with cues in front of it: the words start after the tag, so paragraphs and words go in after it', () => {
    const z = `%%cue:zebra%%${T2}Zebra cue line.`;
    const after = `%%cue:zebra%%${T2}`.length;
    assert.deepEqual(pasteIn(z, 0, 0, 'Kite one.\n\nKite two.', own), { parts: ['Kite one.', 'Kite two.'], start: after, end: after });
    assert.deepEqual(pastedParagraphs(z, after, after, ['Kite one.', 'Kite two.']).texts, [`%%cue:zebra%%${T2}Kite one.`, 'Kite two. Zebra cue line.']);
    assert.deepEqual(pasteIn(z, 0, 0, 'zero ', own), { text: `%%cue:zebra%%${T2}zero Zebra cue line.`, at: after + 'zero '.length });
    // On a later line too.
    const t2 = `Alpha one.\n${z}`;
    const k = t2.indexOf('%%cue');
    assert.deepEqual(pasteIn(t2, k, k, 'Kite one.\n\nKite two.', own), { parts: ['Kite one.', 'Kite two.'], start: k + after, end: k + after });
  });
});

describe('lineOf: where a line starts, and where its words start', () => {
  const T2 = `${T} `;
  test('after the tag the line opens with, and the cues in front of it', () => {
    assert.deepEqual(lineOf(`${T2}Kilo.`, 0), { start: 0, words: T2.length });
    assert.deepEqual(lineOf(`%%cue:a%% %%cue:b%%${T2}Kilo.`, 3), { start: 0, words: `%%cue:a%% %%cue:b%%${T2}`.length });
    // Cues alone, or a tag that doesn't open the line: the words start with the line.
    assert.deepEqual(lineOf('%%cue:a%%Kilo.', 0), { start: 0, words: 0 });
    assert.deepEqual(lineOf(`Kilo ${T2}lima.`, 0), { start: 0, words: 0 });
  });
  test('a cue on a line of its own above a tagged line is not read past: the tag is on the next line', () => {
    const t = `%%cue:a%%\n${T2}Kilo.`;
    assert.deepEqual(lineOf(t, 0), { start: 0, words: 0 });
    assert.deepEqual(lineOf(t, t.indexOf('[')), { start: t.indexOf('['), words: t.indexOf('K') });
  });
  test('offset 0 is on the first line, even when that line is empty', () => {
    assert.deepEqual(lineOf(`\n${T2}Kilo.`, 0), { start: 0, words: 0 });
    assert.deepEqual(lineOf(`\n${T2}Kilo.`, 1), { start: 1, words: 1 + T2.length });
  });
});

describe('joinLineAt: a line break in a paragraph taken out (Backspace at a line start)', () => {
  const T2 = `${T} `;
  const join = (a: string, b: string) => joinLineAt(`${a}\n${b}`, a.length);
  test("a tagged line joined by a tagged one keeps one tag, behind the second line's cues too, and they stay on their word", () => {
    assert.deepEqual(join(`${T2}Some words.`, `${T2}Kite one.`), { text: `${T2}Some words. Kite one.`, caret: `${T2}Some words. `.length });
    assert.deepEqual(join(`${T2}Some words.`, `%%cue:zebra%%${T2}Kite one.`), { text: `${T2}Some words. %%cue:zebra%%Kite one.`, caret: `${T2}Some words. `.length });
  });
  test("an untagged line keeps the second line's tag, and the caret goes where its words start", () => {
    assert.deepEqual(join('Fixed line.', `%%cue:zebra%%${T2}Kite one.`), { text: `Fixed line. %%cue:zebra%%${T2}Kite one.`, caret: `Fixed line. %%cue:zebra%%${T2}`.length });
    assert.deepEqual(join('Fixed line.', 'More.'), { text: 'Fixed line. More.', caret: 12 });
  });
  test('no line break there, nothing', () => {
    assert.equal(joinLineAt('One. Two.', 4), null);
  });
});

describe('dropText: where text dropped into a VO paragraph goes', () => {
  const t = `${T} Kilo eleven %%cue:kilo%%is the last.`;
  test('in front of the word under the pointer, not inside it, with a space before the word', () => {
    assert.deepEqual(dropText(t, t.indexOf('eleven') + 2, 'zero'), { at: t.indexOf('eleven'), text: 'zero ' });
    assert.deepEqual(dropText(t, t.indexOf('eleven') + 2, 'zero '), { at: t.indexOf('eleven'), text: 'zero ' });
  });
  test('in front of the cues that time the word, so they keep it', () => {
    assert.deepEqual(dropText(t, t.indexOf('is the') + 1, 'zero'), { at: t.indexOf('%%cue:kilo'), text: 'zero ' });
  });
  test('right after a word, a space before it; at the end, none after', () => {
    assert.deepEqual(dropText(t, t.indexOf(' eleven'), 'zero'), { at: t.indexOf(' eleven'), text: ' zero' });
    assert.deepEqual(dropText(t, t.length, 'More.'), { at: t.length, text: ' More.' });
  });
  test('its line breaks as the doc has them, a lone CR and CRLF alike', () => {
    assert.deepEqual(dropText(t, t.indexOf('eleven') + 2, 'one\rtwo'), { at: t.indexOf('eleven'), text: 'one\ntwo ' });
    assert.deepEqual(dropText(t, t.indexOf('eleven') + 2, 'one\r\ntwo\r'), { at: t.indexOf('eleven'), text: 'one\ntwo\n' });
  });
});

describe('paragraphs pasted or dropped next to words: none runs into a word', () => {
  const own = (ids: string[], outside: string) => Object.fromEntries(ids.filter((id) => !outside.includes(`%%cue:${id}%%`)).map((id) => [id, id]));
  const T2 = `${T} `;
  const t = `${T2}Kilo eleven.`;
  const at = t.indexOf('eleven');
  /** The paragraphs a paste leaves, as VoEditable and ScriptMode make it: `pasteIn`, then `pastedBlocks` for paragraphs. */
  const paste = (text: string, clip: string, start: number, end: number) => {
    const got = pasteIn(text, start, end, clip, own);
    if (!got) return null;
    return 'parts' in got ? pastedBlocks(text, got.start, got.end, got.parts).blocks.map((b) => (b.kind === 'note' ? `> ${b.text}` : b.text)) : [got.text];
  };
  test('dropped in front of a word: the space dropText gives stays on the last paragraph', () => {
    const d = dropText(t, at + 2, 'Alpha.\n\nBravo');
    assert.deepEqual(d, { at, text: 'Alpha.\n\nBravo ' });
    assert.deepEqual(paste(t, d.text, d.at, d.at), [`${T2}Kilo Alpha.`, 'Bravo eleven.']);
  });
  test('pasted, the last keeps its trailing space as one paragraph does, but not a line break', () => {
    assert.deepEqual(paste(t, 'Bravo ', at, at), [`${T2}Kilo Bravo eleven.`]);
    assert.deepEqual(paste(t, 'Alpha.\n\nBravo ', at, at), [`${T2}Kilo Alpha.`, 'Bravo eleven.']);
    assert.deepEqual(paste(t, 'Alpha.\n\nBravo \n', at, at), [`${T2}Kilo Alpha.`, 'Bravo eleven.']);
  });
  test('pasted with no space at either side, the first and the last still keep off the words there', () => {
    assert.deepEqual(paste(t, 'Alpha.\n\nBravo', at, at), [`${T2}Kilo Alpha.`, 'Bravo eleven.']);
    const k = t.indexOf(' eleven');
    assert.deepEqual(paste(t, 'Alpha.\n\nBravo', k, k), [`${T2}Kilo Alpha.`, 'Bravo eleven.']);
    assert.deepEqual(paste(t, 'Alpha.\n\nBravo', t.length, t.length), [`${T2}Kilo eleven. Alpha.`, 'Bravo']);
  });
  test('one paragraph copied with the blank lines around it keeps off the words either side, dropped or pasted', () => {
    assert.deepEqual(paste(t, '\n\nzero\n\n', at, at), [`${T2}Kilo zero eleven.`]);
    assert.deepEqual(paste(t, '\n\nzero\n\n', t.length, t.length), [`${T2}Kilo eleven. zero`]);
    const d = dropText(t, at + 2, '\n\nzero\n\n');
    assert.deepEqual(paste(t, d.text, d.at, d.at), [`${T2}Kilo zero eleven.`]);
  });
  test('with the caret in front of the tag, paragraphs go in after it', () => {
    assert.deepEqual(paste(t, 'Alpha.\n\nBravo ', 0, 0), [`${T2}Alpha.`, 'Bravo Kilo eleven.']);
  });
  test('the caret goes after what was pasted, the space it got included', () => {
    assert.deepEqual(pastedParagraphs(t, at, at, ['Alpha.', 'Bravo']), { texts: [`${T2}Kilo Alpha.`, 'Bravo eleven.'], caret: 'Bravo '.length });
    assert.deepEqual(pastedParagraphs(t, at, at, ['Alpha.', 'Bravo ']), { texts: [`${T2}Kilo Alpha.`, 'Bravo eleven.'], caret: 'Bravo '.length });
  });
  test('`> ` lines copied from the script file are visual notes where they were; the rest is VO as before', () => {
    const md = '> A plan of four.\n> Paint the blue.\n\nAlpha one.\n\n> Then the stack.\n\nBravo two.';
    assert.deepEqual(paste('', md, 0, 0), ['> A plan of four.\nPaint the blue.', 'Alpha one.', '> Then the stack.', 'Bravo two.']);
    // Into the middle of a paragraph: the words either side stay VO paragraphs of their own, next to a note, and the
    // half after it keeps the line's tag.
    assert.deepEqual(paste(t, '> A note.', at, at), [`${T2}Kilo`, '> A note.', `${T2}eleven.`]);
    assert.deepEqual(paste(t, 'Alpha.\n> A note.\n', at, at), [`${T2}Kilo Alpha.`, '> A note.', `${T2}eleven.`]);
    // A bare `>` line inside a note is its blank line; one at its end goes, as a save leaves it.
    assert.deepEqual(paste(t, '> One.\n>\n> Two.\n>', t.length, t.length), [`${T2}Kilo eleven.`, '> One.\n\nTwo.']);
    assert.deepEqual(pastedBlocks(t, at, at, [{ note: 'N.' }, 'Alpha.']), {
      blocks: [
        { kind: 'vo', text: `${T2}Kilo` },
        { kind: 'note', text: 'N.' },
        { kind: 'vo', text: 'Alpha. eleven.' },
      ],
      at: 2,
      caret: 'Alpha. '.length,
    });
  });
  test('with notes, cues in the selection stay in front of the first VO pasted, and a cue marker in a note is its text', () => {
    const c = 'Kilo %%cue:k%%eleven.';
    const s = c.indexOf('%%cue:k');
    assert.deepEqual(pasteIn(c, s, c.length, '> See %%cue:z%%here.\n\nNew words.', own), { parts: [{ note: 'See %%cue:z%%here.' }, '%%cue:k%%New words.'], start: s, end: c.length });
  });
  test('a `> ` line a comment or a fence holds is what holds it, as the file reads it; a note keeps what its comment hides', () => {
    // Inside a `%%` comment the VO opened: hidden text in the VO, so the comment still closes where it did.
    assert.deepEqual(paste('', 'Alpha %%aside\n> not a note\nstill aside%% one.', 0, 0), ['Alpha %%aside\n> not a note\nstill aside%% one.']);
    assert.deepEqual(paste('', '```\n> code\n```\n\n> A note.', 0, 0), ['```\n> code\n```', '> A note.']);
    assert.deepEqual(paste('', '> A note %%aside\nhidden%%\n\nAlpha.', 0, 0), ['> A note %%aside\nhidden%%', 'Alpha.']);
  });
  /** The file after a paste into scene one's paragraph `i` over start..end, as ScriptMode.pasteParagraphs applies it. */
  const pasted = (md: string, i: number, start: number, end: number, clip: string) => {
    const d = parseScript(md);
    const s = scenesOf(d)[0];
    const got = pasteIn(s.blocks[i].text, start, end, clip, own);
    assert.ok(got && 'parts' in got);
    const p = pastedBlocks(s.blocks[i].text, got.start, got.end, got.parts);
    const [first, ...rest] = p.blocks;
    if (first.kind === 'vo') {
      s.blocks[i].text = first.text;
      s.blocks.splice(i + 1, 0, ...rest);
    } else s.blocks.splice(i, 1, ...p.blocks);
    return { d, file: serializeScript(d) };
  };
  test('a note pasted into an agent-tagged line: the tag stays with its words, as Enter there leaves it', () => {
    const line = `${T} Agent words here.`;
    // At the line's start: the note goes in above the paragraph, which keeps its tag.
    assert.deepEqual(paste(line, '> A note.', 0, 0), ['> A note.', line]);
    const { file } = pasted(`## S1 · One %%scene:one%%\n\n${line}\n`, 0, 0, 0, '> A note.');
    assert.equal(file, `## S1 · One %%scene:one%%\n\n> A note.\n\n${line}\n`);
    // In the middle: the half after the note keeps the tag.
    const at = line.indexOf(' words');
    assert.deepEqual(paste(line, '> A note.', at, at), [`${T} Agent`, '> A note.', `${T} words here.`]);
    // A cue in front of the words stays with them too.
    assert.deepEqual(paste('%%cue:k%%Kilo eleven.', '> A note.', 0, 0), ['> A note.', '%%cue:k%%Kilo eleven.']);
    // A note, then VO: the pasted VO doesn't run into the tagged line.
    assert.deepEqual(paste(line, '> A note.\n\nMine.', 0, 0), ['> A note.', 'Mine.', line]);
  });
  test('a note pasted at the end of a line: the line under it keeps its bytes', () => {
    const md = '## S1 · One %%scene:one%%\n\nLine one.  \n  Line two, indented.\n';
    const { file } = pasted(md, 0, 9, 9, '> A note.');
    assert.equal(file, '## S1 · One %%scene:one%%\n\nLine one.\n\n> A note.\n\n  Line two, indented.\n');
    // At the start of the second line: the line above keeps its bytes.
    const two = md.indexOf('  Line two') - md.indexOf('Line one.') + 2;
    assert.deepEqual(paste('Line one.  \n  Line two, indented.', '> A note.', two, two), ['Line one.  ', '> A note.', '  Line two, indented.']);
    // In front of its indent: the note goes above the line, which keeps its bytes.
    assert.deepEqual(paste('Line one.  \n  Line two, indented.', '> A note.', 12, 12), ['Line one.  ', '> A note.', '  Line two, indented.']);
    // Over words at a line's start: the spaces at the cut go.
    assert.deepEqual(paste('Kilo eleven.', '> A note.', 0, 4), ['> A note.', 'eleven.']);
  });
  test('a `> ` line with half a cue (a `%%` left open) stays VO, so it hides nothing after it in the file', () => {
    const md = '## S1 · One %%scene:one%%\n\nFirst line.\n\nSecond %%cue:stack%% words.\n';
    const { d, file } = pasted(md, 0, 11, 11, ' Extra.\n\n> TODO: %%cue:ma');
    const words = (x: typeof d) => scenesOf(x)[0].blocks.map((b) => `${b.kind}:${b.text}`);
    assert.deepEqual(words(parseScript(file)), words(d));
    assert.deepEqual(words(d), ['vo:First line. Extra.', 'vo:> TODO: %%cue:ma', 'vo:Second %%cue:stack%% words.']);
    // Its `%%` is left over, a literal the file escapes: the word clock doesn't pair it with the next paragraph's.
    assert.match(file, /> TODO: %\\%cue:ma\n/);
    const v = voTokens(sceneVO(scenesOf(d)[0]));
    assert.deepEqual(v.cues.map((c) => [c.id, v.toks[c.tok]]), [['stack', 'words.']]);
    // A comment that closes in the note is the note's.
    assert.deepEqual(paste('', '> TODO: %%aside%% here.', 0, 0), ['> TODO: %%aside%% here.']);
  });
});

describe('a `%%` pasted, or in the paragraph pasted into, pairs as the file pairs it', () => {
  const own = (ids: string[], outside: string) => Object.fromEntries(ids.filter((id) => !outside.includes(`%%cue:${id}%%`)).map((id) => [id, id]));
  /** A paste into paragraph `i` of the script's first scene at `at`, as ScriptMode applies it. */
  const pasteInto = (md: string, i: number, at: number, clip: string): ScriptDoc => {
    const d = parseScript(md);
    const s = scenesOf(d)[0];
    const got = pasteIn(s.blocks[i].text, at, at, clip, own);
    assert.ok(got);
    if ('text' in got) s.blocks[i].text = got.text;
    else s.blocks.splice(i, 1, ...pastedBlocks(s.blocks[i].text, got.start, got.end, got.parts).blocks);
    return d;
  };
  /**
   * The first scene's VO as the editor shows it (each paragraph alone) and as the word clock hears it (the scene's
   * paragraphs joined as the file writes them): words, and cues as `@id`. And whether the file reads back as the doc
   * has it. The clock reads a `%%` left over as the file has it, escaped (`%\%`); the editor shows it as typed.
   */
  const readings = (d: ScriptDoc) => {
    const s = scenesOf(d)[0];
    const shown = s.blocks.filter((b) => b.kind === 'vo').flatMap((b) => segments(b.text).flatMap((x) => (x.kind === 'word' ? [x.text] : x.kind === 'cue' ? [`@${x.id}`] : [])));
    const v = voTokens(sceneVO(s));
    const typed = (w: string) => w.replace(/%\\(\\*)(?=%)/g, '%$1');
    const heard = [...v.toks, ''].flatMap((w, k) => [...v.cues.filter((c) => c.tok === k).map((c) => `@${c.id}`), ...(w ? [typed(w)] : [])]);
    const back = scenesOf(parseScript(serializeScript(d)))[0].blocks.map((b) => `${b.kind}:${b.text}`);
    return { shown, heard, kept: JSON.stringify(back) === JSON.stringify(s.blocks.map((b) => `${b.kind}:${b.text}`)) };
  };
  const agree = (d: ScriptDoc) => {
    const r = readings(d);
    assert.deepEqual(r.shown, r.heard, 'the editor shows what the clock hears');
    assert.ok(r.kept, 'the file reads back as the doc has it');
  };
  /** Each cue in the first scene and the word the clock lands it on. */
  const heardCues = (d: ScriptDoc) => {
    const v = voTokens(sceneVO(scenesOf(d)[0]));
    return Object.fromEntries(v.cues.map((c) => [c.id, v.toks[c.tok] ?? '(end)']));
  };

  test('a comment copied across a blank line goes in as one paragraph, hidden; the cue after it keeps its word', () => {
    const md = `## S2 · Two %%scene:two%%\n\n${T} First words.\n\n${T} Then the %%cue:more%%more words come after the first ones.\n`;
    const d = pasteInto(md, 1, 0, 'Lead words %% aside one\n\naside two %% tail words.');
    const s = scenesOf(d)[0];
    assert.deepEqual(
      s.blocks.map((b) => b.text),
      [`${T} First words.`, `${T} Lead words %% aside one\n\naside two %% tail words. Then the %%cue:more%%more words come after the first ones.`],
    );
    assert.deepEqual(landings(s.blocks), { more: 'more' });
    assert.ok(segments(s.blocks[1].text).some((x) => x.kind === 'cue' && x.id === 'more'), 'the editor shows the cue');
    // The paste's bytes as copied: nothing escaped.
    assert.match(serializeScript(d), /\n\naside two %% tail words\. Then the %%cue:more%%more words/);
    agree(d);
    assert.deepEqual(readings(d).shown, ['First', 'words.', 'Lead', 'words', 'tail', 'words.', 'Then', 'the', '@more', 'more', 'words', 'come', 'after', 'the', 'first', 'ones.']);
  });
  test('paragraphs split at the blank lines outside the comment, as the file splits them', () => {
    assert.deepEqual(pasteOver('Kilo eleven.', 5, 5, 5, 'Alpha.\n\nLead %% aside\n\nstill aside %% tail.\n\nBravo ', own), {
      parts: ['Alpha.', 'Lead %% aside\n\nstill aside %% tail.', 'Bravo '],
    });
    assert.deepEqual(pasteIn('', 0, 0, '> A note.\n\nAlpha %% aside\n\nstill %% Bravo.', own), { parts: [{ note: 'A note.' }, 'Alpha %% aside\n\nstill %% Bravo.'], start: 0, end: 0 });
  });
  test('a `%%` the paste leaves over is a literal: it hides none of its words, and the cue after it keeps its word', () => {
    const t = 'Then the %%cue:more%%more words.';
    assert.deepEqual(pasteIn(t, 0, 0, 'x %% y ', own), { text: `x %% y ${t}`, at: 'x %% y '.length });
    assert.deepEqual(pasteIn(t, 0, 0, '%%', own), { text: `%%${t}`, at: 2 });
    assert.deepEqual(pasteOver('Kilo eleven.', 5, 5, 5, 'Alpha %% one\n\nBravo ', own), { parts: ['Alpha %% one', 'Bravo '] });
    // The file escapes it, past the paragraph's last pair; the cue's marker stays whole.
    assert.equal(escapePct(`x %% y ${t}`), `x %\\% y ${t}`);
    // Pasted at the start of a paragraph with no marker: every word pasted shows, and is heard.
    const words = (x: string) => segments(x).flatMap((g) => (g.kind === 'word' ? [g.text] : []));
    const got = pasteIn('Then we hit.', 0, 0, 'Fifty %% off the top. ', own);
    assert.ok(got && 'text' in got);
    assert.deepEqual(words(got.text), ['Fifty', '%%', 'off', 'the', 'top.', 'Then', 'we', 'hit.']);
    const md = `## S1 · One %%scene:one%%\n\nFirst words.\n\n${t}\n`;
    for (const clip of ['x %% y ', 'Alpha %% one\n\nBravo ', 'Alpha.\n\nBravo %% one ', '%%', 'a %%cue:b%% c %% d ', 'Fifty %% off the top. ']) {
      const d = pasteInto(md, 1, 0, clip);
      assert.equal(heardCues(d).more, 'more', clip);
      agree(d);
    }
  });
  test('half a cue copied is a literal `%%`, not a cue', () => {
    const got = pasteIn('Then the %%cue:more%%more words.', 0, 0, 'See %%cue:ma', own);
    assert.deepEqual(got, { text: 'See %%cue:maThen the %%cue:more%%more words.', at: 'See %%cue:ma'.length });
    assert.ok(got && 'text' in got);
    assert.deepEqual(voCues(got.text), ['more']);
    assert.equal(escapePct(got.text), 'See %\\%cue:maThen the %%cue:more%%more words.');
  });
  test('a `%%` the paragraph leaves over stays a literal when a pair goes in after it: the file keeps its bytes', () => {
    // A stray `%%` the file writes escaped, past its paragraph's last pair; the doc has it as typed.
    const md = '## S1 · One %%scene:one%%\n\nSay %\\% twice.\n';
    assert.equal(scenesOf(parseScript(md))[0].blocks[0].text, 'Say %% twice.');
    const d = pasteInto(md, 0, 'Say %% '.length, '%%cue:a%%loud ');
    assert.deepEqual(scenesOf(d)[0].blocks.map((b) => b.text), ['Say %% %%cue:a%%loud twice.']);
    assert.equal(serializeScript(d), '## S1 · One %%scene:one%%\n\nSay %\\% %%cue:a%%loud twice.\n');
    assert.deepEqual(heardCues(d), { a: 'loud' });
    agree(d);
    // Paragraphs: the first pasted joins the words before the paste.
    const p = pasteInto(md, 0, 'Say %% '.length, 'one %%cue:a%%two\n\nthree ');
    assert.deepEqual(scenesOf(p)[0].blocks.map((b) => b.text), ['Say %% one %%cue:a%%two', 'three twice.']);
    agree(p);
    // Nothing paired pasted: it stays as it was.
    assert.deepEqual(scenesOf(pasteInto(md, 0, 'Say %% '.length, 'loud '))[0].blocks.map((b) => b.text), ['Say %% loud twice.']);
  });
  test('a `%` either side of the paste stays out of its `%%`', () => {
    assert.deepEqual(pasteIn('Fifty 50%', 9, 9, '%%cue:z%%', own), { text: 'Fifty 50% %%cue:z%%', at: 'Fifty 50% %%cue:z%%'.length });
    assert.deepEqual(pasteIn('%5 off.', 0, 0, 'x %%cue:z%%y%', own), { text: 'x %%cue:z%%y% %5 off.', at: 'x %%cue:z%%y% '.length });
  });
  test('joined to a paragraph with a pair, a `%%` the first leaves over stays a literal', () => {
    assert.deepEqual(joinParagraphs('Say %% twice.', 'Then %%cue:z%%loud.'), { text: 'Say %% twice. Then %%cue:z%%loud.', at: 'Say %% twice. '.length });
    assert.equal(escapePct('Say %% twice. Then %%cue:z%%loud.'), 'Say %\\% twice. Then %%cue:z%%loud.');
    assert.deepEqual(voCues('Say %% twice. Then %%cue:z%%loud.'), ['z']);
  });
  test('a cue placed after a `%%` the paragraph leaves over lands on its word', () => {
    const d = docs('## S1 · One %%scene:one%%\n\nSay %\\% twice.\n');
    const next = edit(d, (x) => placeCue(x, 'one', 'c', 0, 'Say %% '.length));
    assert.deepEqual(texts(next, 'one'), ['Say %% %%cue:c%%twice.']);
    assert.deepEqual(lands(next, 'one'), { c: 'twice.' });
    assert.equal(serializeScript(next.script!), '## S1 · One %%scene:one%%\n\nSay %\\% %%cue:c%%twice.\n');
  });
});

describe('a `%%` typed before a cue: what goes in after it keeps the cue', () => {
  // As this editor writes `50%%` typed in front of a cue, and as an older one wrote it (its escape on the cue's closing).
  const files = ['Cut it 50%\\% now %%cue:a%%then hit.', 'Cut it 50%% now %%cue:a%\\%then hit.'];
  const H = '## S1 · One %%scene:one%%\n\n';
  /** Saved and read back: each paragraph's cues, as the file has them. */
  const reread = (d: Docs) => scenesOf(parseScript(serializeScript(d.script!)))[0].blocks.map((b) => voCues(b.text));

  test('read: the cue is the typed paragraph\'s, and the clock lands it', () => {
    for (const f of files) {
      const d = docs(`${H}${f}\n`);
      assert.deepEqual(texts(d, 'one'), ['Cut it 50%% now %%cue:a%%then hit.'], f);
      assert.deepEqual(lands(d, 'one'), { a: 'then' }, f);
      // Nothing edited: the file keeps its bytes.
      assert.equal(serializeScript(d.script!), `${H}${f}\n`, f);
    }
  });
  test('a cue placed after it: both cues kept, in the doc and in the file', () => {
    for (const f of files) {
      const next = edit(docs(`${H}${f}\n`), (x) => placeCue(x, 'one', 'c', 0, 'Cut it 50%% now %%cue:a%%then '.length));
      assert.deepEqual(texts(next, 'one'), ['Cut it 50%% now %%cue:a%%then %%cue:c%%hit.'], f);
      assert.deepEqual(lands(next, 'one'), { a: 'then', c: 'hit.' }, f);
      assert.equal(serializeScript(next.script!), `${H}Cut it 50%\\% now %%cue:a%%then %%cue:c%%hit.\n`, f);
      assert.deepEqual(reread(next), [['a', 'c']], f);
    }
  });
  test('joined with a paragraph that has a cue: both cues kept', () => {
    for (const f of files) {
      const next = edit(docs(`${H}${f}\n\nAnd %%cue:b%%again.\n`), (x) => {
        const s = sceneSection(x.script, 'one')!;
        s.blocks[0].text = joinParagraphs(s.blocks[0].text, s.blocks[1].text).text;
        s.blocks.splice(1, 1);
      });
      assert.deepEqual(texts(next, 'one'), ['Cut it 50%% now %%cue:a%%then hit. And %%cue:b%%again.'], f);
      assert.deepEqual(lands(next, 'one'), { a: 'then', b: 'again.' }, f);
      assert.deepEqual(reread(next), [['a', 'b']], f);
    }
  });
});

describe('a `%%` left over pairs with nothing past a cue: a comment ends at the cue', () => {
  const H = '## S1 · One %%scene:one%%\n\n';
  const own = (ids: string[], outside: string) => Object.fromEntries(ids.filter((id) => !outside.includes(`%%cue:${id}%%`)).map((id) => [id, id]));
  const heard = (d: Docs) => voTokens(sceneVO(sceneSection(d.script, 'one')!)).toks;
  const reread = (d: Docs) => scenesOf(parseScript(serializeScript(d.script!)))[0].blocks.map((b) => voCues(b.text));

  test('joined with a paragraph whose cue comes before an aside: the cue kept, the aside hidden', () => {
    const next = edit(docs(`${H}Say %\\% 50% twice.\n\n%%cue:b%%And %% aside %% again.\n`), (x) => {
      const s = sceneSection(x.script, 'one')!;
      s.blocks[0].text = joinParagraphs(s.blocks[0].text, s.blocks[1].text).text;
      s.blocks.splice(1, 1);
    });
    assert.deepEqual(texts(next, 'one'), ['Say %% 50% twice. %%cue:b%%And %% aside %% again.']);
    assert.equal(serializeScript(next.script!), `${H}Say %\\% 50% twice. %%cue:b%%And %% aside %% again.\n`);
    assert.deepEqual(lands(next, 'one'), { b: 'And' });
    assert.deepEqual(heard(next), ['Say', '%\\%', '50%', 'twice.', 'And', 'again.']);
    assert.deepEqual(reread(next), [['b']]);
  });
  test('an aside pasted after a cue that follows it: the cue still lands', () => {
    const next = edit(docs(`${H}Say %\\% twice %%cue:c%%loud.\n`), (x) => {
      const b = sceneSection(x.script, 'one')!.blocks[0];
      const got = pasteIn(b.text, b.text.length, b.text.length, ' %% aside %% now', own);
      assert.ok(got && 'text' in got);
      b.text = got.text;
    });
    assert.deepEqual(texts(next, 'one'), ['Say %% twice %%cue:c%%loud. %% aside %% now']);
    assert.equal(serializeScript(next.script!), `${H}Say %\\% twice %%cue:c%%loud. %% aside %% now\n`);
    assert.deepEqual(lands(next, 'one'), { c: 'loud.' });
    assert.deepEqual(heard(next), ['Say', '%\\%', 'twice', 'loud.', 'now']);
  });
  test('typed across a cue in another editor, read with the cue whole and neither `%%` paired', () => {
    const d = docs(`${H}Lead %% aside %%cue:c%%still %% tail.\n`);
    assert.deepEqual(lands(d, 'one'), { c: 'still' });
    // Nothing edited: the file keeps its bytes. Edited, it is written as read.
    assert.equal(serializeScript(d.script!), `${H}Lead %% aside %%cue:c%%still %% tail.\n`);
    const next = edit(d, (x) => void (sceneSection(x.script, 'one')!.blocks[0].text += ' More.'));
    assert.equal(serializeScript(next.script!), `${H}Lead %\\% aside %%cue:c%%still %\\% tail. More.\n`);
  });
});

describe('a `%%` left over is escaped once, however often what follows it changes', () => {
  const H = '## S1 · One %%scene:one%%\n\n';
  const own = (ids: string[], outside: string) => Object.fromEntries(ids.filter((id) => !outside.includes(`%%cue:${id}%%`)).map((id) => [id, id]));
  /** Each step, then a save and the file read back into the doc, as the editor reopens it; the file after each. */
  const run = (md: string, steps: ((x: Docs) => void)[]) => {
    let d = docs(md);
    const out: string[] = [];
    for (const step of steps) {
      d = edit(d, step);
      const file = serializeScript(d.script!);
      out.push(file.slice(H.length));
      d = { ...d, script: mergeParsed(d.script!, parseScript(file)) };
    }
    return { d, out };
  };
  const vo0 = (x: Docs) => sceneSection(x.script, 'one')!.blocks;

  test('a cue placed after it, then moved to the next paragraph', () => {
    const { out } = run(`${H}Say %\\% twice.\n\nThen loud.\n`, [(x) => placeCue(x, 'one', 'c', 0, 'Say %% '.length), (x) => placeCue(x, 'one', 'c', 1, 0)]);
    assert.deepEqual(out, ['Say %\\% %%cue:c%%twice.\n\nThen loud.\n', 'Say %\\% twice.\n\n%%cue:c%%Then loud.\n']);
  });
  test('a cue pasted after it, then taken out', () => {
    const { out } = run(`${H}Say %\\% twice.\n`, [
      (x) => {
        const got = pasteIn(vo0(x)[0].text, 'Say %% '.length, 'Say %% '.length, '%%cue:a%%loud ', own);
        assert.ok(got && 'text' in got);
        vo0(x)[0].text = got.text;
      },
      (x) => unplaceCue(x, 'one', 'a'),
    ]);
    assert.deepEqual(out, ['Say %\\% %%cue:a%%loud twice.\n', 'Say %\\% loud twice.\n']);
  });
  test('joined with a paragraph that has a cue, then split again where they joined', () => {
    let at = 0;
    const { out } = run(`${H}Say %\\% twice.\n\nThen %%cue:z%%loud.\n`, [
      (x) => {
        const j = joinParagraphs(vo0(x)[0].text, vo0(x)[1].text);
        vo0(x)[0].text = j.text;
        vo0(x).splice(1, 1);
        at = j.at;
      },
      (x) => {
        const t = vo0(x)[0].text;
        vo0(x).splice(0, 1, vo(t.slice(0, at).trimEnd()), vo(t.slice(at)));
      },
    ]);
    assert.deepEqual(out, ['Say %\\% twice. Then %%cue:z%%loud.\n', 'Say %\\% twice.\n\nThen %%cue:z%%loud.\n']);
  });
  test('a cue placed after it, then typed away', () => {
    const { out } = run(`${H}Say %\\% twice.\n`, [
      (x) => placeCue(x, 'one', 'c', 0, 'Say %% '.length),
      (x) => void (vo0(x)[0].text = vo0(x)[0].text.replace('%%cue:c%%', '')),
    ]);
    assert.deepEqual(out, ['Say %\\% %%cue:c%%twice.\n', 'Say %\\% twice.\n']);
  });
});

describe('segments: a `%%` left over in a paragraph', () => {
  const read = (t: string) => segments(t).flatMap((x) => (x.kind === 'word' ? [x.text] : x.kind === 'cue' ? [`@${x.id}`] : x.kind === 'hidden' ? [`(${x.text})`] : []));
  test('is a word, and a cue after it a cue, as the word clock hears the paragraph', () => {
    const t = 'Fifty %% off the top. %%cue:hit%%we hit.';
    assert.deepEqual(read(t), ['Fifty', '%%', 'off', 'the', 'top.', '@hit', 'we', 'hit.']);
    const v = voTokens(escapePct(t));
    assert.deepEqual(v.toks, ['Fifty', '%\\%', 'off', 'the', 'top.', 'we', 'hit.']);
    assert.deepEqual(v.cues, [{ id: 'hit', tok: 5 }]);
  });
  test('a pair before it still hides what it holds', () => {
    assert.deepEqual(read('A %%aside%% b %% c %%cue:a%%d.'), ['A', '(%%aside%%)', 'b', '%%', 'c', '@a', 'd.']);
  });
  test("a scene's paragraphs read as the clock reads them: a `%%` left over in one pairs with none in the next", () => {
    const blocks = [vo('Fifty %% off the top.'), vo('Then %%cue:hit%%we hit for seven.')];
    const v = voTokens(sceneVO({ blocks } as never));
    const shown = blocks.flatMap((b) => read(b.text));
    assert.deepEqual(shown, ['Fifty', '%%', 'off', 'the', 'top.', 'Then', '@hit', 'we', 'hit', 'for', 'seven.']);
    assert.deepEqual(v.cues.map((c) => [c.id, v.toks[c.tok]]), [['hit', 'we']]);
  });
});

describe('a second marker of a name, as a paragraph moved in the file leaves it', () => {
  const md = '## S1 · One %%scene:one%%\n\nA %%cue:coin%%coin is worth 3.\n\nThe %%cue:coin%%coin is 3, and it %%cue:hits%%hits for 7.\n';
  const d = edit(docs(md), (x) => void x.lesson!.scenes.one.elements.push(textEl('seven', 'seven')));
  const second = 'The '.length;
  const rename = (to: string, ownLine?: (b: ScriptBlock) => boolean, at = second) => {
    let r: ReturnType<typeof renameMarkerAt> = null;
    const next = edit(d, (x) => void (r = renameMarkerAt(x, 'one', 1, at, to, ownLine)));
    return { d: next, r: r as ReturnType<typeof renameMarkerAt> };
  };

  test('the timing reports it; renamed, it times its own word and the first keeps its own', () => {
    assert.deepEqual(d.lesson!.scenes.one.timing.problems, ['cue coin appears twice in the VO']);
    assert.equal(freeCueName(d, 'one', 'coin'), 'coin-2');
    const { d: after, r } = rename('coin-2');
    assert.deepEqual(r, { lifted: false });
    assert.deepEqual(texts(after, 'one'), ['A %%cue:coin%%coin is worth 3.', 'The %%cue:coin-2%%coin is 3, and it %%cue:hits%%hits for 7.']);
    assert.deepEqual(lands(after, 'one'), { coin: 'coin', 'coin-2': 'coin', hits: 'hits' });
    assert.equal(after.lesson!.scenes.one.timing.problems, undefined);
  });

  test('onto a name waiting on the shelf it places that one; onto one in the VO, or off a marker, it does nothing', () => {
    assert.notEqual(rename('seven').d.lesson!.scenes.one.timing.frames.seven, undefined);
    assert.equal(rename('hits').r, null);
    assert.equal(rename('coin-2', undefined, second + 1).r, null);
  });

  test('in a paragraph whose lines stay as written, it goes on a line of its own above its line', () => {
    const { d: after, r } = rename('coin-2', () => true);
    assert.deepEqual(r, { lifted: true });
    assert.deepEqual(texts(after, 'one')?.[1], '%%cue:coin-2%%\nThe coin is 3, and it %%cue:hits%%hits for 7.');
  });
});

describe('renameCueInScene', () => {
  // As the author leaves it after renaming %%cue:hits%% to %%cue:seven%% in the script's file: what was timed to @hits waits on the shelf.
  const md = '## S1 · One %%scene:one%%\n\nThe %%cue:coin%%coin is 3, and it %%cue:seven%%hits for 7.\n';
  const base = () =>
    edit(docs(md), (x) => {
      const sc = x.lesson!.scenes.one;
      sc.elements.push(textEl('hits', 'hits'), textEl('seven', 'seven'));
      sc.cues.hits = { offset: 3 };
    });
  const rename = (d: Docs, from: string, to: string, ownLine?: (b: ScriptBlock) => boolean) => {
    let r: ReturnType<typeof renameCueInScene> = null;
    const next = edit(d, (x) => void (r = renameCueInScene(x, 'one', from, to, ownLine)));
    return { d: next, r: r as ReturnType<typeof renameCueInScene> };
  };
  const enters = (d: Docs) => Object.fromEntries(d.lesson!.scenes.one.elements.map((e) => [e.id, e.enter?.cue]));
  const delays = (d: Docs) => Object.fromEntries(d.lesson!.scenes.one.elements.map((e) => [e.id, e.enter?.delay]));
  /** The frame each element comes on, as the render has it: its cue's, plus its delay. */
  const starts = (d: Docs) => {
    const sc = d.lesson!.scenes.one;
    return Object.fromEntries(sc.elements.map((e) => [e.id, sc.timing.frames[e.enter?.cue ?? ''] + (e.enter?.delay ?? 0)]));
  };
  /** What Stage shows of element `id` parked on `cue`: the render at the cue's settle frame, x to the nearest 10 (a spring overshoots a little there). */
  const parked = (d: Docs, id: string, cue: string) => {
    const sc = d.lesson!.scenes.one;
    const t = sceneTarget(sc, d.library);
    const s = elementState(sc.elements.find((e) => e.id === id)!, { frame: settleFrame(t, cue), fps: d.lesson!.fps, cue: t.cueFrame });
    return { visible: s.visible, x: Math.round(s.tf.x / 10) * 10 };
  };
  /** Element `id`'s x as an edit parked on `cue` starts from it. */
  const posedX = (d: Docs, id: string, cue: string) => {
    const sc = d.lesson!.scenes.one;
    return poseAt(sc.elements.find((e) => e.id === id)!, cue, sceneTarget(sc, d.library)).tf.x;
  };
  /** Element `id`'s x set parked on `cue`, as the inspector sets it. */
  const setX = (d: Docs, id: string, cue: string, x: number) =>
    edit(d, (y) => {
      const sc = y.lesson!.scenes.one;
      setTransform(sc.elements.find((e) => e.id === id)!, { x }, cue, sceneTarget(sc, y.library));
    });

  test("the reveal marks in an instance's slot words follow it; one naming a cue the instance maps is its doc's", () => {
    const d = edit(base(), (x) => {
      x.lesson!.scenes.one.elements.push({ id: 'eq', type: 'instance', ref: 'cp-equation', x: 0, y: 0, w: 10, h: 10, args: { sum: '{@coin}3 {@seven}= 7 {@b}!' }, cueMap: { b: 'coin' } } as unknown as DocElement);
    });
    const after = rename(d, 'coin', 'cost').d;
    const eq = after.lesson!.scenes.one.elements.find((e) => e.id === 'eq') as unknown as { args: { sum: string }; cueMap: Record<string, string> };
    assert.equal(eq.args.sum, '{@cost}3 {@seven}= 7 {@b}!');
    assert.deepEqual(eq.cueMap, { b: 'cost' });
  });

  test('onto a name only on the shelf: the marker takes it, and what waited there plays on it, at its offset', () => {
    const was = base().lesson!.scenes.one.timing.frames.seven;
    const { d, r } = rename(base(), 'seven', 'hits');
    assert.deepEqual(r, { lifted: false });
    assert.deepEqual(texts(d, 'one'), ['The %%cue:coin%%coin is 3, and it %%cue:hits%%hits for 7.']);
    assert.deepEqual(enters(d), { hits: 'hits', seven: 'hits' });
    const sc = d.lesson!.scenes.one;
    // The cue keeps the placed one's offset (none), so what was timed to @seven plays when it did; what waited on
    // @hits plays 3 frames after it, as its offset had it, by delay.
    assert.deepEqual(sc.cues.hits, {});
    assert.equal(sc.timing.frames.hits, was);
    assert.deepEqual(delays(d), { hits: 3, seven: undefined });
    assert.equal(sc.cues.seven, undefined);
  });

  test('onto a name on the shelf with no offset of its own: the placed cue keeps its offset', () => {
    const d = edit(base(), (x) => {
      x.lesson!.scenes.one.cues.seven = { offset: -9 };
      x.lesson!.scenes.one.cues.hits = {};
    });
    assert.deepEqual(rename(d, 'seven', 'hits').d.lesson!.scenes.one.cues.hits, { offset: -9 });
  });

  test("the shelf's name onto the VO's: the VO stays as the author wrote it, and so does the VO's cue's frame", () => {
    const was = base().lesson!.scenes.one.timing.frames.seven;
    const { d, r } = rename(base(), 'hits', 'seven');
    assert.deepEqual(r, { lifted: false });
    assert.deepEqual(texts(d, 'one'), texts(base(), 'one'));
    assert.deepEqual(enters(d), { hits: 'seven', seven: 'seven' });
    assert.equal(d.lesson!.scenes.one.timing.frames.seven, was);
    assert.deepEqual(d.lesson!.scenes.one.cues.seven, {});
    // What waited on the shelf plays at its own offset after the word, by delay.
    assert.deepEqual(delays(d), { hits: 3, seven: undefined });
  });

  test("the blocker: a shelf cue with an offset dropped on a placed cue with none doesn't move the placed cue", () => {
    const d0 = edit(docs('## S1 · One %%scene:one%%\n\nThe %%cue:coin%%coin is 3, and it hits for 7.\n'), (x) => {
      const sc = x.lesson!.scenes.one;
      sc.elements.push(textEl('own', 'coin'), textEl('tpl', 'k1'));
      sc.cues.k1 = { offset: 15 };
    });
    const coin = d0.lesson!.scenes.one.timing.frames.coin;
    const { d } = rename(d0, 'k1', 'coin');
    assert.equal(d.lesson!.scenes.one.timing.frames.coin, coin);
    assert.deepEqual(d.lesson!.scenes.one.cues, { coin: {} });
    assert.deepEqual(starts(d), { own: coin, tpl: coin + 15 });
    assert.deepEqual(cueMerge(d0, 'one', 'k1', 'coin'), { keep: 'coin', moved: 'k1', shift: 15, stacked: false, why: null });
  });

  test('onto a name the VO has as well: refused, nothing changes', () => {
    const d = base();
    assert.equal(rename(d, 'seven', 'coin').r, null);
    assert.equal(rename(d, 'seven', 'coin').d, d);
  });

  test("in a paragraph whose lines stay as written, the new marker goes on a line of its own: it lands on the line's first word", () => {
    const { d, r } = rename(base(), 'seven', 'hits', () => true);
    assert.deepEqual(r, { lifted: true });
    assert.deepEqual(texts(d, 'one'), ['%%cue:hits%%\nThe %%cue:coin%%coin is 3, and it hits for 7.']);
    assert.deepEqual(lands(d, 'one'), { hits: 'The', coin: 'coin' });
  });

  // A template's @k1 dropped on the word @coin is on: two markers on one word.
  const stacked = (md = '## S1 · One %%scene:one%%\n\nThe %%cue:coin%%%%cue:k1%%coin is 3, and it %%cue:seven%%hits for 7.\n') =>
    edit(docs(md), (x) => {
      const sc = x.lesson!.scenes.one;
      sc.elements.push(textEl('c', 'coin'), textEl('k', 'k1'));
      sc.cues.coin = { offset: 2 };
      sc.cues.k1 = { offset: 5 };
    });

  test("two on one word: the one renamed goes, and what was timed to it plays on the other, on the frames it did", () => {
    const was = starts(stacked());
    const { d, r } = rename(stacked(), 'k1', 'coin');
    assert.deepEqual(r, { lifted: false });
    assert.deepEqual(texts(d, 'one'), ['The %%cue:coin%%coin is 3, and it %%cue:seven%%hits for 7.']);
    assert.deepEqual(enters(d), { c: 'coin', k: 'coin' });
    const sc = d.lesson!.scenes.one;
    assert.deepEqual(sc.cues.coin, { offset: 2 });
    assert.equal(sc.cues.k1, undefined);
    // @k1's 3 frames more of offset are the delay of what was timed to it now.
    assert.deepEqual(delays(d), { c: undefined, k: 3 });
    assert.deepEqual(starts(d), was);
    // The other way round, the VO's own cue goes into the template's, its entrance 3 frames before it: an edit at @k1
    // reads it where it plays, so that goes through too.
    const back = rename(stacked(), 'coin', 'k1');
    assert.deepEqual(back.r, { lifted: false });
    assert.deepEqual(delays(back.d), { c: -3, k: undefined });
    assert.deepEqual(starts(back.d), was);
  });

  test("two on one word, steps, pulses and an exit too: all on the frames they were; a label the kept cue lacks comes with", () => {
    const d0 = edit(stacked(), (x) => {
      const sc = x.lesson!.scenes.one;
      sc.cues.k1 = { offset: 5, label: 'Template row 1' };
      Object.assign(sc.elements[0], { exit: { cue: 'k1', preset: 'fade', delay: 4 } });
      Object.assign(sc.elements[1], { steps: [{ id: 's', cue: 'k1', set: { x: 9 } }], pulses: [{ cue: 'k1', kind: 'pop', delay: -1 }] });
    });
    const { d } = rename(d0, 'k1', 'coin');
    const [c, k] = d.lesson!.scenes.one.elements;
    assert.deepEqual(c.exit, { cue: 'coin', preset: 'fade', delay: 7 });
    assert.deepEqual(k.steps, [{ id: 's', cue: 'coin', set: { x: 9 }, delay: 3 }]);
    assert.deepEqual(k.pulses, [{ cue: 'coin', kind: 'pop', delay: 2 }]);
    assert.deepEqual(d.lesson!.scenes.one.cues.coin, { offset: 2, label: 'Template row 1' });
  });

  test('an element that enters at one and leaves at the other still shows between them', () => {
    const d0 = edit(stacked(), (x) => {
      const sc = x.lesson!.scenes.one;
      sc.cues.coin = { offset: 30 };
      sc.cues.k1 = {};
      sc.elements.splice(0, 2, { ...textEl('a', 'k1'), exit: { cue: 'coin', preset: 'fade' } } as DocElement);
    });
    const f = d0.lesson!.scenes.one.timing.frames;
    // Onto @coin its entrance starts 30 frames before its cue, where it did.
    const on = rename(d0, 'k1', 'coin').d.lesson!.scenes.one.elements[0];
    assert.deepEqual([on.enter, on.exit], [{ cue: 'coin', preset: 'fade', delay: -30 }, { cue: 'coin', preset: 'fade' }]);
    // Onto @k1 its exit waits the 30 frames.
    const { d } = rename(d0, 'coin', 'k1');
    const a = d.lesson!.scenes.one.elements[0];
    assert.deepEqual([a.enter, a.exit], [{ cue: 'k1', preset: 'fade' }, { cue: 'k1', preset: 'fade', delay: 30 }]);
    assert.deepEqual(starts(d), { a: f.k1 });
    assert.equal(d.lesson!.scenes.one.timing.frames.k1, f.k1);
  });

  test('an element with a move at each: refused, naming it, nothing changes', () => {
    const d0 = edit(stacked(), (x) => {
      x.lesson!.scenes.one.elements[1].steps = [{ id: 's1', cue: 'coin', set: { x: 100 } }, { id: 's2', cue: 'k1', set: { x: 300 } }];
    });
    const { d, r } = rename(d0, 'k1', 'coin');
    assert.equal(r, null);
    assert.equal(d, d0);
    assert.match(cueMerge(d0, 'one', 'k1', 'coin')?.why ?? '', /^@k1 and @coin can't be one cue: .+ has a move at each, and an element moves once a cue\. Take one of those moves out first\.$/);
    // On the shelf too: dropping one there would leave two moves on one cue.
    const shelf = edit(docs(md), (x) => {
      x.lesson!.scenes.one.cues.k1 = {};
      x.lesson!.scenes.one.elements.push({ ...textEl('b', 'coin'), steps: [{ id: 's1', cue: 'coin', set: { x: 1 } }, { id: 's2', cue: 'k1', set: { x: 3 } }] } as DocElement);
    });
    assert.equal(rename(shelf, 'k1', 'coin').r, null);
  });

  test('the camera at the one renamed: it moves at the other, unless their offsets differ, which a shot has no delay to make up', () => {
    const cam = (d: Docs) =>
      edit(d, (x) => {
        x.lesson!.scenes.one.camera.push({ id: 'cam', cue: 'k1', x: 1, y: 2, zoom: 2 });
      });
    const same = cam(
      edit(stacked(), (x) => {
        x.lesson!.scenes.one.cues.k1 = { offset: 2 };
      }),
    );
    assert.equal(rename(same, 'k1', 'coin').d.lesson!.scenes.one.camera[0].cue, 'coin');
    const apart = cam(stacked());
    const { d, r } = rename(apart, 'k1', 'coin');
    assert.equal(r, null);
    assert.equal(d, apart);
    // The other way round the camera stays on @k1 and @coin's entrance takes a delay of -3, which goes through, so it says so.
    assert.equal(
      cueMerge(apart, 'one', 'k1', 'coin')?.why,
      "Their offsets put @k1 3 frames after @coin, and as one cue that can't be kept: the camera takes no delay. Rename @coin to @k1 instead, or give the two one offset first, in the inspector's cue list.",
    );
    const turned = rename(apart, 'coin', 'k1');
    assert.deepEqual(turned.r, { lifted: false });
    assert.deepEqual([turned.d.lesson!.scenes.one.camera[0].cue, delays(turned.d)], ['k1', { c: -3, k: undefined }]);
  });

  test("content timed to it (a text's reveal mark) takes no delay either; a move or pulse can't start before its cue", () => {
    const reveal = edit(stacked(), (x) => {
      Object.assign(x.lesson!.scenes.one.elements[1], { text: 'Hits {@k1}hard' });
    });
    assert.equal(rename(reveal, 'k1', 'coin').r, null);
    assert.match(cueMerge(reveal, 'one', 'k1', 'coin')?.why ?? '', /: .+'s content takes no delay\./);
    // With one offset there is nothing to make up: the mark follows the rename.
    const even = edit(reveal, (x) => void (x.lesson!.scenes.one.cues.k1 = { offset: 2 }));
    assert.equal((rename(even, 'k1', 'coin').d.lesson!.scenes.one.elements[1] as { text?: string }).text, 'Hits {@coin}hard');
    // @k1 4 frames before @coin: its move would need a delay of -4.
    const early = edit(stacked(), (x) => {
      x.lesson!.scenes.one.cues.k1 = { offset: -2 };
      x.lesson!.scenes.one.elements[1].steps = [{ id: 's', cue: 'k1', set: { x: 1 } }];
    });
    assert.equal(rename(early, 'k1', 'coin').r, null);
    assert.match(cueMerge(early, 'one', 'k1', 'coin')?.why ?? '', /^Their offsets put @k1 4 frames before @coin, and as one cue that can't be kept: .+'s move would start before its cue\. Rename @coin to @k1 instead,/);
    // An entrance can: the inspector takes a delay below 0 for one, and an edit at the cue reads it where it plays.
    const enter = edit(stacked(), (x) => void (x.lesson!.scenes.one.cues.k1 = { offset: -2 }));
    assert.deepEqual(delays(rename(enter, 'k1', 'coin').d), { c: undefined, k: -4 });
    assert.deepEqual(delays(rename(enter, 'coin', 'k1').d), { c: 4, k: undefined });
    // Not stacked, the way out is timing it to the one cue in the inspector, or placing the shelf's cue as one of its own.
    const shelf = edit(docs(md), (x) => {
      x.lesson!.scenes.one.cues.k1 = { offset: 6 };
      x.lesson!.scenes.one.camera.push({ id: 'cam', cue: 'k1', x: 1, y: 2, zoom: 2 });
    });
    assert.equal(
      cueMerge(shelf, 'one', 'k1', 'coin')?.why,
      "@k1's offset puts it 6 frames after @coin, and as one cue that can't be kept: the camera takes no delay. Time that to @coin in the inspector first, or place @k1 in the VO as a cue of its own.",
    );
  });

  test("two on one word keep the frames they have: a lead past the scene's start holds the cue at frame 0, and adds no delay", () => {
    // As the review had it: @coin leads by 20 on the first word, so both play at 0.
    const d0 = edit(stacked('## S1 · One %%scene:one%%\n\n%%cue:coin%%%%cue:k1%%Coin is 3, it hits for seven today.\n'), (x) => {
      x.lesson!.scenes.one.cues.coin = { offset: -20 };
      x.lesson!.scenes.one.cues.k1 = {};
    });
    const f = d0.lesson!.scenes.one.timing.frames;
    assert.deepEqual([f.coin, f.k1], [0, 0]);
    const was = starts(d0);
    assert.deepEqual(cueMerge(d0, 'one', 'k1', 'coin'), { keep: 'coin', moved: 'k1', shift: 0, stacked: true, why: null });
    const { d } = rename(d0, 'k1', 'coin');
    assert.deepEqual(delays(d), { c: undefined, k: undefined });
    assert.deepEqual(starts(d), was);
    assert.deepEqual(d.lesson!.scenes.one.cues.coin, { offset: -20 });
    // A lag past the last word holds a cue at the scene's last frame the same way.
    const end = edit(stacked('## S1 · One %%scene:one%%\n\nThe coin is 3, and it hits for %%cue:coin%%%%cue:k1%%7.\n'), (x) => {
      x.lesson!.scenes.one.cues.coin = { offset: 2000 };
      x.lesson!.scenes.one.cues.k1 = { offset: 1000 };
    });
    const g = end.lesson!.scenes.one.timing;
    assert.deepEqual([g.frames.coin, g.frames.k1], [g.end - 1, g.end - 1]);
    assert.equal(cueMerge(end, 'one', 'k1', 'coin')?.shift, 0);
    assert.deepEqual(starts(rename(end, 'k1', 'coin').d), starts(end));
  });

  test('one from the shelf plays at its own offset from the cue it joins, held inside the scene as a cue is', () => {
    const shelf = (off: number) =>
      edit(docs('## S1 · One %%scene:one%%\n\n%%cue:coin%%The coin is 3, and it hits for 7.\n'), (x) => {
        const sc = x.lesson!.scenes.one;
        sc.elements.push(textEl('k', 'k1'));
        sc.cues.k1 = { offset: off };
      });
    // @coin is at frame 0: a lead of 20 holds at 0, so no delay.
    assert.equal(shelf(-20).lesson!.scenes.one.timing.frames.coin, 0);
    assert.equal(cueMerge(shelf(-20), 'one', 'k1', 'coin')?.shift, 0);
    assert.deepEqual(delays(rename(shelf(-20), 'k1', 'coin').d), { k: undefined });
    // A lag past the last frame holds at it.
    const far = shelf(5000);
    const end = far.lesson!.scenes.one.timing.end;
    assert.equal(cueMerge(far, 'one', 'k1', 'coin')?.shift, end - 1);
    assert.deepEqual(starts(rename(far, 'k1', 'coin').d), { k: end - 1 });
  });

  test("a template's cue (no offset) dropped on a cue with a lag: what waited plays on the cue's frame, a pulse included", () => {
    const d0 = edit(docs('## S1 · One %%scene:one%%\n\nSo %%cue:armor%%Armor blocks and more.\n'), (x) => {
      const sc = x.lesson!.scenes.one;
      sc.cues.armor = { offset: 6 };
      sc.cues.k1 = {};
      sc.elements.push({ ...textEl('t', 'k1'), pulses: [{ cue: 'k1', kind: 'pop' }] } as DocElement);
    });
    assert.deepEqual(cueMerge(d0, 'one', 'k1', 'armor'), { keep: 'armor', moved: 'k1', shift: 0, stacked: false, why: null });
    const { d, r } = rename(d0, 'k1', 'armor');
    assert.deepEqual(r, { lifted: false });
    const t = d.lesson!.scenes.one.elements[0];
    assert.deepEqual([t.enter, t.pulses], [{ cue: 'armor', preset: 'fade' }, [{ cue: 'armor', kind: 'pop' }]]);
    assert.deepEqual(d.lesson!.scenes.one.cues, { armor: { offset: 6 } });
  });

  test('a move or an entrance the merge puts after another cue in the VO: it goes through, and each cue reads it where it plays', () => {
    // @k1 lags @coin by 30 on one word, and @hits is two words on, inside those 30 frames.
    const md3 = '## S1 · One %%scene:one%%\n\nWell then now, the %%cue:coin%%%%cue:k1%%coin is %%cue:hits%%3, and it hits for seven today and more words here.\n';
    const lag = (fn: (els: DocElement[]) => void, body = md3) =>
      edit(docs(body), (x) => {
        const sc = x.lesson!.scenes.one;
        sc.cues.k1 = { offset: 30 };
        fn(sc.elements);
      });
    const move = lag((els) => els.push({ ...textEl('b', 'coin'), steps: [{ id: 's', cue: 'k1', set: { x: 500 } }] } as DocElement));
    const f = move.lesson!.scenes.one.timing.frames;
    assert.ok(f.hits >= f.coin && f.hits < f.k1, JSON.stringify(f));
    const { d, r } = rename(move, 'k1', 'coin');
    assert.deepEqual(r, { lifted: false });
    assert.deepEqual(d.lesson!.scenes.one.elements[0].steps, [{ id: 's', cue: 'coin', set: { x: 500 }, delay: 30 }]);
    // Parked on @coin the move hasn't started, and parked on @hits it has: the pose an edit starts from is what Stage shows.
    assert.deepEqual([posedX(d, 'b', 'coin'), parked(d, 'b', 'coin').x], [0, 0]);
    assert.deepEqual([posedX(d, 'b', 'hits'), parked(d, 'b', 'hits').x], [500, 500]);
    // An edit at @hits goes in that move, the one Stage shows there; one at @coin is a move of @coin's own, as before.
    assert.deepEqual(setX(d, 'b', 'hits', 300).lesson!.scenes.one.elements[0].steps, [{ id: 's', cue: 'coin', set: { x: 300 }, delay: 30 }]);
    assert.equal(parked(setX(d, 'b', 'hits', 300), 'b', 'hits').x, 300);
    const atCoin = setX(d, 'b', 'coin', 200);
    assert.deepEqual([posedX(atCoin, 'b', 'coin'), parked(atCoin, 'b', 'coin').x, posedX(atCoin, 'b', 'hits')], [200, 200, 500]);
    // The other way round, @coin's entrance starts 30 frames before @k1, where it did; the move stays on @k1, past @hits.
    const back = rename(move, 'coin', 'k1');
    assert.deepEqual(back.r, { lifted: false });
    assert.deepEqual(starts(back.d), starts(move));
    assert.deepEqual([posedX(back.d, 'b', 'hits'), parked(back.d, 'b', 'hits').x], [0, 0]);
    // An entrance the same: parked on @coin it isn't on yet, and on @hits it has come on, so an edit there is its base.
    const enter = lag((els) => els.push(textEl('a', 'k1')));
    const on = rename(enter, 'k1', 'coin');
    assert.deepEqual(on.r, { lifted: false });
    assert.deepEqual(on.d.lesson!.scenes.one.elements[0].enter, { cue: 'coin', preset: 'fade', delay: 30 });
    assert.deepEqual(starts(on.d), starts(enter));
    assert.deepEqual([parked(on.d, 'a', 'coin').visible, parked(on.d, 'a', 'hits').visible], [false, true]);
    const sc = on.d.lesson!.scenes.one;
    assert.equal(editsBase(sc.elements[0], 'hits', sceneTarget(sc, on.d.library)), true);
    assert.deepEqual(enters(rename(enter, 'coin', 'k1').d), { a: 'k1' });
    // An exit or a pulse is read where it plays: that goes through.
    const out = lag((els) => els.push({ ...textEl('c', 'coin'), exit: { cue: 'k1', preset: 'fade' }, pulses: [{ cue: 'k1', kind: 'pop' }] } as DocElement));
    const c = rename(out, 'k1', 'coin').d.lesson!.scenes.one.elements[0];
    assert.deepEqual([c.exit, c.pulses], [{ cue: 'coin', preset: 'fade', delay: 30 }, [{ cue: 'coin', kind: 'pop', delay: 30 }]]);
    // With @hits past the 30 frames, the move goes through as well.
    const later = md3.replace('%%cue:hits%%3,', '3,').replace('more words', '%%cue:hits%%more words');
    const clear = lag((els) => els.push({ ...textEl('b', 'coin'), steps: [{ id: 's', cue: 'k1', set: { x: 500 } }] } as DocElement), later);
    const g = clear.lesson!.scenes.one.timing.frames;
    assert.ok(g.hits >= g.k1, JSON.stringify(g));
    assert.deepEqual(rename(clear, 'k1', 'coin').d.lesson!.scenes.one.elements[0].steps, [{ id: 's', cue: 'coin', set: { x: 500 }, delay: 30 }]);
  });

  test("a merge's delay after the word clock changes: each cue reads the move where it plays at the new pace", () => {
    // As the review had it: @k1 lags @coin by 30, and @hits on "hits" is past those 30 frames at 140 words a minute, so
    // the merge's delay starts the move before @hits. At 400 words a minute @coin is at 18, @hits at 41, and the move at 48.
    const md4 = '## S1 · One %%scene:one%%\n\nWell then now, the %%cue:coin%%%%cue:k1%%coin is 3, and it %%cue:hits%%hits for seven today and more words here.\n';
    const at400 = (body: string) => {
      const d0 = edit(docs(body), (x) => {
        const sc = x.lesson!.scenes.one;
        sc.cues.k1 = { offset: 30 };
        sc.elements.push({ ...textEl('b', 'coin'), steps: [{ id: 's', cue: 'k1', set: { x: 500 } }] } as DocElement);
      });
      const f = d0.lesson!.scenes.one.timing.frames;
      assert.ok(f.hits > f.k1, JSON.stringify(f));
      const { d, r } = rename(d0, 'k1', 'coin');
      assert.deepEqual(r, { lifted: false });
      return edit(d, (x) => void (x.lesson!.scenes.one.wpm = 400));
    };
    const d = at400(md4);
    const sc = d.lesson!.scenes.one;
    const s = sc.elements[0].steps![0];
    assert.deepEqual([sc.timing.frames.coin, sc.timing.frames.hits, playFrame(s, sceneTarget(sc, d.library).cueFrame)], [18, 41, 48]);
    // No cue between @hits and the move: parked on @hits, Stage settles after it, so it shows x 500 and so does the pose.
    assert.deepEqual([posedX(d, 'b', 'hits'), parked(d, 'b', 'hits').x], [500, 500]);
    assert.deepEqual([posedX(d, 'b', 'coin'), parked(d, 'b', 'coin').x], [0, 0]);
    // An edit there goes in that move, the one that shows, and Stage shows it.
    const moved = setX(d, 'b', 'hits', 300);
    assert.deepEqual(moved.lesson!.scenes.one.elements[0].steps, [{ id: 's', cue: 'coin', set: { x: 300 }, delay: 30 }]);
    assert.equal(parked(moved, 'b', 'hits').x, 300);
    // A cue between @hits and the move (@seven on "for"): parked on @hits it hasn't started, so the pose there is the
    // base, and x 500 at @hits is an edit, a move of @hits's own that Stage shows.
    const e = at400(md4.replace('for seven', '%%cue:seven%%for seven'));
    const fe = e.lesson!.scenes.one.timing.frames;
    assert.ok(fe.hits < fe.seven && fe.seven < 48, JSON.stringify(fe));
    assert.deepEqual([posedX(e, 'b', 'hits'), parked(e, 'b', 'hits').x], [0, 0]);
    assert.deepEqual([posedX(e, 'b', 'seven'), parked(e, 'b', 'seven').x], [500, 500]);
    const set = setX(e, 'b', 'hits', 500);
    const steps = set.lesson!.scenes.one.elements[0].steps!;
    assert.deepEqual(
      steps.map((x) => [x.cue, x.set, x.delay]),
      [
        ['coin', { x: 500 }, 30],
        ['hits', { x: 500 }, undefined],
      ],
    );
    assert.equal(posedX(set, 'b', 'hits'), 500);
    // Parked on @hits the new move is under way (the next cue cuts the settle short), toward 500.
    assert.ok(parked(set, 'b', 'hits').x > 0);
  });

  test("what a merge's flash adds: the delay that keeps what moved on its frames", () => {
    assert.equal(shiftText(cueMerge(stacked(), 'one', 'k1', 'coin'), false), ', 3 frames after it by delay, as their offsets had it');
    assert.equal(shiftText(cueMerge(stacked(), 'one', 'coin', 'k1'), true), ', 3 frames before it by delay, as their offsets had them');
    assert.equal(shiftText(cueMerge(base(), 'one', 'seven', 'coin'), false), '');
    assert.equal(cueMerge(base(), 'one', 'seven', 'eight'), null, 'a new name is no merge');
  });

  test("only real markers go: a comment that holds the name, a tag or a comment between the two, a second marker elsewhere", () => {
    const md2 = '## S1 · One %%scene:one%%\n\nThe %%cue:coin%%%% aside %%%%cue:k1%%coin is 3.\n\nAnd it %%%cue:k1%% hits %%cue:k1%%for 7.\n';
    const d0 = edit(docs(md2), (x) => x.lesson!.scenes.one.elements.push(textEl('k', 'k1')));
    assert.ok(sameWord(sceneSection(d0.script, 'one'), 'k1', 'coin'));
    const { d, r } = rename(d0, 'k1', 'coin');
    assert.deepEqual(r, { lifted: false });
    assert.deepEqual(texts(d, 'one'), ['The %%cue:coin%%%% aside %%coin is 3.', 'And it %%%cue:k1%% hits for 7.']);
    const kept = { '#protected': Object.fromEntries(texts(d0, 'one')!.map((x) => [voKey(x), 'approved'])) };
    assert.deepEqual(keptChanged(kept as never, d0.script!, d.script!), []);
    assert.deepEqual(enters(d), { k: 'coin' });
    // The tag stays where it was, with the cue that times its line's first word.
    const tag = rename(stacked(`## S1 · One %%scene:one%%\n\n%%cue:k1%%${T} %%cue:coin%%The coin is 3, and it hits for 7.\n`), 'k1', 'coin');
    assert.deepEqual(texts(tag.d, 'one'), [`${T} %%cue:coin%%The coin is 3, and it hits for 7.`]);
  });

  test('a marker after a `%%` left over is a marker, and a merge that would pair that `%%` across it once it went is refused, saying the way that goes through', () => {
    // `%%see%%cue:k1%%later%%`: the marker whole (`pctPlan`), a `%%` left over either side of it. Taken out, the two would
    // pair and hide `seelater`.
    const md3 = '## S1 · One %%scene:one%%\n\nThe %%cue:coin%%%%cue:k1%%coin is 3.\n\nAnd %%see%%cue:k1%%later%% it hits.\n';
    const d0 = edit(docs(md3), (x) => x.lesson!.scenes.one.elements.push(textEl('k', 'k1')));
    assert.deepEqual(segments('And %%see%%cue:k1%%later%% it hits.').filter((s) => s.kind === 'cue').map((s) => s.kind === 'cue' && s.id), ['k1']);
    assert.equal(
      cueMerge(d0, 'one', 'k1', 'coin')?.why,
      'Taking @k1\'s marker out of the VO, as making it one with @coin does, would pair a `%%` left over with another and hide "%%see later%%". Take that `%%` out first, or rename @coin to @k1 instead.',
    );
    assert.equal(rename(d0, 'k1', 'coin').r, null);
    // The other way round only @coin's marker goes, and the second @k1 stays as it is.
    const { d, r } = rename(d0, 'coin', 'k1');
    assert.deepEqual(r, { lifted: false });
    assert.deepEqual(texts(d, 'one'), ['The %%cue:k1%%coin is 3.', 'And %%see%%cue:k1%%later%% it hits.']);
  });

  test('one word is one word however the markers sit: on a line of their own above it, or at the end of the paragraph before', () => {
    // As the locked editor stacks them on a protected line: each on a line of its own above it. Its line goes with it.
    const own = rename(stacked('## S1 · One %%scene:one%%\n\n%%cue:k1%%\n%%cue:coin%%The coin is 3, and it hits for 7.\n'), 'k1', 'coin');
    assert.deepEqual(texts(own.d, 'one'), ['%%cue:coin%%The coin is 3, and it hits for 7.']);
    assert.deepEqual(enters(own.d), { c: 'coin', k: 'coin' });
    const seam = rename(stacked('## S1 · One %%scene:one%%\n\nThe coin is 3. %%cue:k1%%\n\n%%cue:coin%%It hits for 7.\n'), 'k1', 'coin');
    assert.deepEqual(texts(seam.d, 'one'), ['The coin is 3. ', '%%cue:coin%%It hits for 7.']);
    assert.deepEqual(enters(seam.d), { c: 'coin', k: 'coin' });
  });

  test('sameWord: one word however the markers sit, a cue by its first marker, a comment holding the name no cue', () => {
    const sw = (body: string, a: string, b: string) => sameWord(scenesOf(parseScript(`## S1 · One %%scene:one%%\n\n${body}\n`))[0], a, b);
    assert.equal(sw('%%cue:a%%\n%%cue:b%%The coin.', 'a', 'b'), true);
    assert.equal(sw('The coin. %%cue:a%%\n\n> note\n\n%%cue:b%%It hits.', 'a', 'b'), true);
    assert.equal(sw('%%cue:a%% %% aside %% %%cue:b%%The coin.', 'a', 'b'), true);
    assert.equal(sw('The coin. %%cue:a%%\n\n%%cue:b%%', 'a', 'b'), true);
    assert.equal(sw('%%cue:a%%The %%cue:b%%coin.', 'a', 'b'), false);
    assert.equal(sw('%%cue:a%%The %%cue:a%%%%cue:b%%coin.', 'a', 'b'), false);
    assert.equal(sw('> %%cue:a%%\n\n%%cue:b%%The coin.', 'a', 'b'), false);
    assert.equal(sw('%%%cue:a%%%%cue:b%%The coin.', 'a', 'b'), false);
  });

  test('two on different words: refused, nothing changes', () => {
    const d = stacked();
    assert.equal(rename(d, 'k1', 'seven').r, null);
    assert.equal(rename(d, 'k1', 'seven').d, d);
  });
});

describe("arrow keys at a visual note's edges", () => {
  const v = 'Wide shot\nThen the plan';
  test('↑ on its first line and ← at its start go on to the block before; ↓ and → the same after', () => {
    assert.equal(noteEdge('ArrowUp', v, 4, 0), -1);
    assert.equal(noteEdge('ArrowUp', v, 0, 0), -1);
    assert.equal(noteEdge('ArrowLeft', v, 0, 0), -1);
    assert.equal(noteEdge('ArrowDown', v, 14, v.length), 1);
    assert.equal(noteEdge('ArrowDown', v, v.length, v.length), 1);
    assert.equal(noteEdge('ArrowRight', v, v.length, v.length), 1);
  });
  test('inside it, the caret moves in the note', () => {
    // From the second line up to the first, to its start on the way: still in the note.
    assert.equal(noteEdge('ArrowUp', v, 10, 0), 0);
    assert.equal(noteEdge('ArrowUp', v, 14, 4), 0);
    assert.equal(noteEdge('ArrowDown', v, 4, 14), 0);
    assert.equal(noteEdge('ArrowDown', v, 9, v.length), 0);
    assert.equal(noteEdge('ArrowLeft', v, 1, 0), 0);
    assert.equal(noteEdge('ArrowRight', v, v.length - 1, v.length), 0);
  });
});

describe('where typing ends its undo step', () => {
  test('the space after a sentence end, and a line break, end it', () => {
    assert.ok(endsRun('A.', 'A. '));
    assert.ok(endsRun('Wait?', 'Wait? '));
    assert.ok(endsRun('He said "go!"', 'He said "go!" '));
    assert.ok(endsRun('Alpha.beta', 'Alpha. beta'));
    assert.ok(endsRun('Wide shot', 'Wide shot\n'));
    assert.ok(endsRun('One two', 'One\ntwo'));
  });
  test('other keystrokes, a deletion and a second space do not', () => {
    assert.ok(!endsRun('A', 'A.'));
    assert.ok(!endsRun('A. ', 'A. B'));
    assert.ok(!endsRun('Alpha beta', 'Alpha beta '));
    assert.ok(!endsRun('A. B', 'A. '));
    assert.ok(!endsRun('A. ', 'A.  '));
    assert.ok(!endsRun('3.5', '3.75'));
  });
  test('the space after an abbreviation does not: e.g., i.e., vs.', () => {
    assert.ok(!endsRun('So e.g.', 'So e.g. '));
    assert.ok(!endsRun('(i.e.', '(i.e. '));
    assert.ok(!endsRun('Team vs.', 'Team vs. '));
    assert.ok(!endsRun('E.g.', 'E.g. '));
    // A word that only ends like one is a sentence's end.
    assert.ok(endsRun('Unveils.', 'Unveils. '));
    assert.ok(endsRun('It is ok.', 'It is ok. '));
  });
});

describe('a word heard stays heard: a marker-only edit or a join that would hide or show one is refused, saying why', () => {
  // A `%%` left over each side of @x: the marker keeps them apart (`pctPlan`). Out of the way, they would pair and hide "off the top, 100".
  const md = '## S1 · One %%scene:one%%\n\nA %%cue:coin%%coin is 3.\n\nFifty %\\% off %%cue:x%%the top, 100%\\% more.\n';
  const hid = 'would pair a `%%` left over with another and hide "%% off the top, 100%%". Take that `%%` out first.';
  const run = <T,>(d: Docs, fn: (x: Docs) => T) => {
    let r = null as T | null;
    const next = edit(d, (x) => void (r = fn(x)));
    return { d: next, r: r as T | null };
  };

  test('voKey reads a paragraph as its file pairs it, so a cue on a line of its own under a `%%` left over keeps its key', () => {
    const d = docs('## S1 · One %%scene:one%%\n\nFifty %\\% off.\nThen hit.\n');
    assert.deepEqual(texts(d, 'one'), ['Fifty %% off.\nThen hit.']);
    assert.equal(voKey('Fifty %% off.\nThen hit.'), 'Fifty %% off. Then hit.');
    const { d: after, r } = run(d, (x) => placeCue(x, 'one', 'c', 0, 'Fifty %% off.\n'.length, 'own-line'));
    assert.equal(r, null);
    assert.deepEqual(texts(after, 'one'), ['Fifty %% off.\n%%cue:c%%\nThen hit.']);
    assert.equal(voKey(texts(after, 'one')![0]), 'Fifty %% off. Then hit.');
    // A comment the file pairs still goes, and a marker after a `%%` left over goes whole.
    assert.equal(voKey('A %%note%% b %%cue:k%%c.'), 'A b c.');
    assert.equal(voKey('A %% b %%cue:k%%c.'), 'A %% b c.');
  });

  test('taking a cue out of the VO', () => {
    const d = docs(md);
    const { d: after, r } = run(d, (x) => unplaceCue(x, 'one', 'x'));
    assert.equal(r, `Taking @x out of the VO ${hid}`);
    assert.deepEqual(texts(after, 'one'), texts(d, 'one'));
    // With nothing left over to pair, it goes.
    const ok = run(docs('## S1 · One %%scene:one%%\n\nFifty %%note%% off %%cue:x%%the top.\n'), (x) => unplaceCue(x, 'one', 'x'));
    assert.equal(ok.r, null);
    assert.deepEqual(texts(ok.d, 'one'), ['Fifty %%note%% off the top.']);
  });

  test('moving a cue: refused where the place it leaves would pair them, not where each stays apart', () => {
    const d = docs(md);
    const t = texts(d, 'one')![1];
    const away = run(d, (x) => placeCue(x, 'one', 'x', 1, t.indexOf('more')));
    assert.equal(away.r, `Moving @x there ${hid}`);
    assert.deepEqual(texts(away.d, 'one'), texts(d, 'one'));
    const near = run(d, (x) => placeCue(x, 'one', 'x', 1, t.indexOf('top')));
    assert.equal(near.r, null);
    assert.deepEqual(texts(near.d, 'one')?.[1], 'Fifty %% off the %%cue:x%%top, 100%% more.');
    // From another paragraph too.
    const across = run(d, (x) => placeCue(x, 'one', 'x', 0, 'A %%cue:coin%%'.length));
    assert.equal(across.r, `Moving @x there ${hid}`);
  });

  test('a cue put between a comment and a marker goes there; inside a `%%` left over, before it', () => {
    const d = docs('## S1 · One %%scene:one%%\n\n%%aside%%%%cue:plan%%Words, 100%\\% sure.\n');
    const t = texts(d, 'one')![0];
    const between = run(d, (x) => placeCue(x, 'one', 'y', 0, '%%aside%%'.length));
    assert.equal(between.r, null);
    assert.deepEqual(texts(between.d, 'one'), ['%%aside%%%%cue:y%%%%cue:plan%%Words, 100%% sure.']);
    const inside = run(d, (x) => placeCue(x, 'one', 'y', 0, t.indexOf('%% sure') + 1));
    assert.equal(inside.r, null);
    assert.deepEqual(texts(inside.d, 'one'), ['%%aside%%%%cue:plan%%Words, 100%%cue:y%%%% sure.']);
  });

  test('a cue put after a word ending in `%` goes before the next word, where it lands anyway', () => {
    const d = docs('## S1 · One %%scene:one%%\n\nIt is 50% sure %%cue:k%%now, 100%\n');
    const t = texts(d, 'one')![0];
    const after = run(d, (x) => placeCue(x, 'one', 'y', 0, 'It is 50%'.length));
    assert.equal(after.r, null);
    assert.deepEqual(texts(after.d, 'one'), ['It is 50% %%cue:y%%sure %%cue:k%%now, 100%']);
    // Right after a marker it stays, stacked; with no word after it in the paragraph, a `%%` it would make is refused.
    assert.deepEqual(texts(run(d, (x) => placeCue(x, 'one', 'y', 0, t.indexOf('now'))).d, 'one'), ['It is 50% sure %%cue:k%%%%cue:y%%now, 100%']);
    assert.match(run(d, (x) => placeCue(x, 'one', 'y', 0, t.length)).r ?? '', /^Putting @y right after "100%" would /);
  });

  test("last on its line, the cue goes before the next line's first word; last in the paragraph or inside the word, it's refused, saying why", () => {
    const one = (vo: string, at: number, more = '') => run(docs(`## S1 · One %%scene:one%%\n\n${vo}\n${more}`), (x) => placeCue(x, 'one', 'x', 0, at));
    const line = one('Cut 50%\noff now.', 7);
    assert.equal(line.r, null);
    assert.deepEqual(texts(line.d, 'one'), ['Cut 50%\n%%cue:x%%off now.']);
    const below = one('Cut 50%\n%%cue:a%%\noff now.', 7);
    assert.deepEqual(texts(below.d, 'one'), ['Cut 50%\n%%cue:x%%%%cue:a%%\noff now.']);
    assert.deepEqual(lands(below.d, 'one'), { x: 'off', a: 'off' });
    const glued = 'would make its marker read as a `%%` with that `%`';
    assert.equal(one('Cut 50%', 7).r, `Putting @x right after "50%" ${glued}, and the paragraph ends there. Type a space after "50%" first.`);
    const next = `Putting @x right after "50%" ${glued}, and the paragraph ends there. Put it on the next paragraph's first word instead: it lands there anyway.`;
    assert.equal(one('Cut 50%', 7, '\nNext words.\n').r, next);
    assert.equal(one('Cut 50%off.', 7).r, `Putting @x inside "50%off.", right after its \`%\`, ${glued}. Put it before the word or after it.`);
  });

  test('renaming a cue onto a line of its own above a protected line; in place it goes', () => {
    const d = docs(md);
    assert.equal(renameWhy(d, 'one', 'x', 'y', () => true), `Renaming @x puts @y on a line of its own above its protected line, which ${hid}`);
    const lifted = run(d, (x) => renameCueInScene(x, 'one', 'x', 'y', () => true));
    assert.equal(lifted.r, null);
    assert.deepEqual(texts(lifted.d, 'one'), texts(d, 'one'));
    assert.equal(renameWhy(d, 'one', 'x', 'y'), null);
    const inPlace = run(d, (x) => renameCueInScene(x, 'one', 'x', 'y'));
    assert.deepEqual(inPlace.r, { lifted: false });
    assert.deepEqual(texts(inPlace.d, 'one')?.[1], 'Fifty %% off %%cue:y%%the top, 100%% more.');
  });

  test('a lifted marker goes above the line a comment opens on, not into the comment', () => {
    const d = docs('## S1 · One %%scene:one%%\n\nIntro %%a note\nrunning on%% Target %%cue:x%%words.\n');
    const { d: after, r } = run(d, (x) => renameCueInScene(x, 'one', 'x', 'y', () => true));
    assert.deepEqual(r, { lifted: true });
    assert.deepEqual(texts(after, 'one'), ['%%cue:y%%\nIntro %%a note\nrunning on%% Target words.']);
  });

  test('renaming a second marker of a name onto a line of its own', () => {
    const d = docs('## S1 · One %%scene:one%%\n\nA %%cue:x%%coin is 3.\n\nFifty %\\% off %%cue:x%%the top, 100%\\% more.\n');
    const at = 'Fifty %% off '.length;
    assert.equal(markerRenameWhy(d, 'one', 1, at, 'x-2', () => true), `Renaming this marker puts @x-2 on a line of its own above its protected line, which ${hid}`);
    const lifted = run(d, (x) => renameMarkerAt(x, 'one', 1, at, 'x-2', () => true));
    assert.equal(lifted.r, null);
    assert.deepEqual(texts(lifted.d, 'one'), texts(d, 'one'));
    const inPlace = run(d, (x) => renameMarkerAt(x, 'one', 1, at, 'x-2'));
    assert.deepEqual(inPlace.r, { lifted: false });
    assert.deepEqual(texts(inPlace.d, 'one')?.[1], 'Fifty %% off %%cue:x-2%%the top, 100%% more.');
  });

  test('a paragraph moved into a scene with its cue name: a rename lifted above its protected line is refused, one in place is not', () => {
    const d = docs('## S1 · One %%scene:one%%\n\n%%cue:x%%Intro.\n\n## S2 · Two %%scene:two%%\n\nFifty %\\% off %%cue:x%%the top, 100%\\% more.\n\nLast.\n');
    const own = (b: ScriptBlock) => b.text.startsWith('Fifty');
    const lifted = edit(d, (x) => void moveBlockAcross(x, 'two', 0, -1, own));
    assert.equal(movedWhy(d.script!, lifted.script!, 'Moving this paragraph'), `Moving this paragraph ${hid}`);
    const inPlace = edit(d, (x) => void moveBlockAcross(x, 'two', 0, -1));
    assert.deepEqual(texts(inPlace, 'one'), ['%%cue:x%%Intro.', 'Fifty %% off %%cue:x-2%%the top, 100%% more.']);
    assert.equal(movedWhy(d.script!, inPlace.script!, 'Moving this paragraph'), null);
  });

  test('joining two paragraphs with a `%%` left over in each', () => {
    assert.equal(joinWhy('Fifty %% off.', 'Then 100%% more.'), 'Joining these paragraphs would pair a `%%` left over with another and hide "%% off. Then 100%%". Take that `%%` out first.');
    assert.equal(joinWhy('Fifty %% off.', 'Then more.'), null);
    assert.equal(joinWhy('A %%note%% b.', 'C %%cue:k%%d.'), null);
  });

  test('ownLineAbove: an own-line cue goes above an earlier line when a comment runs on into its own', () => {
    const t = 'Intro %%a note\nrunning on%% Target words.';
    assert.ok(ownLineAbove(t, t.indexOf('Target')));
    assert.ok(!ownLineAbove(t, t.indexOf('Intro')));
    assert.ok(!ownLineAbove('Intro.\nTarget words.', 'Intro.\n'.length));
  });
});
