// Editor actions against the real store: templates, deletes, what one undo step is, staggers. Run from the package folder:
//   node scripts/test.mjs actions-edit
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import type { CueRef, DocElement, InstanceEl, LessonDoc, LibraryDoc, SceneDoc, ShapeEl } from '../../src/doc/types.ts';
import { A, MD, LK, O, PIC, PR, S, SO, SY, base, doc, lesson, noLibrary, opener, poster, rack, sc, scene, type Corner, type PosterEl, type RackEl } from './actions-fixtures.ts';

let flash = '';
const open = opener((m) => void (flash = m));

beforeEach(() => {
  flash = '';
});

describe('templates', () => {
  test('a second copy gets cue names nothing else has', () => {
    const tpl = { id: 'tp', name: 'tp', background: { kind: 'color' }, camera: [], cues: ['b1', 'b1-2'], elements: [poster('t1', 100, 100, 'x', { enter: { cue: 'b1', preset: 'fade' } }), poster('t2', 300, 100, 'y', { enter: { cue: 'b1-2', preset: 'fade' } })] };
    open(lesson({ s1: scene([poster('e', 500, 500, 'z', { enter: { cue: 'b1', preset: 'fade' } })], { b1: 10 }) }), {}, { templates: { tp: tpl } });
    A.applyTemplate('tp');
    const cues = sc('s1').elements.slice(1).map((e) => e.enter?.cue);
    assert.equal(new Set(cues).size, 2);
    assert.ok(!cues.includes('b1'));
    assert.ok(!JSON.stringify(sc('s1')).includes('\\u0000'));
  });
  test('dropped while parked, its parts with no cue of their own enter on the parked cue, in one undo step', () => {
    // A map with an axis and two labels on no cue, and a poster on @h1.
    const table = { id: 'axis', type: 'table', x: 960, y: 540, w: 800, h: 300, ...base, cols: 1, rows: [{ cells: ['a'], cue: 'h2' }] } as unknown as DocElement;
    const tpl = { id: 'tp', name: 'tp', background: { kind: 'color' }, camera: [], cues: ['h1', 'h2'], elements: [table, poster('fast', 100, 100, 'x'), poster('h1', 300, 100, 'y', { enter: { cue: 'h1', preset: 'drop' } })] };
    for (const at of [{ parked: 'b', frame: 40 }, { parked: null, frame: 0 }, { parked: 'b', frame: 40, baseEdit: true }]) {
      open(lesson({ s1: scene([poster('own', 500, 500, 'z')], { a: 10, b: 40 }) }), at, { templates: { tp: tpl } });
      const depth = S.useStore.getState().past.length;
      A.applyTemplate('tp');
      const els = sc('s1').elements.slice(1);
      const on = at.parked && !at.baseEdit ? 'b' : undefined;
      assert.deepEqual(
        els.map((e) => e.enter),
        [on ? { cue: on, preset: A.enterPreset(table, doc().library) } : undefined, on ? { cue: on, preset: 'rise' } : undefined, { cue: 'h1', preset: 'drop' }],
        JSON.stringify(at),
      );
      // A row keeps its own cue.
      assert.equal((els[0] as unknown as { rows: { cue: string }[] }).rows[0].cue, 'h2');
      if (on) assert.match(flash, / What has no cue of its own in it enters on @b\.$/);
      else assert.doesNotMatch(flash, /enters on/);
      assert.equal(S.useStore.getState().past.length, depth + 1);
      S.useStore.getState().undo();
      assert.deepEqual(sc('s1').elements.map((e) => e.id), ['own']);
    }
  });
  test('dropped while parked, a part with an exit, move or pulse on a cue of its own keeps its timing, entering with the scene', () => {
    // Its @a is the VO's (f10), before the parked @b (f40): an entrance at @b would come after it left, never on screen.
    const tpl = {
      id: 'tp', name: 'tp', background: { kind: 'color' }, camera: [], cues: ['a'],
      elements: [
        poster('leaver', 100, 100, 'x', { exit: { cue: 'a', preset: 'fade' } }),
        poster('mover', 300, 100, 'y', { steps: [{ id: 'm', cue: 'a', set: { x: 400 } }] }),
        poster('nodder', 500, 100, 'z', { pulses: [{ cue: 'a', kind: 'nod' }] }),
      ],
    };
    open(lesson({ s1: scene([poster('own', 500, 500, 'z')], { a: 10, b: 40 }) }), { parked: 'b', frame: 40 }, { templates: { tp: tpl } });
    A.applyTemplate('tp');
    assert.deepEqual(sc('s1').elements.slice(1).map((e) => e.enter), [undefined, undefined, undefined]);
    // The flash says nothing enters on @b, as nothing does.
    assert.doesNotMatch(flash, /enters on/);
    // Beside a part with no cue at all, which does, as the flash says.
    const loose = { ...tpl, elements: [...tpl.elements, poster('still', 700, 100, 'w')] };
    open(lesson({ s1: scene([poster('own', 500, 500, 'z')], { a: 10, b: 40 }) }), { parked: 'b', frame: 40 }, { templates: { tp: loose } });
    A.applyTemplate('tp');
    assert.deepEqual(sc('s1').elements.slice(1).map((e) => e.enter?.cue), [undefined, undefined, undefined, 'b']);
    assert.match(flash, / What has no cue of its own in it enters on @b\.$/);
  });
  test('saved, it keeps the cues on the shelf its elements wait on', () => {
    // @later is on s1's shelf: pasted in, not yet dragged onto a word.
    const s1 = scene([poster('c1', 300, 300, 'K1', { enter: { cue: 'a', preset: 'rise' } }), poster('c2', 700, 300, 'K2', { enter: { cue: 'later', preset: 'rise' } })], { a: 30 });
    s1.cues.later = {};
    open(lesson({ s1, s2: scene([], { x: 30 }) }));
    A.saveSceneAsTemplate('Two posters');
    const tpl = Object.values(doc().library.templates)[0] as { id: string; cues: string[] };
    assert.deepEqual(tpl.cues, ['a', 'later']);
    S.useStore.setState({ sceneId: 's2' } as never);
    A.applyTemplate(tpl.id);
    assert.ok([...O.cuesUsed(sc('s2').elements, noLibrary)].every((c) => c in sc('s2').cues));
  });
  test("a cue the VO has a cue of that name for plays there, and the flash names it and the word", () => {
    // Ctrl+K named the scene's cues after their words; the template's @the-2 is about something else.
    const script = MD.parseScript('## S3 · Words %%scene:words%%\n\nLook at %%cue:the%%the first poster and %%cue:the-2%%the second poster.\n');
    const l = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
    SY.syncLesson(l, script, () => undefined);
    const tpl = { id: 'tp', name: 'tp', background: { kind: 'color' }, camera: [], cues: ['the-2', 'b1'], elements: [poster('t1', 100, 100, 'x', { enter: { cue: 'the-2', preset: 'fade' } }), poster('t2', 300, 100, 'y', { enter: { cue: 'b1', preset: 'fade' } })] };
    open(l, {}, { templates: { tp: tpl } });
    S.useStore.setState({ doc: { ...doc(), script } } as never);
    A.applyTemplate('tp');
    assert.equal(sc('words').elements.find((e) => e.enter?.cue === 'the-2')?.type, 'test.poster');
    assert.equal(flash, 'Template applied. Its @the-2 plays on the VO\'s cue of that name, on “the”. Drag its cues (b1) from the shelf into the VO: onto a word, or onto a cue\'s chip to merge into it.');
  });
  test('a cue it put on the shelf, dropped on a cue in the VO, merges into it as a rename does: one undo step, the VO untouched, the locked editor too', async () => {
    const CS = await import('./panels/CueStrip.tsx');
    // The VO has @glass where the template's first poster should come on.
    const md = '## S6 · Recap %%scene:recap%%\n\n%%cue:glass%%Glass bends, and each keyword %%cue:bend%%says how long.\n';
    const tpl = { id: 'tp', name: 'tp', background: { kind: 'color' }, camera: [], cues: ['k1', 'k2'], elements: [poster('t1', 100, 100, 'x', { enter: { cue: 'k1', preset: 'fade' } }), poster('t2', 300, 100, 'y', { enter: { cue: 'k2', preset: 'fade' } })] };
    for (const locked of [false, true]) {
      const script = MD.parseScript(md);
      const l = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
      SY.syncLesson(l, script, () => undefined);
      // In the locked editor the paragraph is protected: no marker may go inside its line.
      const approvals: Record<string, Record<string, string>> = locked ? { '#protected': { [MD.voKey(MD.scenesOf(script)[0].blocks[0].text)]: 'approved' } } : {};
      open(l, { approvals, locked }, { templates: { tp: tpl } });
      S.useStore.setState({ doc: { ...doc(), script } } as never);
      A.applyTemplate('tp');
      const t1 = sc('recap').elements.find((e) => e.enter?.cue === 'k1')!.id;
      const before = doc();
      const depth = S.useStore.getState().past.length;
      assert.equal(CS.mergeShelfCue('recap', 'k1', 'glass'), true);
      assert.equal(sc('recap').elements.find((e) => e.id === t1)?.enter?.cue, 'glass');
      assert.equal(sc('recap').cues.k1, undefined);
      assert.equal(doc().script, before.script, 'the VO is as it was');
      assert.deepEqual(LK.keptChanged(approvals, before.script!, doc().script!), []);
      assert.equal(S.useStore.getState().past.length, depth + 1);
      assert.match(flash, /^@k1 was waiting on the shelf: .+ plays on @glass now\.$/);
      S.useStore.getState().undo();
      assert.equal(sc('recap').elements.find((e) => e.id === t1)?.enter?.cue, 'k1');
      assert.ok('k1' in sc('recap').cues);
      // A chip from the VO, or onto a cue the VO doesn't have, is no merge.
      assert.equal(CS.mergeShelfCue('recap', 'bend', 'glass'), false);
      assert.equal(CS.mergeShelfCue('recap', 'k1', 'k2'), false);
      assert.equal(sc('recap').elements.find((e) => e.id === t1)?.enter?.cue, 'k1');
    }
  });
  test("a template's table, its rows on its cues: merging one names the row that plays on it, not the whole table", async () => {
    const CS = await import('./panels/CueStrip.tsx');
    // As tp-every-line: a table on from the start, its rows coming on at @l1 to @l3.
    const table = { id: 'lines', type: 'table', x: 960, y: 540, w: 800, h: 300, ...base, cols: 2, rows: [{ cells: ['a', '1'], cue: 'l1' }, { cells: ['b', '2'], cue: 'l2' }, { cells: ['c', '3'], cue: 'l3' }] } as unknown as DocElement;
    const tpl = { id: 'tp', name: 'tp', background: { kind: 'color' }, camera: [], cues: ['l1', 'l2', 'l3'], elements: [table] };
    const script = MD.parseScript('## S6 · Lines %%scene:lines%%\n\nThe %%cue:first%%first, and %%cue:bend%%the bend.\n');
    const l = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
    SY.syncLesson(l, script, () => undefined);
    open(l, {}, { templates: { tp: tpl } });
    S.useStore.setState({ doc: { ...doc(), script } } as never);
    A.applyTemplate('tp');
    assert.equal(CS.mergeShelfCue('lines', 'l1', 'first'), true);
    assert.equal(flash, '@l1 was waiting on the shelf: row 1 of “table, 3 rows” plays on @first now.');
    // Two rows on one cue: both named, and they play.
    S.useStore.getState().undo();
    S.useStore.getState().edit((d) => void ((d.lesson!.scenes.lines.elements[0] as unknown as { rows: { cue: string }[] }).rows[1].cue = 'l1'));
    assert.equal(CS.mergeShelfCue('lines', 'l1', 'first'), true);
    assert.equal(flash, '@l1 was waiting on the shelf: row 1 of “table, 3 rows” and row 2 of “table, 3 rows” play on @first now.');
  });
  test("a shelf cue with an offset dropped on a cue with none: that cue stays on its frame, and what waited plays at the shelf cue's offset", async () => {
    const CS = await import('./panels/CueStrip.tsx');
    const script = MD.parseScript('## S6 · Recap %%scene:recap%%\n\n%%cue:glass%%Glass bends, and each keyword %%cue:bend%%says how long.\n');
    const l = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
    SY.syncLesson(l, script, () => undefined);
    l.scenes.recap.elements.push(poster('own', 100, 100, 'x', { enter: { cue: 'glass', preset: 'fade' } }), poster('t1', 300, 100, 'y', { enter: { cue: 'k1', preset: 'fade' } }));
    l.scenes.recap.cues.k1 = { offset: 15 };
    open(l);
    S.useStore.setState({ doc: { ...doc(), script } } as never);
    // A first edit syncs the timing, as the editor's load does.
    S.useStore.getState().edit(() => undefined);
    const glass = sc('recap').timing.frames.glass;
    assert.equal(CS.mergeShelfCue('recap', 'k1', 'glass'), true);
    assert.equal(sc('recap').timing.frames.glass, glass);
    assert.deepEqual(sc('recap').cues.glass, {});
    assert.deepEqual(sc('recap').elements.map((e) => [e.enter?.cue, e.enter?.delay]), [['glass', undefined], ['glass', 15]]);
    assert.equal(flash, "@k1 was waiting on the shelf: “Empty poster · 2” plays on @glass now, 15 frames after it by delay, as @k1's offset had it.");
    // An offset that puts its entrance after @bend goes through too: an edit at @bend reads it where it plays, and it
    // comes on at the scene's last frame, where the scene held @k1.
    S.useStore.getState().undo();
    S.useStore.getState().edit((d) => void (d.lesson!.scenes.recap.cues.k1 = { offset: 5000 }));
    assert.equal(CS.mergeShelfCue('recap', 'k1', 'glass'), true);
    const lag = sc('recap').elements[1].enter!;
    assert.equal(lag.cue, 'glass');
    assert.equal(sc('recap').timing.frames.glass + (lag.delay ?? 0), sc('recap').timing.end - 1);
    assert.ok(sc('recap').timing.frames.bend < sc('recap').timing.end - 1);
    assert.match(flash, /^@k1 was waiting on the shelf: “Empty poster · 2” plays on @glass now, \d+ frames after it by delay, as @k1's offset had it\.$/);
    // One a move at both would leave two moves on one cue: refused, saying which, and nothing changes.
    S.useStore.getState().undo();
    S.useStore.getState().undo();
    S.useStore.getState().edit((d) => void (d.lesson!.scenes.recap.elements[0].steps = [{ id: 'a', cue: 'glass', set: { x: 1 } }, { id: 'b', cue: 'k1', set: { x: 2 } }]));
    const before = doc();
    const depth = S.useStore.getState().past.length;
    assert.equal(CS.mergeShelfCue('recap', 'k1', 'glass'), true, 'the drop is taken: refused, it places nothing either');
    assert.equal(doc(), before);
    assert.equal(S.useStore.getState().past.length, depth);
    assert.equal(flash, "@k1 and @glass can't be one cue: Empty poster · 1 has a move at each, and an element moves once a cue. Take one of those moves out first.");
  });
  test('two cues on one word: a rename of one to the other merges them; on different words it is refused, saying how to merge', async () => {
    const I = await import('./panels/Inspector.tsx');
    const md = '## S6 · Recap %%scene:recap%%\n\n%%cue:glass%%%%cue:k1%%Glass bends, and each keyword %%cue:bend%%says how long.\n';
    const script = MD.parseScript(md);
    const l = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
    SY.syncLesson(l, script, () => undefined);
    l.scenes.recap.elements.push(poster('t1', 100, 100, 'x', { enter: { cue: 'k1', preset: 'fade' } }));
    open(l, { approvals: {}, locked: false });
    S.useStore.setState({ doc: { ...doc(), script } } as never);
    const text = () => MD.scenesOf(doc().script!)[0].blocks[0].text;
    I.renameCue('k1', 'bend', 'recap');
    assert.equal(flash, "@bend is in this scene's VO already, on another word. To make them one cue, take @k1 out of the VO (the × on its chip in the VO strip), then drop it from the shelf onto @bend's chip, or rename it then.");
    // Asked for in Script, it says how there.
    S.useStore.setState({ mode: 'script' } as never);
    I.renameCue('k1', 'bend', 'recap');
    assert.match(flash, /take @k1 out of the VO \(Backspace over its chip\), then/);
    S.useStore.setState({ mode: 'stage' } as never);
    assert.equal(text(), '%%cue:glass%%%%cue:k1%%Glass bends, and each keyword %%cue:bend%%says how long.');
    const depth = S.useStore.getState().past.length;
    I.renameCue('k1', 'glass', 'recap');
    assert.equal(text(), '%%cue:glass%%Glass bends, and each keyword %%cue:bend%%says how long.');
    assert.equal(sc('recap').elements[0].enter?.cue, 'glass');
    assert.equal(S.useStore.getState().past.length, depth + 1);
    assert.equal(flash, "@k1 was on @glass's word, so the two are one cue now: “Empty poster” plays on @glass.");
    S.useStore.getState().undo();
    assert.equal(text(), '%%cue:glass%%%%cue:k1%%Glass bends, and each keyword %%cue:bend%%says how long.');
    assert.equal(sc('recap').elements[0].enter?.cue, 'k1');
    // The locked editor, on a protected line: the marker comes out of it, which the lock lets a kept line lose.
    const approvals = { '#protected': { [MD.voKey(text())]: 'approved' } };
    S.useStore.setState({ approvals, locked: true } as never);
    const before = doc().script!;
    I.renameCue('k1', 'glass', 'recap');
    assert.equal(text(), '%%cue:glass%%Glass bends, and each keyword %%cue:bend%%says how long.');
    assert.deepEqual(LK.keptChanged(approvals, before, doc().script!), []);
    S.useStore.setState({ approvals: {}, locked: false } as never);
  });
  test('two cues on one word in the locked editor, each on a line of its own above a protected line: the line the renamed one had goes', async () => {
    const I = await import('./panels/Inspector.tsx');
    const md = '## S6 · Recap %%scene:recap%%\n\n%%cue:k1%%\n%%cue:glass%%Glass bends, and each keyword %%cue:bend%%says how long.\n';
    const script = MD.parseScript(md);
    const l = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
    SY.syncLesson(l, script, () => undefined);
    l.scenes.recap.elements.push(poster('t1', 100, 100, 'x', { enter: { cue: 'k1', preset: 'fade' } }));
    const text = MD.scenesOf(script)[0].blocks[0].text;
    const approvals = { '#protected': { [MD.voKey(text)]: 'approved' } };
    open(l, { approvals, locked: true });
    S.useStore.setState({ doc: { ...doc(), script } } as never);
    I.renameCue('k1', 'glass', 'recap');
    assert.equal(MD.scenesOf(doc().script!)[0].blocks[0].text, '%%cue:glass%%Glass bends, and each keyword %%cue:bend%%says how long.');
    assert.deepEqual(LK.keptChanged(approvals, script, doc().script!), []);
    assert.equal(sc('recap').elements[0].enter?.cue, 'glass');
    assert.equal(flash, "@k1 was on @glass's word, so the two are one cue now: “Empty poster” plays on @glass.");
  });
  test('parked on the cue renamed: parked on its new name, and on the old one again with an undo, the new with a redo', async () => {
    const I = await import('./panels/Inspector.tsx');
    const md = '## S6 · Recap %%scene:recap%%\n\nGlass %%cue:glass%%%%cue:k1%%bends, and each keyword %%cue:bend%%says how long.\n';
    const script = MD.parseScript(md);
    const l = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
    SY.syncLesson(l, script, () => undefined);
    l.scenes.recap.elements.push(poster('t1', 100, 100, 'x', { enter: { cue: 'k1', preset: 'fade' } }));
    l.scenes.recap.cues.k1 = { offset: 6 };
    open(l);
    S.useStore.setState({ doc: { ...doc(), script } } as never);
    S.useStore.getState().edit(() => undefined);
    const f = { ...sc('recap').timing.frames };
    S.useStore.getState().park('k1');
    I.renameCue('k1', 'glass', 'recap');
    assert.equal(S.useStore.getState().parked, 'glass');
    S.useStore.getState().undo();
    assert.equal(S.useStore.getState().parked, 'k1');
    assert.ok(S.useStore.getState().frame >= f.k1, 'the playhead where @k1 settles');
    S.useStore.getState().redo();
    assert.equal(S.useStore.getState().parked, 'glass');
    // A rename to a new name, which undo takes away: back on the old one.
    S.useStore.getState().undo();
    I.renameCue('k1', 'row', 'recap');
    assert.equal(S.useStore.getState().parked, 'row');
    S.useStore.getState().undo();
    assert.equal(S.useStore.getState().parked, 'k1');
    // Parked elsewhere by then, an undo leaves it there.
    I.renameCue('k1', 'row', 'recap');
    S.useStore.getState().park('bend');
    S.useStore.getState().undo();
    assert.equal(S.useStore.getState().parked, 'bend');
  });
  test('its elements deleted, the cues it put on the shelf go with them, in the same undo step', () => {
    // The template's a1 to a3, none in the VO; @x is in it, and @later is a cue the author left on the shelf.
    const tpl = { id: 'tp', name: 'tp', background: { kind: 'color' }, camera: [], cues: ['a1', 'a2', 'a3', 'x'], elements: [poster('t1', 100, 100, 'k', { enter: { cue: 'a1', preset: 'fade' }, exit: { cue: 'x', preset: 'fade' } }), poster('t2', 300, 100, 'k', { enter: { cue: 'a2', preset: 'fade' }, pulses: [{ cue: 'a3', kind: 'pop' }] })] };
    const s1 = scene([], { x: 30 });
    s1.cues.later = {};
    open(lesson({ s1 }), {}, { templates: { tp: tpl } });
    A.applyTemplate('tp');
    const shelf = () => Object.keys(sc('s1').cues).filter((c) => !(c in sc('s1').timing.frames)).sort();
    assert.deepEqual(shelf(), ['a1', 'a2', 'a3', 'later']);
    const depth = S.useStore.getState().past.length;
    A.deleteSelection();
    assert.deepEqual(sc('s1').elements, []);
    assert.deepEqual(shelf(), ['later']);
    assert.ok('x' in sc('s1').cues);
    assert.equal(S.useStore.getState().past.length, depth + 1);
    S.useStore.getState().undo();
    assert.equal(sc('s1').elements.length, 2);
    assert.deepEqual(shelf(), ['a1', 'a2', 'a3', 'later']);
  });
});

describe('deleting elements', () => {
  test('a shelf cue something left still waits on stays: an element, or the camera', () => {
    const el = (id: string, extra: Partial<PosterEl>) => poster(id, 100, 100, 'k', extra);
    const s1 = scene([el('p', { enter: { cue: 'a1', preset: 'fade' } }), el('q', { enter: { cue: 'a1', preset: 'fade' }, exit: { cue: 'a2', preset: 'fade' } }), el('r', { enter: { cue: 'a3', preset: 'fade' } })], {}, { camera: [{ id: 'cam', cue: 'a3', x: 600, y: 400, zoom: 2, dur: 1 }] } as Partial<SceneDoc>);
    Object.assign(s1.cues, { a1: {}, a2: {}, a3: {} });
    open(lesson({ s1 }));
    const cues = () => Object.keys(sc('s1').cues).sort();
    S.useStore.getState().select(['p']);
    A.deleteSelection();
    assert.deepEqual(cues(), ['a1', 'a2', 'a3']);
    S.useStore.getState().select(['q', 'r']);
    A.deleteSelection();
    assert.deepEqual(cues(), ['a3']);
  });
  const shelf = () => Object.keys(sc('s1').cues).filter((c) => !(c in sc('s1').timing.frames)).sort();
  const depth = () => S.useStore.getState().past.length;
  test('a move, a pulse or a row deleted with its ✕ takes off a shelf cue nothing else waits on, whoever put it there, as a delete does: one undo step, and the flash says which', () => {
    // p moves on @mv and pulses on @pl, which q pulses on too; the table's row is on @rw. All three were put on the
    // shelf by the author. @later is a shelf cue nothing waits on.
    const p = poster('p', 100, 100, 'k', { steps: [{ id: 'm1', cue: 'mv', set: { x: 300 } }], pulses: [{ cue: 'pl', kind: 'pop' }] });
    const q = poster('q', 400, 100, 'k', { pulses: [{ cue: 'pl', kind: 'pop' }] });
    const list = { id: 'lg', type: 'table', x: 960, y: 800, w: 600, h: 200, ...base, cols: 1, rows: [{ cells: ['R'], cue: 'rw' }] } as unknown as DocElement;
    const s1 = scene([p, q, list], { x: 30 });
    Object.assign(s1.cues, { mv: {}, pl: {}, rw: {}, later: {} });
    open(lesson({ s1 }));
    const d = depth();
    A.patchBase('p', (e) => void (e.steps = e.steps?.filter((x) => x.id !== 'm1')), undefined, 'deleted');
    assert.deepEqual([shelf(), flash, depth()], [['later', 'pl', 'rw'], '@mv is off the shelf: nothing waits on it now.', d + 1]);
    S.useStore.getState().undo();
    assert.deepEqual(shelf(), ['later', 'mv', 'pl', 'rw']);
    A.patchBase('lg', (e) => void (e.type === 'table' && e.rows.splice(0, 1)), undefined, 'deleted');
    assert.equal(flash, '@rw is off the shelf: nothing waits on it now.');
    // A pulse deleted: q still pulses on @pl, so it stays, and nothing is said of it.
    flash = '';
    A.patchBase('p', (e) => void (e.pulses = []), undefined, 'deleted');
    assert.deepEqual([shelf(), flash], [['later', 'mv', 'pl'], '']);
    // q deleted, the last to wait on @pl: it goes, and the delete says so as well.
    S.useStore.getState().select(['q']);
    A.deleteSelection();
    assert.deepEqual(shelf(), ['later', 'mv']);
    assert.equal(flash, '@pl is off the shelf: nothing waits on it now.');
  });
  test("a row, a move or an exit put on another cue takes off a shelf cue nothing else waits on only if a paste or a template put it there, as a pick does; the author's stays, and the flash says so", () => {
    // A template's table, its rows on @r1 to @r3, which it puts on the shelf; p moves on @mv and leaves on @ex, both
    // put there by the author. @x is in the VO.
    const table = { id: 't', type: 'table', x: 960, y: 540, w: 800, h: 300, ...base, cols: 1, rows: [{ cells: ['a'], cue: 'r1' }, { cells: ['b'], cue: 'r2' }, { cells: ['c'], cue: 'r3' }] } as unknown as DocElement;
    const tpl = { id: 'tp', name: 'tp', background: { kind: 'color' }, camera: [], cues: ['r1', 'r2', 'r3'], elements: [table] };
    const p = poster('p', 100, 100, 'k', { steps: [{ id: 'm1', cue: 'mv', set: { x: 300 } }], exit: { cue: 'ex', preset: 'fade' } });
    const s1 = scene([p], { x: 30 });
    Object.assign(s1.cues, { mv: {}, ex: {} });
    open(lesson({ s1 }), {}, { templates: { tp: tpl } });
    A.applyTemplate('tp');
    const t = sc('s1').elements.find((e) => e.type === 'table')!.id;
    const rows = (fn: (r: { cue?: CueRef }[]) => void) => A.patchBase(t, (e) => e.type === 'table' && fn(e.rows), undefined, 'recued');
    assert.deepEqual(shelf(), ['ex', 'mv', 'r1', 'r2', 'r3']);
    const d = depth();
    rows((r) => void (r[0].cue = 'x'));
    assert.deepEqual([shelf(), flash, depth()], [['ex', 'mv', 'r2', 'r3'], '@r1 is off the shelf: nothing waits on it now.', d + 1]);
    S.useStore.getState().undo();
    assert.deepEqual(shelf(), ['ex', 'mv', 'r1', 'r2', 'r3']);
    rows((r) => r.forEach((x) => (x.cue = 'x')));
    assert.equal(flash, '@r1, @r2, @r3 are off the shelf: nothing waits on them now.');
    // The author's: they stay, as after a pick.
    A.patchBase('p', (e) => e.steps?.forEach((x) => (x.cue = 'x')), undefined, 'recued');
    assert.equal(flash, '@mv stays on the shelf with nothing waiting on it: × there deletes it.');
    A.patchBase('p', (e) => void (e.exit = { cue: 'x', preset: 'fade' }), undefined, 'recued');
    assert.deepEqual([shelf(), flash], [['ex', 'mv'], '@ex stays on the shelf with nothing waiting on it: × there deletes it.']);
  });
  test("any other edit leaves the shelf alone: typing through a {@cue} mark in a slot's words keeps the cue for the mark typed back", () => {
    const lay: LibraryDoc = { version: 1, id: 'ly-k', kind: 'layout', name: 'K', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'idea', kind: 'text', default: 'IDEA' }], elements: [{ id: 'tx', type: 'text', x: 960, y: 540, w: 800, h: 120, ...base, text: 'IDEA', slot: 'idea' } as DocElement] };
    const inst = { id: 'K', type: 'instance', ref: 'ly-k', x: 960, y: 540, w: 1920, h: 1080, ...base, args: { idea: 'BIG {@sh8}IDEA' } } as InstanceEl;
    const p = poster('p', 100, 100, 'k', { steps: [{ id: 'm1', cue: 'mv', set: { x: 300 } }] });
    const s1 = scene([inst, p]);
    Object.assign(s1.cues, { sh8: {}, mv: {} });
    open(lesson({ s1 }), {}, { layouts: { 'ly-k': lay } });
    flash = '';
    A.setSlotArg('K', 'idea', 'BIG {@sh8IDEA', 'arg-K-idea');
    assert.deepEqual([shelf(), flash], [['mv', 'sh8'], '']);
    A.setSlotArg('K', 'idea', 'BIG {@sh8}IDEA', 'arg-K-idea');
    // An edit with no rule: a move gone this way (not its ✕) leaves its cue too.
    A.patchBase('p', (e) => void (e.steps = []));
    assert.deepEqual([shelf(), flash], [['mv', 'sh8'], '']);
  });
});

