// A new scene's id against what is filed under scene ids; a scene re-timed from its script; what a take read; what
// waits on a cue; the seam each scene's first word waits out.
// Run: node scripts/test.mjs editor/shared/sync
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { produce } from 'immer';
import { parseScript, scenesOf } from './script-md';
import type { TranscriptWord } from '../../src/doc/align';
import { clipDuration, flowOf, transitionLeadFor } from '../../src/doc/flow';
import type { DocElement, LessonDoc, LibraryDoc } from '../../src/doc/types';
import { migrateLesson } from '../../src/doc/migrate';
import { noLibrary } from '../../src/doc/cues';
import { installProject } from '../../src/plugin/registry';
import { emptyScene, fitsFile, newLesson, newSceneId, readKey, restaged, staleTake, syncLesson, waitsLabel, waitsOn } from './sync';

// A project whose new videos end on an outro, with a short coded clip to slot into the flow: shorter than the default
// transition, so the seam after it is clamped to its length.
const COLD_FRAMES = 20;
installProject({
  outro: 'test.outro',
  plugins: [
    {
      name: 'test',
      clips: [
        { id: 'test.outro', label: 'Outro', component: () => null, durationInFrames: 240 },
        { id: 'test.cold', label: 'Cold open', component: () => null, durationInFrames: COLD_FRAMES },
      ],
    },
  ],
});

const script = () => parseScript('## S1 · Ladder %%scene:ladder%%\n\nSome words here.\n');

describe('newSceneId', () => {
  test('from the title', async () => {
    assert.equal(await newSceneId('The Color Wheel', null, script()), 'the-color-wheel');
  });
  test('not a name every object has', async () => {
    assert.equal(await newSceneId('Constructor', null, script()), 'constructor-2');
  });
  test('not one the script has', async () => {
    assert.equal(await newSceneId('Ladder', null, script()), 'ladder-2');
  });
  test("not a deleted scene's, whose staging is kept: the new scene starts empty", async () => {
    const lesson = newLesson({ id: 'X', title: 'x', script: 'x.md' });
    const doc = script();
    lesson.scenes.opening = { ...emptyScene('S1 · Opening'), cues: { hook: {} }, audio: { src: 'vo/X/opening.m4a', duration: 42, take: 't1' } };
    assert.deepEqual(syncLesson(lesson, doc, () => undefined).orphans, ['opening']);
    const id = await newSceneId('Opening', lesson, doc);
    assert.equal(id, 'opening-2');
    doc.sections.push({ kind: 'scene', id, heading: 'S2 · Opening', blocks: [{ kind: 'vo', text: 'New words.' }] });
    syncLesson(lesson, doc, () => undefined);
    assert.equal(lesson.scenes[id].audio, undefined);
    assert.deepEqual(lesson.scenes[id].cues, {});
  });
  test("not one whose composition id a scene of the script has: two would refuse every render", async () => {
    assert.equal(await newSceneId('A B', null, parseScript('## S1 · Typed %%scene:a_b%%\n\nSome words here.\n')), 'a-b-2');
  });
  test('not one with takes on disk', async () => {
    const withTakes = new Set(['opening', 'opening-2']);
    assert.equal(await newSceneId('Opening', null, script(), async (id) => withTakes.has(id)), 'opening-3');
  });
  test("not one the video settings name, a deleted scene's whose staging went: the new scene would be left out, take its seam and insert", async () => {
    const lesson = newLesson({ id: 'X', title: 'x', script: 'x.md' });
    lesson.video.exclude = ['recap'];
    assert.equal(await newSceneId('Recap', lesson, script()), 'recap-2');
    lesson.video.exclude = [];
    lesson.video.transitions.recap = { kind: 'wipe', dur: 40 };
    assert.equal(await newSceneId('Recap', lesson, script()), 'recap-2');
    lesson.video.transitions = {};
    lesson.video.inserts = [{ id: 'i1', ref: 'comp:test.cold', before: 'recap' }];
    assert.equal(await newSceneId('Recap', lesson, script()), 'recap-2');
  });
});

