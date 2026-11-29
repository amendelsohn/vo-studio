// Editor actions against the real store: scenes merged, split and restructured. Run from the package folder:
//   node scripts/test.mjs actions-scenes
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import type { CueRef, DocElement, LessonDoc, SceneDoc } from '../../src/doc/types.ts';
import { A, F, LK, MD, O, S, SO, ST, SY, VOO, base, doc, gauge, lesson, noLibrary, opener, poster, sc, scene, type GaugeEl } from './actions-fixtures.ts';

let flash = '';
const open = opener((m) => void (flash = m));

beforeEach(() => {
  flash = '';
});

describe('scenes merged or split: in the file, only the heading that goes or comes changes', () => {
  const run = (md: string, op: (d: never) => unknown) => {
    const d = { script: MD.parseScript(md), lesson: null };
    assert.ok(op(d as never));
    return MD.serializeScript(d.script);
  };
  // A note as typed, with no space after its `>`, an indented line and a bare `>` line, two blank lines, an old escape.
  const body = '>No space.\n  > Indented.\n\n>\n\n\n\\1. Count to ten.\n';
  test('merged into the scene before: its heading and the blank line under it go, and the rest keeps its bytes', () => {
    const md = `## S1 · A %%scene:a%%\n\nOne.\n\n## S2 · B %%scene:b%%\n\n${body}\n## S3 · C %%scene:c%%\n\nThree.\n`;
    assert.equal(
      run(md, (d) => SO.mergeIntoPrevious(d, 'b')),
      md.replace('## S2 · B %%scene:b%%\n\n', '').replace('S3 · C', 'S2 · C'),
    );
    // The scene that ends the file, with its own line endings.
    const crlf = `## S1 · A %%scene:a%%\n\nOne.\n\n## S2 · B %%scene:b%%\r\n\r\n${body.replace(/\n/g, '\r\n')}`;
    assert.equal(run(crlf, (d) => SO.mergeIntoPrevious(d, 'b')), crlf.replace('## S2 · B %%scene:b%%\r\n\r\n', ''));
  });
  test('merged into a scene whose last paragraph runs into the heading: a blank line goes between, and the rest keeps its bytes', () => {
    const md = `## S1 · A %%scene:a%%\n\nOne.\n  \nTwo.\n## S2 · B %%scene:b%%\n\n${body}`;
    assert.equal(run(md, (d) => SO.mergeIntoPrevious(d, 'b')), md.replace('## S2 · B %%scene:b%%\n\n', '\n'));
  });
  test('split: the new heading and a blank line come in, and what went keeps its bytes', () => {
    const md = `## S1 · A %%scene:a%%\n\nOne.\n\n${body}`;
    assert.equal(
      run(md, (d) => SO.splitScene(d, 'a', 1, { id: 'n', title: 'New' })),
      md.replace('One.\n\n', 'One.\n\n## S2 · New %%scene:n%%\n\n'),
    );
  });
  test('the last scene split, over a rule and Open flags: the new scene goes above the rule', () => {
    const md = '## S1 · A %%scene:a%%\n\nOne.\n\n> A note.\n\nTwo.\n\n---\n\n## Open flags\n\n- A flag.\n';
    assert.equal(
      run(md, (d) => SO.splitScene(d, 'a', 1, { id: 'n', title: 'New' })),
      md.replace('One.\n\n', 'One.\n\n## S2 · New %%scene:n%%\n\n'),
    );
  });
  test('merged after a save that took a merge in: the doc the editor goes on with writes the file as saved', () => {
    const md = `## S1 · A %%scene:a%%\n\nOne.\n\n## S2 · B %%scene:b%%\n\n${body}\n## S3 · C %%scene:c%%\n\nThree.\n`;
    const d = { script: MD.parseScript(md), lesson: null };
    SO.mergeIntoPrevious(d as never, 'b');
    MD.scenesOf(d.script)[0].blocks.push({ kind: 'vo', text: '' });
    const saved = MD.serializeScript(d.script);
    const next = MD.mergeParsed(d.script, MD.parseScript(saved));
    assert.equal(MD.scenesOf(next)[0].merged, undefined);
    assert.equal(MD.serializeScript(next), saved);
  });
});

