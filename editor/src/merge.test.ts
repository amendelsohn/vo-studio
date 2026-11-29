// Three-way script merges, paragraph by paragraph within a scene. Run:
//   node scripts/test.mjs editor/src/merge.test.ts
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { mergeRaw, parseScript, scenesOf, serializeScript, type ScriptDoc } from '../shared/script-md';
import type { LessonDoc, LibraryDoc } from '../../src/doc/types';
import { produce } from 'immer';
import { mergeLesson, mergeLibraryDoc, mergeScript, sameClash, sameScriptClash, takeLessonPart, takeScriptPart, type Clash } from './merge';

const P = ['Para one.', 'Para two.', 'Para three.'];

/** One scene: a visual note, then each string as a VO paragraph. */
const doc = (paras: string[], heading = 'S1 · One') => parseScript(`# T\n\n## ${heading} %%scene:one%%\n\n> A note.\n\n${paras.join('\n\n')}\n`);
const words = (d: ScriptDoc) => scenesOf(d)[0].blocks.map((b) => b.text);

/** Merge three versions of the scene's VO; `keep` holds clashes still waiting. */
const merge = (base: string[], mine: string[], theirs: string[], keep?: Set<string>) => {
  const [b, m, t] = [doc(base), doc(mine), doc(theirs)];
  return { ...mergeScript(b, m, t, keep), theirs: t };
};

/** "Use the file's" on every clash, as the banner does it. */
const useFiles = (r: ReturnType<typeof merge>) => {
  const d = structuredClone(r.doc);
  for (const c of r.clashes) takeScriptPart(d, c.key, r.theirs, c.base, c.cues, c.moved);
  return d;
};

describe('paragraphs only one side changed merge', () => {
  test('edits to next-door paragraphs', () => {
    const r = merge(P, ['Para one, MINE.', P[1], P[2]], [P[0], 'Para two, THEIRS.', P[2]]);
    assert.deepEqual(r.clashes, []);
    assert.deepEqual(words(r.doc), ['A note.', 'Para one, MINE.', 'Para two, THEIRS.', 'Para three.']);
  });

  test('one side appends after the other edits the last paragraph', () => {
    const a = merge(P, [P[0], P[1], 'Para three, MINE.'], [...P, 'Para four, THEIRS.']);
    assert.deepEqual(a.clashes, []);
    assert.deepEqual(words(a.doc), ['A note.', 'Para one.', 'Para two.', 'Para three, MINE.', 'Para four, THEIRS.']);
    const b = merge(P, [...P, 'Para four, MINE.'], [P[0], P[1], 'Para three, THEIRS.']);
    assert.deepEqual(b.clashes, []);
    assert.deepEqual(words(b.doc), ['A note.', 'Para one.', 'Para two.', 'Para three, THEIRS.', 'Para four, MINE.']);
  });

  test('the same edit on both sides', () => {
    const r = merge(P, [P[0], 'Para two, BOTH.', P[2]], [P[0], 'Para two, BOTH.', 'Para three, THEIRS.']);
    assert.deepEqual(r.clashes, []);
    assert.deepEqual(words(r.doc), ['A note.', 'Para one.', 'Para two, BOTH.', 'Para three, THEIRS.']);
  });

  test('the same paragraph inserted at the same place on both sides', () => {
    const r = merge(P, [P[0], 'New.', P[1], P[2]], [P[0], 'New.', P[1], 'Para three, THEIRS.']);
    assert.deepEqual(r.clashes, []);
    assert.deepEqual(words(r.doc), ['A note.', 'Para one.', 'New.', 'Para two.', 'Para three, THEIRS.']);
  });

  test('the same new paragraph on both sides, one in place of a paragraph it deleted', () => {
    const r = merge(P, [P[0], 'Brand new words here.', P[2]], [P[0], P[1], 'Brand new words here.', P[2]]);
    assert.deepEqual(r.clashes, []);
    assert.deepEqual(words(r.doc), ['A note.', 'Para one.', 'Brand new words here.', 'Para three.']);
  });

  test('a paragraph typed past twice its words, and one added right before it on the other side: both, as one added after it', () => {
    // Under half its words kept, so it reads as written anew; the file's paragraph goes before it either way.
    const grown = 'Para two, and then a good many more words typed into it here.';
    const before = merge(P, [P[0], grown, P[2]], [P[0], 'Added on disk.', P[1], P[2]]);
    assert.deepEqual(before.clashes, []);
    assert.deepEqual(words(before.doc), ['A note.', 'Para one.', 'Added on disk.', grown, 'Para three.']);
    const after = merge(P, [P[0], grown, P[2]], [P[0], P[1], 'Added on disk.', P[2]]);
    assert.deepEqual(after.clashes, []);
    assert.deepEqual(words(after.doc), ['A note.', 'Para one.', grown, 'Added on disk.', 'Para three.']);
    const mirror = merge(P, [P[0], 'Added here.', P[1], P[2]], [P[0], grown, P[2]]);
    assert.deepEqual(mirror.clashes, []);
    assert.deepEqual(words(mirror.doc), ['A note.', 'Para one.', 'Added here.', grown, 'Para three.']);
  });

  test('a paragraph added right before one the other side rewrote', () => {
    const r = merge(P, [P[0], 'Brand new words here.', P[2]], [P[0], 'Added on disk.', P[1], P[2]]);
    assert.deepEqual(r.clashes, []);
    assert.deepEqual(words(r.doc), ['A note.', 'Para one.', 'Added on disk.', 'Brand new words here.', 'Para three.']);
  });

  test('a deleted paragraph and an edit to its neighbour', () => {
    const a = merge(P, [P[0], P[2]], [P[0], P[1], 'Para three, THEIRS.']);
    assert.deepEqual(a.clashes, []);
    assert.deepEqual(words(a.doc), ['A note.', 'Para one.', 'Para three, THEIRS.']);
    const b = merge(P, ['Para one, MINE.', P[1], P[2]], [P[0], P[2]]);
    assert.deepEqual(b.clashes, []);
    assert.deepEqual(words(b.doc), ['A note.', 'Para one, MINE.', 'Para three.']);
  });

  test('a cue dropped into one paragraph while the words of the next change', () => {
    const cue = ['First para %%cue:a%%here.', 'Second para %%cue:b%%there.'];
    const a = merge(cue, ['First para %%cue:a%%here, MINE.', cue[1]], [cue[0], 'Second para %%cue:b%%there, %%cue:x%%THEIRS.']);
    assert.deepEqual(a.clashes, []);
    assert.deepEqual(words(a.doc), ['A note.', 'First para %%cue:a%%here, MINE.', 'Second para %%cue:b%%there, %%cue:x%%THEIRS.']);
    const b = merge(cue, ['First %%cue:y%%para %%cue:a%%here.', cue[1]], [cue[0], 'Second para %%cue:b%%there, THEIRS.']);
    assert.deepEqual(b.clashes, []);
    assert.deepEqual(words(b.doc), ['A note.', 'First %%cue:y%%para %%cue:a%%here.', 'Second para %%cue:b%%there, THEIRS.']);
  });

  test('a new heading on one side and new words on the other', () => {
    const r = mergeScript(doc(P), doc(P, 'S1 · Renamed'), doc([P[0], 'Para two, THEIRS.', P[2]]));
    assert.deepEqual(r.clashes, []);
    assert.equal(scenesOf(r.doc)[0].heading, 'S1 · Renamed');
    assert.deepEqual(words(r.doc), ['A note.', 'Para one.', 'Para two, THEIRS.', 'Para three.']);
  });
});

