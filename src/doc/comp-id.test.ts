// The editor's composition ids, named in one place, and a library doc's own clock, kept in one place for the editor's
// preview, the palette and the specimens. Run: node scripts/test.mjs src/doc/comp-id
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compName, edPrefix, lessonOfComp, sceneComp, videoComp } from './comp-id';
import { LIB_GAP, LIB_LEAD, libCueFrame, libDuration } from './lib-timing';

test('a scene, the video and its master render, as Remotion registers them', () => {
  assert.equal(sceneComp('demo', 'opening'), 'Ed-demo-opening');
  assert.equal(videoComp('demo'), 'Ed-demo-Video');
  assert.equal(videoComp('demo', true), 'Ed-demo-Video-master');
  assert.ok(sceneComp('demo', 'opening').startsWith(edPrefix('demo')));
});

test('what a composition id cannot hold is a hyphen, in the video id as in the scene id', () => {
  assert.equal(compName('a_b c.d'), 'a-b-c-d');
  assert.equal(sceneComp('T1 L1', 'one_two'), 'Ed-T1-L1-one-two');
  assert.equal(edPrefix('T1 L1'), 'Ed-T1-L1-');
});

test('a composition is the video whose prefix it starts with, the longest when two do', () => {
  for (const ids of [['T1', 'T1-L2'], ['T1-L2', 'T1']]) {
    assert.equal(lessonOfComp('Ed-T1-L2-opening', ids), 'T1-L2', ids.join(', '));
    assert.equal(lessonOfComp('Ed-T1-L2-Video-master', ids), 'T1-L2', ids.join(', '));
    assert.equal(lessonOfComp('Ed-T1-opening', ids), 'T1', ids.join(', '));
  }
  // By the id as a composition takes it.
  assert.equal(lessonOfComp('Ed-T1-L2-opening', ['T1', 'T1.L2']), 'T1.L2');
  assert.equal(lessonOfComp('Ed-T12-opening', ['T1']), undefined);
  assert.equal(lessonOfComp('Lib-cp-note', ['T1']), undefined);
  assert.equal(lessonOfComp('Ed-T1-opening', []), undefined);
});

test("a library doc's cues land a second apart after the lead, and it holds a second after the last", () => {
  const at = libCueFrame({ cues: ['in', 'out'] });
  assert.deepEqual([at(null), at('in'), at('out'), at('gone')], [0, LIB_LEAD + LIB_GAP, LIB_LEAD + 2 * LIB_GAP, 0]);
  assert.equal(libDuration({ cues: ['in', 'out'] }), LIB_LEAD + 4 * LIB_GAP);
  assert.equal(libDuration({ cues: [] }), 75);
});