describe('syncLesson', () => {
  test('a comment that only looks like a cue gets no cue entry: every cue it files is one the timing places', () => {
    const lesson = newLesson({ id: 'X', title: 'x', script: 'x.md' });
    syncLesson(lesson, parseScript('## S1 · Ladder %%scene:ladder%%\n\n%%%cue:x%%Some %%cue:y%%words here.\n'), () => undefined);
    assert.deepEqual(Object.keys(lesson.scenes.ladder.cues), ['y']);
    assert.deepEqual(Object.keys(lesson.scenes.ladder.timing.frames), ['y']);
  });
  test("a take waits out the scene's lead, the one delay before its VO: timing.lead, where the scene starts the take", () => {
    const lesson = newLesson({ id: 'X', title: 'x', script: 'x.md' });
    const doc = script();
    syncLesson(lesson, doc, () => undefined);
    Object.assign(lesson.scenes.ladder, { lead: 15, audio: { src: 'vo/X/ladder.m4a', duration: 10 } });
    syncLesson(lesson, doc, () => undefined);
    const t = lesson.scenes.ladder.timing;
    assert.equal(t.lead, 15);
    assert.equal(t.wordFrames?.[0], 15);
    assert.ok(t.end >= 15 + 300, String(t.end));
  });
  test('a cue taken out of the VO outside the editor goes from the scene when nothing waits on it, as an edit here takes it', () => {
    const lesson = newLesson({ id: 'X', title: 'x', script: 'x.md' });
    const md = (vo: string) => parseScript(`## S1 · Ladder %%scene:ladder%%\n\n${vo}\n`);
    syncLesson(lesson, md('Some %%cue:extra%%words %%cue:held%%here %%cue:offset%%too.'), () => undefined);
    const sc = lesson.scenes.ladder;
    sc.cues.offset = { offset: 6 };
    // On the shelf, never placed: the author put it there (a template's, say).
    sc.cues.shelf = {};
    sc.elements = [{ id: 'p', type: 'pill', x: 0, y: 0, w: 10, h: 10, rotation: 0, scale: 1, opacity: 1, text: 'P', enter: { cue: 'held', preset: 'fade' } } as DocElement];
    syncLesson(lesson, md('Some words here too.'), () => undefined);
    assert.deepEqual(Object.keys(sc.cues).sort(), ['held', 'shelf']);
    assert.deepEqual(sc.timing.frames, {});
    // Put back: a new cue entry, its old settings gone with it.
    syncLesson(lesson, md('Some words here %%cue:offset%%too.'), () => undefined);
    assert.deepEqual(sc.cues.offset, {});
  });
  test("a cue taken out outside the editor that only a doc's own mark names goes given the library, as the editor drops it", () => {
    const doc = { version: 1, id: 'ly-s', kind: 'layout', name: 'Steps', size: { w: 1920, h: 1080 }, cues: ['s1'], params: [], elements: [] } as LibraryDoc;
    const md = (vo: string) => parseScript(`## S1 · Ladder %%scene:ladder%%\n\n${vo}\n`);
    const staged = (docOf?: (ref: string) => LibraryDoc | undefined) => {
      const lesson = newLesson({ id: 'X', title: 'x', script: 'x.md' });
      syncLesson(lesson, md('Some %%cue:s1%%words %%cue:go%%here.'), () => undefined);
      const use = { id: 'i', type: 'instance', x: 0, y: 0, w: 10, h: 10, rotation: 0, scale: 1, opacity: 1, ref: 'ly-s', args: { item1: 'Pay {@s1}first {@go}now' } };
      lesson.scenes.ladder.elements = [use as unknown as DocElement];
      syncLesson(lesson, md('Some words %%cue:go%%here.'), () => undefined, docOf);
      return Object.keys(lesson.scenes.ladder.cues);
    };
    assert.deepEqual(staged((r) => (r === 'ly-s' ? doc : undefined)), ['go']);
    // With no library, a mark may be the scene's: the cue stays.
    assert.deepEqual(staged(), ['s1', 'go']);
  });
  test("a heading typed with no marker, titled as a deleted scene that left only video settings: an id of its own, in the video", () => {
    const lesson = newLesson({ id: 'X', title: 'x', script: 'x.md' });
    syncLesson(lesson, parseScript('## S1 · Ladder %%scene:ladder%%\n\nSome words here.\n\n## S2 · Recap %%scene:recap%%\n\nSo to recap.\n'), () => undefined);
    Object.assign(lesson.video, { exclude: ['recap'], transitions: { recap: { kind: 'wipe', dur: 40 } }, inserts: [{ id: 'i1', ref: 'comp:test.cold', before: 'recap' }] });
    // Deleted in the editor with nothing staged: its staging goes with it, its video settings stay.
    syncLesson(lesson, script(), () => undefined);
    delete lesson.scenes.recap;
    const typed = '## S1 · Ladder %%scene:ladder%%\n\nSome words here.\n\n## S2 · Recap\n\nA new recap.\n';
    syncLesson(lesson, parseScript(typed), () => undefined);
    assert.deepEqual(lesson.order, ['ladder', 'recap-2']);
    assert.deepEqual(
      flowOf(lesson).map((c) => [c.ref, c.transition?.kind]),
      [['ladder', undefined], ['recap-2', undefined], ['comp:test.outro', undefined]],
    );
    // The next sync, the heading still unmarked, keeps the id it gave.
    syncLesson(lesson, parseScript(typed), () => undefined);
    assert.deepEqual(lesson.order, ['ladder', 'recap-2']);
    assert.equal(lesson.scenes.recap, undefined);
  });
  test("a scene titled or marked with a name every object has (Constructor, __proto__) gets an id of its own, and its staging", () => {
    const lesson = newLesson({ id: 'X', title: 'x', script: 'x.md' });
    syncLesson(lesson, parseScript('## S1 · Constructor\n\nSome words.\n\n## S2 · Hi %%scene:__proto__%%\n\nMore words.\n\n## S3 · Yo %%scene:toString%%\n\nLast.\n'), () => undefined);
    assert.deepEqual(lesson.order, ['constructor-2', '__proto__-2', 'toString-2']);
    for (const id of lesson.order) assert.ok(Object.hasOwn(lesson.scenes, id) && lesson.scenes[id].elements, id);
    assert.equal(({} as { title?: string }).title, undefined, 'nothing landed on every object');
    assert.equal((Object as unknown as { title?: string }).title, undefined);
  });
});