describe('paragraphs both sides changed clash', () => {
  test('the same paragraph edited differently', () => {
    const r = merge(P, [P[0], 'Para two, MINE.', P[2]], [P[0], 'Para two, THEIRS.', P[2]]);
    assert.equal(r.clashes.length, 1);
    assert.equal(r.clashes[0].detail, 'the file has: “Para two, THEIRS.”');
    assert.deepEqual(words(r.doc), ['A note.', 'Para one.', 'Para two, MINE.', 'Para three.']);
    assert.deepEqual(words(useFiles(r)), ['A note.', 'Para one.', 'Para two, THEIRS.', 'Para three.']);
  });

  test('different paragraphs inserted at the same place', () => {
    const r = merge(P, [...P, 'Para four, MINE.'], [...P, 'Para four, THEIRS.']);
    assert.equal(r.clashes.length, 1);
    assert.equal(r.clashes[0].detail, 'the file has: “Para four, THEIRS.”');
    assert.deepEqual(words(r.doc), ['A note.', ...P, 'Para four, MINE.']);
    assert.deepEqual(words(useFiles(r)), ['A note.', ...P, 'Para four, THEIRS.']);
  });

  test('a paragraph deleted on one side and edited on the other', () => {
    const a = merge(P, [P[0], P[2]], [P[0], 'Para two, THEIRS.', P[2]]);
    assert.equal(a.clashes.length, 1);
    assert.equal(a.clashes[0].detail, 'the file has: “Para two, THEIRS.”');
    assert.deepEqual(words(a.doc), ['A note.', 'Para one.', 'Para three.']);
    const b = merge(P, [P[0], 'Para two, MINE.', P[2]], [P[0], P[2]]);
    assert.equal(b.clashes.length, 1);
    assert.equal(b.clashes[0].detail, 'the file removed paragraphs here');
    assert.deepEqual(words(b.doc), ['A note.', 'Para one.', 'Para two, MINE.', 'Para three.']);
    assert.deepEqual(words(useFiles(b)), ['A note.', 'Para one.', 'Para three.']);
  });

  test("a paragraph rewritten in new words is a new one: use the file's puts the old one back beside it", () => {
    // Under half its words kept: mine deleted "Para two." and added a paragraph, so taking the file's keeps both.
    const r = merge(P, [P[0], 'Brand new words here.', P[2]], [P[0], 'Para %%cue:x%%two.', P[2]]);
    assert.equal(r.clashes.length, 1);
    assert.equal(r.clashes[0].detail, 'the file has: “Para two.”');
    assert.deepEqual(words(r.doc), ['A note.', 'Para one.', 'Brand new words here.', 'Para three.']);
    assert.deepEqual(words(useFiles(r)), ['A note.', 'Para one.', 'Brand new words here.', 'Para %%cue:x%%two.', 'Para three.']);
  });

  test("new paragraphs both put in place of old ones: either way gives that side's paragraphs there, the old ones it kept too", () => {
    // Mine rewrote paragraphs two and three as one; the file rewrote only two. The file's way puts three back.
    const a = merge(P, [P[0], 'Brand new words here, all of them.'], [P[0], 'The file wrote other words.', P[2]]);
    assert.equal(a.clashes.length, 1);
    assert.equal(a.clashes[0].detail, 'the file has: “The file wrote other words.”');
    assert.deepEqual(words(a.doc), ['A note.', 'Para one.', 'Brand new words here, all of them.']);
    assert.deepEqual(words(useFiles(a)), ['A note.', 'Para one.', 'The file wrote other words.', 'Para three.']);
    // The other way round: keeping mine keeps the paragraph only the file deleted.
    const b = merge(P, [P[0], 'Mine wrote these.', P[2]], [P[0], 'The file wrote other words.']);
    assert.equal(b.clashes.length, 1);
    assert.deepEqual(words(b.doc), ['A note.', 'Para one.', 'Mine wrote these.', 'Para three.']);
    assert.deepEqual(words(useFiles(b)), ['A note.', 'Para one.', 'The file wrote other words.']);
  });

  test('the heading renamed differently', () => {
    const r = mergeScript(doc(P), doc(P, 'S1 · Mine'), doc(P, 'S1 · Theirs'));
    assert.equal(r.clashes.length, 1);
    assert.equal(r.clashes[0].detail, "the file's heading: “S1 · Theirs”");
    assert.equal(scenesOf(r.doc)[0].heading, 'S1 · Mine');
  });
});

describe('a clash takes in the rest of the scene', () => {
  // Mine edits paragraphs one and two; the file edits two (differently) and three.
  const r = merge(P, ['Para one, MINE.', 'Para two, MINE.', P[2]], [P[0], 'Para two, THEIRS.', 'Para three, THEIRS.']);

  test("the banner quotes only the file's clashing paragraph", () => {
    assert.equal(r.clashes.length, 1);
    assert.equal(r.clashes[0].detail, 'the file has: “Para two, THEIRS.”');
  });

  test("mine is kept where both changed, the file's where only it did", () => {
    assert.deepEqual(words(r.doc), ['A note.', 'Para one, MINE.', 'Para two, MINE.', 'Para three, THEIRS.']);
    assert.ok(r.fromDisk.includes('S1 · One'));
  });

  test("use the file's takes only the clashing paragraph", () => {
    const d = useFiles(r);
    assert.deepEqual(words(d), ['A note.', 'Para one, MINE.', 'Para two, THEIRS.', 'Para three, THEIRS.']);
    assert.ok(sameScriptClash(d, r.theirs, r.clashes[0]));
    assert.ok(!sameScriptClash(r.doc, r.theirs, r.clashes[0]));
  });

  test("use the file's keeps a heading only mine renamed", () => {
    const x = mergeScript(doc(P), doc([P[0], 'Para two, MINE.', P[2]], 'S1 · Mine'), doc([P[0], 'Para two, THEIRS.', P[2]]));
    const d = structuredClone(x.doc);
    takeScriptPart(d, x.clashes[0].key, doc([P[0], 'Para two, THEIRS.', P[2]]), x.clashes[0].base);
    assert.equal(scenesOf(d)[0].heading, 'S1 · Mine');
    assert.deepEqual(words(d), ['A note.', 'Para one.', 'Para two, THEIRS.', 'Para three.']);
  });

  test("use the file's keeps a paragraph mine added next to the clash", () => {
    const x = merge(P, [P[0], 'Para two, MINE.', 'Brand new words here.', P[2]], [P[0], 'Para two, THEIRS.', P[2]]);
    assert.equal(x.clashes[0].detail, 'the file has: “Para two, THEIRS.”');
    assert.deepEqual(words(useFiles(x)), ['A note.', 'Para one.', 'Para two, THEIRS.', 'Brand new words here.', 'Para three.']);
  });

  test("use the file's after the file added next to a paragraph mine deleted", () => {
    // Mine edits one and deletes three; the file edits three and adds four.
    const x = merge(P, ['Para one, MINE.', P[1]], [P[0], P[1], 'Para three, THEIRS.', 'Brand new words here.']);
    assert.equal(x.clashes[0].detail, 'the file has: “Para three, THEIRS.”');
    assert.deepEqual(words(x.doc), ['A note.', 'Para one, MINE.', 'Para two.', 'Brand new words here.']);
    const d = useFiles(x);
    assert.deepEqual(words(d), ['A note.', 'Para one, MINE.', 'Para two.', 'Para three, THEIRS.', 'Brand new words here.']);
    assert.ok(sameScriptClash(d, x.theirs, x.clashes[0]));
  });

  test('a clash still held takes in what the file changes next', () => {
    // The file changes again: paragraph three, against the file as last read.
    const next = merge([P[0], 'Para two, THEIRS.', 'Para three, THEIRS.'], words(r.doc).slice(1), [P[0], 'Para two, THEIRS.', 'Para three, AGAIN.'], new Set([r.clashes[0].key]));
    assert.equal(next.clashes.length, 1);
    assert.deepEqual(words(next.doc), ['A note.', 'Para one, MINE.', 'Para two, MINE.', 'Para three, AGAIN.']);
  });
  test("the file's top of the file, which ended the file, keeps its CRLF when this tab's scenes follow it", () => {
    const d = parseScript('# T\r\n\r\n## S1 · A %%scene:a%%\r\n\r\nWords.\r\n');
    takeScriptPart(d, 'preamble', parseScript('# T\r\nIntro'));
    assert.equal(serializeScript(d), '# T\r\nIntro\r\n## S1 · A %%scene:a%%\r\n\r\nWords.\r\n');
  });
  test("the file's whole text brings its lack of a final newline: an edit after doesn't add one", () => {
    const d = parseScript('# T\n\n## S1 · A %%scene:a%%\n\nWords.\n');
    takeScriptPart(d, 'all', parseScript('# T\n\n## S1 · A %%scene:a%%\n\nWords.'));
    scenesOf(d)[0].blocks[0].text = 'Words, edited.';
    assert.equal(serializeScript(d), '# T\n\n## S1 · A %%scene:a%%\n\nWords, edited.');
  });
});

