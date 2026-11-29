// Stage's multi-track timeline, its geometry: frames to px and back, the zoom that keeps the pointer's frame put, the
// ruler's ticks, the lanes' heights, where each word sits, and each element's bars and lanes. Run:
//   node scripts/test.mjs editor/src/tracks.test.ts
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEVER, type CueRef, type DocElement, type Library } from '../../src/doc/types';
import { parseScript, scenesOf } from '../shared/script-md';
import { barLabelSlot, cueGroups, cuePillText, elementRows, frameX, LANE_H, NO_TAKE_H, nearestWord, onScreen, rulerTicks, tcLabel, topLanes, wordLabels, wordLayout, wordSpots, xFrame, zoomScroll } from './tracks';

test('frame and x map onto each other across the track, clamped to the scene', () => {
  assert.equal(frameX(0, 300, 600), 0);
  assert.equal(frameX(150, 300, 600), 300);
  assert.equal(frameX(300, 300, 600), 600);
  assert.equal(frameX(-5, 300, 600), 0);
  assert.equal(frameX(NEVER, 300, 600), 600);
  // Every frame's px maps back to it, and the right edge is the last frame, not one past it.
  for (const f of [0, 1, 37, 150, 299]) assert.equal(xFrame(frameX(f, 300, 600) + 0.5, 300, 600), f);
  assert.equal(xFrame(600, 300, 600), 299);
  assert.equal(xFrame(-20, 300, 600), 0);
  assert.equal(xFrame(10_000, 300, 600), 299);
});

test('zooming keeps the frame under the pointer under it', () => {
  // 1000px track, scrolled 200px, pointer 300px in: frame at track px 500. Doubled, that is at 1000, so scroll 700.
  assert.equal(zoomScroll(200, 300, 1000, 2000), 700);
  const D = 3000;
  const before = xFrame(200 + 300, D, 1000);
  assert.equal(xFrame(zoomScroll(200, 300, 1000, 2000) + 300, D, 2000), before);
  // Back out to fit: never a negative scroll.
  assert.equal(zoomScroll(100, 50, 2000, 1000), 25);
  assert.equal(zoomScroll(0, 400, 2000, 1000), 0);
});

test('ruler ticks: the finest step that leaves room for a label, timecodes from 0 to the end', () => {
  // 108 s at 30 fps on 640px: about 6px a second, so 15 s apart is the first step 64px wide.
  const t = rulerTicks(3250, 30, 640);
  assert.deepEqual(
    t.map((k) => k.label),
    ['0:00', '0:15', '0:30', '0:45', '1:00', '1:15', '1:30', '1:45'],
  );
  assert.equal(t[1].frame, 450);
  assert.ok(t.every((k) => k.frame < 3250));
  // Zoomed in eightfold, a tick a second... and finer, half seconds.
  assert.equal(rulerTicks(3250, 30, 640 * 8)[1].label, '0:02');
  assert.equal(rulerTicks(300, 30, 2000)[1].label, '0:00.5');
  assert.equal(tcLabel(65), '1:05');
  assert.equal(tcLabel(2.5), '0:02.5');
});

test('lanes: ruler, VO, words, cues, then the camera only with shots; the VO lane thin with no take', () => {
  const withTake = topLanes({ take: true, camera: false });
  assert.deepEqual(
    withTake.map((l) => l.kind),
    ['ruler', 'vo', 'words', 'cues'],
  );
  assert.deepEqual(
    withTake.map((l) => l.top),
    [0, LANE_H.ruler, LANE_H.ruler + LANE_H.vo, LANE_H.ruler + LANE_H.vo + LANE_H.words],
  );
  const bare = topLanes({ take: false, camera: true });
  assert.deepEqual(
    bare.map((l) => l.kind),
    ['ruler', 'vo', 'words', 'cues', 'camera'],
  );
  assert.equal(bare[1].h, NO_TAKE_H);
  assert.equal(bare[2].top, LANE_H.ruler + NO_TAKE_H);
  assert.ok(NO_TAKE_H < LANE_H.vo);
});