describe('waitsOn', () => {
  const el = (id: string, extra: Record<string, unknown>) => ({ id, type: 'pill', x: 0, y: 0, w: 10, h: 10, rotation: 0, scale: 1, opacity: 1, text: id, ...extra }) as unknown as DocElement;
  test('counts each element once per cue, its content and the camera too', () => {
    const sc = {
      elements: [
        el('a', { enter: { cue: 'first', preset: 'fade' }, steps: [{ id: 's', cue: 'first', set: {} }], pulses: [{ cue: 'second', kind: 'pop' }] }),
        el('b', { enter: { cue: 'first', preset: 'fade' }, exit: { cue: 'out', preset: 'fade' } }),
        { ...el('i', {}), type: 'instance', ref: 'ly', args: {}, cueMap: { l1: 'second', l2: null } } as unknown as DocElement,
      ],
      camera: [{ id: 'c', cue: 'out', x: 0, y: 0, zoom: 2 }, { id: 'd', cue: null, x: 0, y: 0, zoom: 1 }],
    };
    const w = waitsOn(sc, noLibrary);
    assert.deepEqual(Object.fromEntries(w), { first: { elements: 2, camera: 0 }, second: { elements: 2, camera: 0 }, out: { elements: 1, camera: 1 } });
    assert.equal(waitsLabel(w.get('first')), '2 elements');
    assert.equal(waitsLabel(w.get('out')), '1 element + camera');
    assert.equal(waitsLabel(w.get('gone')), 'nothing waits');
  });
  test("an instance's slot words wait on the cues their reveal marks name", () => {
    const sum = { ...el('i', {}), type: 'instance', ref: 'cp-equation', args: { sum: '20 {@divide}÷ {@turn}4' } } as unknown as DocElement;
    assert.deepEqual(Object.fromEntries(waitsOn({ elements: [sum], camera: [] }, noLibrary)), { divide: { elements: 1, camera: 0 }, turn: { elements: 1, camera: 0 } });
  });
  test("a table's rows wait on the cues they land on, once each", () => {
    const table = { ...el('t', {}), type: 'table', rows: [{ cells: ['a'], cue: 'first' }, { cells: ['b'], cue: 'first' }, { cells: ['c'], cue: 'second' }, { cells: ['d'] }] } as unknown as DocElement;
    assert.deepEqual(Object.fromEntries(waitsOn({ elements: [table], camera: [] }, noLibrary)), { first: { elements: 1, camera: 0 }, second: { elements: 1, camera: 0 } });
  });
  test("a mark naming a cue the instance's doc keeps for itself, unmapped, doesn't wait on the scene's cue of that name", () => {
    const doc = { version: 1, id: 'ly-s', kind: 'layout', name: 'Steps', size: { w: 1920, h: 1080 }, cues: ['s1'], params: [], elements: [] } as LibraryDoc;
    const use = { ...el('i', {}), type: 'instance', ref: 'ly-s', args: { item1: 'Pay {@s1}first {@go}now' } } as unknown as DocElement;
    assert.deepEqual([...waitsOn({ elements: [use], camera: [] }, (r) => (r === 'ly-s' ? doc : undefined)).keys()], ['go']);
  });
});