describe('clash names', () => {
  const ladder = { version: 1, id: 'ly-ladder', kind: 'layout', name: 'Ladder of four', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [] } as LibraryDoc;
  const host = (x: number) =>
    ({ ...ladder, id: 'ly-host', name: 'Host', elements: [{ id: 'i1', type: 'instance', ref: 'ly-ladder', x, y: 0, rotation: 0, scale: 1, opacity: 1 }] }) as unknown as LibraryDoc;
  test('an unnamed instance goes by its doc', () => {
    const lib = { layouts: { 'ly-ladder': ladder }, components: {}, templates: {} };
    assert.deepEqual(mergeLibraryDoc(host(0), host(10), host(20), new Set(), lib).clashes.map((c) => c.name), ['Host: Ladder of four']);
    assert.deepEqual(mergeLibraryDoc(host(0), host(10), host(20)).clashes.map((c) => c.name), ['Host: instance']);
  });
});

describe('a clash still waiting takes in what changes meanwhile', () => {
  const at = (x: number, y = 300, opacity = 1) => ({ id: 'r1', type: 'shape', shape: 'rect', x, y, w: 100, h: 100, rotation: 0, scale: 1, opacity });
  const lesson = (el?: object) => ({ version: 1, id: 'L', scenes: { s: { title: 'S', camera: [], cues: {}, elements: el ? [el] : [], timing: { source: 'clock', frames: {}, end: 100, words: 0 } } }, order: ['s'] }) as unknown as LessonDoc;
  const r1 = (d: LessonDoc) => d.scenes.s.elements[0] as unknown as Record<string, number>;
  const again = (c: Clash[]) => [new Set(c.map((x) => x.key)), new Map(c.map((x) => [x.key, x.was]))] as const;
  // Here x is 222; the other tab saved x 111. Then it saves y 777 and opacity 0.3 on the same element.
  const first = mergeLesson(lesson(at(100)), lesson(at(222)), lesson(at(111)));
  const later = lesson(at(111, 777, 0.3));

  test("staging: the other side's later fields go in, and the clash is still x", () => {
    assert.equal(first.clashes.length, 1);
    const [keep, held] = again(first.clashes);
    const r = mergeLesson(lesson(at(111)), first.doc, later, keep, undefined, held);
    assert.deepEqual([r1(r.doc).x, r1(r.doc).y, r1(r.doc).opacity], [222, 777, 0.3]);
    assert.deepEqual(r.clashes.map((c) => [c.detail, c.paths]), [['x: here 222, in the file 111', [['scenes', 's', 'elements', 'r1', 'x']]]]);
    // Either button leaves the other side's y and opacity.
    const d = structuredClone(r.doc);
    for (const c of r.clashes) takeLessonPart(d, c.key, later, c.paths);
    assert.deepEqual([r1(d).x, r1(d).y, r1(d).opacity], [111, 777, 0.3]);
  });

  test("staging: the other side deletes the element meanwhile: the clash says so, and the file's way deletes it", () => {
    const gone = lesson();
    const [keep, held] = again(first.clashes);
    const r = mergeLesson(lesson(at(111)), first.doc, gone, keep, undefined, held);
    assert.deepEqual(r.clashes.map((c) => c.detail), ['deleted in the file']);
    const d = structuredClone(r.doc);
    for (const c of r.clashes) takeLessonPart(d, c.key, gone, c.paths);
    assert.equal(d.scenes.s.elements.length, 0);
    // A clash held from before, with only its field: the file's way still deletes the element, not just the field.
    const old = structuredClone(first.doc);
    takeLessonPart(old, first.clashes[0].key, gone, first.clashes[0].paths);
    assert.equal(old.scenes.s.elements.length, 0);
  });

  test('staging: a field both change again after the clash joins it', () => {
    const [keep, held] = again(first.clashes);
    const mine = structuredClone(first.doc);
    r1(mine).y = 500;
    const r = mergeLesson(lesson(at(111)), mine, later, keep, undefined, held);
    assert.deepEqual(r.clashes[0].paths, [['scenes', 's', 'elements', 'r1', 'x'], ['scenes', 's', 'elements', 'r1', 'y']]);
    assert.equal(r1(r.doc).opacity, 0.3);
  });

  test("staging: a field only this tab changed in the waiting element stays this tab's", () => {
    // Here x 222 and y 500 in one go; the file has x 111. The file then saves opacity 0.3, its y still 300.
    const both = mergeLesson(lesson(at(100)), lesson(at(222, 500)), lesson(at(111)));
    const [keep, held] = again(both.clashes);
    const r = mergeLesson(lesson(at(111)), both.doc, lesson(at(111, 300, 0.3)), keep, undefined, held);
    assert.deepEqual([r1(r.doc).x, r1(r.doc).y, r1(r.doc).opacity], [222, 500, 0.3]);
    assert.deepEqual(r.clashes.map((c) => c.paths), [[['scenes', 's', 'elements', 'r1', 'x']]]);
  });

  test("library: an element's moves restacked both ways still clash when the file saves the doc again", () => {
    const steps = (ids: string[]) => ids.map((id) => ({ id, cue: 'c', set: { x: id.charCodeAt(0) } }));
    const comp = (ids: string[], y = 0) => ({ version: 1, id: 'zz', kind: 'component', name: 'Z', size: { w: 400, h: 400 }, cues: ['c'], params: [], elements: [{ ...at(0, y), steps: steps(ids) }] }) as unknown as LibraryDoc;
    const f = mergeLibraryDoc(comp(['a', 'b', 'c']), comp(['c', 'a', 'b']), comp(['b', 'c', 'a']));
    assert.equal(f.clashes.length, 1);
    const [keep, held] = again(f.clashes);
    const r = mergeLibraryDoc(comp(['b', 'c', 'a']), f.doc, comp(['b', 'c', 'a'], 7), keep, undefined, held);
    assert.equal(r.clashes.length, 1);
    assert.deepEqual((r.doc.elements[0] as unknown as { steps: { id: string }[] }).steps.map((x) => x.id), ['c', 'a', 'b']);
  });

  test('library: the same', () => {
    const comp = (x: number, y = 100, opacity = 1) => ({ version: 1, id: 'zz', kind: 'component', name: 'Z', size: { w: 400, h: 400 }, cues: [], params: [], elements: [{ ...at(x, y, opacity) }] }) as unknown as LibraryDoc;
    const f = mergeLibraryDoc(comp(100), comp(222), comp(111));
    const [keep, held] = again(f.clashes);
    const r = mergeLibraryDoc(comp(111), f.doc, comp(111, 777, 0.3), keep, undefined, held);
    const e = r.doc.elements[0] as unknown as Record<string, number>;
    assert.deepEqual([e.x, e.y, e.opacity], [222, 777, 0.3]);
    assert.deepEqual(r.clashes.map((c) => c.paths), [[['elements', 'r1', 'x']]]);
  });

  test('script: a paragraph both change meanwhile joins the clash; one only the file changes goes in', () => {
    const base = ['Alpha.', 'Bravo.', 'Charlie.'];
    const f = merge(base, ['Alpha, TAB.', 'Bravo.', 'Charlie.'], ['Alpha, FILE.', 'Bravo.', 'Charlie.']);
    assert.equal(f.clashes.length, 1);
    const held = new Map(f.clashes.map((c) => [c.key, c.base!]));
    const keep = new Set(f.clashes.map((c) => c.key));
    const mine = doc(['Alpha, TAB.', 'Bravo, TAB.', 'Charlie.']);
    const file = doc(['Alpha, FILE.', 'Bravo, FILE.', 'Charlie, FILE.']);
    const r = mergeScript(doc(['Alpha, FILE.', 'Bravo.', 'Charlie.']), mine, file, keep, held);
    assert.equal(r.clashes.length, 1);
    assert.match(r.clashes[0].detail!, /Alpha, FILE\..*Bravo, FILE\./);
    assert.deepEqual(words(r.doc), ['A note.', 'Alpha, TAB.', 'Bravo, TAB.', 'Charlie, FILE.']);
    const d = structuredClone(r.doc);
    takeScriptPart(d, r.clashes[0].key, file, r.clashes[0].base);
    assert.deepEqual(words(d), ['A note.', 'Alpha, FILE.', 'Bravo, FILE.', 'Charlie, FILE.']);
  });
});