const SCRIPT = parseScript(
  ['# L', '', '## S1 · One %%scene:one%%', '', '> A note.', '', 'Hello %%cue:a%%there, friend.', '', 'And %%c1%% %%cue:b%%again [NEW VO: not approved] now.', ''].join('\n'),
);
const blocks = scenesOf(SCRIPT)[0].blocks;

test("words: each with its paragraph, its offset there and its frame, counted as the VO strip counts them", () => {
  const spots = wordSpots(blocks, [0, 10, 20, 30, 40, 50]);
  assert.deepEqual(
    spots.map((s) => [s.wi, s.text, s.frame]),
    [
      [0, 'Hello', 0],
      [1, 'there,', 10],
      [2, 'friend.', 20],
      [3, 'And', 30],
      [4, 'again', 40],
      [5, 'now.', 50],
    ],
  );
  // The offset is where putCue drops a marker: on the word, past any marker before it.
  const vo = blocks.filter((b) => b.kind === 'vo');
  const there = spots[1];
  assert.equal(blocks[there.bi], vo[0]);
  assert.equal(vo[0].text.slice(there.start, there.start + 6), 'there,');
  const again = spots[4];
  assert.equal(blocks[again.bi].text.slice(again.start, again.start + 5), 'again');
  // Words the timing doesn't reach yet have no place on the axis.
  assert.equal(wordSpots(blocks, [0, 10]).length, 2);
  assert.equal(wordSpots(blocks, undefined).length, 0);
});

test('word labels: only those clear of the last one printed; a dragged cue lands on the nearest word', () => {
  assert.deepEqual(wordLabels([0, 10, 40, 41, 90], [30, 30, 30, 30, 30], 4), [true, false, true, false, true]);
  assert.deepEqual(wordLabels([], []), []);
  const spots = wordSpots(blocks, [0, 10, 20, 30, 40, 50]);
  assert.equal(nearestWord(spots, 0), 0);
  assert.equal(nearestWord(spots, 14), 1);
  assert.equal(nearestWord(spots, 16), 2);
  assert.equal(nearestWord(spots, 999), 5);
  assert.equal(nearestWord([], 3), -1);
});

const el = (id: string, more: Partial<DocElement> = {}): DocElement =>
  ({ id, type: 'text', text: id, x: 0, y: 0, w: 10, h: 10, rotation: 0, scale: 1, opacity: 1, ...more }) as DocElement;
const frames: Record<string, number> = { a: 100, b: 200, c: 300 };
const cueAt = (c: CueRef) => (c === null ? 0 : (frames[c] ?? NEVER));

test('on screen: from its entrance to its exit, broken while a move has faded it out', () => {
  assert.deepEqual(onScreen(el('x'), cueAt, 400), { waiting: false, spans: [[0, 400]] });
  assert.deepEqual(onScreen(el('x', { enter: { cue: 'a', preset: 'fade' }, exit: { cue: 'c', preset: 'fade', dur: 10 } }), cueAt, 400).spans, [[100, 310]]);
  const faded = el('x', {
    steps: [
      { id: 's1', cue: 'a', set: { opacity: 0 }, dur: 20 },
      { id: 's2', cue: 'b', set: { opacity: 1 } },
    ],
  });
  assert.deepEqual(onScreen(faded, cueAt, 400).spans, [
    [0, 120],
    [200, 400],
  ]);
  assert.equal(onScreen(el('x', { enter: { cue: 'shelf', preset: 'fade' } }), cueAt, 400).waiting, true);
});

