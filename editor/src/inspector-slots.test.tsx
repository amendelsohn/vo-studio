// A slot an instance inside a layout passes through from the layout's own: its "fill here" in the inspector fills it
// with what it shows now, read from the slot around it, so the stage looks the same. A text slot can be left empty on
// purpose (Clear, a × at the field's end), apart from left unfilled, which shows the master's text. Asset slots showing
// a default can be kept as they are, and an empty number slot says what its part draws. The inspector run with stand-in
// hooks against the real store. Run: node scripts/test.mjs editor/src/inspector-slots
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DocElement, InstanceEl, LessonDoc, LibraryDoc } from '../../src/doc/types';
import { defaultAssetsShown, keepDefaultAssets, slotShown } from './actions';
import { Inspector } from './panels/Inspector';
import { canvasTarget, useStore } from './store';
import { elementsIn, runComponent } from './test-hooks';
import { ART_BLANK, ART_KIND, installKitProject, registerArt } from './test-plugin';
import { Text } from './ui';

// The inspector kit: a frame holds one art, its slot of that kind; the kind has a special value, Blank.
installKitProject();
registerArt(['art-1', 'art-2', 'art-3', 'art-4', 'art-5', 'art-9']);

const base = { rotation: 0, scale: 1, opacity: 1 };
// A row: a text slot, a number slot and an art slot, each shown by a part.
const ROW: LibraryDoc = {
  version: 1, id: 'cp-zz-row', kind: 'component', name: 'zz Row', size: { w: 1200, h: 200 }, cues: [],
  params: [{ name: 'text', kind: 'text' }, { name: 'n', kind: 'number' }, { name: 'pic', kind: ART_KIND }],
  elements: [
    { id: 't', type: 'text', x: 600, y: 100, w: 800, h: 100, ...base, text: 'Row text', size: 50, slot: 'text' },
    { id: 'c', type: 'counter', x: 100, y: 100, w: 100, h: 100, ...base, value: 1, label: 'n', slot: 'n' },
    { id: 'k', type: 'test.frame', x: 1100, y: 100, w: 100, h: 100, ...base, art: null, slot: 'pic' },
  ] as unknown as DocElement[],
};
// Steps: the row's three slots passed through from the layout's item, num and art.
const STEPS: LibraryDoc = {
  version: 1, id: 'ly-zz-steps', kind: 'layout', name: 'zz Steps', size: { w: 1920, h: 1080 }, cues: [],
  params: [{ name: 'item', kind: 'text', default: 'Pick the shot' }, { name: 'num', kind: 'number' }, { name: 'art', kind: ART_KIND, default: 'art-1' }],
  elements: [{ id: 'row', type: 'instance', ref: ROW.id, x: 960, y: 540, w: 1200, h: 200, ...base, args: { text: { $param: 'item' }, n: { $param: 'num' }, pic: { $param: 'art' } } } as InstanceEl],
};
const open = (args: InstanceEl['args']) => {
  const lesson = {
    version: 2, id: 'L', title: 'L', script: 'x.md', fps: 30, width: 1920, height: 1080, wpm: 150, order: ['s1'],
    scenes: { s1: { title: 'S1', background: { kind: 'color' }, camera: [], cues: {}, elements: [{ id: 'S', type: 'instance', ref: STEPS.id, x: 960, y: 540, w: 1920, h: 1080, ...base, args }], timing: { source: 'clock', frames: {}, end: 300, words: 0 } } },
    video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: false, inserts: [], endsFade: 0 },
  } as unknown as LessonDoc;
  useStore.setState({ doc: { lesson, script: null, library: { components: { [ROW.id]: ROW }, layouts: { [STEPS.id]: STEPS }, templates: {} } }, lessonId: 'L', sceneId: 's1', mode: 'stage', frame: 0, parked: null, baseEdit: false, selection: ['S/row'], past: [], future: [], home: false } as never);
};
const run = (el: React.ReactElement<Record<string, unknown>>) => elementsIn(runComponent(el.type as React.FC<object>, el.props).out);
const named = (els: React.ReactElement<Record<string, unknown>>[], name: string) => els.find((e) => (e.type as { name?: string }).name === name)!;
/** The row's "fill here" buttons, in the order of its slots. */
const fillHere = () => {
  const content = named(run(named(elementsIn(runComponent(Inspector, {}).out), 'ElementInspector')), 'Content');
  return run(named(run(content), 'InstanceContent')).filter((e) => e.type === 'button' && e.props.children === 'fill here');
};
const row = () => (useStore.getState().doc.lesson!.scenes.s1.elements[0] as InstanceEl).overrides?.row as { args: Record<string, unknown> } | undefined;
const shows = () => {
  const t = canvasTarget(useStore.getState())!;
  return ['text', 'n', 'pic'].map((p) => slotShown(t, 'S/row', p));
};

