// An element with several places for an asset, inside a layout's instance: each place's row in the inspector shows
// what this use fills its slot with, and a special value or Empty on a slot's row fills what a pick there fills (the
// layout's slot, where it passes one through to a component). A place with no slot is this use's to override. Each
// component run with stand-in hooks against the real store. Run: node scripts/test.mjs editor/src/inspector-places
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type React from 'react';
import type { DocElement, InstanceEl, LessonDoc, LibraryDoc } from '../../src/doc/types';
import { dropAsset } from './actions';
import { Inspector } from './panels/Inspector';
import { useStore } from './store';
import { elementsIn, runComponent } from './test-hooks';
import { ART_BLANK, ART_KIND, installKitProject, registerArt } from './test-plugin';

// The inspector kit: a trio has three places for art (a, b, c), each with an optional slot, and an asset field per place.
installKitProject();
registerArt(['art-1', 'art-2', 'art-3']);

const base = { rotation: 0, scale: 1, opacity: 1 };
// A trio whose first two places are the layout's slots, the second with a default; its third is the layout's own.
const TRIO: LibraryDoc = {
  version: 1, id: 'ly-zz-trio', kind: 'layout', name: 'zz Trio', size: { w: 1920, h: 1080 }, cues: [],
  params: [{ name: 'p1', kind: ART_KIND }, { name: 'p2', kind: ART_KIND, default: 'art-2' }],
  elements: [{ id: 'trio', type: 'test.trio', x: 960, y: 820, w: 1200, h: 460, ...base, a: null, b: null, c: 'art-3', slots: { a: 'p1', b: 'p2' } }] as unknown as DocElement[],
};
const lesson = (args: InstanceEl['args']) =>
  ({
    version: 2, id: 'L', title: 'L', script: 'x.md', fps: 30, width: 1920, height: 1080, wpm: 150, order: ['s1'],
    scenes: { s1: { title: 'S1', background: { kind: 'color' }, camera: [], cues: {}, elements: [{ id: 'L', type: 'instance', ref: TRIO.id, x: 960, y: 540, w: 1920, h: 1080, ...base, args }], timing: { source: 'clock', frames: {}, end: 300, words: 0 } } },
    video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: false, inserts: [], endsFade: 0 },
  }) as unknown as LessonDoc;
const flashes: string[] = [];
const open = (args: InstanceEl['args']) => {
  flashes.length = 0;
  useStore.setState({ doc: { lesson: lesson(args), script: null, library: { components: {}, layouts: { [TRIO.id]: TRIO }, templates: {} } }, lessonId: 'L', sceneId: 's1', mode: 'stage', frame: 0, parked: null, baseEdit: false, selection: ['L/trio'], assetPick: null, past: [], future: [], home: false, flash: (m: string) => void flashes.push(m) } as never);
};
const top = () => useStore.getState().doc.lesson!.scenes.s1.elements[0] as InstanceEl;

type El = React.ReactElement<Record<string, unknown>>;
type Row = { value: string | null | undefined; pick?: unknown; onSet: (v: string | null) => void };
const run = (el: El) => elementsIn(runComponent(el.type as React.FC<object>, el.props).out);
const named = (els: El[], name: string) => els.filter((e) => (e.type as { name?: string }).name === name);
/** Everything under `els`, each component in it run in turn: each element once (one passed down as a child is drawn where it lands). */
const deep = (els: El[], seen = new Set<El>()): El[] =>
  els.flatMap((e) => {
    if (seen.has(e)) return [];
    seen.add(e);
    return typeof e.type === 'function' ? [e, ...deep(run(e), seen)] : [e];
  });
/** The trio's rows, as the inspector gives them: what each place shows, and what its special value and Empty set. */
const rows = (): Row[] => named(deep(named(run(named(elementsIn(runComponent(Inspector, {}).out), 'ElementInspector')[0]), 'Content')), 'AssetPickRow').map((e) => e.props as unknown as Row);

test("a slot's row shows this use's fill, its default where this use fills nothing and nothing where it is set Empty; one of the layout's own shows its art", () => {
  open({ p1: 'art-1' });
  assert.deepEqual(rows().map((r) => r.value), ['art-1', 'art-2', 'art-3']);
  open({ p1: ART_BLANK, p2: null });
  assert.deepEqual(rows().map((r) => r.value), [ART_BLANK, null, 'art-3']);
  // Each row is its place's pick: a tile clicked from there goes to that place.
  assert.deepEqual(rows().map((r) => r.pick), ['a', 'b', 'c'].map((key) => ({ kind: 'part', asset: ART_KIND, path: 'L/trio', key })));
});