describe('where a library doc is used', () => {
  const comp = (id: string, elements: DocElement[] = [], cues: string[] = []) => ({ version: 1, id, kind: 'component', name: id, size: { w: 600, h: 600 }, cues, params: [], elements }) as LibraryDoc;
  const inst = (id: string, ref: string, extra: Partial<InstanceEl> = {}) => ({ id, type: 'instance', ref, x: 960, y: 540, w: 600, h: 600, ...base, args: {}, ...extra }) as InstanceEl;
  // cp-p is placed in s2 (entering at @b), inside cp-holder (which s3 places), and in a template.
  const lib = {
    components: { 'cp-p': comp('cp-p', [], ['c1']), 'cp-holder': comp('cp-holder', [inst('n', 'cp-p')]) },
    templates: { tp: { id: 'tp', kind: 'template', name: 'Tp', background: { kind: 'color' }, camera: [], cues: [], elements: [inst('t', 'cp-p')] } },
  };
  const two = () =>
    lesson({
      s1: scene([], { a: 10 }),
      s2: scene([poster('c', 100, 100, 'x'), inst('i', 'cp-p', { enter: { cue: 'b', preset: 'fade' } })], { b: 60, c: 100 }),
      s3: scene([inst('h', 'cp-holder')]),
    });

  test('here counts this video and the library; in all adds the other videos the server lists', async () => {
    const U = await import('./lib-uses.ts');
    open(two(), {}, lib as never);
    const here = U.usesHere('cp-p', doc().lesson, doc().library);
    assert.deepEqual(here.map((u) => u.label), ['L “T”', 'L “T”', 'component "cp-holder"', 'template "Tp"']);
    assert.deepEqual(here.map((u) => u.scene ?? u.doc?.id ?? null), ['s2', 's3', 'cp-holder', null]);
    // The server's entries for this video and the library are the page's own; another video's are added.
    const fetched = [{ label: 'L “T”', lesson: 'L', scene: 's2' }, { label: 'component "cp-holder"', doc: { kind: 'component' as const, id: 'cp-holder' } }, { label: 'L2 “Other”', lesson: 'L2', scene: 'x' }];
    assert.equal(U.allUses('cp-p', doc().lesson, doc().library, fetched).length, 5);
    assert.equal(U.allUses('cp-p', doc().lesson, doc().library, null).length, 4);
    assert.deepEqual(U.instancesUsing(doc().lesson!.scenes.s3.elements, 'cp-p', doc().library), ['h']);
  });

  test('a "used in" link selects the instance and parks where it comes on, unless it is on at the playhead already', () => {
    open(two(), {}, lib as never);
    A.openUse('s2', 'cp-p');
    const s = () => S.useStore.getState();
    assert.equal(s().sceneId, 's2');
    assert.deepEqual(s().selection, ['i']);
    assert.equal(s().parked, 'b');
    // Back to the scene it came from, parked later where it is on: the playhead stays.
    s().park('c');
    s().select([]);
    A.openUse('s2', 'cp-p');
    assert.equal(s().parked, 'c');
    assert.deepEqual(s().selection, ['i']);
    // Nested: the instance that holds it. On from the start: the playhead at the start.
    A.openUse('s3', 'cp-p');
    assert.deepEqual([s().sceneId, s().selection, s().frame, s().parked], ['s3', ['h'], 0, null]);
  });

  test("a cue added to a master says how many uses don't map it yet, and opens the list of them", async () => {
    const U = await import('./lib-uses.ts');
    const at = (component: string) => ({ mode: 'components', libSel: { layout: null, component } });
    open(two(), at('cp-p'), lib as never);
    U.useUsesMenu.setState({ open: false });
    await A.addLibCue('c2');
    assert.deepEqual(doc().library.components['cp-p'].cues, ['c1', 'c2']);
    assert.equal(flash, `4 uses don't map @c2 yet, so there it plays just after the entrance. The "used in" list goes to each.`);
    assert.equal(U.useUsesMenu.getState().open, true);
    // Placed nowhere: nothing to say.
    flash = '';
    U.useUsesMenu.setState({ open: false });
    open(two(), at('cp-lone'), { ...lib, components: { ...lib.components, 'cp-lone': comp('cp-lone') } } as never);
    await A.addLibCue('c1');
    assert.deepEqual(doc().library.components['cp-lone'].cues, ['c1']);
    assert.equal(flash, '');
    assert.equal(U.useUsesMenu.getState().open, false);
  });
});