test("fill here on a slot passed through fills it with what it shows now, the layout's default or this use's fill", () => {
  open({ num: 4 });
  const before = shows();
  assert.deepEqual(before, ['Pick the shot', 4, 'art-1']);
  for (const b of fillHere()) (b.props.onClick as () => void)();
  assert.deepEqual(row()?.args, { text: 'Pick the shot', n: 4, pic: 'art-1' });
  assert.deepEqual(shows(), before);
  assert.equal(fillHere().length, 0);
});

test('with nothing around it to read, it fills what the part shows: its own text, number or asset', () => {
  open({ item: 'Pay to play', art: null });
  // The layout with no default for its art slot.
  const lib = useStore.getState().doc.library;
  const bare = { ...STEPS, params: [...STEPS.params.slice(0, 2), { name: 'art', kind: ART_KIND }] };
  useStore.setState({ doc: { ...useStore.getState().doc, library: { ...lib, layouts: { ...lib.layouts, [STEPS.id]: bare } } } } as never);
  for (const b of fillHere()) (b.props.onClick as () => void)();
  // The art slot filled empty on purpose around it stays empty; the number, unfilled, is the counter's own.
  assert.deepEqual(row()?.args, { text: 'Pay to play', n: 1, pic: null });
});

test("a text slot left empty here on purpose shows nothing; Reset to default and a cleared field bring the master's text back", () => {
  open({});
  const scene = useStore.getState().doc.lesson!.scenes.s1;
  scene.elements[0] = { ...scene.elements[0], ref: ROW.id, args: {} } as InstanceEl;
  useStore.setState({ selection: ['S'] } as never);
  const fields = () => {
    const content = named(run(named(elementsIn(runComponent(Inspector, {}).out), 'ElementInspector')), 'Content');
    const els = run(named(run(content), 'InstanceContent'));
    return { text: els.find((e) => e.type === Text)!, buttons: els.filter((e) => e.type === 'button') };
  };
  const press = (label: string) => (fields().buttons.find((b) => (b.props['aria-label'] ?? b.props.children) === label)!.props.onClick as () => void)();
  const args = () => (useStore.getState().doc.lesson!.scenes.s1.elements[0] as InstanceEl).args;
  const shown = () => slotShown(canvasTarget(useStore.getState())!, 'S', 'text');
  const empties = () => fields().buttons.filter((b) => (b.props['aria-label'] ?? b.props.children) === 'Clear' || b.props.children === 'Reset to default');
  // Unfilled: the master's text, said in the placeholder. Only the text slot has a Clear: the number's has none (the
  // art's is its picker's own).
  assert.equal(shown(), 'Row text');
  assert.equal(fields().text.props.placeholder, 'shows “Row text”');
  assert.deepEqual(empties().map((b) => b.props['aria-label'] ?? b.props.children), ['Clear']);
  press('Clear');
  assert.deepEqual(args(), { text: '' });
  assert.equal(shown(), '');
  assert.equal(fields().text.props.placeholder, 'empty here');
  assert.deepEqual(empties().map((b) => b.props['aria-label'] ?? b.props.children), ['Reset to default']);
  press('Reset to default');
  assert.deepEqual(args(), {});
  assert.equal(shown(), 'Row text');
  // Typed and cleared again, it goes back to the master's text, as before.
  (fields().text.props.onChange as (v: string) => void)('Mine');
  assert.deepEqual(args(), { text: 'Mine' });
  (fields().text.props.onChange as (v: string) => void)('');
  assert.deepEqual(args(), {});
  // A use that changed the part's own text shows that unfilled, and the placeholder says so, as slotShown does.
  useStore.getState().edit((d) => void ((d.lesson!.scenes.s1.elements[0] as InstanceEl).overrides = { t: { text: 'Its own' } }));
  assert.equal(shown(), 'Its own');
  assert.equal(fields().text.props.placeholder, 'shows “Its own”');
});

