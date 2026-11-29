// What the flash says when an undo or redo changes something off screen (offScreenNote): a VO edit in another scene
// names that scene, after a save too, which puts a fresh parse of the file in, every scene a new object.
// Run: node scripts/test.mjs editor/src/undo-note
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { produce } from 'immer';
import type { LessonDoc } from '../../src/doc/types';
import { mergeParsed, parseScript, serializeScript, type ScriptDoc } from '../shared/script-md';
import { newLesson, syncLesson } from '../shared/sync';
import type { Docs } from './store';
import { offScreenNote } from './undo-note';
import { renameCueInScene } from './vo-ops';

const md = ['# T', '', '## S1 · One %%scene:s1%%', '', 'One words.', '', '## S2 · Two %%scene:s2%%', '', 'Two %%cue:two%%words here.', '', '## S3 · Three %%scene:s3%%', '', 'Three words.', '', '## S4 · Four %%scene:s4%%', '', 'Four words.', ''].join('\n');
const open = (): Docs => {
  const script = parseScript(md);
  const lesson = newLesson({ id: 'L', title: 'L', script: 'x.md' });
  syncLesson(lesson, script, () => undefined);
  return { lesson, script, library: { components: {}, layouts: {}, templates: {} } } as Docs;
};
/** An edit as the store makes one: the recipe, then the staging synced to the script. */
const edit = (d: Docs, fn: (x: Docs) => void): Docs =>
  produce(d, (x) => {
    fn(x as Docs);
    syncLesson(x.lesson as LessonDoc, x.script as ScriptDoc, () => undefined);
  });
const scene = (d: Docs, id: string) => d.script!.sections.find((x) => x.kind === 'scene' && x.id === id) as Extract<ScriptDoc['sections'][number], { kind: 'scene' }>;
/** Saved: the file read back in, as the store takes it after a save (mergeParsed), every scene a new object. */
const saved = (d: Docs): Docs => ({ ...d, script: mergeParsed(d.script!, parseScript(serializeScript(d.script!))) });

test("a VO edit in another scene, undone or redone after a save, names that scene; nothing when it's the one on screen", () => {
  const was = open();
  const made = saved(edit(was, (x) => void (scene(x, 's2').blocks[0].text = 'Two %%cue:two%%new words here.')));
  // The save made every scene anew: S4's reads the same, but isn't the same object.
  assert.notEqual(scene(made, 's4'), scene(was, 's4'));
  // Undone from S4 (made back to was) and redone (was to made).
  assert.equal(offScreenNote(was, made, { scene: 's4' }), 'a change to the script in S2 · Two');
  assert.equal(offScreenNote(made, was, { scene: 's4' }), 'a change to the script in S2 · Two');
  // On S2, it is in view.
  assert.equal(offScreenNote(was, made, { scene: 's2' }), null);
  // Nothing changed but the save: nothing to say.
  assert.equal(offScreenNote(saved(was), was, { scene: 's4' }), null);
});

test('a paragraph moved from one scene to another off screen names both; a note edited off screen, its scene', () => {
  const was = saved(open());
  const moved = edit(was, (x) => {
    const [b] = scene(x, 's2').blocks.splice(0, 1);
    scene(x, 's3').blocks.unshift(b);
  });
  assert.equal(offScreenNote(moved, was, { scene: 's4' }), 'an edit in S2 · Two and S3 · Three');
  const noted = saved(edit(was, (x) => void scene(x, 's1').blocks.unshift({ kind: 'note', text: 'A title.' })));
  assert.equal(offScreenNote(was, noted, { scene: 's4' }), 'a change to the script in S1 · One');
});

test('a cue renamed off screen, undone or redone, says it was the rename, not a change to what waits on the cue', () => {
  // Renamed in Stage and undone from Video, the flash names the rename, not "a change to Stamp in S2 · Two".
  const stamp = { id: 'st', type: 'pill', x: 960, y: 930, w: 400, h: 120, rotation: 0, scale: 1, opacity: 1, text: 'STAMP', enter: { cue: 'two', preset: 'pop' } };
  const was = edit(open(), (x) => void x.lesson!.scenes.s2.elements.push(stamp as never));
  const renamed = edit(was, (x) => void renameCueInScene(x, 's2', 'two', 'pair'));
  assert.equal(renamed.lesson!.scenes.s2.elements[0].enter?.cue, 'pair');
  assert.equal(offScreenNote(renamed, was, { scene: 's4' }), 'renaming @two to @pair in S2 · Two');
  assert.equal(offScreenNote(renamed, was, { scene: null }), 'renaming @two to @pair in S2 · Two');
  assert.equal(offScreenNote(renamed, was, { scene: 's2' }), null);
  // Nothing waiting on it: its marker says.
  const plain = open();
  const bare = edit(plain, (x) => void renameCueInScene(x, 's2', 'two', 'pair'));
  assert.equal(offScreenNote(bare, plain, { scene: 's4' }), 'renaming @two to @pair in S2 · Two');
  // Merged into a cue on its word: what waited on it waits on that one.
  const two = edit(was, (x) => void (scene(x, 's2').blocks[0].text = 'Two %%cue:two%%%%cue:here%%words here.'));
  const merged = edit(two, (x) => void renameCueInScene(x, 's2', 'two', 'here'));
  assert.equal(merged.lesson!.scenes.s2.elements[0].enter?.cue, 'here');
  assert.equal(offScreenNote(merged, two, { scene: 's4' }), 'renaming @two to @here in S2 · Two');
  // A cue taken out of the VO, and a paragraph's words and cue both changed, are no rename.
  const out = edit(plain, (x) => void (scene(x, 's2').blocks[0].text = 'Two words here.'));
  assert.equal(offScreenNote(out, plain, { scene: 's4' }), 'a change to the script in S2 · Two');
  const typed = edit(plain, (x) => void (scene(x, 's2').blocks[0].text = 'Two other %%cue:pair%%words here.'));
  assert.equal(offScreenNote(typed, plain, { scene: 's4' }), 'a change to the script in S2 · Two');
});