describe('readKey', () => {
  const vo = "Here's a %%cue:list%%list of 4. We pick Rising Tide.";
  test('the words as said: not the cues, the NEW VO tag (the default or a project\'s own), case, punctuation or a number written out', () => {
    assert.match(readKey(vo), /^9-[0-9a-z]+$/);
    for (const same of [
      "Here's a list of 4. We pick Rising Tide.",
      "[NEW VO: not approved] %%cue:a%%here's a list of four, we pick %%cue:b%%rising tide",
      "[NEW VO, for review] Here's a list of 4. We pick Rising Tide.",
      "Here's a list of 4.\n\nWe pick Rising Tide!",
    ])
      assert.equal(readKey(same), readKey(vo), same);
  });
  test('a word more, less or changed is another key', () => {
    for (const other of ["Here's a list of 4.", "Here's a list of 4. We pick Rising Tide today.", "Here's a list of 5. We pick Rising Tide."]) assert.notEqual(readKey(other), readKey(vo), other);
  });
  test('in another alphabet too', () => {
    assert.notEqual(readKey('Сегодня рынок упал.'), readKey('Сегодня рынок вырос.'));
    assert.notEqual(readKey('今日は 市場が 下がりました。'), readKey('今日は 市場が 上がりました。'));
  });
  test('a take read other words than the scene has: says how many each', () => {
    assert.equal(staleTake(undefined, vo), null);
    assert.equal(staleTake(readKey(vo), vo), null);
    assert.equal(staleTake(readKey('A pre-flight check.'), 'A pre flight check.'), null);
    assert.match(staleTake(readKey(vo), "Here's a list of 4.") ?? '', /it read 9 words, the scene has 5 now/);
    assert.match(staleTake(readKey(vo), "Here's a list of 5. We pick Rising Tide.") ?? '', /it read 9 words, not all of them these/);
  });
});