describe('scenes restructured: where their staging goes', () => {
  const txt = (id: string, enter?: string, extra: Partial<DocElement> = {}) =>
    ({ id, type: 'text', x: 960, y: 540, w: 400, h: 80, ...base, text: id, ...(enter ? { enter: { cue: enter, preset: 'rise' } } : {}), ...extra }) as unknown as DocElement;
  /** A lesson with its script, synced as the editor keeps them, open in Script on its first scene. */
  const openScript = (md: string, staging: (l: LessonDoc) => void = () => undefined, at: Record<string, unknown> = {}) => {
    const script = MD.parseScript(md);
    const l = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
    SY.syncLesson(l, script, () => undefined);
    staging(l);
    SY.syncLesson(l, script, () => undefined);
    open(l, { mode: 'script', approvals: {}, locked: false, ...at });
    S.useStore.setState({ doc: { ...doc(), script }, past: [], future: [] } as never);
  };
  const blocks = (id: string) => MD.scenesOf(doc().script!).find((x) => x.id === id)?.blocks.map((b) => b.text);
  const steps = () => S.useStore.getState().past.length;
  /** The cues on a scene's shelf: in its cue list, not placed in its VO. */
  const shelf = (id: string) => Object.keys(sc(id).cues).filter((c) => !(c in sc(id).timing.frames));

  const TWO = `# L

## S1 · Pricing a poster %%scene:one%%

> One.

Here is a %%cue:row%%row of four. It %%cue:posters%%costs three.

## S2 · Stacking up %%scene:two%%

> Two.

Now the other side %%cue:turns%%turns up four.

We %%cue:stack%%stack up two %%cue:posters%%posters.

## S3 · Last %%scene:three%%

Three words here.
`;
  const staged = (l: LessonDoc) => {
    l.scenes.one.elements.push(txt('h', 'row'), txt('title1'), txt('c1', 'posters'));
    l.scenes.one.camera.push({ id: 'k1', cue: 'row', x: 700, y: 400, zoom: 2 });
    l.scenes.two.elements.push(txt('h', 'turns'), txt('bar', 'stack'), txt('title2'), txt('c2', 'posters'));
    l.scenes.two.cues.turns = { offset: -6 };
  };
  /** The author deletes S2's heading in Obsidian: its paragraphs run on in S1. */
  const dropHeading = () =>
    S.useStore.getState().edit((d) => {
      d.script = MD.parseScript(MD.serializeScript(d.script!).replace(/\n## S2 · Stacking up %%scene:two%%\n/, '\n'));
    });

  test('Delete on a scene with nothing staged leaves no staging behind to discard; one with staging keeps it', () => {
    openScript(TWO, staged);
    SO.removeScene('three');
    assert.equal(doc().lesson!.scenes.three, undefined);
    assert.deepEqual(SO.orphansOf(doc()), []);
    // One step: Ctrl+Z brings the scene back with its cue settings.
    S.useStore.getState().undo();
    assert.deepEqual(MD.scenesOf(doc().script!).map((s) => s.id), ['one', 'two', 'three']);
    assert.ok(doc().lesson!.scenes.three);
    SO.removeScene('two');
    assert.deepEqual(SO.orphansOf(doc()).map((o) => [o.id, SO.stagedText(o)]), [['two', '4 elements']]);
  });

  test('a block moved into the scene before, then its old scene deleted: the save writes the block as the file had it', () => {
    openScript('# L\n\n## S1 · A %%scene:a%%\n\nAlpha.\n\n## S2 · B %%scene:b%%\n\n  > Indented note.\n\nBeta.\n');
    S.useStore.getState().edit((d) => void VOO.moveBlockAcross(d, 'b', 0, -1));
    SO.removeScene('b');
    assert.equal(MD.serializeScript(doc().script!), '# L\n\n## S1 · A %%scene:a%%\n\nAlpha.\n\n  > Indented note.\n');
    // Ctrl+Z brings the scene back, and the block is written as it was there too.
    S.useStore.getState().undo();
    assert.match(MD.serializeScript(doc().script!), /\n {2}> Indented note\.\n\n## S2 · B %%scene:b%%\n\nBeta\.\n$/);
  });

  describe("a scene added with a deleted one's title: an id of its own, not the video settings the old id left", () => {
    const RECAP = `# L

## S1 · Pricing a poster %%scene:one%%

Here is a %%cue:row%%row of four.

## S2 · Recap %%scene:recap%%

So to recap.
`;
    // In Video mode: Recap left out of the test render, a wipe set into it, a coded clip before it, and an outro.
    const video = (l: LessonDoc) =>
      Object.assign(l.video, { outro: 'demo.outro', exclude: ['recap'], transitions: { recap: { kind: 'wipe', dur: 40, direction: 'from-left' } }, inserts: [{ id: 'ins1', ref: 'comp:demo.open', before: 'recap' }] });
    const flow = () => F.flowOf(doc().lesson!).map((c) => (c.transition ? `${c.ref} (${c.transition.kind})` : c.ref));
    /** The heading typed again in Obsidian, with no marker. */
    const typed = () =>
      S.useStore.getState().edit((d) => {
        d.script = MD.parseScript(RECAP.replace(/## S2 · Recap %%scene:recap%%\n\nSo to recap\./, '## S2 · Recap\n\nA new recap.'));
      });

    test('+ Scene after Delete on it with nothing staged', async () => {
      openScript(RECAP, video);
      SO.removeScene('recap');
      assert.equal(doc().lesson!.scenes.recap, undefined);
      // As askScene picks it.
      const id = await SY.newSceneId('Recap', doc().lesson, doc().script!);
      assert.equal(id, 'recap-2');
      SO.insertScene('one', { id, title: 'Recap' });
      assert.deepEqual(flow(), ['one', 'recap-2', 'comp:demo.outro']);
    });

    test('a heading typed in Obsidian after Delete on it with nothing staged', () => {
      openScript(RECAP, video);
      SO.removeScene('recap');
      typed();
      assert.deepEqual(doc().lesson!.order, ['one', 'recap-2']);
      assert.deepEqual(flow(), ['one', 'recap-2', 'comp:demo.outro']);
    });

    test('either, after its staging was discarded', async () => {
      openScript(RECAP, (l) => {
        video(l);
        l.scenes.recap.elements.push(txt('r', 'row'));
      });
      SO.removeScene('recap');
      assert.deepEqual(SO.orphansOf(doc()).map((o) => o.id), ['recap']);
      SO.discardOrphan('recap');
      assert.equal(doc().lesson!.scenes.recap, undefined);
      assert.equal(await SY.newSceneId('Recap', doc().lesson, doc().script!), 'recap-2');
      typed();
      assert.deepEqual(flow(), ['one', 'recap-2', 'comp:demo.outro']);
    });
  });

  test('a heading deleted in the file: the notice names the scene, counts its staging, and finds where its cues went', () => {
    openScript(TWO, staged);
    dropHeading();
    const o = SO.orphansOf(doc());
    assert.deepEqual(o, [{ id: 'two', title: 'S2 · Stacking up', elements: 4, shots: 0, home: 'one' }]);
    assert.equal(SO.orphanName(o[0]), '“Stacking up” (was S2)');
    assert.equal(SO.stagedText(o[0]), '4 elements');
  });

  test('Move its staging: its elements play where their cues are now, as one undo step', () => {
    openScript(TWO, staged);
    dropHeading();
    const before = doc();
    const n = steps();
    SO.moveOrphan('two');
    assert.equal(doc().lesson!.scenes.two, undefined);
    assert.deepEqual(SO.orphansOf(doc()), []);
    const one = sc('one');
    const moved = one.elements.slice(3);
    // The id S1 has already is made fresh, as a paste's is; the others keep theirs.
    assert.notEqual(moved[0].id, 'h');
    assert.deepEqual(moved.slice(1).map((e) => e.id), ['bar', 'title2', 'c2']);
    assert.equal(moved[0].enter?.cue, 'turns');
    assert.ok(one.timing.frames.turns !== undefined && one.timing.frames.stack !== undefined);
    // Its offset came with the cue.
    assert.deepEqual(one.cues.turns, { offset: -6 });
    // Both scenes' staging was timed to @posters: what came in gets a name of its own, as a template's second copy does.
    // The file has @posters twice now; the second came with S2's paragraphs and timed nothing, so it takes that name.
    assert.equal(moved[3].enter?.cue, 'posters-2');
    assert.deepEqual(blocks('one')?.slice(-1), ['We %%cue:stack%%stack up two %%cue:posters-2%%posters.']);
    assert.ok(one.timing.frames['posters-2'] > one.timing.frames.stack);
    // The seam is its first cue in S1: what it had from its start comes on there, and what S1 still showed leaves.
    assert.deepEqual(moved[2].enter, { cue: 'turns', preset: 'fade' });
    assert.deepEqual(one.elements.slice(0, 3).map((e) => e.exit?.cue), ['turns', 'turns', 'turns']);
    // S1's camera was pushed in by then: the full stage again at the seam.
    assert.deepEqual({ ...one.camera.at(-1), id: '' }, { id: '', cue: 'turns', x: 960, y: 540, zoom: 1 });
    assert.equal(
      flash,
      "4 elements from “Stacking up” (was S2) play in S1 now. S1's own staging is timed to @posters too, so what came in plays on @posters-2. S1's VO had @posters twice: the second is @posters-2 now. " +
        '1 element on from its start comes on at @turns, where it began. 3 elements S1 still showed there leave at @turns.',
    );
    assert.equal(steps(), n + 1);
    S.useStore.getState().undo();
    assert.equal(doc(), before);
  });

  test("the seam is where its paragraphs begin, not S1's own cue of a name S2's VO has too", () => {
    // S2's @posters is cued in Script but nothing is staged on it yet: no rename takes the second @posters.
    openScript(TWO, (l) => {
      l.scenes.one.elements.push(txt('h', 'row'), txt('title1'));
      l.scenes.two.elements.push(txt('w', 'turns'), txt('bar', 'stack'), txt('title2'));
    });
    dropHeading();
    SO.moveOrphan('two');
    const els = Object.fromEntries(sc('one').elements.map((e) => [e.id, e]));
    assert.deepEqual([els.title2.enter?.cue, els.h.exit?.cue, els.title1.exit?.cue], ['turns', 'turns', 'turns']);
    assert.match(flash, /1 element on from its start comes on at @turns, where it began\. 2 elements S1 still showed there leave at @turns\./);
  });

  test("its first cue's name S1 has too: the later marker, S2's, takes a name of its own and is the seam, with S2's offset", () => {
    const md = TWO.replace('Now the other side %%cue:turns%%turns up four.', 'Now the %%cue:posters%%posters come.').replace('two %%cue:posters%%posters.', 'two.');
    openScript(md, (l) => {
      l.scenes.one.elements.push(txt('h', 'row'), txt('title1'));
      l.scenes.two.elements.push(txt('bar', 'stack'), txt('title2'));
      l.scenes.two.cues.posters = { offset: -4 };
    });
    dropHeading();
    SO.moveOrphan('two');
    assert.deepEqual(blocks('one')?.slice(1), ['Here is a %%cue:row%%row of four. It %%cue:posters%%costs three.', 'Two.', 'Now the %%cue:posters-2%%posters come.', 'We %%cue:stack%%stack up two.']);
    const els = Object.fromEntries(sc('one').elements.map((e) => [e.id, e]));
    assert.deepEqual([els.title2.enter?.cue, els.h.exit?.cue, els.title1.exit?.cue], ['posters-2', 'posters-2', 'posters-2']);
    assert.deepEqual([sc('one').cues.posters, sc('one').cues['posters-2']], [{}, { offset: -4 }]);
  });

  test("in the locked editor, a refused script edit waiting: Move its staging doesn't start, and says to settle it first", () => {
    openScript(TWO, staged, { locked: true });
    dropHeading();
    S.useStore.setState({ conflict: { ...S.NO_CONFLICT, script: 'locked' }, lockedLines: [] } as never);
    const before = doc();
    SO.moveOrphan('two');
    S.useStore.setState({ conflict: S.NO_CONFLICT } as never);
    assert.equal(doc(), before);
    assert.equal(flash, "Your last script edit was refused: settle it first (Drop all my script edits, in the banner), then move “Stacking up” (was S2)'s staging into S1. Until then the staging move would only wait with it.");
  });

  test("in the locked editor, the second marker's new name on a protected paragraph stays inline: a cue is staging", () => {
    const p = 'We %%cue:stack%%stack up two %%cue:posters%%posters.';
    openScript(TWO, staged, { locked: true, approvals: { '#protected': { [MD.voKey(p)]: 'approved' } } });
    dropHeading();
    SO.moveOrphan('two');
    assert.deepEqual(blocks('one')?.slice(-1), ['We %%cue:stack%%stack up two %%cue:posters-2%%posters.']);
    assert.equal(sc('one').elements.at(-1)?.enter?.cue, 'posters-2');
  });

  test('a -n of the name that S1 places already is not free: the second marker takes a name the VO has nowhere', () => {
    // Two "posters" cues from Ctrl+K in S1, only the first staged; S2's staging is on its own @posters.
    openScript(TWO.replace('Here is a %%cue:row%%row of four. It %%cue:posters%%costs three.', 'Here is a %%cue:posters%%poster, and two more %%cue:posters-2%%posters.'), (l) => {
      l.scenes.one.elements.push(txt('c1', 'posters'));
      l.scenes.two.elements.push(txt('bar', 'stack'), txt('c2', 'posters'));
    });
    dropHeading();
    SO.moveOrphan('two');
    assert.deepEqual(blocks('one')?.filter((b) => b.includes('posters')), [
      'Here is a %%cue:posters%%poster, and two more %%cue:posters-2%%posters.',
      'We %%cue:stack%%stack up two %%cue:posters-3%%posters.',
    ]);
    assert.equal(sc('one').elements.find((e) => e.id === 'c2')?.enter?.cue, 'posters-3');
    assert.match(flash, /what came in plays on @posters-3\. S1's VO had @posters twice: the second is @posters-3 now\./);
  });

  test('Move its staging from a scene that had a take: the flash says the take is no longer used', () => {
    openScript(TWO, (l) => {
      staged(l);
      l.scenes.two.audio = { src: 'vo/L/two.m4a', duration: 4 };
    });
    dropHeading();
    SO.moveOrphan('two');
    assert.match(flash, / Its take is no longer used: S1 holds its lines now; record S1 again\.$/);
  });

  test('several names the VO has twice: the flash says so plainly, once for all of them', () => {
    openScript(TWO.replace('We %%cue:stack%%stack up two %%cue:posters%%posters.', 'We stackwith the %%cue:row%%row and two %%cue:posters%%posters.'), (l) => {
      l.scenes.one.elements.push(txt('h1', 'row'), txt('c1', 'posters'));
      l.scenes.two.elements.push(txt('h2', 'row'), txt('c2', 'posters'));
    });
    dropHeading();
    SO.moveOrphan('two');
    assert.deepEqual(blocks('one')?.slice(-1), ['We stackwith the %%cue:row-2%%row and two %%cue:posters-2%%posters.']);
    assert.match(flash, / S1's own staging is timed to @row and @posters too, so what came in plays on @row-2 and @posters-2\. S1's VO had @row and @posters twice each: the second of each has its new name now\./);
  });

  test('cues in no one scene: no home, and nothing moves', () => {
    openScript(TWO, staged);
    S.useStore.getState().edit((d) => {
      // S2's heading gone, and its second paragraph moved down into S3 in the file.
      const s = MD.serializeScript(d.script!)
        .replace(/\n## S2 · Stacking up %%scene:two%%\n/, '\n')
        .replace('\nWe %%cue:stack%%stack up two %%cue:posters%%posters.\n', '\n')
        .replace('Three words here.', 'We %%cue:stack%%stack up two %%cue:posters%%posters.\n\nThree words here.');
      d.script = MD.parseScript(s);
    });
    // turns in S1, stack in S3, and posters in both: no scene has more than half.
    assert.equal(SO.orphansOf(doc())[0].home, null);
    SO.moveOrphan('two');
    assert.ok(doc().lesson!.scenes.two);
  });

  test('Backspace over a chip nothing waits on takes it off the shelf too, as ✕ does; one staging waits on stays there', () => {
    openScript(TWO, (l) => {
      l.scenes.one.elements.push(txt('h', 'row'));
      // On the shelf already, never placed: the author's, and it stays.
      l.scenes.one.cues.later = {};
    });
    const p = 'Here is a %%cue:row%%row of four. It %%cue:posters%%costs three.';
    assert.equal(blocks('one')?.[1], p);
    SO.editSection('one', (s) => void (s.blocks[1].text = p.replace('%%cue:posters%%', '')), 'vo-one-1');
    assert.deepEqual(Object.keys(sc('one').cues).sort(), ['later', 'row']);
    assert.equal(flash, '');
    SO.editSection('one', (s) => void (s.blocks[1].text = 'Here is a row of four. It costs three.'), 'vo-one-1');
    assert.deepEqual(Object.keys(sc('one').cues).sort(), ['later', 'row']);
    assert.match(flash, /^@row left the VO; “h” waits on the shelf\./);
    S.useStore.getState().undo();
    assert.equal(blocks('one')?.[1], p);
    assert.ok('posters' in sc('one').cues);
  });

  test('Discard deletes it, as one undo step', () => {
    openScript(TWO, staged);
    dropHeading();
    const before = doc();
    SO.discardOrphan('two');
    assert.equal(doc().lesson!.scenes.two, undefined);
    S.useStore.getState().undo();
    assert.equal(doc(), before);
  });

  test("every block moved up by row, then the scene deleted: its staging, waiting on its shelf, finds the cues' new names", () => {
    openScript(TWO, staged);
    for (let k = 0; k < 3; k++) S.useStore.getState().edit((d) => void VOO.moveBlockAcross(d, 'two', 0, -1));
    S.useStore.getState().edit((d) => void (d.script!.sections = d.script!.sections.filter((x) => !(x.kind === 'scene' && x.id === 'two'))));
    assert.equal(SO.orphansOf(doc())[0].home, 'one');
    SO.moveOrphan('two');
    // S1 had @posters, so the paragraph's came up as @posters-2: S2's staging on @posters plays there, not on the shelf.
    assert.deepEqual(blocks('one')?.slice(-1), ['We %%cue:stack%%stack up two %%cue:posters-2%%posters.']);
    assert.equal(sc('one').elements.at(-1)?.enter?.cue, 'posters-2');
    assert.ok(sc('one').timing.frames['posters-2'] !== undefined);
    assert.doesNotMatch(flash, /shelf/);
  });

  const MERGE = `# L

## S1 · Pricing a poster %%scene:one%%

> One.

Here is a %%cue:row%%row of four. It costs three.%%cue:fin%%

## S2 · Stacking up %%scene:two%%

> Two.

Now the other side %%cue:turns%%turns up four.

We stackwith the %%cue:row%%row.

## S3 · Last %%scene:three%%

Three words here.
`;
  const mergeStaged = (l: LessonDoc) => {
    l.scenes.one.elements.push(txt('h', 'row'), txt('title1'), txt('gone', 'row', { exit: { cue: 'fin', preset: 'fade' } }));
    l.scenes.two.elements.push(txt('w', 'turns'), txt('hh', 'row'), txt('title2'));
    l.scenes.two.cues.turns = { offset: -6 };
  };

  test('Merge into previous: its paragraphs end the scene before, its staging plays on them, as one undo step', () => {
    openScript(MERGE, mergeStaged, { sceneId: 'two' });
    const before = doc();
    const n = steps();
    SO.mergeScene('two');
    assert.deepEqual(
      MD.scenesOf(doc().script!).map((s) => s.heading),
      ['S1 · Pricing a poster', 'S2 · Last'],
    );
    // Only the heading went: the lines are as they were, the cue S1 had already renamed.
    assert.deepEqual(blocks('one'), ['One.', 'Here is a %%cue:row%%row of four. It costs three.%%cue:fin%%', 'Two.', 'Now the other side %%cue:turns%%turns up four.', 'We stackwith the %%cue:row-2%%row.']);
    assert.equal(doc().lesson!.scenes.two, undefined);
    assert.deepEqual(SO.orphansOf(doc()), []);
    const els = Object.fromEntries(sc('one').elements.map((e) => [e.id, e]));
    assert.equal(els.hh.enter?.cue, 'row-2');
    assert.deepEqual(sc('one').cues.turns, { offset: -6 });
    // S1's end cue landed on S2's first word, the seam: S2's start comes on there and what S1 still showed leaves.
    assert.deepEqual(els.title2.enter, { cue: 'fin', preset: 'fade' });
    assert.deepEqual([els.h.exit?.cue, els.title1.exit?.cue, els.gone.exit?.cue], ['fin', 'fin', 'fin']);
    assert.equal(els.w.exit, undefined);
    assert.equal(S.useStore.getState().sceneId, 'one');
    assert.equal(
      flash,
      "S2 · Stacking up is the end of S1 now. @row came in as @row-2: this scene's VO has that name already. 3 elements from “Stacking up” play in S1 now. " +
        '1 element on from its start comes on at @fin, where it began. 2 elements S1 still showed there leave at @fin.',
    );
    assert.equal(steps(), n + 1);
    S.useStore.getState().undo();
    assert.equal(doc(), before);
  });

  test('a cue numbered on its way out takes its name back, as a paragraph moved home does: what waited on it plays there', () => {
    // A paragraph went from S1 to S2 by row, @rate came in there as @rate-2, and S1's staging on @rate waits on its shelf.
    const md = MERGE.replace('We stackwith the %%cue:row%%row.', 'We stackat the %%cue:rate-2%%rate.');
    openScript(md, (l) => {
      l.scenes.one.elements.push(txt('r0'), txt('r1', undefined, { steps: [{ id: 's1', cue: 'rate', set: { x: 1 } }] }));
      l.scenes.two.elements.push(txt('r2', 'rate-2'));
    });
    SO.mergeScene('two');
    assert.equal(blocks('one')?.at(-1), 'We stackat the %%cue:rate%%rate.');
    const els = Object.fromEntries(sc('one').elements.map((e) => [e.id, e]));
    assert.deepEqual([els.r1.steps?.[0].cue, els.r2.enter?.cue], ['rate', 'rate']);
    assert.match(flash, /@rate-2 came in as @rate, the name staging here waits on\./);
    // Something that comes on at @rate is a cue a split never leaves on a shelf: the merge keeps it apart (startsAt), so
    // what came on there before the paragraph went waits on a name of its own, and the paragraph keeps @rate-2.
    openScript(md, (l) => {
      l.scenes.one.elements.push(txt('r1', 'rate'));
      l.scenes.two.elements.push(txt('r2', 'rate-2'));
    });
    SO.mergeScene('two');
    assert.equal(blocks('one')?.at(-1), 'We stackat the %%cue:rate-2%%rate.');
    assert.deepEqual(sc('one').elements.filter((e) => e.id.startsWith('r')).map((e) => e.enter?.cue), ['rate-3', 'rate-2']);
    assert.match(flash, / What S1's staging waited on as @rate, on its shelf, waits on @rate-3 now, apart from what came in\. Drag @rate-3 onto @rate's word if they are the same cue\./);
  });

  test('with no cue on its first word, the seam gets one there, named as Ctrl+K names one', () => {
    openScript(MERGE.replace('three.%%cue:fin%%', 'three.'), (l) => {
      mergeStaged(l);
      l.scenes.one.elements.pop();
    });
    SO.mergeScene('two');
    assert.equal(blocks('one')?.[3], '%%cue:now%%Now the other side %%cue:turns%%turns up four.');
    const els = Object.fromEntries(sc('one').elements.map((e) => [e.id, e]));
    assert.deepEqual([els.h.exit?.cue, els.title2.enter?.cue], ['now', 'now']);
    assert.ok(sc('one').timing.frames.now !== undefined);
  });

  test('in the locked editor, protected paragraphs keep their words: a renamed or new cue goes inline, at its word', () => {
    const p1 = 'Now the other side %%cue:turns%%turns up four.';
    const p2 = 'We stackwith the %%cue:row%%row.';
    const approvals = { '#protected': { [MD.voKey(p1)]: 'approved', [MD.voKey(p2)]: 'approved' } };
    openScript(MERGE.replace('three.%%cue:fin%%', 'three.'), mergeStaged, { locked: true, approvals });
    SO.mergeScene('two');
    assert.deepEqual(blocks('one')?.slice(3), ['%%cue:now%%' + p1, 'We stackwith the %%cue:row-2%%row.']);
    assert.doesNotMatch(flash, /line of its own/);
    // The author's words are as they were, so the server takes the save.
    assert.deepEqual(LK.keptChanged(approvals, MD.parseScript(MERGE.replace('three.%%cue:fin%%', 'three.')), doc().script!), []);
  });

  test("a take either scene had doesn't hold the other's lines: the flash says to record it again", () => {
    openScript(MERGE, (l) => {
      mergeStaged(l);
      l.scenes.one.audio = { src: 'vo/L/one.m4a', duration: 4 };
    });
    SO.mergeScene('two');
    assert.match(flash, / Record S1 again: its take doesn't have all its lines now\.$/);
  });

  test("the merged scene's take: the flash says it's no longer used, not that the scene before had one, and undo brings it back", () => {
    const audio = { src: 'vo/L/two.m4a', duration: 4, take: 't1', words: 'vo/L/two.words.json' };
    openScript(MERGE, (l) => {
      mergeStaged(l);
      l.scenes.two.audio = audio;
    });
    const before = doc();
    SO.mergeScene('two');
    assert.match(flash, / S2's take is no longer used: S1 now holds its lines; record S1 again\.$/);
    assert.equal(sc('one').audio, undefined);
    S.useStore.getState().undo();
    assert.equal(doc(), before);
    assert.deepEqual(sc('two').audio, audio);
  });

  test('both had takes: the flash says so of each', () => {
    openScript(MERGE, (l) => {
      mergeStaged(l);
      l.scenes.one.audio = { src: 'vo/L/one.m4a', duration: 4 };
      l.scenes.two.audio = { src: 'vo/L/two.m4a', duration: 4 };
    });
    SO.mergeScene('two');
    assert.match(flash, / S1's take doesn't have all its lines now, and S2's is no longer used: record S1 again\.$/);
  });

  test('the first scene has none before it: nothing merges', () => {
    openScript(MERGE, mergeStaged);
    const before = doc();
    SO.mergeScene('one');
    assert.equal(doc(), before);
  });

  const SPLIT = `# L

## S1 · Pricing a poster %%scene:one%%

> One.

First %%cue:a%%words here.%%cue:t%%

Then %%cue:b%%more words.

Last %%cue:c%%words.

## S2 · Next %%scene:two%%

Two words.
`;
  const splitStaged = (l: LessonDoc) => {
    const one = l.scenes.one;
    one.elements.push(
      txt('x', 'a', { exit: { cue: 'b', preset: 'fade' } }),
      txt('y', 'b'),
      txt('z', undefined, { steps: [{ id: 's1', cue: 'c', set: { x: 100 } }] }),
      txt('w', 't', { steps: [{ id: 's2', cue: 'a', set: { x: 200 } }] }),
    );
    one.camera.push({ id: 'k0', cue: 'a', x: 960, y: 540, zoom: 1.5 }, { id: 'k', cue: 'c', x: 960, y: 540, zoom: 1 });
    one.cues.b = { offset: 4 };
    one.background = { kind: 'color', color: '#123456' };
    one.audio = { src: 'vo/L/one.m4a', duration: 9 };
  };

  test('Split scene here: from that paragraph on is a new scene, and what comes on at its cues goes with it, as one undo step', () => {
    openScript(SPLIT, splitStaged);
    const before = doc();
    const n = steps();
    SO.splitSceneAt('one', 2, { id: 'later', title: 'Later' });
    assert.deepEqual(
      MD.scenesOf(doc().script!).map((s) => [s.id, s.heading]),
      [
        ['one', 'S1 · Pricing a poster'],
        ['later', 'S2 · Later'],
        ['two', 'S3 · Next'],
      ],
    );
    // The cue after the last word left behind landed on the first word that went: it went with it.
    assert.deepEqual(blocks('one'), ['One.', 'First %%cue:a%%words here.']);
    assert.deepEqual(blocks('later'), ['%%cue:t%%Then %%cue:b%%more words.', 'Last %%cue:c%%words.']);
    // The sync keeps the new id: its staging is under it, not taken for a heading typed in the file.
    assert.deepEqual(doc().lesson!.order, ['one', 'later', 'two']);
    const later = sc('later');
    const one = sc('one');
    assert.deepEqual(later.elements.map((e) => e.id), ['y', 'w']);
    assert.deepEqual(one.elements.map((e) => e.id), ['x', 'z']);
    assert.deepEqual(later.camera.map((c) => c.id), ['k']);
    assert.deepEqual(one.camera.map((c) => c.id), ['k0']);
    assert.deepEqual(later.cues.b, { offset: 4 });
    assert.deepEqual(later.background, { kind: 'color', color: '#123456' });
    // S1 ends before @b and @c now: x, which leaves at @b, stays on to S1's end, and z doesn't move at @c. They wait on
    // S1's shelf, @b with its offset; @t, which nothing in S1 is timed to, went. What went but is timed to a cue that
    // stayed waits on S2's.
    const kept = Object.fromEntries(one.elements.map((e) => [e.id, e]));
    assert.deepEqual([kept.x.exit?.cue, kept.z.steps?.map((x) => x.cue)], ['b', ['c']]);
    assert.deepEqual(one.cues, { a: {}, b: { offset: 4 }, c: {} });
    assert.deepEqual([shelf('one'), shelf('later'), 'a' in later.cues], [['b', 'c'], ['a'], true]);
    assert.equal(S.useStore.getState().sceneId, 'later');
    assert.equal(
      flash,
      'From here on is S2 now, with @t, @b and @c. 2 elements and 1 camera shot that come on at them went too. ' +
        "S1 ends before @b and @c now, so what “x” and “z” do there doesn't play: they stay as they are to the end of S1, and @b and @c wait on S1's shelf. " +
        "Merge into previous (S2's Delete, in Script) brings them back, so they don't need deleting. " +
        "On S2's shelf: @a (1 element), which stayed in S1. " +
        "S1's take still has the lines that went: record it again.",
    );
    assert.equal(steps(), n + 1);
    S.useStore.getState().undo();
    assert.equal(doc(), before);
  });

  test('a split in the locked editor puts a cue it moves onto a protected paragraph inline, at its first word', () => {
    const p = 'Then %%cue:b%%more words.';
    openScript(SPLIT, splitStaged, { locked: true, approvals: { '#protected': { [MD.voKey(p)]: 'approved' } } });
    SO.splitSceneAt('one', 2, { id: 'later', title: 'Later' });
    assert.deepEqual(blocks('later')?.[0], '%%cue:t%%Then %%cue:b%%more words.');
  });

  test("in the locked editor, a heading it keeps after the split keeps its number, and the flash says so", () => {
    const approvals = { '#protected': {}, '#kept': { '## S2 · Next': 'approved' } };
    openScript(SPLIT, splitStaged, { locked: true, approvals });
    const before = doc().script!;
    SO.splitSceneAt('one', 2, { id: 'later', title: 'Later' });
    assert.deepEqual(MD.scenesOf(doc().script!).map((s) => s.heading), ['S1 · Pricing a poster', 'S2 · Later', 'S2 · Next']);
    // So the server takes it: no line it keeps has changed.
    assert.deepEqual(LK.keptChanged(approvals, before, doc().script!), []);
    assert.match(flash, / “S2 · Next” keeps its number: the locked editor can't change that heading\.$/);
  });

  test("in the locked editor, a scene whose heading it keeps isn't merged: nothing changes, and a flash names the heading", () => {
    openScript(MERGE, mergeStaged, { locked: true, approvals: { '#protected': {}, '#kept': { '## S2 · Stacking up': 'approved' } } });
    const before = doc();
    SO.mergeScene('two');
    assert.equal(doc(), before);
    assert.equal(
      flash,
      "The locked editor can't merge S2 into S1: it would change “## S2 · Stacking up”, which it must keep (approved by the author, or not written by this editor). Only the author can.",
    );
  });

  test('in the locked editor, a merge leaves a heading it keeps after it as it is', () => {
    const approvals = { '#protected': {}, '#kept': { '## S3 · Last': 'approved' } };
    openScript(MERGE, mergeStaged, { locked: true, approvals });
    const was = doc();
    const before = doc().script!;
    SO.mergeScene('two');
    assert.deepEqual(MD.scenesOf(doc().script!).map((s) => s.heading), ['S1 · Pricing a poster', 'S3 · Last']);
    assert.deepEqual(LK.keptChanged(approvals, before, doc().script!), []);
    // Its staging fits only its script: the save sends them paired.
    assert.equal(SY.restaged(was, doc()), true);
  });

  test("in the locked editor, a heading it keeps can't be renamed or renumbered, and the S button before it leaves its number", () => {
    const approvals = { '#protected': {}, '#kept': { '## S2 · Stacking up': 'approved' } };
    openScript(MERGE, mergeStaged, { locked: true, approvals });
    const kept = MD.scenesOf(doc().script!)[1];
    // The title field and the S button say why they're off.
    assert.equal(SO.headingKeptWhy(kept), "“S2 · Stacking up” is a protected line (approved by the author, or not written by this editor): the locked editor can't change it.");
    assert.equal(SO.headingKeptWhy(MD.scenesOf(doc().script!)[0]), null);
    const before = doc();
    SO.toggleNumber('two');
    assert.equal(doc(), before);
    assert.match(flash, /^“S2 · Stacking up” is a protected line/);
    // S1 unnumbered: S2 would be S1 now, but keeps its number, and S3 follows it.
    SO.toggleNumber('one');
    assert.deepEqual(MD.scenesOf(doc().script!).map((s) => s.heading), ['Pricing a poster', 'S2 · Stacking up', 'S3 · Last']);
    assert.deepEqual(LK.keptChanged(approvals, before.script!, doc().script!), []);
    assert.equal(flash, "“S2 · Stacking up” keeps its number: the locked editor can't change that heading.");
    // Unlocked, the same heading renumbers as ever.
    openScript(MERGE, mergeStaged, { approvals });
    assert.equal(SO.headingKeptWhy(MD.scenesOf(doc().script!)[1]), null);
    SO.toggleNumber('one');
    assert.deepEqual(MD.scenesOf(doc().script!).map((s) => s.heading), ['Pricing a poster', 'S1 · Stacking up', 'S2 · Last']);
  });

  test('in the locked editor, + Scene, a drag and Delete leave a heading it keeps with its number, and the flash says so', () => {
    const approvals = { '#protected': {}, '#kept': { '## S3 · Last': 'approved' } };
    const heads = () => MD.scenesOf(doc().script!).map((s) => s.heading);
    const kept = "“S3 · Last” keeps its number: the locked editor can't change that heading.";
    openScript(MERGE, mergeStaged, { locked: true, approvals });
    SO.insertScene('one', { id: 'new', title: 'New' });
    assert.deepEqual(heads(), ['S1 · Pricing a poster', 'S2 · New', 'S3 · Stacking up', 'S3 · Last']);
    assert.equal(flash, kept);
    openScript(MERGE, mergeStaged, { locked: true, approvals });
    SO.reorderScene('one', 'three');
    assert.deepEqual(heads(), ['S1 · Stacking up', 'S2 · Pricing a poster', 'S3 · Last']);
    flash = '';
    SO.reorderScene('three', 'one');
    assert.deepEqual(heads(), ['S1 · Stacking up', 'S3 · Last', 'S4 · Pricing a poster']);
    assert.equal(flash, kept);
    openScript(MERGE, mergeStaged, { locked: true, approvals });
    const before = doc().script!;
    SO.removeScene('two');
    assert.deepEqual(heads(), ['S1 · Pricing a poster', 'S3 · Last']);
    assert.deepEqual(LK.keptChanged(approvals, before, doc().script!), []);
    assert.equal(flash, kept);
    // Unlocked: numbered in order, and nothing to say.
    openScript(MERGE, mergeStaged, { approvals });
    flash = '';
    SO.removeScene('two');
    assert.deepEqual([heads(), flash], [['S1 · Pricing a poster', 'S2 · Last'], '']);
  });

  test('a scene added at the end, or dragged to the last slot, goes above the rule over Open flags', () => {
    const md = '# L\n\n## S1 · One %%scene:one%%\n\nA word.\n\n## S2 · Two %%scene:two%%\n\nB word.\n\n---\n\n## Open flags\n\n- A flag.\n';
    const tail = '\n\n---\n\n## Open flags\n\n- A flag.\n';
    openScript(md);
    SO.insertScene(undefined, { id: 'new', title: 'New' });
    assert.ok(MD.serializeScript(doc().script!).endsWith(`B word.\n\n## S3 · New %%scene:new%%${tail}`));
    openScript(md);
    // Dropped on the lower half of the last scene: after it.
    SO.reorderScene('one', 'two', true);
    assert.equal(MD.serializeScript(doc().script!), `# L\n\n## S1 · Two %%scene:two%%\n\nB word.\n\n## S2 · One %%scene:one%%\n\nA word.${tail}`);
    SO.reorderScene('one', 'two');
    assert.equal(MD.serializeScript(doc().script!), md);
  });

  test('the rule stays over Open flags: + Scene after the last scene, the last scene dragged up, in a CRLF file; the file reads back as the doc, and undo writes it as it was', () => {
    const md = '# L\r\n\r\n## S1 · One %%scene:one%%\r\n\r\nA word.\r\n\r\n## S2 · Two %%scene:two%%\r\n\r\nB word.\r\n\r\n---\r\n\r\n## Open flags\r\n\r\n- A flag.\r\n';
    const tail = '\r\n\r\n---\r\n\r\n## Open flags\r\n\r\n- A flag.\r\n';
    const reads = () => {
      const text = MD.serializeScript(doc().script!);
      const words = (d: NonNullable<ReturnType<typeof doc>['script']>) => MD.scenesOf(d).map((s) => [s.id, ...s.blocks.filter((b) => b.text.trim()).map((b) => `${b.kind}:${b.text}`)]);
      assert.deepEqual(words(MD.parseScript(text)), words(doc().script!));
      return text;
    };
    openScript(md);
    // + Scene with the last scene open: after it, by its id.
    SO.insertScene('two', { id: 'new', title: 'New' });
    assert.ok(reads().endsWith(`B word.\r\n\r\n## S3 · New %%scene:new%%${tail}`));
    S.useStore.getState().undo();
    assert.equal(reads(), md);
    // The last scene dragged up: the rule stays at the end, under the scene that is last now.
    SO.reorderScene('two', 'one');
    assert.equal(reads(), `# L\r\n\r\n## S1 · Two %%scene:two%%\r\n\r\nB word.\r\n\r\n## S2 · One %%scene:one%%\r\n\r\nA word.${tail}`);
    S.useStore.getState().undo();
    assert.equal(reads(), md);
    // Right under a paragraph, the rule is that paragraph's: it moves with its scene.
    const under = md.replace('B word.\r\n\r\n---', 'B word.\r\n---');
    openScript(under);
    SO.insertScene('two', { id: 'new', title: 'New' });
    assert.ok(reads().endsWith('B word.\r\n---\r\n\r\n## S3 · New %%scene:new%%\r\n\r\n## Open flags\r\n\r\n- A flag.\r\n'));
  });

  test('the rule stays over Open flags when the last scene is deleted: one just added, or one with words', () => {
    const md = '# L\n\n## S1 · One %%scene:one%%\n\nA word.\n\n## S2 · Two %%scene:two%%\n\nB word.\n\n---\n\n## Open flags\n\n- A flag.\n';
    const file = () => MD.serializeScript(doc().script!);
    openScript(md);
    // + Scene after the last, then Delete on it: the file is as it was.
    SO.insertScene('two', { id: 'new', title: 'New' });
    SO.removeScene('new');
    assert.equal(file(), md);
    // The last scene deleted, words and all: the rule goes back to the scene that is last now.
    SO.removeScene('two');
    assert.equal(file(), '# L\n\n## S1 · One %%scene:one%%\n\nA word.\n\n---\n\n## Open flags\n\n- A flag.\n');
    // A rule at the end of the file, with no Open flags under it, stays at the end the same way.
    const eof = '# L\n\n## S1 · One %%scene:one%%\n\nA word.\n\n## S2 · Two %%scene:two%%\n\nB word.\n\n---\n';
    openScript(eof);
    SO.insertScene('two', { id: 'new', title: 'New' });
    assert.ok(file().endsWith('## S3 · New %%scene:new%%\n\n---\n'), JSON.stringify(file()));
    SO.removeScene('new');
    assert.equal(file(), eof);
    SO.removeScene('two');
    assert.equal(file(), '# L\n\n## S1 · One %%scene:one%%\n\nA word.\n\n---\n');
    // The last scene ends in two rules: + Scene takes the last one, Delete gives it back.
    const two = md.replace('B word.\n\n---', 'B word.\n\n***\n\n---');
    openScript(two);
    SO.insertScene('two', { id: 'new', title: 'New' });
    assert.ok(file().endsWith('***\n\n## S3 · New %%scene:new%%\n\n---\n\n## Open flags\n\n- A flag.\n'), JSON.stringify(file()));
    SO.removeScene('new');
    assert.equal(file(), two);
    // Every scene ends in a rule of its own: the last one deleted takes its rule with it, and one stays over Open flags.
    const each = '# L\n\n## S1 · One %%scene:one%%\n\nA word.\n\n---\n\n## S2 · Two %%scene:two%%\n\nB word.\n\n---\n\n## Open flags\n\n- A flag.\n';
    openScript(each);
    SO.removeScene('two');
    assert.equal(file(), '# L\n\n## S1 · One %%scene:one%%\n\nA word.\n\n---\n\n## Open flags\n\n- A flag.\n');
    // Its first scene dragged to the end and back, then a scene added at the end and deleted: the file as it was.
    openScript(each);
    SO.reorderScene('one', 'two', true);
    SO.reorderScene('one', 'two');
    SO.insertScene('two', { id: 'new', title: 'New' });
    SO.removeScene('new');
    assert.equal(file(), each);
    // The two-rule ending again, with the scene before it dragged under it and deleted: the rule it was given goes back.
    openScript(two);
    SO.reorderScene('two', 'one');
    SO.removeScene('one');
    assert.equal(file(), '# L\n\n## S1 · Two %%scene:two%%\n\nB word.\n\n***\n\n---\n\n## Open flags\n\n- A flag.\n');
    // A bare `>` under the rule, or over it: + Scene then Delete leaves each where it was.
    for (const bare of [
      '# L\n\n## S1 · One %%scene:one%%\n\nA word.\n\n## S2 · Two %%scene:two%%\n\n> B note.\n\n***\n\n>\n\n',
      '# L\n\n## S1 · One %%scene:one%%\n\nA word.\n\n## S2 · Two %%scene:two%%\n\nB word.\n\n>\n\n***\n\n## Open flags\n\n- A flag.\n',
    ]) {
      openScript(bare);
      SO.insertScene('two', { id: 'new', title: 'New' });
      SO.removeScene('new');
      assert.equal(file(), bare);
    }
  });

  test('paragraphs with no words just before the split go with it, and cues after the last words left behind go in front of them', () => {
    openScript(`# L\n\n## S1 · One %%scene:one%%\n\nFirst words.%%cue:t%%\n\nMiddle.\n\n%%cue:u%%\n\nThen more words.\n`);
    // Its words deleted (a selection and Backspace): the empty paragraph stays until the next save drops it.
    S.useStore.getState().edit((d) => void (MD.scenesOf(d.script!)[0].blocks[1].text = ''));
    const frames = { ...sc('one').timing.frames };
    SO.splitSceneAt('one', 3, { id: 'later', title: 'Later' });
    // Each cue still lands on the first word that went, and in the order it did.
    assert.deepEqual(blocks('one'), ['First words.']);
    assert.deepEqual(blocks('later'), ['%%cue:t%%', '%%cue:u%%', 'Then more words.']);
    // Merged back, @t stays where the split put it, in front of the word it timed all along.
    SO.mergeScene('later');
    assert.deepEqual(blocks('one'), ['First words.', '%%cue:t%%', '%%cue:u%%', 'Then more words.']);
    assert.deepEqual(sc('one').timing.frames, frames);
  });

  test('where a split starts: notes and paragraphs with no words just above go, unless no spoken VO would stay behind', () => {
    const vo = (text: string) => ({ kind: 'vo' as const, text });
    const note = (text: string) => ({ kind: 'note' as const, text });
    // A paragraph of cues only between the note and the split paragraph: its cues land on that paragraph's first word,
    // and the note describes that beat, so both go.
    assert.equal(SO.splitFrom([vo('First words.'), note('Note.'), vo('%%cue:z%%'), vo('Then more.')], 3), 1);
    // Above the note, or emptied: the same.
    assert.equal(SO.splitFrom([vo('First words.'), vo('%%cue:z%%'), note('Note.'), vo('Then more.')], 3), 1);
    assert.equal(SO.splitFrom([vo('First words.'), vo(''), note('Note.'), vo('Then more.')], 3), 1);
    // Nothing spoken above: an empty or cue-only paragraph isn't VO staying behind, so the notes stay with it.
    assert.equal(SO.splitFrom([vo(''), note('Note.'), vo('Then more.')], 2), 2);
    assert.equal(SO.splitFrom([vo('%%cue:z%%'), note('Note.'), vo('Then more.')], 2), 2);
    // A reviewed marker stops the walk.
    assert.equal(SO.splitFrom([vo('First words.'), note('Note.'), { kind: 'reviewed', text: '--- reviewed at 1/1/26' }, vo('Then more.')], 3), 3);
    // In the editor: the old scene keeps its spoken VO, and the note goes with the paragraph of cues it is above.
    openScript(`# L\n\n## S1 · One %%scene:one%%\n\nFirst words.\n\n> Note.\n\n%%cue:z%%\n\nThen more.\n`);
    SO.splitSceneAt('one', 3, { id: 'later', title: 'Later' });
    assert.deepEqual([blocks('one'), blocks('later')], [['First words.'], ['Note.', '%%cue:z%%', 'Then more.']]);
  });

  test('a cue placed on both sides of the split stays: its first marker, left behind, still times it', () => {
    // A paragraph moved in the file left @x twice; the first wins.
    const md = `# L\n\n## S1 · One %%scene:one%%\n\nA %%cue:x%%one here.\n\nB %%cue:x%%two here.\n`;
    const staging = (l: LessonDoc) => {
      l.scenes.one.elements.push(txt('e', 'x'));
      l.scenes.one.cues.x = { offset: 7 };
    };
    openScript(md, staging);
    const before = [MD.serializeScript(doc().script!), JSON.stringify(doc().lesson, null, 2)];
    SO.splitSceneAt('one', 1, { id: 'later', title: 'Later' });
    assert.deepEqual([blocks('one'), blocks('later')], [['A %%cue:x%%one here.'], ['B %%cue:x%%two here.']]);
    assert.deepEqual([sc('one').elements.map((e) => e.id), sc('later').elements], [['e'], []]);
    assert.deepEqual([sc('one').cues.x, sc('later').cues.x], [{ offset: 7 }, {}]);
    assert.equal(flash, 'From here on is S2 now.');
    // Merged back, the second marker takes a name of its own, as any merge's does: @x still times e, at its offset.
    SO.mergeScene('later');
    assert.notDeepEqual([MD.serializeScript(doc().script!), JSON.stringify(doc().lesson, null, 2)], before);
    assert.deepEqual(blocks('one'), ['A %%cue:x%%one here.', 'B %%cue:x-2%%two here.']);
    assert.deepEqual([sc('one').cues.x, sc('one').elements.map((e) => e.enter?.cue)], [{ offset: 7 }, ['x']]);
    // S2's own staging timed to it plays on that second marker. As in any merge, e, still on at S2's first word, leaves
    // there.
    openScript(md, staging);
    SO.splitSceneAt('one', 1, { id: 'later', title: 'Later' });
    S.useStore.getState().edit((d) => void d.lesson!.scenes.later.elements.push(txt('f', 'x')));
    SO.mergeScene('later');
    assert.deepEqual(blocks('one'), ['A %%cue:x%%one here.', '%%cue:two%%B %%cue:x-2%%two here.']);
    assert.deepEqual(sc('one').elements.map((e) => [e.id, e.enter?.cue, e.exit?.cue]), [['e', 'x', 'two'], ['f', 'x-2', undefined]]);
  });

  /** The two files as the editor writes them. */
  const files = () => [MD.serializeScript(doc().script!), JSON.stringify(doc().lesson, null, 2)];
  /** S1 of SPLIT with nothing that comes on at the cues a split at its second paragraph takes: the tail goes unstaged. */
  const headStaged = (l: LessonDoc) => {
    splitStaged(l);
    l.scenes.one.elements = l.scenes.one.elements.filter((e) => e.id === 'x' || e.id === 'z');
    l.scenes.one.camera = l.scenes.one.camera.filter((k) => k.id === 'k0');
  };
  /** SPLIT with @t at the start of the paragraph it lands on, where a split leaves it: no marker moves. */
  const SPLIT_LEAD = SPLIT.replace('words here.%%cue:t%%\n\nThen', 'words here.\n\n%%cue:t%%Then');

  test('split, then merged back with nothing staged on what went: both files are as they were', () => {
    // S1's take read all of S1 when it was recorded.
    const read = SY.readKey(MD.sceneVO(MD.scenesOf(MD.parseScript(SPLIT_LEAD))[0]));
    openScript(SPLIT_LEAD, (l) => {
      headStaged(l);
      l.scenes.one.audio!.read = read;
    });
    const before = files();
    SO.splitSceneAt('one', 2, { id: 'later', title: 'Later' });
    // x leaves at @b and z moves at @c, which S1 ends before now: they wait on its shelf, with @b's offset.
    assert.deepEqual([shelf('one'), sc('one').cues.b, shelf('later')], [['b', 'c'], { offset: 4 }, []]);
    SO.mergeScene('later');
    assert.deepEqual(files(), before);
    // What S1 is timed to the cues that came back plays on them again: x leaves at @b, z moves at @c. Its take fits again.
    assert.equal(flash, "S2 · Later is the end of S1 now. What waited on @b and @c plays on them now. S1's take has all its lines again.");
    // A cue that ended a paragraph lands on the first word that went, and stays there merged back: it times the same word.
    openScript(SPLIT, headStaged);
    const frames = { ...sc('one').timing.frames };
    SO.splitSceneAt('one', 2, { id: 'later', title: 'Later' });
    SO.mergeScene('later');
    assert.deepEqual([blocks('one')?.[2], sc('one').timing.frames], ['%%cue:t%%Then %%cue:b%%more words.', frames]);
  });

  test("merged back, a take that fits but whose alignment doesn't match all its words: the flash says to Align it again", () => {
    const read = SY.readKey(MD.sceneVO(MD.scenesOf(MD.parseScript(SPLIT_LEAD))[0]));
    // An alignment as the forced aligner writes one: only the words it was given, fewer than S1 has merged back.
    const said = (text: string) => text.split(' ').map((w, i) => ({ text: w, start: i * 0.4, end: i * 0.4 + 0.3 }));
    const merged = (words: string) => {
      openScript(
        SPLIT_LEAD,
        (l) => {
          headStaged(l);
          l.scenes.one.audio = { ...l.scenes.one.audio!, read, words: 'vo/L/one.words.json' };
        },
        { transcripts: { one: said(words) } },
      );
      SO.splitSceneAt('one', 2, { id: 'later', title: 'Later' });
      SO.mergeScene('later');
      return flash;
    };
    assert.equal(
      merged('First words here Then more words Last'),
      "S2 · Later is the end of S1 now. What waited on @b and @c plays on them now. S1's take has all its lines again. Its alignment matches 87% of its words: Align S1 again in Voiceover.",
    );
    assert.equal(sc('one').timing.source, 'aligned');
    // One that matches too little to be used says the same.
    assert.match(merged('First words here'), /S1's take has all its lines again\. Its alignment matches 37% of its words: Align S1 again in Voiceover\.$/);
    assert.equal(sc('one').timing.source, 'recorded');
    // An alignment of every word: nothing to align.
    assert.equal(merged('First words here Then more words Last words'), "S2 · Later is the end of S1 now. What waited on @b and @c plays on them now. S1's take has all its lines again.");
  });

  test('split, then merged back with what went staged: timed as before, what stayed on through what came back', () => {
    openScript(SPLIT_LEAD, splitStaged);
    const frames = { ...sc('one').timing.frames };
    const cues = { ...sc('one').cues };
    const script = MD.serializeScript(doc().script!);
    SO.splitSceneAt('one', 2, { id: 'later', title: 'Later' });
    SO.mergeScene('later');
    // w went and steps at @a, which stayed: S1's VO has its own @a, so w waits on @a-2, on the shelf, as any merge's
    // shelf name S1's VO places does. S1's cues keep their frames and offsets, and the script is as it was: no seam cue.
    assert.deepEqual([sc('one').timing.frames, sc('one').cues], [frames, { ...cues, 'a-2': {} }]);
    assert.equal(MD.serializeScript(doc().script!), script);
    // S1's staging waited on @b and @c, which came back: it was built to play on through them, so none of it leaves
    // where S2 began, and the camera stays pushed in. z moves at @c as it did. What came in is drawn on top.
    const els = Object.fromEntries(sc('one').elements.map((e) => [e.id, e]));
    assert.deepEqual(sc('one').elements.map((e) => e.id), ['x', 'z', 'y', 'w']);
    assert.deepEqual([els.z.exit?.cue, els.x.exit?.cue, els.z.steps?.map((x) => x.cue), els.w.steps?.map((x) => x.cue)], [undefined, 'b', ['c'], ['a-2']]);
    assert.deepEqual(sc('one').camera.map((k) => [k.cue, k.zoom]), [['a', 1.5], ['c', 1]]);
    assert.match(flash, / What waited on @b and @c plays on them now\. What S1 shows stays on through what came in, which its staging waited on\. /);
    assert.match(flash, / S1's VO has its own @a, so what came in waiting on it waits on @a-2 now\. /);
    assert.match(flash, / @a-2 isn't in S1's VO: drag it from the shelf onto words\./);
    assert.doesNotMatch(flash, /leaves? at/);
  });

  test('a scene merged in with nothing of the scene before waiting on its cues: what that scene shows leaves where it begins', () => {
    openScript(SPLIT_LEAD, splitStaged);
    SO.splitSceneAt('one', 2, { id: 'later', title: 'Later' });
    // Nothing in S1 does anything at @b or @c now: its shelf is empty, and the merge is like any other.
    S.useStore.getState().edit((d) => {
      const one = d.lesson!.scenes.one;
      one.elements = one.elements.filter((e) => e.id !== 'x' && e.id !== 'z').concat(txt('v', 'a'));
    });
    SO.mergeScene('later');
    assert.deepEqual(sc('one').elements.map((e) => [e.id, e.exit?.cue]), [['v', 't'], ['y', undefined], ['w', undefined]]);
    assert.deepEqual(sc('one').camera.map((k) => [k.cue, k.zoom]), [['a', 1.5], ['t', 1], ['c', 1]]);
    assert.match(flash, / 1 element S1 still showed there leaves at @t\./);
    assert.doesNotMatch(flash, /stays on through/);
  });

  /** Four paragraphs in S1, each with a cue, for two splits. */
  const M4 = `# L\n\n## S1 · One %%scene:one%%\n\nAlpha %%cue:a%%words here.\n\n%%cue:ta%%Bravo %%cue:b%%words here.\n\nCharlie %%cue:c%%words here.\n\nDelta %%cue:d%%words here.\n\n## S2 · Two %%scene:two%%\n\nTwo %%cue:e%%words.\n`;
  /** Two splits, at Charlie then Bravo or at Bravo then the new scene's Delta, merged back in either order. */
  const nested: [string, () => void][] = [
    ['S1 split twice, the later scene merged first', () => (SO.splitSceneAt('one', 2, { id: 'late', title: 'Late' }), SO.splitSceneAt('one', 1, { id: 'mid', title: 'Mid' }), SO.mergeScene('late'), SO.mergeScene('mid'))],
    ['S1 split twice, the earlier scene merged first', () => (SO.splitSceneAt('one', 2, { id: 'late', title: 'Late' }), SO.splitSceneAt('one', 1, { id: 'mid', title: 'Mid' }), SO.mergeScene('mid'), SO.mergeScene('late'))],
    ['the new scene split, the later scene merged first', () => (SO.splitSceneAt('one', 1, { id: 'mid', title: 'Mid' }), SO.splitSceneAt('mid', 2, { id: 'last', title: 'Last' }), SO.mergeScene('last'), SO.mergeScene('mid'))],
    ['the new scene split, the earlier scene merged first', () => (SO.splitSceneAt('one', 1, { id: 'mid', title: 'Mid' }), SO.splitSceneAt('mid', 2, { id: 'last', title: 'Last' }), SO.mergeScene('mid'), SO.mergeScene('last'))],
  ];

  test('two splits with nothing staged on what went, merged back in either order: both files are as they were', () => {
    // What stays is timed to every cue that goes: it leaves, moves and pulses there.
    const staged = (l: LessonDoc) => {
      l.scenes.one.elements.push(
        txt('title'),
        txt('xa', 'a', { exit: { cue: 'c', preset: 'fade' }, pulses: [{ cue: 'b', kind: 'pop' }] }),
        txt('mv', undefined, { steps: [{ id: 's2', cue: 'b', set: { x: 1 } }, { id: 's3', cue: 'c', set: { x: 2 } }, { id: 's4', cue: 'd', set: { x: 3 } }] }),
      );
      l.scenes.one.camera.push({ id: 'k1', cue: 'a', x: 900, y: 500, zoom: 1.5 });
      l.scenes.one.cues.c = { offset: 3 };
      l.scenes.two.elements.push(txt('t2'));
    };
    for (const [how, run] of nested) {
      openScript(M4, staged);
      const before = files();
      run();
      assert.deepEqual(files(), before, how);
    }
  });

  test('two splits with what went staged, merged back in either order: every cue timed as it was, one cue for a name both shelves wait on', () => {
    // As review found it, with something that comes on at each cue that goes.
    const staged = (l: LessonDoc) => {
      l.scenes.one.elements.push(
        txt('title'),
        txt('xa', 'a', { exit: { cue: 'c', preset: 'fade' } }),
        txt('xb', 'b', { steps: [{ id: 's1', cue: 'd', set: { x: 5 } }] }),
        txt('xc', 'c', { pulses: [{ cue: 'a', kind: 'pop' }] }),
        txt('xd', 'd'),
        txt('mv', undefined, { steps: [{ id: 's2', cue: 'b', set: { x: 1 } }, { id: 's3', cue: 'c', set: { x: 2 } }, { id: 's4', cue: 'd', set: { x: 3 } }] }),
      );
      l.scenes.one.camera.push({ id: 'k1', cue: 'b', x: 900, y: 500, zoom: 1.5 }, { id: 'k2', cue: 'd', x: 960, y: 540, zoom: 1 });
      l.scenes.one.cues.c = { offset: 3 };
      l.scenes.two.elements.push(txt('t2'));
    };
    for (const [how, run] of nested) {
      openScript(M4, staged);
      const [frames, cues] = [{ ...sc('one').timing.frames }, { ...sc('one').cues }];
      run();
      assert.deepEqual(doc().lesson!.order, ['one', 'two'], how);
      // Each merge's seam is a cue on the first word that came in, as any merge's: the cues there were keep their frames.
      const kept = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([c]) => c in frames));
      // xc went and pulses at @a, which stayed: S1's VO has its own @a, so that pulse waits on @a-2, on the shelf. mv and
      // xb both step at @d, which each split left on a shelf: one cue, which the scene after places, so no @d-2.
      assert.deepEqual([kept(sc('one').timing.frames), kept(sc('one').cues), shelf('one')], [frames, cues, ['a-2']], how);
      assert.deepEqual(sc('one').elements.map((e) => e.id).sort(), ['mv', 'title', 'xa', 'xb', 'xc', 'xd'], how);
      assert.deepEqual([...O.cuesUsed(sc('one').elements, noLibrary)].filter((c) => /-\d+$/.test(c)), ['a-2'], how);
      const by = Object.fromEntries(sc('one').elements.map((e) => [e.id, e]));
      assert.deepEqual([by.xb.steps?.map((x) => x.cue), by.mv.steps?.map((x) => x.cue), by.xc.pulses?.map((x) => x.cue)], [['d'], ['b', 'c', 'd'], ['a-2']], how);
    }
  });

  test('a merge back after edits in the new scene: what came on at its start since comes on at its first word, its offsets come too, on a clear frame', () => {
    openScript(SPLIT_LEAD, splitStaged);
    SO.splitSceneAt('one', 2, { id: 'later', title: 'Later' });
    S.useStore.getState().edit((d) => {
      const later = d.lesson!.scenes.later;
      later.elements.push(txt('n'));
      later.cues.b = { offset: 9 };
    });
    SO.mergeScene('later');
    const els = Object.fromEntries(sc('one').elements.map((e) => [e.id, e]));
    // The new one comes on at @t, S2's first word's cue, on top. S1's staging waited on @b and @c, but n on from S2's
    // start, which a split never leaves, makes S2 a frame of its own: z leaves at @t, and the camera comes back out there.
    assert.deepEqual(sc('one').elements.map((e) => e.id), ['x', 'z', 'y', 'w', 'n']);
    assert.deepEqual([els.n.enter?.cue, els.x.exit?.cue, els.z.exit?.cue, els.z.steps?.map((x) => x.cue)], ['t', 'b', 't', ['c']]);
    assert.deepEqual(sc('one').camera.map((k) => [k.cue, k.zoom]), [['a', 1.5], ['t', 1], ['c', 1]]);
    assert.doesNotMatch(flash, /stays on through/);
    // @b's offset is S2's, where it was placed and edited, not the one that waited on S1's shelf; the list in VO order,
    // and w's @a-2, on the shelf, last.
    assert.deepEqual(Object.entries(sc('one').cues), [['a', {}], ['t', {}], ['b', { offset: 9 }], ['c', {}], ['a-2', {}]]);
  });

  test("a merge back after a camera shot at the new scene's start: a frame of its own too, so the shot plays where it began", () => {
    // Stored as a shot added at the start is, and with no cue at all, as a file written by row can have it.
    const start = { id: 'k9', x: 700, y: 540, zoom: 1.2 };
    for (const shot of [{ ...start, cue: null }, start as SceneDoc['camera'][number]]) {
      openScript(SPLIT_LEAD, splitStaged);
      SO.splitSceneAt('one', 2, { id: 'later', title: 'Later' });
      S.useStore.getState().edit((d) => void d.lesson!.scenes.later.camera.push(shot));
      SO.mergeScene('later');
      // S2's shot comes in at @t, where S2 began: no full-stage shot of the merge's own over it. z leaves there.
      assert.deepEqual(sc('one').camera.map((k) => [k.cue, k.x, k.zoom]), [['a', 960, 1.5], ['c', 960, 1], ['t', 700, 1.2]]);
      assert.deepEqual(sc('one').elements.map((e) => [e.id, e.exit?.cue]), [['x', 'b'], ['z', 't'], ['y', undefined], ['w', undefined]]);
      assert.match(flash, / 1 element S1 still showed there leaves at @t\./);
    }
  });

  test('never split, a pulse pasted onto a cue the next scene places: what it shows plays on through, unless that scene has something on from its start', () => {
    const md = `# L

## S1 · One %%scene:one%%

First %%cue:a%%words here.

## S2 · Two %%scene:two%%

Second scene %%cue:foo%%words here.
`;
    const pasted = (two: DocElement) => (l: LessonDoc) => {
      l.scenes.one.elements.push(txt('h'), txt('p', 'a', { pulses: [{ cue: 'foo', kind: 'pop' }] }));
      l.scenes.one.cues.foo = {};
      l.scenes.one.camera.push({ id: 'k0', cue: 'a', x: 960, y: 540, zoom: 2 });
      l.scenes.two.elements.push(two);
    };
    // S2 has a title on from its start, which a split never leaves: the merge clears the frame for it at @second.
    openScript(md, pasted(txt('L2')));
    SO.mergeScene('two');
    assert.deepEqual(sc('one').elements.map((e) => [e.id, e.exit?.cue]), [['h', 'second'], ['p', 'second'], ['L2', undefined]]);
    assert.deepEqual(sc('one').camera.map((k) => [k.cue, k.zoom]), [['a', 2], ['second', 1]]);
    // All S2 has comes on at its cues, as a split leaves it: nothing tells this from one, so S1 plays on through @foo.
    openScript(md, pasted(txt('L2', 'foo')));
    SO.mergeScene('two');
    assert.deepEqual(sc('one').elements.map((e) => [e.id, e.exit?.cue]), [['h', undefined], ['p', undefined], ['L2', undefined]]);
    assert.deepEqual(sc('one').camera.map((k) => [k.cue, k.zoom]), [['a', 2]]);
    assert.match(flash, / What S1 shows stays on through what came in, which its staging waited on\. /);
  });

  test('two splits, merged back in either order while what stayed waits on a cue the last scene took: no seam cue, the staging as it was', () => {
    const md = `# L

## S1 · Four %%scene:one%%

First %%cue:a%%words.

Then %%cue:b%%more.

And %%cue:c%%more.

Last %%cue:d%%words.
`;
    const staged = (l: LessonDoc) => {
      l.scenes.one.elements.push(txt('h'), txt('x', 'a', { exit: { cue: 'd', preset: 'fade' } }), txt('y', 'b', { pulses: [{ cue: 'd', kind: 'pop' }] }), txt('z', 'c'));
      l.scenes.one.camera.push({ id: 'k0', cue: 'a', x: 300, y: 300, zoom: 2 });
    };
    const sorted = (cues: Record<string, unknown>) => Object.fromEntries(Object.entries(cues).sort(([a], [b]) => a.localeCompare(b)));
    const staging = () => JSON.stringify({ ...sc('one'), cues: sorted(sc('one').cues) });
    for (const order of [['mid', 'last'], ['last', 'mid']]) {
      openScript(md, staged);
      const [script, was] = [files()[0], staging()];
      SO.splitSceneAt('one', 1, { id: 'mid', title: 'Mid' });
      SO.splitSceneAt('mid', 1, { id: 'last', title: 'Last' });
      // S1's x leaves at @d and S2's y pulses there: each waits on its shelf, for S3's VO.
      assert.deepEqual([shelf('one'), shelf('mid')], [['d'], ['d']]);
      SO.mergeScene(order[0]);
      if (order[0] === 'mid') assert.match(flash, / What S1 shows stays on through what came in: its staging waits on @d, in the next scene's VO\. /);
      SO.mergeScene(order[1]);
      // The script is as it was, and so is the staging, but for its cue list's order (which changes nothing that plays).
      assert.deepEqual([files()[0], staging()], [script, was], order.join(' then '));
    }
  });

  test('a known limit: a split merged back with nothing that stayed waiting on what went clears the frame where it began', () => {
    // h is on from the start and x comes on at @a; only y, which went, is timed to @b. A split leaves no trace of itself.
    openScript(SPLIT_LEAD, (l) => {
      l.scenes.one.elements.push(txt('h'), txt('x', 'a'), txt('y', 'b'));
      l.scenes.one.camera.push({ id: 'k0', cue: 'a', x: 960, y: 540, zoom: 1.5 });
    });
    const script = files()[0];
    SO.splitSceneAt('one', 2, { id: 'later', title: 'Later' });
    SO.mergeScene('later');
    // As any two scenes merged: what S1 showed leaves at @t, and the camera comes back out there. The script is as it was.
    assert.deepEqual(sc('one').elements.map((e) => [e.id, e.exit?.cue]), [['h', 't'], ['x', 't'], ['y', undefined]]);
    assert.deepEqual(sc('one').camera.map((k) => [k.cue, k.zoom]), [['a', 1.5], ['t', 1]]);
    assert.equal(files()[0], script);
    // With no cue on the first word that went, the seam's cue goes into the script there.
    openScript(`# L\n\n## S1 · One %%scene:one%%\n\nFirst %%cue:a%%words here.\n\nThen %%cue:b%%more words.\n`, (l) => {
      l.scenes.one.elements.push(txt('h'), txt('x', 'a'), txt('y', 'b'));
    });
    SO.splitSceneAt('one', 1, { id: 'later', title: 'Later' });
    SO.mergeScene('later');
    assert.deepEqual([blocks('one'), sc('one').elements.map((e) => [e.id, e.exit?.cue])], [
      ['First %%cue:a%%words here.', '%%cue:then%%Then %%cue:b%%more words.'],
      [['h', 'then'], ['x', 'then'], ['y', undefined]],
    ]);
  });

  test("the seam's cue goes on the first word, not on a `%%` left over before it", () => {
    openScript(`# L\n\n## S1 · One %%scene:one%%\n\nFirst %%cue:a%%words here.\n\n%\\% Then %%cue:b%%more words.\n`, (l) => {
      l.scenes.one.elements.push(txt('h'), txt('x', 'a'), txt('y', 'b'));
    });
    SO.splitSceneAt('one', 1, { id: 'later', title: 'Later' });
    SO.mergeScene('later');
    assert.deepEqual(blocks('one'), ['First %%cue:a%%words here.', '%% %%cue:then%%Then %%cue:b%%more words.']);
    assert.deepEqual(sc('one').elements.map((e) => [e.id, e.exit?.cue]), [['h', 'then'], ['x', 'then'], ['y', undefined]]);
  });

  test("a split that would leave a comment after a paragraph's end cues to pair with a `%%` left over before them is refused, saying why: the comment stays", () => {
    const p = 'Fifty %% off %%cue:x%%\n%%aside\nmore%%';
    const md = `# L\n\n## S1 · One %%scene:one%%\n\nFifty %\\% off %%cue:x%%\n%%aside\nmore%%\n\nNext words.\n`;
    for (const at of [{}, { locked: true, approvals: { '#protected': { [MD.voKey(p)]: 'approved' } } }]) {
      openScript(md, () => undefined, at);
      const before = doc();
      SO.splitSceneAt('one', 1, { id: 'later', title: 'Later' });
      assert.equal(doc(), before);
      assert.equal(flash, 'Splitting S1 here would pair a `%%` left over with another and hide "%% off" and make "aside more%%" heard. Take that `%%` out first.');
    }
  });

  test("a leftover shelf cue whose name a scene further on places doesn't hold the frame: only the scene after the merged one counts", () => {
    // S1's p leaves at @point, on its shelf, which S4 places as its own; S2 comes on at its own cue.
    const md = `# L\n\n## S1 · One %%scene:one%%\n\nFirst %%cue:a%%words here.\n\n## S2 · Two %%scene:two%%\n\nSecond %%cue:s2a%%scene words.\n\n## S3 · Three %%scene:three%%\n\nThree %%cue:x3%%words.\n\n## S4 · Four %%scene:four%%\n\nFour %%cue:point%%words.\n`;
    const staged = (cue: string) => (l: LessonDoc) => {
      l.scenes.one.elements.push(txt('h'), txt('p', 'a', { exit: { cue, preset: 'fade' } }));
      l.scenes.one.cues[cue] = {};
      l.scenes.one.camera.push({ id: 'k0', cue: 'a', x: 300, y: 300, zoom: 2 });
      l.scenes.two.elements.push(txt('L2', 's2a'));
    };
    openScript(md, staged('point'));
    SO.mergeScene('two');
    assert.deepEqual(sc('one').elements.map((e) => [e.id, e.exit?.cue]), [['h', 'second'], ['p', 'point'], ['L2', undefined]]);
    assert.deepEqual(sc('one').camera.map((k) => [k.cue, k.zoom]), [['a', 2], ['second', 1]]);
    // One S3 places, the scene after S2, is as a second split leaves it: S1 plays on through.
    openScript(md, staged('x3'));
    SO.mergeScene('two');
    assert.deepEqual(sc('one').elements.map((e) => [e.id, e.exit?.cue]), [['h', undefined], ['p', 'x3'], ['L2', undefined]]);
    assert.deepEqual(sc('one').camera.map((k) => [k.cue, k.zoom]), [['a', 2]]);
    assert.match(flash, / its staging waits on @x3, in the next scene's VO\. /);
  });

  test('the shelf and lint say which waiting cues the scene either side places, and which a merge would place here', async () => {
    const L = await import('../server/lint.ts');
    const waits = () => L.lint(doc().lesson!).warnings.filter((w) => w.includes('waits on'));
    const sides = (id: string) => SO.shelfSides(doc().script, id, shelf(id), sc(id));
    openScript(SPLIT, splitStaged);
    SO.splitSceneAt('one', 2, { id: 'later', title: 'Later' });
    // S1 waits on @b and @c, which S2 places; S2 waits on @a, which S1 places. Both stay listed, worded as what they are.
    // A merge back places @b and @c; S2's @a it keeps apart from S1's own (@a-2), so that line says only where @a is.
    assert.deepEqual(sides('one'), [
      { cues: ['b', 'c'], where: "In S2's VO, after this scene ends:", why: "nothing here plays at them, and Merge into previous (S2's Delete, in Script) would place them here." },
    ]);
    assert.deepEqual(sides('later'), [{ cues: ['a'], where: "In S1's VO, before this scene starts:", why: 'nothing here plays at it.' }]);
    assert.deepEqual(waits(), [
      "L/one: waits on @b, @c, in L/later's VO, after this scene ends: nothing here plays at them, and Merge into previous (L/later's Delete, in Script) would place them here",
      "L/later: waits on @a, in L/one's VO, before this scene starts: nothing here plays at it",
    ]);
    // Its last paragraph deleted from S2: @c is in no VO now, and is listed as any cue not in the VO yet.
    S.useStore.getState().edit((d) => void MD.scenesOf(d.script!)[1].blocks.pop());
    assert.deepEqual(sides('one'), [
      { cues: ['c'], where: '', why: null },
      { cues: ['b'], where: "In S2's VO, after this scene ends:", why: "nothing here plays at it, and Merge into previous (S2's Delete, in Script) would place it here." },
    ]);
    assert.deepEqual(waits().slice(0, 2), [
      'L/one: waits on cue(s) not in the VO yet: @c',
      "L/one: waits on @b, in L/later's VO, after this scene ends: nothing here plays at it, and Merge into previous (L/later's Delete, in Script) would place it here",
    ]);
    // A label only, by name and scene order: with a scene moved in between, @b is two scenes on, and merging both still
    // places it (shelfSides). Moved before S1, it is the scene before's, which says only where it is.
    SO.reorderScene('two', 'later');
    assert.deepEqual(sides('one').map((g) => [g.cues, g.where]), [[['c'], ''], [['b'], "In S3's VO, two scenes on:"]]);
    SO.reorderScene('later', 'one');
    assert.deepEqual(sides('one'), [
      { cues: ['c'], where: '', why: null },
      { cues: ['b'], where: "In S1's VO, before this scene starts:", why: 'nothing here plays at it.' },
    ]);
  });

  test('the shelf and lint say a cue the scene after next places is placed by a merge of both', async () => {
    const L = await import('../server/lint.ts');
    // mv steps at @b, @c and @d. Split at Charlie, then at Bravo: S2 places @b, S3 places @c and @d.
    openScript(M4, (l) => l.scenes.one.elements.push(txt('mv', undefined, { steps: [{ id: 's2', cue: 'b', set: { x: 1 } }, { id: 's3', cue: 'c', set: { x: 2 } }, { id: 's4', cue: 'd', set: { x: 3 } }] })));
    SO.splitSceneAt('one', 2, { id: 'late', title: 'Late' });
    SO.splitSceneAt('one', 1, { id: 'mid', title: 'Mid' });
    assert.deepEqual(SO.shelfSides(doc().script, 'one', shelf('one'), sc('one')), [
      { cues: ['b'], where: "In S2's VO, after this scene ends:", why: "nothing here plays at it, and Merge into previous (S2's Delete, in Script) would place it here." },
      { cues: ['c', 'd'], where: "In S3's VO, two scenes on:", why: "nothing here plays at them, and Merge into previous (S2's Delete, twice, in Script) would place them here." },
    ]);
    assert.deepEqual(
      L.lint(doc().lesson!).warnings.filter((w) => w.startsWith('L/one:')),
      [
        "L/one: waits on @b, in L/mid's VO, after this scene ends: nothing here plays at it, and Merge into previous (L/mid's Delete, in Script) would place it here",
        "L/one: waits on @c, @d, in L/late's VO, two scenes on: nothing here plays at them, and Merge into previous (L/mid's Delete, then L/late's, in Script) would place them here",
      ],
    );
    SO.mergeScene('mid');
    SO.mergeScene('late');
    assert.deepEqual([shelf('one'), sc('one').elements[0].steps?.map((x) => x.cue)], [[], ['b', 'c', 'd']]);
  });

  /** S1 places @stack. S2's staging waits on a @stack of its own, on its shelf (its marker was cut): two cues of one name. */
  const BLOCK = `# L

## S1 · One %%scene:one%%

First %%cue:a%%words here, and then %%cue:stack%%the stack lands on the table.

## S2 · Two %%scene:two%%

Next %%cue:n%%we count %%cue:m%%what got through.
`;
  const stackStaged = (extra: (l: LessonDoc) => void) => (l: LessonDoc) => {
    l.scenes.one.elements.push(txt('title'), txt('s1poster', 'stack'));
    l.scenes.two.elements.push(txt('panel', 'n'));
    extra(l);
    l.scenes.two.cues.stack = {};
  };
  /** The elements on screen in scene `s` at frame `f`, as the renderer works it out. */
  const onScreen = (s: SceneDoc, f: number) => {
    const cue = (c: string | null) => (c === null ? 0 : (s.timing.frames[c] ?? 10_000_000));
    return s.elements
      .filter((e) => {
        const x = ST.elementState(e, { frame: f, fps: 30, cue }) as unknown as { visible: boolean; tf: { opacity: number }; look: { opacity: number } };
        return x.visible && x.tf.opacity * x.look.opacity > 0.01;
      })
      .map((e) => e.id);
  };
  const ownBlock = " S1's VO has its own @stack, so what came in waiting on it waits on @stack-2 now. ";

  test("merged into a scene whose VO places a name its shelf has: that scene's cue, so what came in waits on one of its own", () => {
    // A sticker on from S2's start that leaves at its shelf @stack: on through S2, and through S2's part after the merge.
    openScript(BLOCK, stackStaged((l) => l.scenes.two.elements.push(txt('sticker', undefined, { exit: { cue: 'stack', preset: 'fade' } }))));
    SO.mergeScene('two');
    const one = sc('one');
    const sticker = one.elements.find((e) => e.id === 'sticker')!;
    assert.deepEqual([sticker.enter?.cue, sticker.exit?.cue, 'stack-2' in one.timing.frames], ['next', 'stack-2', false]);
    assert.ok(onScreen(one, one.timing.frames.m + 10).includes('sticker'));
    assert.ok(flash.includes(ownBlock), flash);
    assert.match(flash, / @stack-2 isn't in S1's VO: drag it from the shelf onto words\.$/);
    // A badge that comes on at S2's shelf @stack never showed in S2, and doesn't in S1 at S1's @stack.
    openScript(BLOCK, stackStaged((l) => l.scenes.two.elements.push(txt('badge', 'stack'))));
    SO.mergeScene('two');
    assert.equal(sc('one').elements.find((e) => e.id === 'badge')!.enter?.cue, 'stack-2');
    assert.deepEqual([...Array(sc('one').timing.end).keys()].filter((f) => onScreen(sc('one'), f).includes('badge')), []);
    // A camera push at S2's shelf @stack doesn't move S1's camera at S1's @stack.
    openScript(BLOCK, stackStaged((l) => l.scenes.two.camera.push({ id: 'push', cue: 'stack', x: 400, y: 300, zoom: 2.5 })));
    SO.mergeScene('two');
    assert.deepEqual(sc('one').camera.map((k) => [k.id, k.cue]), [['push', 'stack-2']]);
  });

  test("merged into a scene whose VO places a name its shelf has: that scene's cue keeps its offset, and the shelf one takes the other", () => {
    openScript(BLOCK, stackStaged((l) => l.scenes.two.elements.push(txt('badge', 'stack'))));
    S.useStore.getState().edit((d) => void (d.lesson!.scenes.two.cues.stack = { offset: 12 }));
    // A stale entry of a name S1 places, nothing in S2 timed to it, isn't S1's cue either.
    S.useStore.getState().edit((d) => void (d.lesson!.scenes.two.cues.a = { offset: 5 }));
    assert.deepEqual(sc('two').cues.a, { offset: 5 });
    const frames = { ...sc('one').timing.frames };
    SO.mergeScene('two');
    const one = sc('one');
    assert.deepEqual([one.timing.frames.stack, one.timing.frames.a, one.cues.stack, one.cues.a, one.cues['stack-2']], [frames.stack, frames.a, {}, {}, { offset: 12 }]);
    assert.equal(one.elements.find((e) => e.id === 's1poster')!.enter?.cue, 'stack');
  });

  /** What a split leaves on both shelves at @hit: S1's mv moves there, S2's panel pulses there. */
  const leftHits = (l: LessonDoc) => {
    l.scenes.one.elements.push(txt('title'), txt('mv', undefined, { steps: [{ id: 's1', cue: 'hit', set: { x: 1 } }] }));
    l.scenes.two.elements.push(txt('panel', 'n', { pulses: [{ cue: 'hit', kind: 'pop' }] }));
    l.scenes.one.cues.hit = {};
    l.scenes.two.cues.hit = {};
  };
  /** S1 and S2 each stage a template piece that comes on at a @hit of its own, on their shelves. */
  const hits = (l: LessonDoc) => {
    l.scenes.one.elements.push(txt('title'), txt('s1tpl', 'hit'));
    l.scenes.two.elements.push(txt('panel', 'n'), txt('s2tpl', 'hit'));
    l.scenes.one.cues.hit = {};
    l.scenes.two.cues.hit = {};
  };
  const S3 = `${BLOCK}\n## S3 · Three %%scene:three%%\n\nThe %%cue:hit%%hit lands.\n`;

  test('a name on both shelves stays two cues, unless the scene after places it: then it is one, and the flash says so', () => {
    openScript(BLOCK, leftHits);
    SO.mergeScene('two');
    const els = () => Object.fromEntries(sc('one').elements.map((e) => [e.id, e]));
    const at = () => [els().mv.steps?.[0].cue, els().panel.pulses?.[0].cue];
    assert.deepEqual([...at(), shelf('one')], ['hit', 'hit-2', ['hit', 'hit-2']]);
    assert.ok(flash.includes(" S1's staging waits on its own @hit, so what came in waiting on it waits on @hit-2 now. "), flash);
    // With S3 placing @hit, as two splits leave a name both shelves wait on (the second split inside the first's part):
    // one cue, and merging S3 in places it for both. The flash names S3 by its heading: it is S2 now.
    openScript(S3, leftHits);
    SO.mergeScene('two');
    assert.deepEqual([...at(), shelf('one')], ['hit', 'hit', ['hit']]);
    assert.ok(flash.includes(" What came in and S1's own staging both wait on @hit now, one cue that the VO of “S2 · Three” places. "), flash);
    assert.doesNotMatch(flash, /drag/);
    SO.mergeScene('three');
    assert.deepEqual([...at(), shelf('one'), 'hit' in sc('one').timing.frames], ['hit', 'hit', [], true]);
  });

  test('a shelf name something comes on or the camera moves at is never one cue with another scene\'s: a split never leaves one', () => {
    const on = (id: string) => [...Array(sc('one').timing.end + 1).keys()].filter((f) => onScreen(sc('one'), f).includes(id));
    const at = (id: string) => sc('one').elements.find((e) => e.id === id)!.enter?.cue;
    // On both shelves, with S3 placing @hit: two template pieces, apart. Merging S3 in keeps S1's apart from S3's too.
    openScript(S3, (l) => {
      hits(l);
      l.scenes.three.elements.push(txt('s3poster', 'hit'));
    });
    SO.mergeScene('two');
    assert.deepEqual([at('s1tpl'), at('s2tpl')], ['hit', 'hit-2']);
    SO.mergeScene('three');
    assert.deepEqual([at('s1tpl'), at('s2tpl'), at('s3poster'), shelf('one')], ['hit-3', 'hit-2', 'hit', ['hit-3', 'hit-2']]);
    assert.ok(flash.includes(" What S1's staging waited on as @hit, on its shelf, waits on @hit-3 now, apart from what came in. Drag @hit-3 onto @hit's word if they are the same cue."), flash);
    assert.deepEqual([on('s1tpl'), on('s2tpl'), on('s3poster').length > 0], [[], [], true]);
    // On S1's shelf only, S2 placing @n: S1's piece and its camera push stay apart from S2's @n, which plays S2's own.
    openScript(`# L\n\n## S1 · One %%scene:one%%\n\nFirst %%cue:a%%words here about the odds.\n\n## S2 · Two %%scene:two%%\n\nNext %%cue:n%%we count %%cue:m%%the totals.\n`, (l) => {
      l.scenes.one.elements.push(txt('title'), txt('odds', 'n'));
      l.scenes.one.camera.push({ id: 'push', cue: 'n', x: 400, y: 300, zoom: 2 });
      l.scenes.one.cues.n = { offset: 4 };
      l.scenes.two.elements.push(txt('race', 'n'));
      l.scenes.two.cues.n = { offset: 7 };
    });
    SO.mergeScene('two');
    assert.deepEqual([at('odds'), sc('one').camera.map((k) => k.cue), at('race'), on('odds')], ['n-2', ['n-2'], 'n', []]);
    assert.deepEqual([sc('one').cues.n, sc('one').cues['n-2']], [{ offset: 7 }, { offset: 4 }]);
    assert.ok(flash.includes(" What S1's staging waited on as @n, on its shelf, waits on @n-2 now, apart from what came in. Drag @n-2 onto @n's word if they are the same cue."), flash);
  });

  test("a scene's own shelf cue kept apart from what came in: the flash says which drag makes them one, and that drag plays it", () => {
    // ↓ moved the paragraph with @rate into S2. S1's chart comes on at @rate and its camera pushes there, so merging S2
    // back keeps them apart (startsAt). Dragging the new name onto @rate's word joins them by row.
    const md = `# L\n\n## S1 · One %%scene:one%%\n\nFirst %%cue:a%%words here.\n\nAnd the %%cue:rate%%rate goes up.\n\n## S2 · Two %%scene:two%%\n\nNext %%cue:n%%we count %%cue:m%%the rest.\n`;
    openScript(md, (l) => {
      l.scenes.one.elements.push(txt('title'), txt('chart', 'rate'));
      l.scenes.one.camera.push({ id: 'push', cue: 'rate', x: 700, y: 400, zoom: 1.6 });
      l.scenes.one.cues.rate = { offset: 7 };
      l.scenes.two.elements.push(txt('panel', 'n'));
    });
    const chart = () => [...Array(sc('one').timing.end + 1).keys()].filter((f) => onScreen(sc('one'), f).includes('chart')).length;
    assert.ok(chart() > 0);
    S.useStore.getState().edit((d) => void VOO.moveBlockAcross(d, 'one', blocks('one')!.length - 1, 1));
    SO.mergeScene('two');
    assert.deepEqual([sc('one').elements.find((e) => e.id === 'chart')!.enter?.cue, sc('one').camera.map((k) => k.cue), chart()], ['rate-2', ['rate-2'], 0]);
    assert.ok(flash.includes(" What S1's staging waited on as @rate, on its shelf, waits on @rate-2 now, apart from what came in. Drag @rate-2 onto @rate's word if they are the same cue."), flash);
    const i = blocks('one')!.findIndex((t) => t.includes('%%cue:rate%%'));
    S.useStore.getState().edit((d) => void VOO.placeCue(d, 'one', 'rate-2', i, blocks('one')![i].indexOf('%%cue:rate%%')));
    // The cue the move put at the paragraph's start is on "And the", little words: it is named after "rate".
    assert.equal(blocks('one')![i], '%%cue:rate-3%%And the %%cue:rate-2%%%%cue:rate%%rate goes up.');
    assert.ok(chart() > 0);
  });

  test('a cue that comes into a scene gets a number its cue list and staging have nowhere', () => {
    // S1 places @stack, S2's badge waits on a @stack of its own (@stack-2 after the merge), S3 places its own @stack.
    const md = `${BLOCK}\n## S3 · Three %%scene:three%%\n\nThen %%cue:t%%we stop %%cue:stack%%a second stack and %%cue:z%%move on.\n`;
    const staged = stackStaged((l) => {
      l.scenes.two.elements.push(txt('badge', 'stack'));
      l.scenes.three.elements.push(txt('s3poster', 'stack'));
    });
    const badge = () => [sc('one').elements.find((e) => e.id === 'badge')!.enter?.cue, [...Array(sc('one').timing.end + 1).keys()].filter((f) => onScreen(sc('one'), f).includes('badge'))];
    openScript(md, staged);
    SO.mergeScene('two');
    SO.mergeScene('three');
    assert.equal(blocks('one')?.at(-1), '%%cue:then%%Then %%cue:t%%we stop %%cue:stack-3%%a second stack and %%cue:z%%move on.');
    assert.deepEqual([badge(), sc('one').elements.find((e) => e.id === 's3poster')!.enter?.cue], [['stack-2', []], 'stack-3']);
    // ↑ on S3's paragraph, after S2 merged: the same.
    openScript(md, staged);
    SO.mergeScene('two');
    S.useStore.getState().edit((d) => void VOO.moveBlockAcross(d, 'three', 0, -1));
    assert.equal(blocks('one')?.at(-1), 'Then %%cue:t%%we stop %%cue:stack-3%%a second stack and %%cue:z%%move on.');
    assert.deepEqual(badge(), ['stack-2', []]);
  });

  test('a known limit: a part of what went that lands at a cue before the split comes back waiting on the shelf', () => {
    // A gauge that comes on at @d with a mark landing at @b (a cue its definition names): split at Charlie, it goes,
    // and its mark waits on @b.
    const md = `# L\n\n## S1 · One %%scene:one%%\n\nAlpha %%cue:a%%words here.\n\nBravo %%cue:b%%words here.\n\nCharlie %%cue:c%%words here.\n\nDelta %%cue:d%%words here.\n`;
    openScript(md, (l) =>
      l.scenes.one.elements.push(txt('title'), gauge('bb', { value: 5, marks: [{ value: 3 }, { value: 3, cue: 'b' }], enter: { cue: 'd', preset: 'rise' } })),
    );
    SO.splitSceneAt('one', 2, { id: 'later', title: 'Later' });
    SO.mergeScene('later');
    const bb = sc('one').elements.find((e) => e.id === 'bb') as GaugeEl;
    assert.deepEqual([bb.marks.map((b) => b.cue), shelf('one')], [[undefined, 'b-2'], ['b-2']]);
    assert.ok(flash.includes(" S1's VO has its own @b, so what came in waiting on it waits on @b-2 now. "), flash);
  });

  test('a shelf cue something comes on at is listed with the rest: no merge places it', async () => {
    const L = await import('../server/lint.ts');
    // S1's piece comes on at @n and its title leaves at @m, both on its shelf; S2 places both.
    openScript(`# L\n\n## S1 · One %%scene:one%%\n\nFirst %%cue:a%%words here about the odds.\n\n## S2 · Two %%scene:two%%\n\nNext %%cue:n%%we count %%cue:m%%the totals.\n`, (l) => {
      l.scenes.one.elements.push(txt('title', undefined, { exit: { cue: 'm', preset: 'fade' } }), txt('odds', 'n'));
      Object.assign(l.scenes.one.cues, { n: {}, m: {} });
    });
    assert.deepEqual(SO.shelfSides(doc().script, 'one', shelf('one'), sc('one')), [
      { cues: ['n'], where: '', why: null },
      { cues: ['m'], where: "In S2's VO, after this scene ends:", why: "nothing here plays at it, and Merge into previous (S2's Delete, in Script) would place it here." },
    ]);
    assert.deepEqual(L.lint(doc().lesson!).warnings.filter((w) => w.startsWith('L/one: waits')), [
      'L/one: waits on cue(s) not in the VO yet: @n',
      "L/one: waits on @m, in L/two's VO, after this scene ends: nothing here plays at it, and Merge into previous (L/two's Delete, in Script) would place it here",
    ]);
  });

  test("a cue pasted in from the next scene's staging: the label says a merge would place it here, not that it brings it back", async () => {
    const L = await import('../server/lint.ts');
    // S2's title leaves at its own @m. Copied into S1, it waits there on @m, which S1's VO never had.
    const md = `# L\n\n## S1 · One %%scene:one%%\n\nFirst %%cue:a%%words here.\n\n## S2 · Two %%scene:two%%\n\nNext %%cue:m%%we count.\n`;
    openScript(md, (l) => l.scenes.two.elements.push(txt('title', undefined, { exit: { cue: 'm', preset: 'fade' } })), { mode: 'stage', sceneId: 'two', selection: ['title'] });
    A.copySelection();
    S.useStore.setState({ sceneId: 'one', selection: [] } as never);
    A.paste();
    assert.deepEqual(shelf('one'), ['m']);
    const why = "nothing here plays at it, and Merge into previous (S2's Delete, in Script) would place it here.";
    assert.deepEqual(SO.shelfSides(doc().script, 'one', shelf('one'), sc('one')), [{ cues: ['m'], where: "In S2's VO, after this scene ends:", why }]);
    // The flash and the inspector's cue lists say what the shelf says.
    assert.equal(flash, `Pasted. It waits on @m, in S2's VO, after this scene ends: ${why}`);
    assert.equal(SO.shelfLabel(doc().script, 'one', 'm', sc('one')), "in S2's VO, after this scene ends");
    assert.deepEqual(L.lint(doc().lesson!).warnings.filter((w) => w.startsWith('L/one: waits')), [
      "L/one: waits on @m, in L/two's VO, after this scene ends: nothing here plays at it, and Merge into previous (L/two's Delete, in Script) would place it here",
    ]);
  });

  test("pasted from the scene before: the flash and the inspector say where its cue is, as the shelf does, and the rest go to drag", () => {
    // S1's title leaves at @zero, in S1's VO. Copied into S2, it waits there on @zero.
    const md = `# L\n\n## S1 · One %%scene:one%%\n\n%%cue:zero%%First words here.\n\n## S2 · Two %%scene:two%%\n\nNext %%cue:m%%we count.\n`;
    openScript(md, (l) => {
      l.scenes.one.elements.push(txt('title', undefined, { exit: { cue: 'zero', preset: 'fade' } }), txt('odd', undefined, { pulses: [{ cue: 'zz', kind: 'pop' }] }));
      l.scenes.one.cues.zz = {};
    }, { mode: 'stage', sceneId: 'one', selection: ['title', 'odd'] });
    A.copySelection();
    S.useStore.setState({ sceneId: 'two', selection: [] } as never);
    A.paste();
    assert.deepEqual(shelf('two').sort(), ['zero', 'zz']);
    assert.equal(flash, "Pasted. It waits on @zz, not in this scene's VO: drag it from the shelf onto words. And on @zero, in S1's VO, before this scene starts: nothing here plays at it.");
    assert.equal(SO.shelfLabel(doc().script, 'two', 'zero', sc('two')), "in S1's VO, before this scene starts");
    assert.equal(SO.shelfLabel(doc().script, 'two', 'zz', sc('two')), 'on the shelf, not in the VO');
  });

  test("pasted onto a shelf that has one of its cues already: the flash names that one too, but a duplicate's doesn't", () => {
    // S1's two texts pop at @opener and @second, both on S1's shelf; S2's shelf has an @opener of its own.
    const md = `# L\n\n## S1 · One %%scene:one%%\n\n%%cue:zero%%First words here.\n\n## S2 · Two %%scene:two%%\n\nNext %%cue:m%%we count.\n`;
    openScript(md, (l) => {
      l.scenes.one.elements.push(txt('a', undefined, { pulses: [{ cue: 'opener', kind: 'pop' }] }), txt('b', undefined, { pulses: [{ cue: 'second', kind: 'pop' }] }));
      Object.assign(l.scenes.one.cues, { opener: {}, second: {} });
      l.scenes.two.cues.opener = {};
    }, { mode: 'stage', sceneId: 'one', selection: ['a', 'b'] });
    A.copySelection();
    S.useStore.setState({ sceneId: 'two', selection: [] } as never);
    A.paste();
    assert.deepEqual(shelf('two').sort(), ['opener', 'second']);
    assert.equal(flash, "Pasted. It waits on @second, not in this scene's VO: drag it from the shelf onto words. And on @opener, already on the shelf.");
    // Only the one already there: still said.
    S.useStore.setState({ sceneId: 'one', selection: ['a'] } as never);
    A.copySelection();
    S.useStore.setState({ sceneId: 'two', selection: [] } as never);
    A.paste();
    assert.equal(flash, 'Pasted. It waits on @opener, already on the shelf.');
    // A duplicate waits on what its original did: nothing to say.
    flash = '';
    S.useStore.setState({ selection: [doc().lesson!.scenes.two.elements.at(-1)!.id] } as never);
    A.duplicateSelection();
    assert.equal(doc().lesson!.scenes.two.elements.length, 4);
    assert.doesNotMatch(flash, /shelf/);
  });

  test("a shelf label doesn't promise a merge brings back a name the scene before's VO places", async () => {
    const L = await import('../server/lint.ts');
    openScript(BLOCK, stackStaged((l) => l.scenes.two.elements.push(txt('sticker', undefined, { exit: { cue: 'stack', preset: 'fade' } }))));
    assert.deepEqual(SO.shelfSides(doc().script, 'two', shelf('two'), sc('two')), [{ cues: ['stack'], where: "In S1's VO, before this scene starts:", why: 'nothing here plays at it.' }]);
    assert.deepEqual(L.lint(doc().lesson!).warnings.filter((w) => w.includes('@stack')), ["L/two: waits on @stack, in L/one's VO, before this scene starts: nothing here plays at it"]);
    // A split's leftover, the scenes then swapped: lv, on through S2, stays on through it after the merge.
    openScript(`# L\n\n## S1 · One %%scene:one%%\n\nFirst %%cue:a%%words here and a few more.\n\nThen %%cue:b%%more words, and %%cue:c%%the rest.\n\n## S2 · Two %%scene:two%%\n\nTwo %%cue:d%%words over here.\n`, (l) =>
      l.scenes.one.elements.push(txt('title'), txt('poster', 'a'), txt('lv', undefined, { exit: { cue: 'c', preset: 'fade' } })),
    );
    SO.splitSceneAt('one', 1, { id: 'later', title: 'Later' });
    SO.reorderScene('later', 'one');
    assert.deepEqual(SO.shelfSides(doc().script, 'one', shelf('one'), sc('one')), [{ cues: ['c'], where: "In S1's VO, before this scene starts:", why: 'nothing here plays at it.' }]);
    SO.mergeScene('one');
    const m = sc('later');
    assert.equal(m.elements.find((e) => e.id === 'lv')!.exit?.cue, 'c-2');
    assert.ok(onScreen(m, m.timing.end - 1).includes('lv'));
  });

  test('a split leaves the cues a layout on from the start is timed to that went on the shelf, and says they need no deleting', () => {
    // On from the scene's start, leaving at @four, which the split takes; and a gauge whose mark lands there.
    openScript(`# L\n\n## S1 · One %%scene:one%%\n\nThe %%cue:three%%first.\n\nThen %%cue:four%%the second.\n`, (l) => {
      l.scenes.one.elements.push(
        txt('ab', undefined, { name: 'Main and sides', exit: { cue: 'four', preset: 'fade' }, pulses: [{ cue: 'three', kind: 'pop' }, { cue: 'four', kind: 'nod' }] }),
        gauge('row', { value: 5, marks: [{ value: 3 }, { value: 3, cue: 'four' }] }),
      );
    });
    const before = files();
    SO.splitSceneAt('one', 1, { id: 'later', title: 'Later' });
    const ab = sc('one').elements.find((e) => e.id === 'ab')!;
    // It keeps its exit and its nod at @four, which S1 ends before now: they don't play, and a merge back plays them.
    assert.deepEqual([ab.exit?.cue, ab.pulses?.map((p) => p.cue)], ['four', ['three', 'four']]);
    assert.deepEqual([sc('one').cues, shelf('one')], [{ three: {}, four: {} }, ['four']]);
    assert.equal(
      flash,
      'From here on is S2 now, with @four. S1 ends before @four now, so what Main and sides and gauge 5 of 3+3 do there ' +
        "doesn't play: they stay as they are to the end of S1, and @four waits on S1's shelf. Merge into previous (S2's Delete, in Script) brings it back, so it doesn't need deleting.",
    );
    SO.mergeScene('later');
    assert.deepEqual(files(), before);
  });

  test('the split flash names once a layout whose cues went, and the cues that wait on the shelf for it', () => {
    // A layout on from the start whose map points two of its cues at ones the split takes, and one thing that stays and
    // pulses at one: each is named once.
    const md = `# L\n\n## S1 · One %%scene:one%%\n\nThe %%cue:three%%opener.\n\nThen %%cue:four%%the %%cue:five%%stack.\n`;
    openScript(md, (l) => {
      l.scenes.one.elements.push(
        { id: 'panel', name: 'Panel', type: 'instance', ref: 'ly-none', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, cueMap: { x1: 'four', x2: 'five' } } as unknown as DocElement,
        txt('row', undefined, { name: 'Row', pulses: [{ cue: 'five', kind: 'pop' }] }),
      );
    });
    SO.splitSceneAt('one', 1, { id: 'later', title: 'Later' });
    assert.deepEqual(shelf('one'), ['four', 'five']);
    assert.equal(
      flash,
      'From here on is S2 now, with @four and @five. S1 ends before @four and @five now, so what Panel and Row do there ' +
        "doesn't play: they stay as they are to the end of S1, and @four and @five wait on S1's shelf. Merge into previous (S2's Delete, in Script) brings them back, so they don't need deleting.",
    );
    // One thing, at one cue: said in the singular.
    openScript(md, (l) => void l.scenes.one.elements.push(txt('row', undefined, { name: 'Row', pulses: [{ cue: 'five', kind: 'pop' }] })));
    SO.splitSceneAt('one', 1, { id: 'later', title: 'Later' });
    assert.equal(
      flash,
      'From here on is S2 now, with @four and @five. S1 ends before @five now, so what Row does there ' +
        "doesn't play: it stays as it is to the end of S1, and @five waits on S1's shelf. Merge into previous (S2's Delete, in Script) brings it back, so it doesn't need deleting.",
    );
  });

  test('a visual note right above the paragraph split at describes the beat that goes: it goes too', () => {
    openScript(`# L\n\n## S1 · One %%scene:one%%\n\n> Top.\n\nFirst words.\n\n> The stack.\n\n> Its numbers.\n\nThen %%cue:b%%more.\n`);
    SO.splitSceneAt('one', 4, { id: 'later', title: 'Later' });
    assert.deepEqual(blocks('one'), ['Top.', 'First words.']);
    assert.deepEqual(blocks('later'), ['The stack.', 'Its numbers.', 'Then %%cue:b%%more.']);
    // With no VO above it, a note stays: the old scene keeps its VO and what it is about.
    openScript(`# L\n\n## S1 · One %%scene:one%%\n\n> Top.\n\nFirst words.\n`);
    SO.splitSceneAt('one', 1, { id: 'later', title: 'Later' });
    assert.deepEqual([blocks('one'), blocks('later')], [['Top.'], ['First words.']]);
  });

  test('no split that would leave nothing behind or take nothing', () => {
    openScript(SPLIT, splitStaged);
    const before = doc();
    SO.splitSceneAt('one', 0, { id: 'later', title: 'Later' });
    SO.splitSceneAt('one', 4, { id: 'later', title: 'Later' });
    assert.equal(doc(), before);
  });
});

