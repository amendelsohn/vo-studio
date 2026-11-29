// Stage's VO strip: a word click jumps the playhead and parks nowhere, so no chip claims a park the playhead isn't at;
// a visual note is drawn whole, its bold and code without the marks; the words are the word clock's, a `%%` a
// paragraph leaves over a word in both. The strip and its paragraphs run with stand-in
// hooks against the real store. Run: node scripts/test.mjs editor/src/vo-strip
import './test-browser';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { parseScript, sceneVO, scenesOf } from '../shared/script-md';
import { voTokens } from '../../src/doc/vo';
import { newLesson, syncLesson } from '../shared/sync';
import { CueStrip, cueWords, echoes, noteNodes } from './panels/CueStrip';
import { segments } from './vo-ops';
import { canvasTarget, useStore } from './store';
import { elementsIn, runComponent } from './test-hooks';

const SCRIPT = parseScript(
  [
    '# L',
    '',
    '## S1 · Opening %%scene:one%%',
    '',
    '> **Title face.** The panel turns sideways.',
    '> Stamp `COUNT = 3` into the banner.',
    '',
    'Let us start with %%cue:open%%opening, the most basic mode, and %%cue:stamp%%the only input is the title itself.',
    '',
  ].join('\n'),
);
const lesson = newLesson({ id: 'L', title: 'L', script: 'x.md' });
syncLesson(lesson, SCRIPT, () => undefined);
useStore.setState({
  doc: { lesson, script: SCRIPT, library: { components: {}, layouts: {}, templates: {} } },
  lessonId: 'L',
  sceneId: 'one',
  mode: 'stage',
  frame: 0,
  parked: null,
  baseEdit: false,
  selection: [],
  past: [],
  future: [],
} as never);

type El = React.ReactElement<Record<string, unknown>>;
/** A memo component's own function, run as React would run it. */
const run = (el: El) => elementsIn(runComponent((el.type as unknown as { type: React.FC<object> }).type, el.props).out);
/** What the strip draws now: its VoWords, and what each of its paragraphs draws. */
const strip = () => {
  const words = elementsIn(runComponent(CueStrip, { t: canvasTarget(useStore.getState())! }).out).find((e) => 'blocks' in e.props && 'cue' in e.props);
  assert.ok(words);
  const inside = run(words);
  return { words, inside, paras: inside.filter((e) => 'segs' in e.props).flatMap(run) };
};
const lit = () =>
  strip()
    .paras.filter((e) => typeof e.props.id === 'string' && 'active' in e.props)
    .filter((e) => e.props.active)
    .map((e) => e.props.id);
const text = (n: unknown): string =>
  Array.isArray(n) ? n.map(text).join('') : typeof n === 'string' ? n : React.isValidElement(n) ? text((n.props as { children?: unknown }).children) : '';

test('a word click jumps the playhead to the word and lights no chip; parking on the cue lights it', () => {
  const timing = useStore.getState().doc.lesson!.scenes.one.timing;
  const word = strip().paras.find((e) => e.props.children === 'input');
  assert.ok(word, 'the word "input" is drawn');
  (word.props.onClick as (e: { altKey: boolean }) => void)({ altKey: false });
  const s = useStore.getState();
  assert.equal(s.frame, timing.wordFrames![Number(word.props['data-wi'])]);
  assert.ok(s.frame > timing.frames.stamp, 'the word is past @stamp');
  assert.equal(s.parked, null);
  assert.deepEqual(lit(), []);
  s.park('stamp');
  assert.deepEqual(lit(), ['stamp']);
  // Base mode parks nowhere either.
  useStore.setState({ baseEdit: true });
  assert.deepEqual(lit(), []);
  useStore.setState({ baseEdit: false, parked: null, frame: 0 });
});

test('a visual note is drawn whole, its bold and code without the marks', () => {
  const note = strip().inside.find((e) => e.props.className === 'hint vonote');
  assert.ok(note);
  assert.equal(text(note.props.children), '▸ Title face. The panel turns sideways.\nStamp COUNT = 3 into the banner.');
  const kids = elementsIn(note.props.children as React.ReactNode);
  assert.deepEqual(kids.filter((e) => e.type === 'strong').map((e) => text(e.props.children)), ['Title face.']);
  assert.deepEqual(kids.filter((e) => e.type === 'code').map((e) => text(e.props.children)), ['COUNT = 3']);
  assert.equal((note.props.style as React.CSSProperties).whiteSpace, 'pre-wrap');
});

test("a note's comments are hidden, as the storyboard hides them, and a note that is only a comment draws nothing", () => {
  assert.equal(text(noteNodes('**Open.** Title %%todo: bigger%% slide.')), 'Open. Title slide.');
  const was = useStore.getState().doc;
  const script = parseScript(['# L', '', '## S1 · Opening %%scene:one%%', '', '> %%only an aside%%', '', '> Kept %%x%%note.', '', 'Some %%cue:open%%words.', ''].join('\n'));
  const l = newLesson({ id: 'L', title: 'L', script: 'x.md' });
  syncLesson(l, script, () => undefined);
  useStore.setState({ doc: { ...was, lesson: l, script } } as never);
  try {
    const notes = strip().inside.filter((e) => e.props.className === 'hint vonote');
    assert.deepEqual(notes.map((e) => text(e.props.children)), ['▸ Kept note.']);
  } finally {
    useStore.setState({ doc: was } as never);
  }
});