test('a text slot the layout passes on to a part inside can be left empty too, with a default or with none', () => {
  open({});
  useStore.setState({ selection: ['S'] } as never);
  const fields = () => {
    const content = named(run(named(elementsIn(runComponent(Inspector, {}).out), 'ElementInspector')), 'Content');
    const els = run(named(run(content), 'InstanceContent'));
    return { texts: els.filter((e) => e.type === Text), buttons: els.filter((e) => e.type === 'button') };
  };
  const empties = () => fields().buttons.filter((b) => (b.props['aria-label'] ?? b.props.children) === 'Clear' || b.props.children === 'Reset to default');
  const args = () => (useStore.getState().doc.lesson!.scenes.s1.elements[0] as InstanceEl).args;
  const inner = () => slotShown(canvasTarget(useStore.getState())!, 'S/row', 'text');
  // item: its default; the row's text slot draws it.
  assert.deepEqual(empties().map((b) => b.props['aria-label'] ?? b.props.children), ['Clear']);
  (empties()[0].props.onClick as () => void)();
  assert.deepEqual(args(), { item: '' });
  assert.equal(inner(), '');
  assert.deepEqual(empties().map((b) => b.props['aria-label'] ?? b.props.children), ['Reset to default']);
  // With no default it shows the part's own words, said so, and can be left empty the same.
  const lib = useStore.getState().doc.library;
  const bare = { ...STEPS, params: [{ name: 'item', kind: 'text' as const }, ...STEPS.params.slice(1)] };
  useStore.setState({ doc: { ...useStore.getState().doc, library: { ...lib, layouts: { ...lib.layouts, [STEPS.id]: bare } } } } as never);
  useStore.getState().edit((d) => void ((d.lesson!.scenes.s1.elements[0] as InstanceEl).args = {}));
  assert.equal(fields().texts[0].props.placeholder, 'shows “Row text”');
  assert.deepEqual(empties().map((b) => b.props['aria-label'] ?? b.props.children), ['Clear']);
});