describe('an undo of something off screen', () => {
  const comp = (id: string) => ({ version: 1, id, kind: 'component', name: 'Price tag', size: { w: 600, h: 600 }, cues: [], params: [], elements: [poster('pc', 100, 100, 'x', { name: 'Tag poster' })] }) as LibraryDoc;
  const inst = (id: string) => ({ id, type: 'instance', ref: 'cp-t', x: 960, y: 540, w: 600, h: 600, ...base, args: {} }) as InstanceEl;
  const l = () =>
    lesson({
      s1: scene([poster('a', 100, 100, 'x', { name: 'Lead' })], {}, { title: 'S1 · Opening' }),
      s2: scene([inst('i')], {}, { title: 'S2 · Middle' }),
    });
  const s = () => S.useStore.getState();
  const editIn = (scene: string, fn: (els: DocElement[]) => void) => s().edit((d) => fn(d.lesson!.scenes[scene].elements));

  test('says what it undid and where; nothing when it is on screen', () => {
    open(l(), {}, { components: { 'cp-t': comp('cp-t') } });
    editIn('s2', (els) => void (els[0].x += 40));
    s().undo();
    assert.equal(flash, 'Undid a change to Price tag in S2 · Middle.');
    s().redo();
    assert.equal(flash, 'Redid a change to Price tag in S2 · Middle.');
    flash = '';
    editIn('s1', (els) => void (els[0].x += 40));
    s().undo();
    assert.equal(flash, '');
  });

  test('from a master, a move in a lesson scene; in a lesson, a Detach in another scene', () => {
    open(l(), {}, { components: { 'cp-t': comp('cp-t') } });
    editIn('s2', (els) => void (els[0].y += 40));
    S.useStore.setState({ mode: 'components', libSel: { layout: null, component: 'cp-t' } } as never);
    s().undo();
    assert.equal(flash, 'Undid a change to Price tag in S2 · Middle.');
    // Detach: the instance gone, its parts in its place.
    open(l(), {}, { components: { 'cp-t': comp('cp-t') } });
    editIn('s2', (els) => void els.splice(0, 1, poster('p1', 100, 100, 'x', { name: 'Part' })));
    s().undo();
    assert.equal(flash, 'Undid a change to Price tag and Part in S2 · Middle.');
    editIn('s2', (els) => void els.push(poster('n', 1, 1, 'x', { name: 'New' })));
    s().undo();
    assert.equal(flash, 'Undid adding New in S2 · Middle.');
  });

  test("a master's edit is on screen in a scene that places it, and a doc's folder in the list", () => {
    open(l(), { sceneId: 's2' }, { components: { 'cp-t': comp('cp-t'), 'cp-u': { ...comp('cp-u'), name: 'Other' } } });
    s().edit((d) => void (d.library.components['cp-t'].elements[0].x += 10));
    s().undo();
    assert.equal(flash, '');
    s().edit((d) => void (d.library.components['cp-u'].folder = 'Kit'));
    s().undo();
    assert.equal(flash, '');
    s().edit((d) => void (d.library.components['cp-u'].elements[0].x += 10));
    s().undo();
    assert.equal(flash, 'Undid a change to Tag poster in component "Other".');
  });

  test("a change to the video names the scene left out, the seam or the insert, not the scenes it re-timed", () => {
    // Synced as an edit is: a seam into a scene holds its first word back (the lead), so leaving one out re-times it.
    const md = '# T\n\n## S1 · Opening %%scene:s1%%\n\nThe first one.\n\n## S2 · Quick %%scene:s2%%\n\nThe second.\n\n## S3 · Close %%scene:s3%%\n\nThe last.\n';
    const script = MD.parseScript(md);
    const l = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
    SY.syncLesson(l, script, () => undefined);
    l.video.defaultTransition = { kind: 'fade', dur: 20 };
    SY.syncLesson(l, script, () => undefined);
    open(l, { mode: 'video' });
    S.useStore.setState({ doc: { ...doc(), script } } as never);
    const undone = (fn: (v: LessonDoc['video']) => void) => {
      flash = '';
      s().edit((d) => fn(d.lesson!.video));
      s().undo();
      return flash;
    };
    const leads = () => ['s1', 's2', 's3'].map((id) => sc(id).timing.lead);
    const was = leads();
    s().edit((d) => void d.lesson!.video.exclude.push('s2'));
    assert.notDeepEqual(leads(), was, 'leaving S2 out re-times it');
    s().undo();
    flash = '';
    s().redo();
    assert.equal(flash, 'Redid leaving S2 · Quick out of the video.');
    s().undo();
    assert.equal(flash, 'Undid leaving S2 · Quick out of the video.');
    s().edit((d) => void d.lesson!.video.exclude.push('s2'));
    assert.equal(undone((v) => void (v.exclude = [])), 'Undid putting S2 · Quick back in the video.');
    // The outro is a clip the project registers, or none.
    assert.equal(undone((v) => void (v.outro = 'demo.outro')), 'Undid setting the outro.');
    s().edit((d) => void (d.lesson!.video.outro = 'demo.outro'));
    assert.equal(undone((v) => void (v.outro = null)), 'Undid taking the outro out of the video.');
    assert.equal(undone((v) => void (v.transitions.s3 = { kind: 'dip', dur: 30 })), 'Undid a change to the seam into S3 · Close.');
    assert.equal(undone((v) => void (v.defaultTransition = { kind: 'cut', dur: 0 })), 'Undid a change to the default seam.');
    assert.equal(undone((v) => void v.inserts.push({ id: 'cold', ref: 'comp:demo.open', before: 's1' })), 'Undid adding an insert before S1 · Opening.');
    s().edit((d) => void d.lesson!.video.inserts.push({ id: 'cold', ref: 'comp:demo.open', before: 'end' }));
    assert.equal(undone((v) => void (v.inserts = [])), 'Undid removing the insert at the end.');
    // From Stage too, with the scene left out on screen: only its timing changed.
    s().edit((d) => void (d.lesson!.video.exclude = []));
    S.useStore.setState({ mode: 'stage', sceneId: 's2' } as never);
    assert.equal(undone((v) => void v.exclude.push('s2')), 'Undid leaving S2 · Quick out of the video.');
  });
});