describe('a take whose scene lost a paragraph after it was recorded', () => {
  const md = (s1: string, s2: string) => parseScript(`## S1 · Pricing %%scene:pricing%%\n\n${s1}\n\n## S2 · Spending %%scene:spending%%\n\n${s2}\n`);
  const A = "Here's a %%cue:list%%list of 4. We pick Rising Tide, which costs 3.";
  const B = 'Now %%cue:hold%%hold the rest for next time.';
  const C = "If we'd spent the rest %%cue:instead%%instead, the first would sit and wait.";
  const synced = (doc: ReturnType<typeof md>, read?: string) => {
    const lesson = newLesson({ id: 'X', title: 'x', script: 'x.md' });
    syncLesson(lesson, doc, () => undefined);
    lesson.scenes.spending.audio = { src: 'vo/X/spending.m4a', duration: 38, take: 't1', ...(read ? { read } : {}) };
    syncLesson(lesson, doc, () => undefined);
    return lesson.scenes.spending;
  };
  test('says the script changed since, and is timed as it was: the take still plays what it was recorded with', () => {
    const read = readKey(`${A}\n\n${B}\n\n${C}`);
    assert.equal(synced(md('This one costs 3.', `${A}\n\n${B}\n\n${C}`), read).timing.problems, undefined);
    const moved = md(`This one costs 3.\n\n${A}`, `${B}\n\n${C}`);
    const sc = synced(moved, read);
    assert.equal(sc.timing.problems?.[0], 'the script changed since this take was recorded (it read 31 words, the scene has 19 now): re-record it, or Use another take if one reads these words');
    assert.equal(sc.timing.source, 'recorded');
    // The same frames as a take with nothing kept: what renders doesn't change.
    const before = synced(moved).timing;
    assert.equal(before.problems, undefined);
    assert.deepEqual([sc.timing.frames, sc.timing.end], [before.frames, before.end]);
  });
});

describe('an edit in a video whose scenes all have takes', () => {
  // The sync runs on every keystroke and every pointermove of a drag: a scene's VO that didn't change isn't heard again.
  test('costs about what it does with no takes', () => {
    const words = "Here's a list of 4. We pick Rising Tide, which costs 3, and hold the rest for next time. ".repeat(12);
    const doc = parseScript(Array.from({ length: 9 }, (_, i) => `## S${i + 1} · Scene ${i + 1} %%scene:s${i + 1}%%\n\n${words}\n`).join('\n'));
    const bare = newLesson({ id: 'X', title: 'x', script: 'x.md' });
    const voiced = newLesson({ id: 'X', title: 'x', script: 'x.md' });
    syncLesson(voiced, doc, () => undefined);
    for (const id of voiced.order) voiced.scenes[id].audio = { src: `vo/X/${id}.m4a`, duration: 60, take: 't1', read: readKey(words) };
    const time = (lesson: LessonDoc) => {
      const t = performance.now();
      for (let i = 0; i < 40; i++) syncLesson(lesson, doc, () => undefined);
      return performance.now() - t;
    };
    time(bare);
    time(voiced);
    // Timed in turns, each round's two back to back, and the middle round's ratio taken: on a busy machine (another job
    // on the core, or on its hyperthread) one of two runs timed apart can be slowed alone, which once read as 2.8 times.
    const rounds = Array.from({ length: 21 }, () => {
      const b = time(bare);
      return { b, v: time(voiced) };
    }).sort((x, y) => x.v / x.b - y.v / y.b);
    const { b, v } = rounds[10];
    assert.ok(v < b * 2, `${(v / 40).toFixed(3)} ms an edit with takes, ${(b / 40).toFixed(3)} without`);
  });
});