test("Keep these, under Slots while an asset slot shows its default unfilled: fills each with the asset it shows, one undo step, the stage as it was", () => {
  // Four art slots on their defaults: two drawn, one whose part is hidden (it shows nothing), one a special value (meant).
  // One more the scene filled.
  const frame = (id: string, slot: string, x: number, hidden?: boolean) => ({ id, type: 'test.frame', x, y: 540, w: 200, h: 200, ...base, art: null, slot, ...(hidden ? { hidden } : {}) });
  const FOUR: LibraryDoc = {
    version: 1, id: 'ly-zz-four', kind: 'layout', name: 'zz Four', size: { w: 1920, h: 1080 }, cues: [],
    params: [
      { name: 'c1', kind: ART_KIND, default: 'art-1' },
      { name: 'c2', kind: ART_KIND, default: 'art-2' },
      { name: 'c3', kind: ART_KIND, default: 'art-3' },
      { name: 'blank', kind: ART_KIND, default: ART_BLANK },
      { name: 'c4', kind: ART_KIND, default: 'art-4' },
    ],
    elements: [frame('k1', 'c1', 300), frame('k2', 'c2', 600), frame('k3', 'c3', 900, true), frame('kb', 'blank', 1200), frame('k4', 'c4', 1500)] as unknown as DocElement[],
  };
  open({});
  const lib = useStore.getState().doc.library;
  useStore.setState({ doc: { ...useStore.getState().doc, library: { ...lib, layouts: { ...lib.layouts, [FOUR.id]: FOUR } } } } as never);
  useStore.getState().edit((d) => void (d.lesson!.scenes.s1.elements[0] = { ...d.lesson!.scenes.s1.elements[0], ref: FOUR.id, args: { c4: 'art-9' } } as InstanceEl));
  useStore.setState({ selection: ['S'], past: [], future: [] } as never);
  const keep = () => {
    const content = named(run(named(elementsIn(runComponent(Inspector, {}).out), 'ElementInspector')), 'Content');
    return run(named(run(content), 'InstanceContent')).filter((e) => e.type === 'button' && /^Keep th/.test(String(e.props.children)));
  };
  const args = () => (useStore.getState().doc.lesson!.scenes.s1.elements[0] as InstanceEl).args;
  const slots = ['c1', 'c2', 'c3', 'blank', 'c4'];
  const shown = () => slots.map((p) => slotShown(canvasTarget(useStore.getState())!, 'S', p));
  const before = shown();
  assert.deepEqual(before, ['art-1', 'art-2', 'art-3', ART_BLANK, 'art-9']);
  assert.equal(keep().length, 1);
  // Said in the kind's own words for several.
  assert.equal(keep()[0].props.children, 'Keep these art pieces');
  assert.match(String(keep()[0].props.title), /^Fill c1 and c2 with the default art pieces they show, so the render check stops warning\./);
  (keep()[0].props.onClick as () => void)();
  // The two drawn defaults are filled with what they showed; the hidden part's, the special value and the scene's own stay.
  assert.deepEqual(args(), { c4: 'art-9', c1: 'art-1', c2: 'art-2' });
  assert.deepEqual(shown(), before);
  assert.equal(keep().length, 0);
  // One undo step takes both back.
  assert.equal(useStore.getState().past.length, 1);
  useStore.getState().undo();
  assert.deepEqual(args(), { c4: 'art-9' });
  // One left: said as the one.
  useStore.getState().edit((d) => void ((d.lesson!.scenes.s1.elements[0] as InstanceEl).args = { c1: 'art-5', c4: 'art-9' }));
  assert.equal(keep()[0]?.props.children, 'Keep this art');
  // A default the project doesn't have (its file never downloaded) is nothing to keep.
  const now = useStore.getState().doc.library;
  const lacking = { ...FOUR, params: FOUR.params.map((p) => (p.name === 'c2' ? { ...p, default: 'not-here' } : p)) };
  useStore.setState({ doc: { ...useStore.getState().doc, library: { ...now, layouts: { ...now.layouts, [FOUR.id]: lacking } } } } as never);
  assert.deepEqual(defaultAssetsShown(canvasTarget(useStore.getState())!, 'S'), []);
});

test('Keep on a slot with no default passed through to a part that shows its own: kept as that asset, unless filling it would change something else that reads it', () => {
  const PICK: LibraryDoc = {
    version: 1, id: 'cp-zz-pick', kind: 'component', name: 'zz Pick', size: { w: 300, h: 400 }, cues: [],
    params: [{ name: 'pic', kind: ART_KIND, default: 'art-1' }],
    elements: [{ id: 'k', type: 'test.frame', x: 150, y: 200, w: 200, h: 200, ...base, art: null, slot: 'pic' }] as unknown as DocElement[],
  };
  const pass = (id: string, extra: DocElement[] = []): LibraryDoc => ({
    version: 1, id, kind: 'layout', name: id, size: { w: 1920, h: 1080 }, cues: [], params: [{ name: 'x', kind: ART_KIND }],
    elements: [{ id: 'p', type: 'instance', ref: PICK.id, x: 960, y: 540, w: 300, h: 400, ...base, args: { pic: { $param: 'x' } } } as InstanceEl, ...extra],
  });
  // The same slot also drawn by a frame of the layout's own, which shows nothing unfilled: filling it would draw one there.
  const PASS = pass('ly-zz-pass');
  const BOTH = pass('ly-zz-both', [{ id: 'own', type: 'test.frame', x: 300, y: 540, w: 200, h: 200, ...base, art: null, slot: 'x' } as unknown as DocElement]);
  open({});
  const lib = useStore.getState().doc.library;
  useStore.setState({ doc: { ...useStore.getState().doc, library: { ...lib, components: { ...lib.components, [PICK.id]: PICK }, layouts: { ...lib.layouts, [PASS.id]: PASS, [BOTH.id]: BOTH } } } } as never);
  const use = (ref: string) => {
    useStore.getState().edit((d) => void (d.lesson!.scenes.s1.elements[0] = { ...d.lesson!.scenes.s1.elements[0], ref, args: {} } as InstanceEl));
    useStore.setState({ selection: ['S'] } as never);
  };
  const t = () => canvasTarget(useStore.getState())!;
  use(PASS.id);
  assert.deepEqual(defaultAssetsShown(t(), 'S'), [{ param: 'x', asset: ART_KIND, key: 'art-1' }]);
  const inner = () => slotShown(t(), 'S/p', 'pic');
  assert.equal(inner(), 'art-1');
  keepDefaultAssets('S');
  assert.deepEqual((useStore.getState().doc.lesson!.scenes.s1.elements[0] as InstanceEl).args, { x: 'art-1' });
  assert.equal(inner(), 'art-1');
  use(BOTH.id);
  assert.deepEqual(defaultAssetsShown(t(), 'S'), []);
});

