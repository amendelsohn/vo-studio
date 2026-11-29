// The word the Stage's VO strip lights, worked out apart from the strip's words (which no longer redraw per frame):
// the same word the strip lit when it worked it out on every render. Run: node scripts/test.mjs editor/src/now-word
import './test-browser';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { SceneTiming } from '../../src/doc/types';
import { parseScript, scenesOf, type ScriptBlock } from '../shared/script-md';
import { newLesson, syncLesson } from '../shared/sync';
import { cueWords, nowWord } from './panels/CueStrip';
import { segments } from './vo-ops';

/** How CueStrip lit a word before, on every render. */
const before = (frame: number, parked: string | null, timing: SceneTiming, blocks: ScriptBlock[]): number => {
  const wordFrames = timing.wordFrames ?? [];
  let n = -1;
  wordFrames.forEach((f, i) => {
    if (f <= frame) n = i;
  });
  if (parked && timing.frames[parked] !== undefined) {
    let w = 0;
    let found = -1;
    for (const b of blocks) {
      if (b.kind !== 'vo' || found >= 0) continue;
      for (const x of segments(b.text)) {
        if (x.kind === 'cue' && x.id === parked) found = w;
        else if (x.kind === 'word') {
          if (found >= 0) break;
          w++;
        }
      }
    }
    if (found >= 0) n = found;
  }
  return n;
};

const md = [
  '## S1 · One %%scene:one%%',
  '',
  '%%cue:open%%The first paragraph has %%cue:mid%%a cue in the middle.',
  '',
  '> A visual note between them.',
  '',
  'A second paragraph, three-word-ish, ending on a cue. %%cue:end%%',
  '',
  'And %%cue:mid%%a stray second chip of a name, then %%cue:two%% %%cue:three%%two cues in a row.',
  '',
].join('\n');

describe('nowWord', () => {
  const script = parseScript(md);
  const lesson = newLesson({ id: 'L', title: 'L', script: 'x.md' });
  syncLesson(lesson, script, () => undefined);
  const timing = lesson.scenes.one.timing;
  const blocks = scenesOf(script)[0].blocks;
  const cues = cueWords(blocks);

  test('lights what the strip lit, at every frame, parked on each cue and on none', () => {
    assert.ok((timing.wordFrames ?? []).length > 20);
    const end = timing.end + 5;
    for (const parked of [null, 'open', 'mid', 'end', 'two', 'three', 'not-a-cue'])
      for (let f = -1; f <= end; f++) assert.equal(nowWord(f, parked, timing, cues), before(f, parked, timing, blocks), `frame ${f}, parked on ${parked}`);
  });

  test("a cue lights the word it lands on: the next paragraph's first for one that ends its own, the first chip's for a name twice", () => {
    assert.equal(cues.get('open'), 0);
    assert.equal(cues.get('mid'), 4);
    assert.equal(cues.get('end'), 17);
    assert.equal(cues.get('two'), cues.get('three'));
    assert.equal(nowWord(0, 'end', timing, cues), 17);
    // Parked on a cue the timing has and the VO doesn't: the playhead's word.
    assert.equal(nowWord(timing.end, 'nope', { ...timing, frames: { ...timing.frames, nope: 0 } }, cues), (timing.wordFrames ?? []).length - 1);
  });
});