describe('the sync inside an edit, as the editor runs it on each one', () => {
  const md = (extra = '') =>
    parseScript(`## S1 · One %%scene:one%%\n\nSome %%cue:a%%words in one${extra}.\n\n## S2 · Two %%scene:two%%\n\nMore %%cue:b%%words %%cue:c%%in two.\n`);
  const start = () => {
    const lesson = newLesson({ id: 'X', title: 'x', script: 'x.md' });
    const script = md();
    syncLesson(lesson, script, () => undefined);
    // Frozen, as the editor's store has it after its first edit.
    return produce({ lesson, script }, () => undefined);
  };
  type D = ReturnType<typeof start>;
  const edit = (d: D, fn: (x: D) => void, words: (id: string) => TranscriptWord[] | undefined = () => undefined) =>
    produce(d, (x) => {
      fn(x as D);
      syncLesson(x.lesson, x.script, words);
    });
  /** The same docs synced from scratch, as plain objects: what the timing must equal. */
  const fresh = (d: D, words: (id: string) => TranscriptWord[] | undefined = () => undefined) => {
    const x = structuredClone(d) as D;
    for (const sc of Object.values(x.lesson.scenes)) sc.timing = { source: 'clock', frames: {}, end: 0, words: 0 };
    syncLesson(x.lesson, x.script, words);
    return x.lesson;
  };
  const el = { id: 'e1', type: 'text', x: 10, y: 10, w: 100, h: 40, rotation: 0, scale: 1, opacity: 1, text: 'hi' } as unknown as DocElement;

  test('a drag keeps every timing as it was, the same object', () => {
    const d0 = edit(start(), (x) => void x.lesson.scenes.one.elements.push(el));
    const d1 = edit(d0, (x) => void (x.lesson.scenes.one.elements[0].x += 5));
    assert.equal(d1.lesson.scenes.one.elements[0].x, 15);
    for (const id of ['one', 'two']) assert.equal(d1.lesson.scenes[id].timing, d0.lesson.scenes[id].timing, id);
    assert.deepEqual(d1.lesson.scenes, fresh(d1).scenes);
  });

  test('a word typed re-times its scene, and only it', () => {
    const d0 = start();
    const d1 = edit(d0, (x) => void (x.script = md(' and more besides here')));
    assert.equal(d1.lesson.scenes.one.timing.words, d0.lesson.scenes.one.timing.words + 4);
    assert.ok(d1.lesson.scenes.one.timing.end > d0.lesson.scenes.one.timing.end);
    assert.equal(d1.lesson.scenes.two.timing, d0.lesson.scenes.two.timing);
    assert.deepEqual(d1.lesson.scenes, fresh(d1).scenes);
    // And back: the timing it had.
    const d2 = edit(d1, (x) => void (x.script = md()));
    assert.deepEqual(d2.lesson.scenes.one.timing, d0.lesson.scenes.one.timing);
  });

  test('each other thing the timing is worked out from re-times it: an offset, the pace, the tail, the seam before, a take, its words', () => {
    // A take's word timings, as the store keeps them by scene.
    const heard: Record<string, TranscriptWord[]> = {};
    const words = (id: string) => heard[id];
    // One edit first, so each step after it changes one thing on a timing an edit made.
    let d = edit(start(), () => undefined, words);
    const step = (what: string, fn: (x: D) => void) => {
      const before = d.lesson.scenes.two.timing;
      d = edit(d, fn, words);
      assert.notDeepEqual(d.lesson.scenes.two.timing, before, what);
      assert.deepEqual(d.lesson.scenes, fresh(d, words).scenes, what);
    };
    step('a cue offset', (x) => void (x.lesson.scenes.two.cues.c = { offset: 7 }));
    step("the scene's pace", (x) => void (x.lesson.scenes.two.wpm = 90));
    step("the video's fps", (x) => void (x.lesson.fps = 60));
    step('its tail', (x) => void (x.lesson.scenes.two.tail = 50));
    step("the seam's length, capped by the tail before it", (x) => void (x.lesson.scenes.one.tail = 10));
    step('a take', (x) => void (x.lesson.scenes.two.audio = { src: 'vo/X/two.m4a', duration: 9, take: 't1' }));
    step("the take's length", (x) => void (x.lesson.scenes.two.audio!.duration = 12));
    heard.two = ['More', 'words', 'in', 'two'].map((w, i) => ({ text: w, start: 1 + i * 0.5, end: 1.4 + i * 0.5 }));
    step('its words', (x) => void (x.lesson.scenes.two.audio!.words = 'vo/X/two.words.json'));
    assert.equal(d.lesson.scenes.two.timing.source, 'aligned');
    heard.two = heard.two.map((w) => ({ ...w, start: w.start! + 1, end: w.end! + 1 }));
    step('its words read again', () => undefined);
    step('what it read', (x) => void (x.lesson.scenes.two.audio!.read = readKey('Other words entirely')));
    assert.match(d.lesson.scenes.two.timing.problems?.[0] ?? '', /the script changed since this take was recorded/);
  });

  test('a timing an edit changed by hand is worked out again', () => {
    const d0 = start();
    const d1 = edit(d0, (x) => void (x.lesson.scenes.one.timing.end = 1));
    assert.deepEqual(d1.lesson.scenes.one.timing, d0.lesson.scenes.one.timing);
    const d2 = edit(d0, (x) => void (x.lesson.scenes.one.timing = { source: 'clock', frames: {}, end: 1, words: 0 }));
    assert.deepEqual(d2.lesson.scenes.one.timing, d0.lesson.scenes.one.timing);
  });

  test('a timing that reads the same but is written another way (its fields in another order) is rewritten, as before', () => {
    const lesson = newLesson({ id: 'X', title: 'x', script: 'x.md' });
    const script = md();
    syncLesson(lesson, script, () => undefined);
    const t = lesson.scenes.one.timing;
    const shuffled = Object.fromEntries(Object.entries(t).reverse()) as typeof t;
    lesson.scenes.one.timing = shuffled;
    syncLesson(lesson, script, () => undefined);
    assert.notEqual(lesson.scenes.one.timing, shuffled);
    assert.deepEqual(Object.keys(lesson.scenes.one.timing), Object.keys(t));
    // The same fields in the same order, with an undefined one besides: kept.
    const kept = { ...t, matchRate: undefined };
    lesson.scenes.one.timing = kept;
    syncLesson(lesson, script, () => undefined);
    assert.equal(lesson.scenes.one.timing, kept);
  });
});

