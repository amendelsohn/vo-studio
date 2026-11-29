// Script mode's scene list marks a scene whose take reads other words than its VO now, by Voiceover's own test
// (staleTake), with a badge rather than a flash. ScriptMode runs with stand-in hooks against the real store.
// Run: node scripts/test.mjs editor/src/script-stale
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { parseScript, sceneVO, scenesOf } from '../shared/script-md';
import { newLesson, readKey, staleTake, syncLesson } from '../shared/sync';
import { ScriptMode } from './modes/ScriptMode';
import { useStore } from './store';
import { elementsIn, runComponent } from './test-hooks';

const md = (two: string) =>
  `# L\n\n## S1 · Opening %%scene:one%%\n\nEvery note you hold %%cue:hold%%is about three.\n\n## S2 · Framing %%scene:two%%\n\n${two}\n\n## S3 · Recap %%scene:recap%%\n\nNow you know.\n`;
const SCRIPT = parseScript(md("Let's start with %%cue:frame%%framing."));
const lesson = newLesson({ id: 'L', title: 'L', script: 'x.md' });
syncLesson(lesson, SCRIPT, () => undefined);
// S1 and S2 have takes of the VO as it reads now; S3 has none.
for (const sec of scenesOf(SCRIPT).slice(0, 2)) lesson.scenes[sec.id].audio = { src: `vo/${sec.id}.wav`, duration: 3, read: readKey(sceneVO(sec)) };
const flashes: string[] = [];
useStore.setState({
  doc: { lesson, script: SCRIPT, library: { components: {}, layouts: {}, templates: {} } },
  lessonId: 'L',
  sceneId: 'two',
  mode: 'script',
  past: [],
  future: [],
  approvals: {},
  flash: (m: string) => void flashes.push(m),
} as never);

/** Each scene in the list, with its badge's words and title if it has one. */
const badges = () =>
  elementsIn(runComponent(ScriptMode, {}).out)
    .filter((e) => typeof e.props.className === 'string' && /\bitem\b/.test(e.props.className) && e.props.draggable)
    .map((item) => {
      const b = elementsIn(item.props.children as React.ReactNode).find((e) => e.props.className === 'chip warn stale');
      return b ? `${b.props.children} · ${b.props.title}` : '';
    });

test('a scene whose take still reads its VO has no badge', () => {
  assert.deepEqual(badges(), ['', '', '']);
});

test("a reworded line marks that scene, with Voiceover's words for why, and flashes nothing", () => {
  const reworded = parseScript(md("Let's start with %%cue:frame%%framing, the most basic mode."));
  useStore.setState({ doc: { ...useStore.getState().doc, script: reworded } } as never);
  const two = scenesOf(reworded)[1];
  const why = staleTake(lesson.scenes.two.audio!.read, sceneVO(two));
  assert.ok(why);
  assert.deepEqual(badges(), ['', `⚠ re-record · ${why[0].toUpperCase()}${why.slice(1)}.`, '']);
  assert.deepEqual(flashes, []);
  // Put back as it read, the badge goes.
  useStore.setState({ doc: { ...useStore.getState().doc, script: SCRIPT } } as never);
  assert.deepEqual(badges(), ['', '', '']);
});

test('a cue moved or a NEW VO tag is not a change of words', () => {
  const moved = parseScript(md("Let's %%cue:frame%%start with framing. [NEW VO: not approved]"));
  useStore.setState({ doc: { ...useStore.getState().doc, script: moved } } as never);
  assert.deepEqual(badges(), ['', '', '']);
  useStore.setState({ doc: { ...useStore.getState().doc, script: SCRIPT } } as never);
});