describe('what one undo step is', () => {
  const s = () => S.useStore.getState();
  const two = () => open(lesson({ s1: scene([poster('k', 300, 300, 'K')], { a: 30, b: 90 }), s2: scene([], { c: 30 }) }), { selection: ['k'], lastCoalesce: null });
  const cuesOf = (id: string) => (sc('s1').elements.find((e) => e.id === id)?.steps ?? []).map((x) => x.cue);

  test('nudges at two cues are two steps, however quick the "." between them', () => {
    two();
    s().park('a');
    A.nudge(10, 0);
    A.nudge(10, 0);
    s().parkStep(1);
    assert.equal(s().parked, 'b');
    A.nudge(0, 10);
    assert.deepEqual(cuesOf('k'), ['a', 'b']);
    s().undo();
    assert.deepEqual(cuesOf('k'), ['a']);
    assert.equal(sc('s1').elements[0].steps![0].set.x, 320, 'the two nudges at @a are still one step');
  });

  test('a nudge in base and one at a cue are two steps, either way round', () => {
    two();
    s().park('a');
    A.nudge(10, 0);
    s().setBaseEdit(true);
    A.nudge(10, 0);
    s().undo();
    assert.deepEqual([sc('s1').elements[0].x, cuesOf('k')], [300, ['a']]);
    s().setBaseEdit(false);
    A.nudge(10, 0);
    s().setBaseEdit(true);
    A.nudge(0, 10);
    s().undo();
    assert.deepEqual([sc('s1').elements[0].y, sc('s1').elements[0].steps![0].set.x], [300, 320]);
  });

  test("an Inspector field typed at two cues, and a gesture's key used again at another (group scale), are two steps", () => {
    two();
    s().park('a');
    A.patchElement('k', { tf: { x: 400 } }, 'tf-k-x');
    s().park('b');
    A.patchElement('k', { tf: { x: 500 } }, 'tf-k-x');
    s().undo();
    assert.deepEqual(cuesOf('k'), ['a']);
    s().park('a');
    A.patchElement('k', { tf: { y: 400 } }, 'resize-1');
    s().park('b');
    A.patchElement('k', { tf: { y: 500 } }, 'resize-1');
    s().undo();
    assert.equal(sc('s1').elements[0].steps!.find((x) => x.cue === 'a')?.set.y, 400);
  });

  describe('an asset pick goes with what it fills', () => {
    const ly: LibraryDoc = { version: 1, id: 'ly-l', kind: 'layout', name: 'Pair', size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'pic1', kind: 'test.print' }], elements: [poster('k1', 600, 540, null, { slot: 'pic1' })] };
    const inst = { id: 'L', type: 'instance', ref: 'ly-l', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {} } as InstanceEl;
    const row = rack('h', [{ pic: 'a' }, { pic: null }, { pic: null }]);
    const at = (elements: DocElement[]) => open(lesson({ s1: scene(elements, { a: 30 }) }), { assetPick: null, lastCoalesce: null }, { layouts: { 'ly-l': ly } });
    const place = (path: string, key: string) => ({ kind: 'part', asset: PIC, path, key }) as const;
    const slot = { kind: 'arg', asset: PIC, path: 'L', param: 'pic1' } as const;

    test('an undo that takes the rack, or the place picked in it, away clears the pick', () => {
      at([]);
      A.addElements([A.newElement('test.rack', 900, 500)]);
      s().setAssetPick(place(s().selection[0], '1'));
      s().undo();
      assert.equal(s().assetPick, null);
      at([row]);
      s().select(['h']);
      s().edit((d) => void (d.lesson!.scenes.s1.elements[0] as RackEl).posters.push({ pic: null }));
      s().setAssetPick(place('h', '3'));
      s().undo();
      assert.equal(s().assetPick, null);
    });

    test("an undo that takes a layout's instance away clears its slot's pick; one that leaves it keeps it", () => {
      at([]);
      A.addElements([structuredClone(inst)]);
      s().setAssetPick(slot);
      s().edit((d) => void (d.lesson!.title = 'T2'));
      s().undo();
      assert.deepEqual(s().assetPick, slot);
      s().undo();
      assert.equal(s().assetPick, null);
    });

    test('Detach, Make component, and another element selected (a Ctrl+D copy) clear it; its own part selected keeps it', async () => {
      at([structuredClone(inst)]);
      s().select(['L']);
      s().setAssetPick(slot);
      s().select(['L/k1']);
      assert.notEqual(s().assetPick, null);
      await A.detachInstance('L');
      assert.equal(s().assetPick, null);
      at([structuredClone(row)]);
      s().select(['h']);
      s().setAssetPick(place('h', '2'));
      A.extractToLibrary('component', 'Row');
      assert.equal(s().assetPick, null);
      at([structuredClone(row)]);
      s().select(['h']);
      s().setAssetPick(place('h', '2'));
      A.duplicateSelection();
      assert.notDeepEqual(s().selection, ['h']);
      assert.equal(s().assetPick, null);
    });
  });

  test('a tile whose file cannot be fetched leaves no step, not one that brings back an empty "loading…" element', async () => {
    open(lesson({ s1: scene([poster('k', 300, 300, 'K')]) }), { assetPick: null, selection: [], lastCoalesce: null });
    s().edit((d) => void (d.lesson!.title = 'T2'));
    const n = s().past.length;
    // No server here: the download fails.
    assert.equal(await A.dropAsset(PIC, 'not-downloaded-yet', null, 800, 400), false);
    assert.deepEqual([sc('s1').elements.map((e) => e.id), s().past.length], [['k'], n]);
    s().undo();
    assert.deepEqual([sc('s1').elements.map((e) => e.id), doc().lesson!.title], [['k'], 'L']);
  });

  test('a tile whose file cannot be fetched, dropped after a step that did something outside (a slot renamed in other videos): undo still undoes that', async () => {
    open(lesson({ s1: scene([poster('k', 300, 300, 'K')]) }), { assetPick: null, selection: [], lastCoalesce: null });
    s().edit((d) => void (d.lesson!.title = 'T2'));
    let undone = 0;
    S.markOutside(doc(), { undo: async () => void undone++, redo: async () => {} });
    assert.equal(await A.dropAsset(PIC, 'not-downloaded-yet', null, 800, 400), false);
    assert.equal(doc().lesson!.title, 'T2');
    s().undo();
    assert.deepEqual([doc().lesson!.title, undone], ['L', 1]);
  });

  test('Ctrl+Z, then a tile dropped whose file cannot be fetched: no step, and Ctrl+Shift+Z still redoes what was undone', async () => {
    open(lesson({ s1: scene([poster('k', 300, 300, 'K')]) }), { assetPick: null, selection: [], lastCoalesce: null });
    A.patchElement('k', { tf: { y: 320 } });
    s().undo();
    const [before, undone] = [doc(), s().future];
    assert.equal(await A.dropAsset(PIC, 'not-downloaded-yet', null, 800, 400), false);
    assert.deepEqual([doc() === before, s().past.length, s().future === undone], [true, 0, true]);
    s().redo();
    assert.equal(sc('s1').elements[0].y, 320);
  });

  test("words for a take arrive while the tile's file downloads, and the download fails: the scene keeps its new timing, and undo still undoes the step before, outside too", async () => {
    const script = MD.parseScript('# L\n\n## S1 · One %%scene:one%%\n\nHere is a %%cue:row%%row of four. It takes three.\n');
    const l = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
    SY.syncLesson(l, script, () => undefined);
    l.scenes.one.audio = { take: 't1', words: 't1.words.json', duration: 6 } as never;
    SY.syncLesson(l, script, () => undefined);
    open(l, { assetPick: null, lastCoalesce: null, transcripts: {} });
    S.useStore.setState({ doc: { ...doc(), script } } as never);
    s().edit((d) => void (d.lesson!.title = 'T2'));
    let undone = 0;
    S.markOutside(doc(), { undo: async () => void undone++, redo: async () => {} });
    const before = sc('one').timing;
    const noServer = globalThis.fetch;
    let fail: ((e: Error) => void) | undefined;
    globalThis.fetch = (() => new Promise((_, reject) => (fail = reject))) as unknown as typeof fetch;
    try {
      const dropped = A.dropAsset(PIC, 'not-downloaded-yet', null, 800, 400);
      while (!fail) await new Promise((r) => setImmediate(r));
      s().setTranscript('one', ['Here', 'is', 'a', 'row', 'of', 'four.', 'It', 'takes', 'three.'].map((text, i) => ({ text, start: 0.4 + i * 0.5, end: 0.8 + i * 0.5 })));
      const retimed = sc('one').timing;
      assert.notDeepEqual(retimed, before);
      fail(new Error('offline'));
      assert.equal(await dropped, false);
      assert.deepEqual([s().past.length, sc('one').timing], [1, retimed]);
    } finally {
      globalThis.fetch = noServer;
    }
    s().undo();
    assert.deepEqual([doc().lesson!.title, undone], ['L', 1]);
  });

  test('a drag let go where it was picked up, or a nudge and its opposite, is no step', () => {
    two();
    const start = doc();
    A.patchElement('k', { tf: { x: 340 } }, 'move-1');
    A.patchElement('k', { tf: { x: 300 } }, 'move-1');
    assert.deepEqual([s().past.length, doc() === start], [0, true]);
    // The same drag carries on: a step again, back to where it was picked up.
    A.patchElement('k', { tf: { x: 360 } }, 'move-1');
    s().endCoalesce();
    A.nudge(10, 0);
    A.nudge(-10, 0);
    assert.equal(s().past.length, 1);
    s().undo();
    assert.equal(sc('s1').elements[0].x, 300);
  });

  test('a drag there and back, a nudge and its opposite, or an edit that changes nothing, after an undo: redo still redoes it', () => {
    two();
    A.patchElement('k', { tf: { y: 320 } });
    s().undo();
    const undone = s().future;
    A.patchElement('k', { tf: { x: 340 } }, 'move-1');
    A.patchElement('k', { tf: { x: 300 } }, 'move-1');
    assert.equal(s().future, undone);
    s().endCoalesce();
    A.nudge(10, 0);
    A.nudge(-10, 0);
    assert.equal(s().future, undone);
    A.patchElement('k', { tf: { x: 300 } });
    assert.equal(s().future, undone);
    s().redo();
    assert.deepEqual([sc('s1').elements[0].y, s().past.length, s().future.length], [320, 1, 0]);
    // A run that ends somewhere else is a step of its own: what was undone before it is gone.
    s().undo();
    A.nudge(10, 0);
    assert.equal(s().future.length, 0);
  });

  describe('an arrow dragged by an end or whole', () => {
    const arrowAt = (tf: Partial<ShapeEl>) => ({ id: 'ar', type: 'shape', shape: 'arrow', x: 600, y: 400, w: 300, h: 40, ...base, stroke: 'accent', ...tf }) as DocElement;
    const arrowEl = () => sc('s1').elements.find((e) => e.id === 'ar') as ShapeEl;
    /** Canvas.tsx onEnd's move for a pointer at stage point `to`, with no poster's part near and no Shift. */
    const endTo = (tf: ShapeEl, end: 0 | 1, to: { x: number; y: number }, key: string) => {
      const at = PR.lineEndsOf(tf)[end];
      const mx = Math.abs(to.x - at.x) < 0.5 ? at.x : Math.round(to.x);
      const my = Math.abs(to.y - at.y) < 0.5 ? at.y : Math.round(to.y);
      A.patchElement('ar', { tf: PR.dragLineEnd(tf, end, { x: mx, y: my }, false) }, key);
    };
    // Rebuilt from its ends, the box of either came back a float off: a turn of 30 as 29.999999999999996.
    for (const [what, tf] of [
      ['one turned 30°', { rotation: 30 }],
      ['a long one at a shallow angle', { x: 1060, y: 142.5, w: 597.85, rotation: -14.036 }],
    ] as const)
      test(`${what}: pressed and let go with a jitter, or dragged away and back after an undo, is no step, and redo still redoes`, () => {
        open(lesson({ s1: scene([arrowAt(tf), poster('k', 300, 300, 'K')]) }), { selection: ['ar'], lastCoalesce: null });
        const start = doc();
        const t0 = arrowEl();
        const head = PR.lineEndsOf(t0)[1];
        endTo(t0, 1, { x: head.x + 0.3, y: head.y - 0.2 }, 'ends-1');
        s().endCoalesce();
        assert.deepEqual([s().past.length, doc() === start], [0, true]);
        A.patchElement('k', { tf: { y: 320 } });
        s().undo();
        const undone = s().future;
        endTo(t0, 1, { x: head.x + 40, y: head.y + 25 }, 'ends-2');
        endTo(t0, 1, head, 'ends-2');
        s().endCoalesce();
        assert.equal(s().past.length, 0);
        assert.equal(s().future, undone);
      });

    /** Canvas.tsx's move of one top-level element at 100%, with nothing in snapping reach but where it began. */
    const moveBy = (tf: ShapeEl, dx: number, dy: number, key: string) => {
      const r = PR.snapDrag({ x: tf.x, y: tf.y, hw: (tf.w * tf.scale) / 2, hh: (tf.h * tf.scale) / 2 }, dx, dy, [], [], 8);
      A.patchElement('ar', { tf: { x: tf.x + Math.round(r.dx), y: tf.y + Math.round(r.dy) } }, key);
    };
    const r1 = (p: { x: number; y: number }) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10];

    test('its head dragged a pixel, then the arrow moved: From and To stay whole pixels; moved and brought back, no step', () => {
      // From 620,600 to 900,450, as press.test.ts has it.
      open(lesson({ s1: scene([arrowAt({ x: 760, y: 525, w: Math.hypot(280, 150), rotation: (Math.atan2(-150, 280) * 180) / Math.PI })]) }), { selection: ['ar'], lastCoalesce: null });
      endTo(arrowEl(), 1, { x: 901, y: 450 }, 'ends-1');
      s().endCoalesce();
      const t1 = arrowEl();
      assert.notEqual(t1.x % 1, 0, 'its centre is off whole pixels');
      moveBy(t1, 40.4, -0.3, 'move-1');
      s().endCoalesce();
      assert.deepEqual(PR.lineEndsOf(arrowEl()).map(r1), [[660, 600], [941, 450]]);
      const n = s().past.length;
      const t2 = arrowEl();
      moveBy(t2, 25, -13, 'move-2');
      moveBy(t2, 0, 0, 'move-2');
      s().endCoalesce();
      assert.deepEqual([s().past.length, arrowEl().x, arrowEl().y], [n, t2.x, t2.y]);
    });

    test('its end dragged slowly, with pauses of over a second, is one step; brought back where it began, none', () => {
      open(lesson({ s1: scene([arrowAt({ rotation: 30 })]) }), { selection: ['ar'], lastCoalesce: null });
      const start = doc();
      const t0 = arrowEl();
      const head = PR.lineEndsOf(t0)[1];
      const now = Date.now;
      let clock = now();
      Date.now = () => clock;
      const slowly = (path: { x: number; y: number }[]) => {
        for (const p of path) {
          endTo(t0, 1, { x: head.x + p.x, y: head.y + p.y }, 'ends-1');
          clock += 1500;
        }
        s().endCoalesce();
      };
      try {
        slowly([{ x: 20, y: 10 }, { x: 60, y: 30 }, { x: 90, y: 40 }]);
        assert.equal(s().past.length, 1);
        s().undo();
        assert.equal(doc().lesson, start.lesson);
        const undone = s().future;
        slowly([{ x: 20, y: 10 }, { x: 60, y: 30 }, { x: 0, y: 0 }]);
        assert.deepEqual([s().past.length, doc().lesson === start.lesson, s().future === undone], [0, true, true]);
      } finally {
        Date.now = now;
      }
    });
  });

  test('a group dragged is one edit a move and one step, each element where it goes dragged alone; let go where it was picked up, none', () => {
    const ly: LibraryDoc = { version: 1, id: 'ly-g', kind: 'layout', name: 'G', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [poster('k1', 600, 540, 'Q')] };
    const inst = { id: 'L', type: 'instance', ref: 'ly-g', x: 960, y: 540, w: 960, h: 540, ...base, args: {} } as InstanceEl;
    const group = () => {
      open(lesson({ s1: scene([poster('k', 300, 300, 'K'), poster('m', 600, 300, 'M'), structuredClone(inst)], { a: 30, b: 90 }) }), { selection: ['k', 'm', 'L/k1'], lastCoalesce: null }, { layouts: { 'ly-g': ly } });
      s().park('a');
    };
    const moves = [10, 25, 40].map((d) => [
      { path: 'k', patch: { tf: { x: 300 + d, y: 300 + d } } },
      { path: 'm', patch: { tf: { x: 600 + d, y: 300 + d } } },
      { path: 'L/k1', patch: { tf: { x: 600 + d * 2, y: 540 + d * 2 } } },
    ]);
    // Each element its own edit, as a group drag used to be.
    group();
    for (const m of moves) for (const { path, patch } of m) A.patchElement(path, patch, 'move-7');
    // A move's id is made fresh each time.
    const shape = () => JSON.stringify(sc('s1'), (k, v) => (k === 'id' && /^st/.test(v) ? undefined : v));
    const alone = shape();
    group();
    const start = doc();
    let edits = 0;
    const stop = S.useStore.subscribe((x, p) => void (x.doc !== p.doc && edits++));
    for (const m of moves) A.patchElements(m, 'move-7');
    stop();
    assert.deepEqual([edits, s().past.length], [3, 1]);
    assert.equal(shape(), alone);
    assert.deepEqual(cuesOf('k'), ['a']);
    s().undo();
    assert.equal(doc().lesson, start.lesson);
    // Brought back where it was picked up: no step at all.
    group();
    const before = doc();
    A.patchElements(moves[1].slice(0, 2), 'move-8');
    A.patchElements([{ path: 'k', patch: { tf: { x: 300, y: 300 } } }, { path: 'm', patch: { tf: { x: 600, y: 300 } } }], 'move-8');
    assert.deepEqual([s().past.length, doc() === before], [0, true]);
  });

  test("a group with a layout's parts in it, dragged back to where it was picked up: no step, and redo still redoes", () => {
    const ly: LibraryDoc = { version: 1, id: 'ly-row', kind: 'layout', name: 'Row', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [poster('c1', 660, 440, 'Q'), poster('c2', 1260, 440, 'R')] };
    const row = (overrides?: InstanceEl['overrides']) => ({ id: 'row', type: 'instance', ref: 'ly-row', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, ...(overrides ? { overrides } : {}) }) as InstanceEl;
    const pill = { id: 'pl', type: 'pill', x: 960, y: 900, w: 300, h: 80, ...base, text: 'P', tone: 'accent', size: 40 } as unknown as DocElement;
    const drag = (c1: { x: number; y: number }, d: number) =>
      A.patchElements(
        [
          { path: 'row/c1', patch: { tf: { x: c1.x + d, y: c1.y + d } } },
          { path: 'row/c2', patch: { tf: { x: 1260 + d, y: 440 + d } } },
          { path: 'pl', patch: { tf: { x: 960 + d, y: 900 + d } } },
        ],
        'move-9',
      );
    for (const [what, inst, c1] of [
      ['none of its parts overridden', row(), { x: 660, y: 440 }],
      ['one already moved in this scene', row({ c1: { x: 700 } }), { x: 700, y: 440 }],
    ] as const) {
      open(lesson({ s1: scene([structuredClone(inst), structuredClone(pill)]) }), { selection: ['row/c1', 'row/c2', 'pl'], lastCoalesce: null }, { layouts: { 'ly-row': ly } });
      A.patchElement('pl', { props: { text: 'Q' } });
      s().undo();
      const [before, undone] = [doc(), s().future];
      drag(c1, 30);
      drag(c1, 60);
      drag(c1, 0);
      s().endCoalesce();
      assert.deepEqual([s().past.length, doc() === before, s().future === undone], [0, true, true], what);
      assert.deepEqual((sc('s1').elements[0] as InstanceEl).overrides, inst.overrides, what);
    }
  });

  test("a layout's part moved back to where the layout has it isn't overridden there, so it follows the layout again", () => {
    const ly: LibraryDoc = { version: 1, id: 'ly-row', kind: 'layout', name: 'Row', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [poster('c1', 660, 440, 'Q')] };
    const inst = { id: 'row', type: 'instance', ref: 'ly-row', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, overrides: { c1: { x: 700, y: 500, glow: 1 } } } as InstanceEl;
    open(lesson({ s1: scene([inst]) }), { selection: ['row/c1'], lastCoalesce: null }, { layouts: { 'ly-row': ly } });
    A.patchElement('row/c1', { tf: { x: 660, y: 440 } });
    assert.deepEqual((sc('s1').elements[0] as InstanceEl).overrides, { c1: { glow: 1 } });
    A.patchElement('row/c1', { props: { glow: undefined } });
    assert.equal((sc('s1').elements[0] as InstanceEl).overrides, undefined);
  });

  test("moving a layout's part keeps a field set before that the layout has since come to give it too", () => {
    // The glow was set here when the layout had none; the layout has since been given the same glow.
    const ly: LibraryDoc = { version: 1, id: 'ly-row', kind: 'layout', name: 'Row', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [poster('c1', 660, 440, 'Q', { glow: 1 })] };
    const inst = { id: 'row', type: 'instance', ref: 'ly-row', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {}, overrides: { c1: { glow: 1 } } } as InstanceEl;
    open(lesson({ s1: scene([inst]) }), { selection: ['row/c1'], lastCoalesce: null }, { layouts: { 'ly-row': ly } });
    A.patchElement('row/c1', { tf: { x: 700, y: 440 } });
    assert.deepEqual((sc('s1').elements[0] as InstanceEl).overrides, { c1: { glow: 1, x: 700 } });
  });

  test('a tile dropped on an element with no empty place, which takes one more: the new place comes in filled, one step', async () => {
    open(lesson({ s1: scene([rack('rk', [{ pic: 'K1' }, { pic: 'K2' }])]) }), { assetPick: null, selection: [], lastCoalesce: null });
    assert.equal(await A.dropAsset(PIC, { key: 'K3' }, 'rk', 960, 540), true);
    const posters = () => (sc('s1').elements[0] as RackEl).posters.map((c) => c.pic);
    assert.deepEqual([posters(), s().past.length, flash], [['K1', 'K2', 'K3'], 1, 'Poster 3 of the rack is now K3.']);
    s().undo();
    assert.deepEqual(posters(), ['K1', 'K2']);
    // One that declines takes the tile in its first place, as an element with no way to add one does.
    open(lesson({ s1: scene([rack('rk', [{ pic: 'K1' }, { pic: 'K2' }], { fixed: true })]) }), { assetPick: null, selection: [], lastCoalesce: null });
    assert.equal(await A.dropAsset(PIC, { key: 'K3' }, 'rk', 960, 540), true);
    assert.deepEqual([posters(), s().past.length], [['K3', 'K2'], 1]);
  });

  test("a take put in use while the asset's file downloads: the drop is still one step, and undo keeps the take", async () => {
    open(lesson({ s1: scene([poster('k', 300, 300, 'K')]), s2: scene([]) }), { assetPick: null, selection: [], lastCoalesce: null });
    s().edit((d) => void (d.lesson!.title = 'T2'));
    const n = s().past.length;
    const noServer = globalThis.fetch;
    let arrive: (() => void) | undefined;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (url !== `/api/assets/${PIC}/ensure`) return noServer(url, init);
      await new Promise<void>((r) => (arrive = r));
      return { ok: true, status: 200, statusText: 'OK', text: async () => JSON.stringify({ key: 'slow-art', entry: { file: 'slow-art', name: 'Slow Art' }, created: true }) };
    }) as unknown as typeof fetch;
    try {
      const dropped = A.dropAsset(PIC, 'slow-art-id', null, 800, 400);
      while (!arrive) await new Promise((r) => setImmediate(r));
      s().setTake('s2', { src: 'vo/s2.wav', duration: 9, take: 't1' }, null);
      arrive();
      assert.equal(await dropped, true);
    } finally {
      globalThis.fetch = noServer;
    }
    assert.equal(s().past.length, n + 1);
    s().undo();
    assert.deepEqual([sc('s1').elements.map((e) => e.id), doc().lesson!.title, sc('s2').audio?.take], [['k'], 'T2', 't1']);
  });

  test('an edit that changes nothing is no step: Bring to front on the front one, Send to back on the back one, a scene dragged to where it is', () => {
    open(lesson({ s1: scene([poster('x', 100, 100, 'K'), poster('y', 200, 200, 'K')]) }), { selection: ['y'], lastCoalesce: null });
    A.reorder('top');
    s().select(['x']);
    A.reorder('bottom');
    assert.equal(s().past.length, 0);
    const script = MD.parseScript('# L\n\n## S1 · One %%scene:one%%\n\nA %%cue:a%%word.\n\n## S2 · Two %%scene:two%%\n\nB %%cue:b%%word.\n');
    const l = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
    SY.syncLesson(l, script, () => undefined);
    open(l, { mode: 'script', approvals: {}, locked: false, lastCoalesce: null });
    S.useStore.setState({ doc: { ...doc(), script } } as never);
    SO.reorderScene('one', 'two');
    assert.equal(s().past.length, 0);
    SO.reorderScene('two', 'one');
    assert.deepEqual([MD.scenesOf(doc().script!).map((x) => x.heading), s().past.length], [['S1 · Two', 'S2 · One'], 1]);
  });

  test("an undo that takes a layout's element away takes it out of the selection, inside an instance too", () => {
    const lay: LibraryDoc = { version: 1, id: 'ly-l', kind: 'layout', name: 'L', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [poster('k', 300, 300, 'K')] };
    const i = { id: 'i', type: 'instance', ref: 'ly-l', x: 960, y: 540, w: 1920, h: 1080, ...base, args: {} } as InstanceEl;
    open(lesson({ s1: scene([i]) }), { selection: [], lastCoalesce: null }, { layouts: { 'ly-l': lay } });
    s().edit((d) => void d.library.layouts['ly-l'].elements.push(poster('n', 600, 300, 'N')));
    s().select(['i/n', 'i/k']);
    s().undo();
    assert.deepEqual(s().selection, ['i/k']);
  });

  test('Make component undone while the new one is open in Components: none is open there, nor parked on its cue', () => {
    const made = () => {
      open(lesson({ s1: scene([poster('k', 300, 300, 'K', { enter: { cue: 'a', preset: 'fade' } })], { a: 30 }) }), { selection: ['k'], lastCoalesce: null, libSel: { layout: null, component: null } });
      A.extractToLibrary('component', 'Fresh');
      const id = Object.keys(doc().library.components)[0];
      s().setMode('components');
      s().setLib('component', id);
      s().park('a');
      assert.equal(s().parked, 'a');
      return id;
    };
    const id = made();
    s().undo();
    assert.equal(doc().library.components[id], undefined);
    assert.deepEqual([S.currentLibDoc(s()), s().libSel.component, s().parked, s().frame], [null, null, null, 0]);
    // Gone another way (a Delete, or the file): not parked on it either.
    const again = made();
    s().edit((d) => void delete d.library.components[again]);
    assert.equal(s().parked, null);
  });

  test("a scene's lead typed in Voiceover, then the next scene's: two steps", () => {
    two();
    S.useStore.setState({ mode: 'voice' } as never);
    s().edit((d) => void (d.lesson!.scenes.s1.lead = 5), 'lead');
    s().setScene('s2');
    s().edit((d) => void (d.lesson!.scenes.s2.lead = 7), 'lead');
    s().undo();
    assert.deepEqual([sc('s1').lead, sc('s2').lead], [5, undefined]);
  });
});