test("a special value or Empty on a slot's row fills the slot, and on the layout's own place overrides it, each saying which place took it", () => {
  open({ p1: 'art-1' });
  rows()[0].onSet(null);
  rows()[1].onSet(ART_BLANK);
  assert.deepEqual(top().args, { p1: null, p2: ART_BLANK });
  assert.equal(top().overrides, undefined);
  assert.deepEqual(rows().map((r) => r.value), [null, ART_BLANK, 'art-3']);
  rows()[2].onSet(ART_BLANK);
  assert.deepEqual(top().overrides, { trio: { c: ART_BLANK } });
  assert.equal(rows()[2].value, ART_BLANK);
  assert.deepEqual(flashes.filter((f) => f.startsWith('Place')), ['Place A of the trio is now empty.', 'Place B of the trio is now blank.', 'Place C of the trio is now blank.']);
  // Each a step of its own: the override goes first.
  useStore.getState().undo();
  assert.equal(top().overrides, undefined);
  assert.deepEqual(top().args, { p1: null, p2: ART_BLANK });
});

test("a slot the layout passes through to a component it places: the row fills the layout's slot, as the pick does", async () => {
  // A component's trio with slot k2 on its second place, which the layout fills from its own slot p.
  const comp: LibraryDoc = {
    version: 1, id: 'cp-zz-tc', kind: 'component', name: 'zz Trio', size: { w: 1200, h: 460 }, cues: [],
    params: [{ name: 'k1', kind: ART_KIND }, { name: 'k2', kind: ART_KIND }],
    elements: [{ id: 'trio', type: 'test.trio', x: 600, y: 230, w: 1200, h: 460, ...base, a: null, b: null, c: null, slots: { a: 'k1', b: 'k2' } }] as unknown as DocElement[],
  };
  const lay: LibraryDoc = {
    version: 1, id: 'ly-zz-tc', kind: 'layout', name: 'zz Trio layout', size: { w: 1920, h: 1080 }, cues: [],
    params: [{ name: 'p', kind: ART_KIND }],
    elements: [{ id: 'C', type: 'instance', ref: comp.id, x: 960, y: 800, w: 1200, h: 460, ...base, args: { k2: { $param: 'p' } } } as InstanceEl],
  };
  const openC = (extra: Record<string, unknown> = {}) => {
    const l = lesson({});
    (l.scenes.s1.elements[0] as InstanceEl).ref = lay.id;
    useStore.setState({ doc: { lesson: l, script: null, library: { components: { [comp.id]: comp }, layouts: { [lay.id]: lay }, templates: {} } }, lessonId: 'L', sceneId: 's1', mode: 'stage', frame: 0, parked: null, baseEdit: false, selection: ['L/C/trio'], assetPick: null, past: [], future: [], home: false, ...extra } as never);
  };
  const filled = () => ({ args: top().args, overrides: top().overrides });
  // A tile clicked with the pick on that place.
  openC({ assetPick: { kind: 'part', asset: ART_KIND, path: 'L/C/trio', key: 'b' } });
  assert.ok(await dropAsset(ART_KIND, { key: 'art-1' }, null, 0, 0));
  assert.deepEqual(filled(), { args: { p: 'art-1' }, overrides: undefined });
  // The row's own button.
  openC();
  rows()[1].onSet(ART_BLANK);
  assert.deepEqual(filled(), { args: { p: ART_BLANK }, overrides: undefined });
  // And the rows show it as it is drawn: the fill passed down to the component's slot.
  assert.deepEqual(rows().map((r) => r.value), [null, ART_BLANK, null]);
  // The component's own slot, which the layout passes nothing to, is filled in this use's override of the component.
  rows()[0].onSet('art-2');
  assert.deepEqual(filled(), { args: { p: ART_BLANK }, overrides: { C: { args: { k2: { $param: 'p' }, k1: 'art-2' } } } });
  assert.deepEqual(rows().map((r) => r.value), ['art-2', ART_BLANK, null]);
});