test('element lanes: top of the stack first, an open layout with its own elements under it on its clock', () => {
  const library: Library = {
    components: {},
    layouts: {
      lad: { version: 1, id: 'lad', kind: 'layout', name: 'Ladder', size: { w: 1920, h: 1080 }, cues: ['l1'], params: [], elements: [el('r1'), el('r2')] },
    },
    templates: {},
  };
  const inst = { ...el('inst'), type: 'instance', ref: 'lad', args: {}, cueMap: { l1: 'b' }, enter: { cue: 'a', preset: 'fade' } } as unknown as DocElement;
  const t = { elements: [el('back'), inst, el('front')], cueFrame: cueAt, cueOrder: ['a', 'b', 'c'], duration: 400 };
  const closed = elementRows(t, library, {});
  assert.deepEqual(
    closed.map((r) => [r.path, r.group, r.open]),
    [
      ['front', false, false],
      ['inst', true, false],
      ['back', false, false],
    ],
  );
  const open = elementRows(t, library, { inst: true });
  assert.deepEqual(
    open.map((r) => [r.path, r.depth]),
    [
      ['front', 0],
      ['inst', 0],
      ['inst/r2', 1],
      ['inst/r1', 1],
      ['back', 0],
    ],
  );
  // An inner cue runs on the scene's clock where the instance maps it, and parks there.
  const child = open[2];
  assert.equal(child.cueAt('l1'), 200);
  assert.equal(child.parkOn({ cue: 'l1' }), 'b');
  assert.equal(open[0].parkOn({ cue: 'b', delay: 150 }), 'c');
});

test('word layout: the word being spoken printed whole over the lane at rest, the one before it cut to end clear of it, no ticks under text', () => {
  // Printed: 0 (0..30), 2 (40..70), 4 (90..120). 1 and 3 sit under printed words: no tick. 5 is in the clear: a tick.
  const xs = [0, 10, 40, 60, 90, 150, 200];
  const ws = [30, 30, 30, 30, 30, 30, 30];
  const rest = wordLayout(xs, ws, { gap: 4 });
  assert.deepEqual(
    rest.map((o) => (o.label ? 'L' : o.tick ? 't' : '-')),
    ['L', '-', 'L', '-', 'L', 'L', 'L'],
  );
  assert.deepEqual(rest.map((o) => o.label), wordLabels(xs, ws, 4));
  // Speaking word 1: it prints whole; word 0 is cut to end 4px before it (6px); word 2 starts under it and goes.
  const at1 = wordLayout(xs, ws, { gap: 4, active: 1, min: 5 });
  assert.equal(at1[1].label, true);
  assert.equal(at1[1].room, 30);
  // Never under 12px, whatever min says: a chip that narrow is its padding.
  assert.deepEqual([at1[0].label, at1[0].room], [false, 0]);
  assert.deepEqual([wordLayout([0, 20], [30, 30], { gap: 4, active: 1, min: 5 })[0].room], [16]);
  assert.equal(at1[2].label, false);
  // A word too short to keep is left out, not made a tick: ticks there read as debris beside the lit word.
  const strict = wordLayout(xs, ws, { gap: 4, active: 1, min: 22 });
  assert.deepEqual([strict[0].label, strict[0].tick], [false, false]);
  // A word's own minimum (room for a few letters and the …) wins over min: word 0 at 0, the spoken one at 24, needs 5
  // here and keeps its 20px, then needs 21 and goes.
  assert.equal(wordLayout([0, 24], [30, 30], { gap: 4, active: 1, min: 22, mins: [5, 0] })[0].room, 20);
  assert.equal(wordLayout([0, 24], [30, 30], { gap: 4, active: 1, min: 5, mins: [21, 0] })[0].label, false);
  // Speaking word 3 (60): word 2 (40) is cut to 16px; 4 starts at 90, against its end (90 + 4): left out. Nothing
  // else changes: 1 stays as it was at rest, no tick, and 5 and 6 keep their widths.
  const at3 = wordLayout(xs, ws, { gap: 4, active: 3 });
  assert.deepEqual(
    at3.map((o) => (o.label ? `L${o.room}` : o.tick ? 't' : '-')),
    ['L30', '-', 'L16', 'L30', '-', 'L30', 'L30'],
  );
  // A tick hard against the next printed word's start is left out too.
  assert.deepEqual(
    wordLayout([0, 50, 52], [30, 30, 30], { gap: 4 }).map((o) => (o.label ? 'L' : o.tick ? 't' : '-')),
    ['L', 'L', '-'],
  );
  assert.deepEqual(
    wordLayout([0, 40, 80], [30, 2, 30], { gap: 4 }).map((o) => o.tick || o.label),
    [true, true, true],
  );
});