describe('restaged: staging that fits only its own script', () => {
  const two = () => parseScript('## S1 · One %%scene:one%%\n\nFirst words.\n\n## S2 · Two %%scene:two%%\n\nMore words.\n');
  const el = (id: string) => ({ id, type: 'text', x: 0, y: 0, w: 10, h: 10, rotation: 0, scale: 1, opacity: 1, text: id }) as unknown as DocElement;
  const files = () => {
    const lesson = newLesson({ id: 'X', title: 'x', script: 'x.md' });
    const script = two();
    syncLesson(lesson, script, () => undefined);
    lesson.scenes.one.elements.push(el('a'));
    lesson.scenes.two.elements.push(el('b'));
    lesson.scenes.gone = { ...emptyScene('S3 · Gone'), elements: [el('c')] };
    return { script, lesson };
  };
  test('an edit within scenes: no', () => {
    const f = files();
    const now = structuredClone(f);
    now.lesson.scenes.one.elements.push(el('new'));
    now.lesson.scenes.two.elements = [];
    (now.script.sections[1] as { blocks: { text: string }[] }).blocks[0].text = 'Other words.';
    assert.equal(restaged(f, now), false);
  });
  test('scenes another order, or one gone: yes', () => {
    const f = files();
    const now = structuredClone(f);
    now.script.sections.reverse();
    assert.equal(restaged(f, now), true);
    now.script.sections.pop();
    assert.equal(restaged(f, now), true);
  });
  test('an element moved to another scene, or an orphan moved in (its ids made fresh) or back: yes', () => {
    const f = files();
    const moved = structuredClone(f);
    moved.lesson.scenes.one.elements.push(moved.lesson.scenes.two.elements.pop()!);
    assert.equal(restaged(f, moved), true);
    const orphanIn = structuredClone(f);
    orphanIn.lesson.scenes.two.elements.push(el('c-fresh'));
    delete orphanIn.lesson.scenes.gone;
    assert.equal(restaged(f, orphanIn), true);
    assert.equal(restaged(orphanIn, f), true);
  });
  test("fitsFile: a scene added since is kept as an orphan, but a scene the file stages can't go, and nothing can move", () => {
    const f = files();
    const added = structuredClone(f.lesson);
    added.scenes.later = { ...emptyScene('S3 · Later'), elements: [el('n')] };
    delete added.scenes.gone;
    assert.equal(fitsFile(f, added), true);
    const merged = structuredClone(f.lesson);
    merged.scenes.one.elements.push(...merged.scenes.two.elements);
    delete (merged.scenes as Record<string, unknown>).two;
    assert.equal(fitsFile(f, merged), false);
    const empty = structuredClone(f.lesson);
    delete (empty.scenes as Record<string, unknown>).two;
    assert.equal(fitsFile(f, empty), false);
  });
});

