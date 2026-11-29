// Voice work runs per scene: a take saving or aligning holds its own scene's take buttons, and never recording. And a
// scene whose take read other words than it has now says so. Run: node scripts/test.mjs editor/src/voice-jobs
import './test-browser';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseScript, sceneVO, scenesOf } from '../shared/script-md';
import { newLesson, readKey, syncLesson } from '../shared/sync';
import { VoiceMode } from './modes/VoiceMode';
import { useStore } from './store';
import { beginVoiceJob, voiceJobs } from './voice-jobs';

const script = parseScript('# T\n\n## S1 · One %%scene:one%%\n\nThe first scene, read.\n\n## S2 · Two %%scene:two%%\n\nThe second scene, next.\n');
const lesson = newLesson({ id: 'L', title: 'L', script: 'x.md' });
syncLesson(lesson, script, () => undefined);
lesson.scenes.one.audio = { src: 'vo/L/one.m4a', duration: 3, take: '2026-10-10T10-52-42-718Z' };
syncLesson(lesson, script, () => undefined);

/** Voiceover on a scene, as a server render draws it. */
const voice = (sceneId: string) => {
  // A server render reads the store's first state (zustand's getInitialState), so the video goes in there.
  Object.assign(useStore.getInitialState(), { doc: { ...useStore.getState().doc, lesson, script }, lessonId: 'L', sceneId, mode: 'voice', alignerReady: true });
  return renderToStaticMarkup(<VoiceMode />);
};
const button = (html: string, label: string) => new RegExp(`<button[^>]*>(<[^>]+>)*[^<]*${label}`).exec(html)?.[0] ?? assert.fail(`no ${label} button`);
const item = (html: string, heading: string) => new RegExp(`<span>${heading}</span><span class="meta">([^<]*)</span>`).exec(html)?.[1];

describe('voice work, by scene', () => {
  test("one scene's work is its own: ending it leaves the scene's other work, and ending twice is once", () => {
    const align = beginVoiceJob('L', 'one', 'Aligning…');
    const save = beginVoiceJob('L', 'one', 'Saving the take…');
    assert.deepEqual(voiceJobs('L', 'one'), ['Saving the take…', 'Aligning…']);
    assert.deepEqual(voiceJobs('L', 'two'), []);
    assert.deepEqual(voiceJobs('M', 'one'), []);
    save();
    save();
    assert.deepEqual(voiceJobs('L', 'one'), ['Aligning…']);
    align();
    assert.deepEqual(voiceJobs('L', 'one'), []);
  });

  test('the next scene records at once while the last one aligns, and the list says which scene is aligning', () => {
    const end = beginVoiceJob('L', 'one', 'Aligning…');
    try {
      const html = voice('two');
      assert.doesNotMatch(button(html, 'Record take'), /disabled/);
      assert.equal(item(html, 'S1 · One'), 'Aligning…');
      assert.doesNotMatch(html, /class="save saving"/);
    } finally {
      end();
    }
  });

  test("the aligning scene records too; only its take buttons wait, and its toolbar says why", () => {
    const end = beginVoiceJob('L', 'one', 'Aligning…');
    try {
      const html = voice('one');
      assert.doesNotMatch(button(html, 'Record take'), /disabled/);
      assert.match(button(html, 'Align'), /disabled/);
      assert.match(html, /<span class="save saving">Aligning…<\/span>/);
    } finally {
      end();
    }
    assert.doesNotMatch(button(voice('one'), 'Align'), /disabled/);
  });
});

describe('a take of other words than its scene has now', () => {
  test('the scene list says the script changed, and why; a take from before that was kept says nothing', () => {
    const md = (one: string, two: string) => parseScript(`# T\n\n## S1 · One %%scene:one%%\n\n${one}\n\n## S2 · Two %%scene:two%%\n\n${two}\n`);
    const MOVES = 'And a paragraph that moves.';
    const was = md('The first scene, read.', `The second scene, next.\n\n${MOVES}`);
    const l = newLesson({ id: 'L', title: 'L', script: 'x.md' });
    syncLesson(l, was, () => undefined);
    l.scenes.one.audio = { src: 'vo/L/one.m4a', duration: 3, take: '2026-10-10T10-52-42-718Z' };
    l.scenes.two.audio = { src: 'vo/L/two.m4a', duration: 9, take: '2026-10-10T10-53-00-000Z', read: readKey(sceneVO(scenesOf(was)[1])) };
    // The paragraph moves up into S1 after both takes.
    const now = md(`The first scene, read.\n\n${MOVES}`, 'The second scene, next.');
    syncLesson(l, now, () => undefined);
    Object.assign(useStore.getInitialState(), { doc: { ...useStore.getState().doc, lesson: l, script: now }, lessonId: 'L', sceneId: 'two', mode: 'voice', alignerReady: true });
    const html = renderToStaticMarkup(<VoiceMode />);
    const meta = (heading: string) => new RegExp(`<span>${heading}</span><span class="meta"( title="([^"]*)")?>([^<]*)</span>`).exec(html)?.slice(2);
    const [why, said] = meta('S2 · Two') ?? [];
    assert.equal(said, '⚠ script changed');
    assert.match(why ?? '', /^The script changed since this take was recorded \(it read 9 words, the scene has 4 now\)/);
    assert.deepEqual(meta('S1 · One'), [undefined, '● recorded']);
    // The Timing panel says it too.
    assert.match(html, /class="chip bad"[^>]*>the script changed since this take was recorded/);
  });
});