test('cue groups: cues on one word, or within a few px, share a pill; the dragged one never does', () => {
  const cues = [
    { id: 'lands', x: 70 },
    { id: 'arrive', x: 40 },
    { id: 'arriving', x: 40 },
    { id: 'near', x: 45 },
    { id: 'far', x: 200 },
  ];
  assert.deepEqual(cueGroups(cues), [
    { ids: ['arrive', 'arriving', 'near'], x: 40 },
    { ids: ['lands'], x: 70 },
    { ids: ['far'], x: 200 },
  ]);
  // Grouped on the run's first x, not chained: 40, 45, 50, 55 aren't one pill at near 6.
  assert.deepEqual(
    cueGroups([40, 45, 50, 55].map((x, i) => ({ id: `c${i}`, x }))).map((g) => g.ids),
    [['c0', 'c1'], ['c2', 'c3']],
  );
  assert.deepEqual(
    cueGroups(cues, 6, 'arriving').map((g) => g.ids),
    [['arrive', 'near'], ['arriving'], ['lands'], ['far']],
  );
  assert.deepEqual(cueGroups([]), []);
});

test("cue pill text: '@a +1' for a shared pill, cut keeping the count, and never under '@a…': a dot instead", () => {
  const m = (s: string) => s.length * 6;
  assert.equal(cuePillText(['arrive'], 100, m), '@arrive');
  assert.equal(cuePillText(['arrive', 'arriving'], 100, m), '@arrive +1');
  assert.equal(cuePillText(['arrive', 'arriving', 'x'], 50, m), '@arr… +2');
  assert.equal(cuePillText(['arrive'], 30, m), '@arr…');
  // The minimum: '@a…' is 18px. Under it, no text: the pill is a dot.
  assert.equal(cuePillText(['arrive'], 18, m), '@a…');
  assert.equal(cuePillText(['arrive'], 17, m), '');
  assert.equal(cuePillText(['arrive', 'b'], 30, m), '');
  assert.equal(cuePillText(['ab'], 18, m), '@ab');
});

test('bar label slot: on the visible part of the bar, clear of its marks, or none', () => {
  // A bar 0..500 with a diamond at 40 (36..48) and a move at 330 (326..360). The name wants 90px.
  const marks: [number, number][] = [
    [36, 48],
    [326, 360],
  ];
  // Not between 0 and the diamond (29px of room); after it.
  assert.deepEqual(barLabelSlot([0, 500], marks, [0, 1000], 90), { x: 55, w: 90 });
  // Scrolled so the view starts at 200: it stays at the view's left.
  assert.deepEqual(barLabelSlot([0, 500], marks, [200, 1000], 90), { x: 207, w: 90 });
  // Too little room before the move at 330 (62px): past it, where it fits whole.
  assert.deepEqual(barLabelSlot([0, 500], marks, [250, 1000], 90), { x: 367, w: 90 });
  // Nowhere it fits whole: the widest stretch, the name ellipsized.
  assert.deepEqual(barLabelSlot([0, 380], marks, [250, 1000], 90), { x: 257, w: 62 });
  // Nowhere with room for 40: no label.
  assert.equal(barLabelSlot([0, 120], [[36, 48]], [0, 1000], 90, { min: 70 }), null);
  assert.equal(barLabelSlot([0, 30], [], [0, 1000], 90), null);
  // Off view: none.
  assert.equal(barLabelSlot([0, 500], [], [600, 1000], 90), null);
});