/** transitionLeadFor as it was, before the sync worked the running order out once: rebuilt for each scene asked about. */
const leadBefore = (lesson: LessonDoc, sceneId: string): number => {
  const v = lesson.video;
  const flow = flowOf(lesson);
  const i = flow.findIndex((c) => c.ref === sceneId && !c.insert);
  if (i <= 0) return 0;
  const t = v.transitions?.[sceneId] ?? v.defaultTransition;
  if (!t || t.kind === 'cut') return 0;
  const prev = flow[i - 1];
  const cap = prev.ref.startsWith('comp:') ? clipDuration(lesson, prev) - 1 : Math.round(lesson.scenes[prev.ref]?.tail ?? 30);
  const dur = Math.min(t.dur, cap);
  return dur >= 2 ? Math.round(dur) : 0;
};

describe('transition leads, with the running order worked out once a sync', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const md = ['# T', '', ...ids.flatMap((id, i) => [`## S${i + 1} · Scene ${id} %%scene:${id}%%`, '', `Words for scene ${id}, a few of them.`, ''])].join('\n');

  test('every scene waits out the seam it did, a scene the sync adds and an insert among them', () => {
    const lesson = newLesson({ id: 'X', title: 'x', script: 'x.md' });
    const doc = parseScript(md);
    syncLesson(lesson, doc, () => undefined);
    const v = lesson.video;
    v.inserts.push({ id: 'ins1', ref: 'comp:test.cold', before: 'c' });
    v.exclude.push('e');
    v.transitions.d = { kind: 'cut', dur: 0 };
    v.transitions.f = { kind: 'wipe', dur: 60, direction: 'from-left' };
    v.transitions.g = { kind: 'fade', dur: 1 };
    lesson.scenes.a.tail = 8;
    lesson.scenes.d.tail = 12;
    // A heading typed between a and b outside the editor: the sync adds its scene, and b's seam is from it, not from a.
    doc.sections.splice(doc.sections.indexOf(scenesOf(doc).find((x) => x.id === 'b')!), 0, { kind: 'scene', id: 'n', heading: 'S2 · New', blocks: [{ kind: 'vo', text: 'A new scene.' }] });
    syncLesson(lesson, doc, () => undefined);
    const leads = Object.fromEntries(lesson.order.map((id) => [id, lesson.scenes[id].timing.lead]));
    assert.deepEqual(leads, { a: 0, n: 8, b: 24, c: Math.min(24, COLD_FRAMES - 1), d: 0, e: 0, f: 12, g: 0 });
    for (const id of [...lesson.order, 'nope']) {
      assert.equal(lesson.scenes[id]?.timing.lead ?? 0, leadBefore(lesson, id), id);
      assert.equal(transitionLeadFor(lesson, id), leadBefore(lesson, id), id);
      assert.equal(transitionLeadFor(lesson, id, flowOf(lesson)), leadBefore(lesson, id), id);
    }
  });
});

test('a scene timing written by hand without frames is re-derived, not a crash', () => {
  const lesson = migrateLesson({
    id: 'X', title: 'x', script: 'x.md', fps: 30, width: 1920, height: 1080, wpm: 140, order: ['ladder'],
    scenes: { ladder: { title: 'S1 · Ladder', cues: {}, elements: [], camera: [], timing: { source: 'clock', end: 30 } } },
  } as unknown as LessonDoc);
  assert.doesNotThrow(() => syncLesson(lesson, parseScript('## S1 · Ladder %%scene:ladder%%\n\nSome %%cue:a%%words.\n'), () => undefined));
  assert.ok('a' in lesson.scenes.ladder.timing.frames);
});