describe('library folders', () => {
  test('a folder typed in another case is the one already there, at every level', async () => {
    const F = await import('./lib-folders.ts');
    const doc = (id: string, folder?: string) => ({ version: 1, id, kind: 'component', name: id, size: { w: 100, h: 100 }, cues: [], params: [], elements: [], ...(folder ? { folder } : {}) }) as LibraryDoc;
    open(lesson({ s1: scene([]) }), {}, { components: { a: doc('a', 'Lists'), b: doc('b') } });
    F.moveDocs('component', ['b'], 'lists/Small');
    assert.equal(doc_('b').folder, 'Lists/Small');
  });
  test('new folders and folder moves spell their parents as the folders there; a change of case alone goes through', async () => {
    const F = await import('./lib-folders.ts');
    const doc = (id: string, folder?: string) => ({ version: 1, id, kind: 'component', name: id, size: { w: 100, h: 100 }, cues: [], params: [], elements: [], ...(folder ? { folder } : {}) }) as LibraryDoc;
    open(lesson({ s1: scene([]) }), {}, { components: { a: doc('a', 'Value'), m: doc('m', 'Misc'), l: doc('l', 'Lists'), l2: doc('l2', 'lists') } });
    F.moveFolder('component', 'Misc', 'value/Misc');
    assert.equal(doc_('m').folder, 'Value/Misc');
    assert.equal(F.newFolder('component', '', 'VALUE/New'), 'Value/New');
    F.moveFolder('component', 'Value/Misc', 'Value/misc');
    assert.equal(doc_('m').folder, 'Value/misc');
    // Not inside itself, however it's typed.
    assert.equal(F.moveFolder('component', 'Value', 'value/sub'), false);
    assert.equal(doc_('a').folder, 'Value');
    // Two folders apart only in case: the exact one is taken.
    F.moveDocs('component', ['a'], 'lists');
    assert.equal(doc_('a').folder, 'lists');
  });
  test("a folder's delete says what moves up: its docs, and each sub-folder with what is in it", async () => {
    const F = await import('./lib-folders.ts');
    const doc = (id: string, folder?: string) => ({ version: 1, id, kind: 'component', name: id, size: { w: 100, h: 100 }, cues: [], params: [], elements: [], ...(folder ? { folder } : {}) }) as LibraryDoc;
    const node = (docs: LibraryDoc[], path: string) => {
      let n = F.buildTree(docs, []);
      for (const name of path.split('/')) n = n.folders.find((f) => f.name === name)!;
      return n;
    };
    // "zz Outer" holds only "zz Kit": the component stays in zz Kit, which moves up.
    const kit = [doc('a', 'zz Outer/zz Kit')];
    assert.equal(F.folderDeleteNote(node(kit, 'zz Outer'), 'component'), 'Its folder "zz Kit" (1 component) moves up to the top level.');
    assert.equal(F.folderDeleteNote(node([doc('a', 'Outer')], 'Outer'), 'component'), 'Its 1 component moves up to the top level.');
    const mixed = [doc('a', 'V/Outer'), doc('b', 'V/Outer'), doc('c', 'V/Outer/Kit'), doc('d', 'V/Outer/Kit'), doc('e', 'V/Outer/Tags')];
    assert.equal(F.folderDeleteNote(node(mixed, 'V/Outer'), 'component'), 'Its 2 components and folders "Kit" (2 components) and "Tags" (1 component) move up to "V".');
    open(lesson({ s1: scene([]) }), {}, { components: Object.fromEntries(kit.map((d) => [d.id, d])) });
    F.deleteFolder('component', 'zz Outer');
    assert.equal(doc_('a').folder, 'zz Kit');
  });
  const doc_ = (id: string) => doc().library.components[id];
});