test("a note's italics read upright inside the italic note, and three marks show none", () => {
  assert.equal(text(noteNodes('Then ***both*** here')), 'Then both here');
  const kids = elementsIn(noteNodes('Then *this* and ***both***'));
  assert.deepEqual(kids.filter((e) => e.type === 'em').map((e) => text(e.props.children)), ['this', 'both']);
  assert.deepEqual(kids.filter((e) => e.type === 'strong').map((e) => text(e.props.children)), ['both']);
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'styles.css'), 'utf8');
  assert.match(css, /^\.cuestrip \.vonote em \{[^}]*font-style: normal;/m);
});

test("a `%%` one paragraph leaves over is a word, as the word clock hears it, and the next paragraph's cue a chip on its word", () => {
  const was = useStore.getState().doc;
  // The file writes a stray `%%` escaped, and the clock reads the scene's VO as the file has it: the stray is a word
  // (`%\%`), and it pairs with nothing in the next paragraph.
  const script = parseScript(['# L', '', '## S1 · Opening %%scene:one%%', '', 'Fifty %\\% off the top.', '', 'Then %%cue:hit%%we count to seven.', ''].join('\n'));
  const l = newLesson({ id: 'L', title: 'L', script: 'x.md' });
  syncLesson(l, script, () => undefined);
  useStore.setState({ doc: { ...was, lesson: l, script }, parked: null, frame: 0 } as never);
  try {
    const heard = voTokens(sceneVO(scenesOf(script)[0]));
    assert.deepEqual(heard.toks, ['Fifty', '%\\%', 'off', 'the', 'top.', 'Then', 'we', 'count', 'to', 'seven.']);
    assert.deepEqual(heard.cues, [{ id: 'hit', tok: 6 }]);
    // The strip shows the stray as typed, one word for the clock's one.
    const words = strip().paras.filter((e) => e.props['data-wi'] !== undefined);
    assert.deepEqual(
      words.map((e) => [e.props['data-wi'], e.props.children]),
      heard.toks.map((w, i) => [i, w === '%\\%' ? '%%' : w]),
    );
    assert.equal(strip().paras.filter((e) => e.props.id === 'hit').length, 1, 'a chip for the cue the clock times');
    // A click on a word of the second paragraph jumps to its frame.
    const timing = useStore.getState().doc.lesson!.scenes.one.timing;
    assert.notEqual(timing.frames.hit, undefined);
    const seven = words.find((e) => e.props.children === 'seven.')!;
    (seven.props.onClick as (e: { altKey: boolean }) => void)({ altKey: false });
    assert.equal(useStore.getState().frame, timing.wordFrames![heard.toks.indexOf('seven.')]);
    assert.ok(useStore.getState().frame > 0);
    // NowWord counts the same: @hit is on word 6, as the clock has it.
    assert.deepEqual([...cueWords(scenesOf(script)[0].blocks)], [['hit', 6]]);
  } finally {
    useStore.setState({ doc: was, frame: 0 } as never);
  }
});

test('a cue named for the word it lands on is an @ chip, the word underlined, the two kept on one line; one named otherwise keeps its name', () => {
  const was = useStore.getState().doc;
  const script = parseScript(['# L', '', '## S1 · Opening %%scene:one%%', '', 'Let us start with %%cue:open%%opening, and %%cue:stamp%%the only %%cue:input%%input.', ''].join('\n'));
  const l = newLesson({ id: 'L', title: 'L', script: 'x.md' });
  syncLesson(l, script, () => undefined);
  useStore.setState({ doc: { ...was, lesson: l, script } } as never);
  try {
    const { paras } = strip();
    const chips = paras.filter((e) => typeof e.props.id === 'string' && 'compact' in e.props);
    assert.deepEqual(chips.map((c) => [c.props.id, !!c.props.echo]), [['open', false], ['stamp', false], ['input', true]]);
    const pair = paras.find((e) => e.props.className === 'echo-pair');
    assert.ok(pair, 'the echo chip and its word share a nowrap span');
    const inPair = elementsIn(pair.props.children as React.ReactNode);
    assert.ok(inPair.some((e) => e.props.id === 'input'));
    assert.ok(inPair.some((e) => e.props.className === 'w cued' && e.props.children === 'input.'));
    // Only that word is underlined.
    assert.equal(paras.filter((e) => typeof e.props.className === 'string' && (e.props.className as string).includes('cued')).length, 1);
  } finally {
    useStore.setState({ doc: was } as never);
  }
});

test('echoes: the next word, its case and punctuation aside, with no other cue between', () => {
  const ids = (text: string) => {
    const segs = segments(text);
    return [...echoes(segs)].map(([c, w]) => [(segs[c] as { id: string }).id, (segs[w] as { text: string }).text]);
  };
  assert.deepEqual(ids('We %%cue:costs%%Costs. and %%cue:no-resources%%no resources'), [['costs', 'Costs.']]);
  assert.deepEqual(ids('%%cue:start%%%%cue:starting%%Starting with'), [['starting', 'Starting']]);
  assert.deepEqual(ids('%%cue:paid%% paid'), [['paid', 'paid']]);
});
