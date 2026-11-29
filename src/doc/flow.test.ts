// The stitched video's running order: a coded insert before a scene left out of the video still plays.
// Run: node scripts/test.mjs src/doc/flow
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { installProject } from '../plugin/registry';
import { clipDuration, clipId, clipRef, flowOf, videoDuration } from './flow';
import type { LessonDoc, SceneDoc } from './types';

// Two coded clips, as a plugin registers them: an end slate and a cold open.
installProject({
  plugins: [
    {
      name: 'test',
      clips: [
        { id: 'test.end', label: 'End slate', component: () => null, durationInFrames: 90 },
        { id: 'test.cold', label: 'Cold open', component: () => null, durationInFrames: 45 },
      ],
    },
  ],
});
const OUTRO_REF = clipRef('test.end');
const COLD = clipRef('test.cold');

const scene = (title: string) => ({ title, elements: [], camera: [], cues: {}, timing: { source: 'clock', frames: {}, end: 60, words: 1 } }) as unknown as SceneDoc;
const lesson = (): LessonDoc =>
  ({
    id: 'X',
    order: ['one', 'two', 'three'],
    scenes: { one: scene('S1 · One'), two: scene('S2 · Two'), three: scene('S3 · Three') },
    video: { defaultTransition: { kind: 'cut', dur: 0 }, transitions: {}, exclude: [], inserts: [], outro: 'test.end', endsFade: 0 },
  }) as unknown as LessonDoc;
const refs = (l: LessonDoc) => flowOf(l).map((c) => c.insert ?? c.ref);

describe('flowOf', () => {
  test('an insert plays before the scene it names', () => {
    const l = lesson();
    l.video.inserts = [{ id: 'cold', ref: COLD, before: 'two' }];
    assert.deepEqual(refs(l), ['one', 'cold', 'two', 'three', OUTRO_REF]);
  });

  test('one before a scene left out plays before the next scene in the video, in the order they were', () => {
    const l = lesson();
    l.video.inserts = [
      { id: 'a', ref: COLD, before: 'one' },
      { id: 'b', ref: COLD, before: 'two' },
    ];
    l.video.exclude = ['one', 'two'];
    assert.deepEqual(refs(l), ['a', 'b', 'three', OUTRO_REF]);
    l.video.exclude = ['two'];
    assert.deepEqual(refs(l), ['a', 'one', 'b', 'three', OUTRO_REF]);
  });

  test('one before the last scenes, all left out, plays at the end, before those placed there', () => {
    const l = lesson();
    l.video.inserts = [
      { id: 'end', ref: COLD, before: 'end' },
      { id: 'b', ref: COLD, before: 'two' },
    ];
    l.video.exclude = ['two', 'three'];
    assert.deepEqual(refs(l), ['one', 'b', 'end', OUTRO_REF]);
  });

  test("one before a scene the script no longer has is not in the video (Video mode lists it to remove)", () => {
    const l = lesson();
    l.video.inserts = [{ id: 'gone', ref: COLD, before: 'four' }];
    assert.deepEqual(refs(l), ['one', 'two', 'three', OUTRO_REF]);
  });

  test('a video that names no outro ends on its last scene', () => {
    const l = lesson();
    l.video.outro = null;
    assert.deepEqual(refs(l), ['one', 'two', 'three']);
  });
});

describe('a coded clip', () => {
  test('its ref in the flow is its id behind `comp:`; a scene has no clip id', () => {
    assert.equal(clipRef('test.end'), 'comp:test.end');
    assert.equal(clipId('comp:test.end'), 'test.end');
    assert.equal(clipId('one'), null);
  });
  test('is as long as it was registered, and the video with it', () => {
    const l = lesson();
    l.video.inserts = [{ id: 'cold', ref: COLD, before: 'one' }];
    const flow = flowOf(l);
    assert.deepEqual(flow.map((c) => clipDuration(l, c)), [45, 60, 60, 60, 90]);
    assert.equal(videoDuration(l), 45 + 3 * 60 + 90);
  });
  test('one no plugin in the project registers still takes its place, 150 frames long', () => {
    const l = lesson();
    l.video.outro = 'gone.outro';
    const flow = flowOf(l);
    assert.equal(flow.at(-1)?.ref, 'comp:gone.outro');
    assert.equal(clipDuration(l, flow.at(-1)!), 150);
  });
});