describe('staging one side moved to another scene (a merge, a split) while the other side edited it', () => {
  type El = { id: string; x?: number; enter?: object };
  const el = ({ id, x = 100, enter }: El) => ({ id, type: 'text', text: id, size: 60, x, y: 100, w: 600, h: 100, rotation: 0, scale: 1, opacity: 1, ...(enter ? { enter } : {}) });
  const scene = (title: string, els: El[]) => ({ title, background: { kind: 'color' }, camera: [], cues: {}, elements: els.map(el), timing: { source: 'clock', frames: {}, end: 100, words: 0 } });
  /** Scene id to its elements. */
  const lesson = (scenes: Record<string, El[]>) => ({ version: 1, id: 'L', scenes: Object.fromEntries(Object.entries(scenes).map(([id, els]) => [id, scene(id.toUpperCase(), els)])), order: Object.keys(scenes) }) as unknown as LessonDoc;
  const ids = (d: LessonDoc) => Object.fromEntries(Object.entries(d.scenes).map(([id, sc]) => [id, sc.elements.map((e) => e.id)]));
  const find = (d: LessonDoc, id: string) => Object.values(d.scenes).flatMap((sc) => sc.elements).filter((e) => e.id === id) as unknown as El[];
  const seam = { cue: 'b1', preset: 'fade' };
  // Here scene b is merged into a: its n1 moves into a, coming on at the seam.
  const base = lesson({ a: [{ id: 'a1' }], b: [{ id: 'n1' }] });
  const merged = lesson({ a: [{ id: 'a1' }, { id: 'n1', enter: seam }] });

  test("the other side's edit goes where the element went, with this side's: no clash", () => {
    const r = mergeLesson(base, merged, lesson({ a: [{ id: 'a1' }], b: [{ id: 'n1', x: 777 }] }));
    assert.deepEqual(r.clashes, []);
    assert.deepEqual(ids(r.doc), { a: ['a1', 'n1'] });
    assert.deepEqual([find(r.doc, 'n1')[0].x, find(r.doc, 'n1')[0].enter], [777, seam]);
  });

  test('the other way round, this tab editing what the file merged: the same', () => {
    const r = mergeLesson(base, lesson({ a: [{ id: 'a1' }], b: [{ id: 'n1', x: 777 }] }), merged);
    assert.deepEqual(r.clashes, []);
    assert.deepEqual([ids(r.doc), find(r.doc, 'n1')[0].x, find(r.doc, 'n1')[0].enter], [{ a: ['a1', 'n1'] }, 777, seam]);
  });

  test('an element the file added to the scene merged away here: kept either way, and the moved one only once', () => {
    const file = lesson({ a: [{ id: 'a1' }], b: [{ id: 'n1', x: 777 }, { id: 'b9' }] });
    const r = mergeLesson(base, merged, file);
    assert.deepEqual(r.clashes.map((c) => [c.key, c.name, c.detail]), [['["scenes","b"]', 'B', 'deleted here; the file added “b9”']]);
    // Waiting, and on Keep mine: what the file added is staging for a scene the script no longer has. The edit went with n1.
    assert.deepEqual(ids(r.doc), { a: ['a1', 'n1'], b: ['b9'] });
    assert.equal(find(r.doc, 'n1')[0].x, 777);
    // Use the file's: its scene b, less what moved into a here (taken in an immer draft, as the store does).
    const d = produce(r.doc, (x) => {
      for (const c of r.clashes) takeLessonPart(x, c.key, file, c.paths);
    });
    assert.deepEqual(ids(d), { a: ['a1', 'n1'], b: ['b9'] });
    // It stays a clash until a button is pressed.
    assert.equal(sameClash(r.doc, file, r.clashes[0]), false);
  });

  test('a scene discarded here that the file changed: the detail names what the file did; Keep mine keeps only what it added', () => {
    const o = lesson({ a: [{ id: 'a1' }], o: [{ id: 'o1' }, { id: 'o2' }] });
    const file = lesson({ a: [{ id: 'a1' }], o: [{ id: 'o1', x: 5 }, { id: 'o2' }, { id: 'b9' }] });
    const r = mergeLesson(o, lesson({ a: [{ id: 'a1' }] }), file);
    assert.deepEqual(r.clashes.map((c) => c.detail), ['deleted here; the file added “b9” and changed “o1”']);
    assert.deepEqual(ids(r.doc), { a: ['a1'], o: ['b9'] });
    const d = structuredClone(r.doc);
    for (const c of r.clashes) takeLessonPart(d, c.key, file, c.paths);
    assert.deepEqual(ids(d), { a: ['a1'], o: ['o1', 'o2', 'b9'] });
  });

  test("a field both changed: the clash is where the element went, and the file's way takes the field there", () => {
    const mine = lesson({ a: [{ id: 'a1' }, { id: 'n1', x: 200, enter: seam }] });
    const file = lesson({ a: [{ id: 'a1' }], b: [{ id: 'n1', x: 777 }] });
    const r = mergeLesson(base, mine, file);
    assert.deepEqual(r.clashes.map((c) => [c.name, c.detail, c.paths]), [['A: “n1”', 'x: here 200, in the file 777', [['scenes', 'a', 'elements', 'n1', 'x']]]]);
    const d = structuredClone(r.doc);
    for (const c of r.clashes) takeLessonPart(d, c.key, file, c.paths);
    assert.deepEqual([ids(d), find(d, 'n1')[0].x, find(d, 'n1')[0].enter], [{ a: ['a1', 'n1'] }, 777, seam]);
    // Settled by a retype here: the clash reads the file's n1 where this tab has it.
    assert.equal(sameClash(d, file, r.clashes[0]), true);
  });

  test('split here into a new scene while the file edits what went: the edit follows it', () => {
    const one = lesson({ a: [{ id: 'a1' }, { id: 'n1' }] });
    const split = lesson({ a: [{ id: 'a1' }], c: [{ id: 'n1', enter: seam }] });
    const r = mergeLesson(one, split, lesson({ a: [{ id: 'a1' }, { id: 'n1', x: 777 }] }));
    assert.deepEqual(r.clashes, []);
    assert.deepEqual([ids(r.doc), find(r.doc, 'n1')[0].x, find(r.doc, 'n1')[0].enter], [{ a: ['a1'], c: ['n1'] }, 777, seam]);
  });
});