test("a pill's Clear says the pill goes with its words, as it isn't drawn in that use", () => {
  open({});
  const verdict = { ...ROW, id: 'cp-zz-pill', params: [{ name: 'text', kind: 'text' as const, default: 'BAD' }], elements: [{ id: 'p', type: 'pill', x: 600, y: 100, w: 700, h: 150, ...base, text: 'BAD', slot: 'text' } as DocElement] };
  const lib = useStore.getState().doc.library;
  useStore.setState({ doc: { ...useStore.getState().doc, library: { ...lib, components: { ...lib.components, [verdict.id]: verdict } } } } as never);
  useStore.getState().edit((d) => void (d.lesson!.scenes.s1.elements[0] = { ...d.lesson!.scenes.s1.elements[0], ref: verdict.id, args: {} } as InstanceEl));
  useStore.setState({ selection: ['S'] } as never);
  const content = named(run(named(elementsIn(runComponent(Inspector, {}).out), 'ElementInspector')), 'Content');
  const empty = run(named(run(content), 'InstanceContent')).find((e) => e.type === 'button' && e.props['aria-label'] === 'Clear')!;
  // A ×, named Clear, its title saying what it does.
  assert.equal(empty.props.title, "Clear: leave the words out here, and the pill with them: it isn't drawn in this use");
});

test("an empty number slot shows, faintly, the number its part's definition says it draws from what else fills the instance", () => {
  // A dial with no number of its own: it draws the weight of the art in the layout's `lead` slot, and `level` is its own slot.
  const FOLLOW: LibraryDoc = {
    version: 1, id: 'ly-zz-follow', kind: 'layout', name: 'zz Follow', size: { w: 1920, h: 1080 }, cues: [],
    params: [{ name: 'lead', kind: ART_KIND, default: 'art-9' }, { name: 'level', kind: 'number' }],
    elements: [
      { id: 'lead', type: 'test.frame', x: 500, y: 400, w: 300, h: 300, ...base, art: null, slot: 'lead' },
      { id: 'dial', type: 'test.dial', x: 1400, y: 540, w: 200, h: 200, ...base, slot: 'level', of: 'lead' },
    ] as unknown as DocElement[],
  };
  const placeholder = (args: InstanceEl['args']) => {
    open({});
    const lib = useStore.getState().doc.library;
    useStore.setState({ doc: { ...useStore.getState().doc, library: { ...lib, layouts: { ...lib.layouts, [FOLLOW.id]: FOLLOW } } } } as never);
    useStore.getState().edit((d) => void (d.lesson!.scenes.s1.elements[0] = { ...d.lesson!.scenes.s1.elements[0], ref: FOLLOW.id, args } as InstanceEl));
    useStore.setState({ selection: ['S'] } as never);
    // A server render reads the store's first state (zustand's getInitialState).
    Object.assign(useStore.getInitialState(), useStore.getState());
    const html = renderToStaticMarkup(<Inspector />);
    return /^[^]*?<input[^>]*placeholder="([^"]*)"/.exec(html.slice(html.indexOf('>level<')))?.[1];
  };
  // This use's fill of the slot it follows, else that slot's default.
  assert.equal(placeholder({ lead: 'art-5' }), '5');
  assert.equal(placeholder({}), '9');
});