describe('leave together', () => {
  test('staggers by where they stand at the cue', () => {
    const a = poster('a', 300, 500, 'x', { steps: [{ id: 's1', cue: 'm', set: { x: 900 } }] });
    const b = poster('b', 900, 500, 'y', { steps: [{ id: 's2', cue: 'm', set: { x: 300 } }] });
    open(lesson({ s1: scene([a, b], { m: 10, out: 100 }) }));
    A.setExitMany(['a', 'b'], 'fade', 'out', 5);
    assert.equal(sc('s1').elements.find((e) => e.id === 'b')!.exit?.delay, 0);
    assert.equal(sc('s1').elements.find((e) => e.id === 'a')!.exit?.delay, 5);
  });
  test("goes left to right by the middle of what each draws: a layout's box is the frame, its poster is where it shows", () => {
    const lay = (id: string, x: number): LibraryDoc => ({ version: 1, id, kind: 'layout', name: id, size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [poster('k', x, 540, 'Q')] });
    const inst = (id: string, ref: string) => ({ id, type: 'instance', ref, x: 960, y: 540, w: 1920, h: 1080, ...base, args: {} }) as InstanceEl;
    // Every box is centred at 960; what they draw is at 300, 1200 and 1600.
    open(lesson({ s1: scene([inst('right', 'ly-r'), poster('mid', 1200, 540, 'x'), inst('left', 'ly-l')], { out: 100 }) }), {}, { layouts: { 'ly-r': lay('ly-r', 1600), 'ly-l': lay('ly-l', 300) } });
    A.setExitMany(['right', 'mid', 'left'], 'fade', 'out', 6);
    const delay = (id: string) => sc('s1').elements.find((e) => e.id === id)!.exit?.delay;
    assert.deepEqual([delay('left'), delay('mid'), delay('right')], [0, 6, 12]);
    A.setEnterMany(['right', 'mid', 'left'], 'fade', 'out', 4);
    assert.deepEqual(['left', 'mid', 'right'].map((id) => sc('s1').elements.find((e) => e.id === id)!.enter?.delay), [0, 4, 8]);
  });
  test('a column at one x goes top to bottom, whichever side its posters show their tags on', () => {
    // A tag on a left corner moves the middle of what a poster draws 4 px left, one on a right corner 4 px right: by
    // middles alone r2 would go first.
    const at = (id: string, y: number, tag: Corner) => poster(id, 960, y, 'oak', { tags: [tag] });
    open(lesson({ s1: scene([at('r3', 650, 'se'), at('r1', 200, 'se'), at('r4', 860, 'sw'), at('r2', 420, 'sw'), poster('next', 1300, 100, 'x')], { out: 100 }) }));
    A.setEnterMany(['r3', 'r1', 'r4', 'r2', 'next'], 'fade', 'out', 6);
    assert.deepEqual(['r1', 'r2', 'r3', 'r4', 'next'].map((id) => sc('s1').elements.find((e) => e.id === id)!.enter?.delay), [0, 6, 12, 18, 24]);
    A.setExitMany(['next', 'r4', 'r2', 'r3', 'r1'], 'fade', 'out', 4);
    assert.deepEqual(['r1', 'r2', 'r3', 'r4', 'next'].map((id) => sc('s1').elements.find((e) => e.id === id)!.exit?.delay), [0, 4, 8, 12, 16]);
  });
  test("a column is measured from its leftmost, so a row of close steps doesn't chain into one and run top to bottom", () => {
    const text = (id: string, x: number, y: number) => ({ id, type: 'text', x, y, w: 200, h: 80, ...base, text: id }) as unknown as DocElement;
    const order = (els: DocElement[]) => {
      open(lesson({ s1: scene(els, { out: 100 }) }));
      A.setEnterMany(els.map((e) => e.id).reverse(), 'fade', 'out', 1);
      return sc('s1').elements.slice().sort((a, b) => (a.enter?.delay ?? 0) - (b.enter?.delay ?? 0)).map((e) => e.id);
    };
    // Six rising to the right 18 px apart: three columns of two, left to right, each top to bottom.
    assert.deepEqual(order([0, 1, 2, 3, 4, 5].map((i) => text(`r${i}`, 800 + i * 18, 900 - i * 100))), ['r1', 'r0', 'r3', 'r2', 'r5', 'r4']);
    // A and C 40 px apart go A, C, and still do with B between them: B joins A's column, not C's.
    assert.deepEqual(order([text('A', 900, 800), text('C', 940, 200)]), ['A', 'C']);
    assert.deepEqual(order([text('A', 900, 800), text('B', 920, 500), text('C', 940, 200)]), ['B', 'A', 'C']);
  });
  test('staggered past the scene end, a flash names the ones still moving and by how much; the stagger stays', () => {
    const text = (id: string, x: number) => ({ id, type: 'text', x, y: 500, w: 200, h: 80, ...base, text: id, name: id.toUpperCase() }) as unknown as DocElement;
    // The scene ends at 300; each fade is 18 frames. From @out (270) 6 apart: A done at 288, B 294, C 300, D 306.
    open(lesson({ s1: scene([text('a', 100), text('b', 200), text('c', 300), text('d', 400), text('e', 500)], { out: 270 }) }));
    A.setExitMany(['a', 'b', 'c', 'd', 'e'], 'fade', 'out', 6);
    assert.deepEqual(sc('s1').elements.map((e) => e.exit?.delay), [0, 6, 12, 18, 24]);
    assert.equal(flash, '2 are still leaving when the scene ends, cut off at the seam: D by 6 frames, E by 12 frames. A smaller stagger or an earlier cue fits them in.');
    // An instant one is done on its frame: C at 300 is not cut off, at 302 it is.
    flash = '';
    A.setEnterMany(['a', 'b', 'c'], 'none', 'out', 15);
    assert.equal(flash, '');
    A.setEnterMany(['a', 'b', 'c'], 'none', 'out', 16);
    assert.equal(flash, 'One is still coming on when the scene ends, cut off at the seam: C by 2 frames. A smaller stagger or an earlier cue fits it in.');
    // Within the scene, nothing to say.
    flash = '';
    A.setExitMany(['a', 'b'], 'fade', 'out', 6);
    assert.equal(flash, '');
  });
});