describe('a cue each side moved', () => {
  test('to a different paragraph: it stays where this tab put it, once, and the clash says where the file has it', () => {
    const r = merge(['Alpha %%cue:b%% one.', 'Bravo two.', 'Charlie three.'], ['Alpha one.', 'Bravo %%cue:b%% two.', 'Charlie three.'], ['Alpha one.', 'Bravo two.', 'Charlie %%cue:b%% three.']);
    // The file's copy loses the marker only: an approved line keeps its spacing, as the VO lock compares it.
    assert.deepEqual(words(r.doc), ['A note.', 'Alpha one.', 'Bravo %%cue:b%% two.', 'Charlie  three.']);
    assert.equal(r.clashes.length, 1);
    assert.match(r.clashes[0].detail!, /@b is on another word in the file: “Charlie three\.”/);
    assert.deepEqual(words(useFiles(r)), ['A note.', 'Alpha one.', 'Bravo two.', 'Charlie %%cue:b%% three.']);
  });
  test('to the same paragraph: no clash', () => {
    const r = merge(['Alpha %%cue:b%% one.', 'Bravo two.'], ['Alpha one.', 'Bravo %%cue:b%% two.'], ['Alpha one.', 'Bravo %%cue:b%% two.']);
    assert.deepEqual(r.clashes, []);
  });
  // Two scenes; the store's next merge: against the file as last read, the clash held with its agreed scene.
  const two = (one: string[], two = ['Golf seven.']) => parseScript(`# T\n\n## One %%scene:one%%\n\n${one.join('\n\n')}\n\n## Two %%scene:two%%\n\n${two.join('\n\n')}\n`);
  const marked = (d: ScriptDoc) => scenesOf(d).flatMap((x) => x.blocks).filter((b) => b.text.includes('%%cue:b%%')).map((b) => b.text);
  const take = (d: ScriptDoc, cs: Clash[], file: ScriptDoc) => {
    const x = structuredClone(d);
    for (const c of cs) takeScriptPart(x, c.key, file, c.base, c.cues, c.moved);
    return x;
  };
  const again = (last: ScriptDoc, d: ScriptDoc, file: ScriptDoc, cs: Clash[]) =>
    mergeScript(last, d, file, new Set(cs.map((c) => c.key)), new Map(cs.flatMap((c) => (c.base ? [[c.key, c.base] as const] : []))), new Set(cs.flatMap((c) => c.cues ?? [])), new Set(cs.flatMap((c) => c.moved ?? [])));
  const B = two(['Alpha %%cue:b%% one.', 'Bravo two.', 'Charlie three.', 'Delta four.']);
  const F = two(['Alpha one.', 'Bravo two.', 'Charlie %%cue:b%% three.', 'Delta four.']);
  test('the clash waits through the file saving again, in another scene or the same one', () => {
    const r = mergeScript(B, two(['Alpha one.', 'Bravo %%cue:b%% two.', 'Charlie three.', 'Delta four.']), F);
    for (const F2 of [two(['Alpha one.', 'Bravo two.', 'Charlie %%cue:b%% three.', 'Delta four.'], ['Golf seven, FILE.']), two(['Alpha one.', 'Bravo two.', 'Charlie %%cue:b%% three.', 'Delta four, FILE.'])]) {
      const r2 = again(F, r.doc, F2, r.clashes);
      assert.deepEqual(marked(r2.doc), ['Bravo %%cue:b%% two.']);
      assert.equal(r2.clashes.length, 1);
      assert.match(r2.clashes[0].detail!, /@b is on another word in the file: “Charlie three\.”/);
      assert.equal(sameScriptClash(r2.doc, F2, r2.clashes[0]), false);
      assert.deepEqual(marked(take(r2.doc, r2.clashes, F2)), ['Charlie %%cue:b%% three.']);
    }
  });
  test("with a paragraph clash in the same scene: the file's way takes both", () => {
    const F3 = two(['Alpha one.', 'Bravo two.', 'Charlie %%cue:b%% three.', 'Delta four, FILE.']);
    const r = mergeScript(B, two(['Alpha one.', 'Bravo %%cue:b%% two.', 'Charlie three.', 'Delta four, TAB.']), F3);
    const d = take(r.doc, r.clashes, F3);
    assert.deepEqual(marked(d), ['Charlie %%cue:b%% three.']);
    assert.ok(scenesOf(d)[0].blocks.some((b) => b.text === 'Delta four, FILE.'));
  });
  test("this tab's cue on a line of its own: the file's way leaves no blank line where it was", () => {
    const r = mergeScript(B, two(['Alpha one.', 'Bravo two.\n%%cue:b%%\nBravo more.', 'Charlie three.', 'Delta four.']), F);
    assert.deepEqual(scenesOf(take(r.doc, r.clashes, F))[0].blocks.map((b) => b.text).slice(0, 2), ['Alpha one.', 'Bravo two.\nBravo more.']);
  });
  test("a paragraph clash whose file side brings the cue: the file's way takes it off this tab's word", () => {
    const F4 = two(['Alpha one.', 'Bravo two.', 'Charlie %%cue:b%% three.', 'Delta four.']);
    const r = mergeScript(B, two(['Alpha one.', 'Bravo %%cue:b%% two.', 'Charlie three, TAB.', 'Delta four.']), F4);
    assert.ok(r.clashes.length >= 1);
    assert.deepEqual(marked(take(r.doc, r.clashes, F4)), ['Charlie %%cue:b%% three.']);
  });
  test("this tab deleted the scene the file moved the cue into: the file's way brings the scene back and the cue with it", () => {
    const M = two(['Alpha one.', 'Bravo %%cue:b%% two.', 'Charlie three.', 'Delta four.']);
    M.sections = M.sections.filter((x) => !(x.kind === 'scene' && x.id === 'two'));
    const F5 = two(['Alpha one.', 'Bravo two.', 'Charlie three.', 'Delta four.'], ['Golf %%cue:b%% seven.']);
    const r = mergeScript(B, M, F5);
    assert.deepEqual(marked(take(r.doc, r.clashes, F5)), ['Golf %%cue:b%% seven.']);
  });
  test('the clash still waits when this tab fixes a word meanwhile and the file saves again', () => {
    const r = mergeScript(B, two(['Alpha one.', 'Bravo %%cue:b%% two.', 'Charlie three.', 'Delta four.']), F);
    const mine = structuredClone(r.doc);
    const sec = scenesOf(mine)[0];
    sec.blocks = sec.blocks.map((b) => (b.text === 'Charlie three.' ? { ...b, text: 'Charlie, three.' } : b));
    const F2 = { ...F, preamble: `${F.preamble}edited\n` };
    const r2 = again(F, mine, F2, r.clashes);
    assert.equal(marked(take(r2.doc, r2.clashes, F2)).length, 1);
  });
  test("this tab moved the cue onto a paragraph the file reworded: the file's way puts it back on the file's word", () => {
    const B3 = two(['Alpha %%cue:b%% one.', 'Bravo two.', 'Charlie three.']);
    for (const [M, F3] of [
      [two(['Alpha one.', 'Bravo %%cue:b%% two.', 'Charlie three.']), two(['Alpha %%cue:b%% one.', 'Bravo two, FILE.', 'Charlie three.'])],
      [two(['Alpha one.', 'Bravo two.', 'Charlie three.'], ['Golf %%cue:b%% seven.']), two(['Alpha %%cue:b%% one.', 'Bravo two.', 'Charlie three.'], ['Golf seven, FILE.'])],
    ]) {
      const r = mergeScript(B3, M, F3);
      assert.equal(marked(r.doc).length, 1);
      assert.deepEqual(marked(take(r.doc, r.clashes, F3)), ['Alpha %%cue:b%% one.']);
    }
  });
  test("this tab moved the cue into a scene the file deleted: the file's way puts it back on the file's word", () => {
    const M = two(['Alpha one.', 'Bravo two.'], ['Golf %%cue:b%% seven.']);
    const F3 = two(['Alpha %%cue:b%% one.', 'Bravo two.']);
    F3.sections = F3.sections.filter((x) => !(x.kind === 'scene' && x.id === 'two'));
    const r = mergeScript(two(['Alpha %%cue:b%% one.', 'Bravo two.']), M, F3);
    assert.deepEqual(marked(take(r.doc, r.clashes, F3)), ['Alpha %%cue:b%% one.']);
  });
  test('the file moved the cue onto a paragraph this tab reworded: the clash names it, and the file\'s way puts it there', () => {
    const B3 = two(['Alpha %%cue:b%% one.', 'Bravo two.', 'Charlie three.']);
    const F3 = two(['Alpha one.', 'Bravo\n%%cue:b%%\ntwo.', 'Charlie three.']);
    const r = mergeScript(B3, two(['Alpha %%cue:b%% one.', 'Bravo two, TAB.', 'Charlie three.']), F3);
    assert.deepEqual(marked(r.doc), []);
    assert.deepEqual(r.clashes.map((c) => c.cues), [['b']]);
    assert.match(r.clashes[0].detail!, /@b is on no word here; in the file it's on “Bravo two\.”/);
    assert.equal(serializeScript(take(r.doc, r.clashes, F3)), serializeScript(F3));
    // The file then deletes it, the clash still waiting: it doesn't come back.
    const F4 = two(['Alpha one.', 'Bravo two.', 'Charlie three.']);
    assert.deepEqual(marked(again(F3, r.doc, F4, r.clashes).doc), []);
  });
  test("a cue at a line's end comes out with the space before it", () => {
    const B3 = two(['Alpha one. %%cue:b%%', 'Bravo two.']);
    const F3 = two(['Alpha one.', 'Bravo %%cue:b%% two.']);
    const r = mergeScript(B3, two(['Alpha one.', 'Bravo two. %%cue:b%%']), F3);
    assert.equal(serializeScript(take(r.doc, r.clashes, F3)), serializeScript(F3));
  });
  test("the file's way puts a dropped cue back in the file's scene only, never on a blank paragraph", () => {
    // Both scenes read "Golf seven." The file keeps @b on scene two's; this tab moved it onto Bravo, which the file reworded.
    const B3 = two(['Alpha one.', 'Bravo two.', 'Golf seven.'], ['%%cue:b%% Golf seven.']);
    const M = two(['Alpha one.', 'Bravo %%cue:b%% two.', 'Golf seven.'], ['Golf seven.']);
    const F3 = two(['Alpha one.', 'Bravo two, FILE.', 'Golf seven.'], ['%%cue:b%% Golf seven.']);
    const r = mergeScript(B3, M, F3);
    const d = take(r.doc, r.clashes, F3);
    assert.deepEqual(scenesOf(d).map((x) => x.blocks.filter((b) => b.text.includes('%%cue:b%%')).map((b) => b.text)), [[], ['%%cue:b%% Golf seven.']]);
  });
  test('a lost cue stays named while the clash waits through the file saving again', () => {
    const B3 = two(['Alpha %%cue:b%% one.', 'Bravo two.', 'Charlie three.']);
    const F3 = two(['Alpha one.', 'Bravo %%cue:b%% two.', 'Charlie three.']);
    const r = mergeScript(B3, two(['Alpha %%cue:b%% one.', 'Bravo two, TAB.', 'Charlie three.']), F3);
    const F4 = two(['Alpha one.', 'Bravo %%cue:b%% two.', 'Charlie three.'], ['Golf seven, FILE.']);
    const r2 = again(F3, r.doc, F4, r.clashes);
    assert.deepEqual(r2.clashes.map((c) => c.cues), [['b']]);
    assert.match(r2.clashes[0].detail!, /@b is on no word here/);
  });
  test("the file's way takes a cue off this tab's copy of a line as the file has that line, though another line differs", () => {
    // The author typed @b out of the line Alpha and onto Golf; this tab had put its own @d on a line of its own above.
    const B3 = two(['Alpha %%cue:b%% one.', 'Bravo two.'], ['Golf seven.']);
    const M = two(['%%cue:d%%\nAlpha %%cue:b%% one.', 'Bravo two.'], ['Golf seven.']);
    const F3 = two(['Alpha one.', 'Bravo two.'], ['Golf %%cue:b%% seven.']);
    const r = mergeScript(B3, M, F3);
    const c = r.clashes.find((x) => x.cues?.includes('b'))!;
    const d = structuredClone(r.doc);
    takeScriptPart(d, c.key, F3, c.base, c.cues, c.moved);
    assert.equal(scenesOf(d)[0].blocks.find((x) => x.text.includes('Alpha'))!.text, '%%cue:d%%\nAlpha one.');
  });
  test("this tab deleted the paragraph the file then cues: the file's way brings it back with the cue, as the clash says", () => {
    const B3 = two(['Alpha %%cue:b%% one.', 'Bravo two.']);
    const F3 = two(['Alpha one, FILE.', 'Bravo two.'], ['Golf %%cue:b%% seven.']);
    const r = mergeScript(B3, two(['Bravo two.']), F3);
    // The author puts @b back on Alpha as it was.
    const F4 = two(['Alpha %%cue:b%% one.', 'Bravo two.']);
    const r2 = again(F3, r.doc, F4, r.clashes);
    const c = r2.clashes.find((x) => x.cues?.includes('b'))!;
    assert.match(c.detail!, /@b is on no word here/);
    assert.deepEqual(marked(take(r2.doc, [c], F4)), ['Alpha %%cue:b%% one.']);
  });
  describe('this tab edits words while the cue clash waits', () => {
    // The file moves @b onto Charlie; this tab has it on Bravo. The clash keeps Charlie here with the marker out.
    const B3 = two(['Alpha %%cue:b%% one.', 'Bravo two.', 'Charlie three.', 'Delta four.']);
    const F3 = two(['Alpha one.', 'Bravo two.', '%%cue:b%% Charlie three.', 'Delta four.']);
    const r = mergeScript(B3, two(['Alpha one.', 'Bravo %%cue:b%% two.', 'Charlie three.', 'Delta four.']), F3);
    const edited = (from: string, to: string) => {
      const d = structuredClone(r.doc);
      for (const b of scenesOf(d)[0].blocks) b.text = b.text.replace(from, to);
      return d;
    };
    const vo = (d: ScriptDoc) => scenesOf(d)[0].blocks.map((b) => b.text);
    test('the clash is a cue clash', () => {
      assert.deepEqual(r.clashes.map((c) => [c.cues, c.moved]), [[['b'], ['b']]]);
    });
    test("the file's way puts the cue on the file's word and keeps this tab's words there", () => {
      const d = take(edited('Charlie three.', 'Charlie, three.'), r.clashes, F3);
      assert.deepEqual(vo(d), ['Alpha one.', 'Bravo two.', '%%cue:b%% Charlie, three.', 'Delta four.']);
      assert.ok(sameScriptClash(d, F3, r.clashes[0]));
      // This tab moving the cue onto that word itself, as the editor places it, settles the clash.
      const own = edited(' Charlie three.', ' %%cue:b%%Charlie, three.');
      for (const b of scenesOf(own)[0].blocks) b.text = b.text.replace('Bravo %%cue:b%% two.', 'Bravo two.');
      assert.ok(sameScriptClash(own, F3, r.clashes[0]));
    });
    test('a word this tab changes elsewhere in the scene stays', () => {
      const d = take(edited('Delta four.', 'Delta, four.'), r.clashes, F3);
      assert.deepEqual(vo(d), ['Alpha one.', 'Bravo two.', '%%cue:b%% Charlie three.', 'Delta, four.']);
    });
    test("this tab didn't touch the paragraph, or changed only its spacing: the file's paragraph exactly", () => {
      for (const d of [r.doc, edited(' Charlie three.', 'Charlie   three.')]) assert.equal(vo(take(d, r.clashes, F3))[2], '%%cue:b%% Charlie three.');
    });
    test("the cue goes on the file's word when this tab adds words before it, and as the file has it in a line this tab left alone", () => {
      assert.equal(vo(take(edited(' Charlie three.', 'So Charlie three.'), r.clashes, F3))[2], 'So %%cue:b%% Charlie three.');
      const B4 = two(['Alpha %%cue:b%% one.', 'Bravo two.', 'Charlie three.\nCharlie more.']);
      const F4 = two(['Alpha one.', 'Bravo two.', 'Charlie %%cue:b%% three.\nCharlie more.']);
      const r4 = mergeScript(B4, two(['Alpha one.', 'Bravo %%cue:b%% two.', 'Charlie three.\nCharlie more.']), F4);
      const d = structuredClone(r4.doc);
      for (const b of scenesOf(d)[0].blocks) b.text = b.text.replace('Charlie more.', 'Charlie, more.');
      assert.deepEqual(vo(take(d, r4.clashes, F4)), ['Alpha one.', 'Bravo two.', 'Charlie %%cue:b%% three.\nCharlie, more.']);
    });
    test('the file saving again while it waits: still the cue clash, and the file\'s way still keeps the word', () => {
      const d = edited('Charlie three.', 'Charlie, three.');
      const F4 = two(['Alpha one.', 'Bravo two.', '%%cue:b%% Charlie three.', 'Delta four.'], ['Golf seven, FILE.']);
      const r4 = again(F3, d, F4, r.clashes);
      assert.deepEqual(r4.clashes.map((c) => [c.cues, c.moved, c.detail]), r.clashes.map((c) => [c.cues, c.moved, c.detail]));
      assert.deepEqual(vo(take(r4.doc, r4.clashes, F4)), ['Alpha one.', 'Bravo two.', '%%cue:b%% Charlie, three.', 'Delta four.']);
    });
    /** The file moves @b from Alpha onto `para` as `filePara`, this tab onto Bravo; then this tab edits `para` (`edit`). Use the file's. */
    const settle = (para: string, filePara: string, edit: (t: string) => string) => {
      const F = two(['Alpha one.', 'Bravo two.', filePara]);
      const x = mergeScript(two(['Alpha %%cue:b%% one.', 'Bravo two.', para]), two(['Alpha one.', 'Bravo %%cue:b%% two.', para]), F);
      const d = structuredClone(x.doc);
      scenesOf(d)[0].blocks[2].text = edit(scenesOf(d)[0].blocks[2].text);
      return vo(take(d, x.clashes, F))[2];
    };
    test('a twin of the paragraph the file cued is not taken for it', () => {
      // This tab edits the twin.
      const F5 = two(['Pass.', 'Alpha one.', '%%cue:b%%Pass.', 'Delta four.']);
      const r5 = mergeScript(two(['Pass.', 'Alpha %%cue:b%% one.', 'Pass.', 'Delta four.']), two(['Pass.', 'Alpha one.', 'Pass.', 'Delta %%cue:b%%four.']), F5);
      const d = structuredClone(r5.doc);
      scenesOf(d)[0].blocks[0].text = 'Pass, then.';
      assert.deepEqual(vo(take(d, r5.clashes, F5)), ['Pass, then.', 'Alpha one.', '%%cue:b%%Pass.', 'Delta four.']);
      // This tab's edit of the twin, a paragraph clash the file's way loses, doesn't move into the file's cued one.
      const F6 = two(['Pass now, FILE.', '%%cue:b%%Pass now.', 'Alpha one.']);
      const r6 = mergeScript(two(['Pass now.', 'Pass now.', 'Alpha %%cue:b%% one.']), two(['Pass now, MINE.', 'Pass now.', '%%cue:b%%Alpha one.']), F6);
      assert.deepEqual(vo(take(r6.doc, r6.clashes, F6)), ['Pass now, FILE.', '%%cue:b%%Pass now.', 'Alpha one.']);
    });
    test("a line this tab left alone is the file's line, with another cue or the new-VO tag before the marker too", () => {
      const TAG = '[NEW VO: not approved]';
      for (const [para, filePara] of [
        ['Charlie %%cue:x%% three.\nCharlie more.', 'Charlie %%cue:x%% %%cue:b%% three.\nCharlie more.'],
        [`${TAG} Charlie three.\nCharlie more.`, `${TAG} %%cue:b%% Charlie three.\nCharlie more.`],
      ])
        assert.equal(settle(para, filePara, (t) => t.replace('Charlie more.', 'Charlie, more.')), filePara.replace('Charlie more.', 'Charlie, more.'));
    });
    test('the cue keeps its word when words around it repeat, and stays after the last word', () => {
      assert.equal(settle('One two three two four.', 'One two %%cue:b%%three two four.', () => 'Two two three four.'), 'Two two %%cue:b%%three four.');
      assert.equal(settle('Then go.', 'Then go. %%cue:b%%', () => 'Then go, go.'), 'Then go, go. %%cue:b%%');
    });
    test("a paragraph this tab rewrote is no edit of the file's: the file's way, as before, and the same if taken again", () => {
      const F7 = two(['stone a a stone', '%%cue:b%% the a', 'Alpha, bravo a.']);
      const r7 = mergeScript(two(['stone a a stone', 'the a', 'Alpha, bravo a. %%cue:b%%']), two(['stone %%cue:b%% a a stone', 'the a', 'Alpha, bravo a.']), F7);
      const d = structuredClone(r7.doc);
      scenesOf(d)[0].blocks[1].text = " The don't;";
      const once = take(d, r7.clashes, F7);
      assert.equal(serializeScript(take(once, r7.clashes, F7)), serializeScript(once));
      assert.ok(sameScriptClash(once, F7, r7.clashes[0]));
    });
  });
  test("moved into another scene by the file: the file's way takes it out of this tab's scene", () => {
    const r = mergeScript(B, two(['Alpha one.', 'Bravo %%cue:b%% two.', 'Charlie three.', 'Delta four.']), two(['Alpha one.', 'Bravo two.', 'Charlie three.', 'Delta four.'], ['Golf %%cue:b%% seven.']));
    assert.deepEqual(marked(r.doc), ['Bravo %%cue:b%% two.']);
    assert.deepEqual(marked(take(r.doc, r.clashes, two(['Alpha one.', 'Bravo two.', 'Charlie three.', 'Delta four.'], ['Golf %%cue:b%% seven.']))), ['Golf %%cue:b%% seven.']);
  });
});

describe('twin paragraphs (the same words) are told apart by where they stand', () => {
  const X = "Let's look.";
  test('a cue each side moved, one onto a twin: four paragraphs still, and a cue clash, not paragraphs the file removed', () => {
    const r = merge([`%%cue:b%%${X}`, 'Middle.', X, 'End.'], [X, 'Middle.', X, 'End %%cue:b%%now.'], [X, 'Middle.', `%%cue:b%%${X}`, 'End.']);
    assert.deepEqual(words(r.doc), ['A note.', X, 'Middle.', X, 'End %%cue:b%%now.']);
    assert.deepEqual(r.clashes.map((c) => c.cues), [['b']]);
    assert.doesNotMatch(r.clashes[0].detail!, /removed/);
    assert.deepEqual(words(useFiles(r)), ['A note.', X, 'Middle.', `%%cue:b%%${X}`, 'End now.']);
  });
  test("the same with the cue inside the twin's words: use the file's is the file's scene", () => {
    const Y = 'stone, the';
    const r = merge([`%%cue:b%%${Y}`, 'cart the the', Y, 'cart charlie charlie delta three.'], [Y, 'cart the the', Y, 'cart charlie charlie delta %%cue:b%%three.'], [Y, 'cart the the', 'stone, %%cue:b%%the', 'cart charlie charlie delta three.']);
    assert.equal(words(r.doc).length, 5);
    assert.deepEqual(words(useFiles(r)), words(r.theirs));
  });
  test('three or more twins: edits on both sides keep every paragraph and every edit', () => {
    const [A, E] = ['Again.', 'Again, edited.'];
    const a = merge([A, A, A, A], [E, A, E, A], [A, A, A, E]);
    assert.deepEqual(a.clashes, []);
    assert.deepEqual(words(a.doc), ['A note.', E, A, E, E]);
    const b = merge([A, 'Middle.', A, A, A], [A, 'Middle, edited.', A, E, A], [A, 'Middle.', A, A, E]);
    assert.deepEqual(b.clashes, []);
    assert.deepEqual(words(b.doc), ['A note.', A, 'Middle, edited.', A, E, E]);
  });
  test("a twin both changed is a clash, not this tab's edit put on the other twin", () => {
    const A = 'Again.';
    const r = merge([A, `${A} %%cue:b%%`, X, A], [A, `${A} %%cue:b%%`, X, 'Again, mine.'], [A, A, "Let's %%cue:b%%look.", `${A} %%cue:c%%`]);
    assert.equal(r.clashes.length, 1);
    assert.deepEqual(words(r.doc), ['A note.', A, A, "Let's %%cue:b%%look.", 'Again, mine.']);
    assert.deepEqual(words(useFiles(r)), words(r.theirs));
  });
  test('a cue each side moved onto twins that then read the same: a cue clash, and the cue once', () => {
    const T = 'The end.';
    const r = merge([T, T, '%%cue:b%%Again.', T], ['The end, mine.', `%%cue:b%%${T}`, 'Again.', T], [T, T, 'Again.', `%%cue:b%%${T}`]);
    assert.deepEqual(words(r.doc), ['A note.', 'The end, mine.', `%%cue:b%%${T}`, 'Again.', T]);
    assert.deepEqual(r.clashes.map((c) => c.cues), [['b']]);
    assert.deepEqual(words(useFiles(r)), ['A note.', 'The end, mine.', T, 'Again.', `%%cue:b%%${T}`]);
  });
});

describe("the banner's quote of a long paragraph", () => {
  const RECAP = 'So to recap. Entry price is how you pay. Rate is what you get back for each coin. When you plan a turn, count both, and pick the line that gets the most out of your fund.';
  test('is the part around the first words the file changed, not the start', () => {
    // This tab added a line at the end; the file changed the paragraph's last words.
    const r = merge([`${RECAP} Try it in your next game.`], [`${RECAP} Try it in your next game. Good luck.`], [`${RECAP} Try it in your next three games.`]);
    assert.equal(r.clashes.length, 1);
    assert.equal(r.clashes[0].detail, 'the file has: “…is what you get back for each coin. When you plan a turn, count both, and pick the line that gets the most out of your fund. Try it in your next three games.”');
  });
  test('cut on both sides when the change is in the middle', () => {
    const long = `${RECAP} ${RECAP}`;
    const r = merge([long], [`${long} Good luck.`], [long.replace('count both', 'count every coin')]);
    const d = r.clashes[0].detail!;
    assert.match(d, /^the file has: “…\S.*count every coin.*\S…”$/);
    assert.ok(d.length <= 'the file has: “……”'.length + 160, d);
  });
  test('as short as it was, quoted whole', () => {
    const r = merge(['Try it in your next game.'], ['Try it in your next game. Good luck.'], ['Try it in your next three games.']);
    assert.equal(r.clashes[0].detail, 'the file has: “Try it in your next three games.”');
  });
});

describe('a paragraph count neither side made is a clash', () => {
  test("a paragraph added that is the other side's edit of the one beside it: taken once, unless that leaves a count neither side made", () => {
    const N = 'Para two, new.';
    // The file's edit of Para two is the paragraph this tab added: taken once, as before.
    const a = merge(P, [P[0], N, P[1], P[2]], [P[0], N, P[2]]);
    assert.deepEqual(a.clashes, []);
    assert.deepEqual(words(a.doc), ['A note.', P[0], N, P[2]]);
    // This tab also added Para four: taking it once would leave four paragraphs, where this tab has five and the file three.
    const b = merge(P, [P[0], N, P[1], P[2], 'Para four.'], [P[0], N, P[2]]);
    assert.deepEqual(b.clashes.map((c) => c.detail), [`the file has: “${N}”`]);
    assert.deepEqual(words(b.doc), ['A note.', P[0], N, P[1], P[2], 'Para four.']);
    assert.deepEqual(words(useFiles(b)), ['A note.', P[0], N, P[2], 'Para four.']);
  });
});

describe("the file's bytes for a scene this tab changed are kept where the file changed no words", () => {
  // A note as typed, then the author gives its `>` a space in another editor: bytes only, the same words.
  const F0 = '# T\n\n## S1 · A %%scene:a%%\n\n>note one\n\nFirst paragraph.\n\nSecond paragraph.\n\n## S2 · B %%scene:b%%\n\nOther.\n';
  const fmt = (t: string) => t.replace('>note one', '> note one');
  const edit = (d: ScriptDoc, text: string) => {
    const x = structuredClone(d);
    scenesOf(x)[0].blocks[2].text = text;
    return x;
  };
  test('an edit here waiting to save, and a reformat in the file: the save writes the reformat back as the file has it', () => {
    const base = parseScript(F0);
    const r = mergeScript(base, edit(base, 'Second paragraph, edited.'), parseScript(fmt(F0)));
    assert.deepEqual(r.clashes, []);
    assert.equal(serializeScript(r.doc), fmt(F0).replace('Second paragraph.', 'Second paragraph, edited.'));
  });
  test('an undo step rebased on a reformat in the file keeps the reformat', () => {
    const P0 = parseScript(F0);
    const F1 = serializeScript(edit(P0, 'Second paragraph, edited.'));
    const r = mergeScript(parseScript(F1), P0, parseScript(fmt(F1)));
    assert.deepEqual(r.clashes, []);
    assert.equal(serializeScript(r.doc), fmt(F0));
  });
  test('the same edit on both sides, with bytes the file changed beside it: the file as it is', () => {
    const base = parseScript(F0);
    const theirs = parseScript(fmt(F0).replace('Second paragraph.', 'Second paragraph, edited.'));
    const r = mergeScript(base, edit(base, 'Second paragraph, edited.'), theirs);
    assert.deepEqual(r.clashes, []);
    assert.equal(serializeScript(r.doc), serializeScript(theirs));
  });
  test('an empty paragraph added here, and a reformat in the file: the reformat is kept', () => {
    const base = parseScript(F0);
    const mine = structuredClone(base);
    scenesOf(mine)[0].blocks.push({ kind: 'vo', text: '' });
    const r = mergeScript(base, mine, parseScript(fmt(F0)));
    assert.deepEqual(r.clashes, []);
    assert.equal(serializeScript(r.doc), fmt(F0));
  });
});

describe('a scene merged into another here keeps its bytes through a merge with the file', () => {
  // Scene B, with a note as typed and an old escape, merged into A here; meanwhile the file edits A's paragraph.
  const F0 = '# T\n\n## S1 · A %%scene:a%%\n\nFirst paragraph.\n\nSecond paragraph.\n\n## S2 · B %%scene:b%%\n\n>No space.\n\n\\1. Paint the blue.\n';
  const mergeHere = (d: ScriptDoc) => {
    const x = structuredClone(d);
    const [a, b] = scenesOf(x);
    a.blocks.push(...b.blocks);
    mergeRaw(a, b);
    x.sections = x.sections.filter((s) => s !== b);
    return x;
  };
  test('both sides changed scene A, no clash: what B brought keeps its bytes', () => {
    const base = parseScript(F0);
    const mine = mergeHere(base);
    scenesOf(mine)[0].blocks[0].text = 'First paragraph, mine.';
    const r = mergeScript(base, mine, parseScript(F0.replace('Second paragraph.', 'Second paragraph, theirs.')));
    assert.deepEqual(r.clashes, []);
    assert.equal(
      serializeScript(r.doc),
      '# T\n\n## S1 · A %%scene:a%%\n\nFirst paragraph, mine.\n\nSecond paragraph, theirs.\n\n>No space.\n\n\\1. Paint the blue.\n',
    );
  });
});
