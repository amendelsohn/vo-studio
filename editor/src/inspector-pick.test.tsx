// A special value or Empty on the place a pick is on: that fills it, as a tile clicked in the asset's library does, so
// the pick moves on to the next place and doesn't come back to it. An element's places go one by one, and so do an
// instance's slots. Each component run with stand-in hooks against the real store.
// Run: node scripts/test.mjs editor/src/inspector-pick
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type React from 'react';
import type { DocElement, InstanceEl, LessonDoc, LibraryDoc } from '../../src/doc/types';
import { dropAsset } from './actions';
import { Inspector } from './panels/Inspector';
import { nextPick } from './picks';
import { useStore, type AssetPick } from './store';
import { elementsIn, runComponent } from './test-hooks';
import { ART_BLANK, ART_KIND, installKitProject, registerArt, type TrioEl } from './test-plugin';

// The inspector kit: a trio has three places for art (a, b, c), its inspector an asset field for each; a frame has one.
installKitProject();
registerArt(['art-1', 'art-2', 'art-3']);

const base = { rotation: 0, scale: 1, opacity: 1 };
// Three art slots, no samples.
const ROW3: LibraryDoc = {
  version: 1, id: 'ly-zz-row3', kind: 'layout', name: 'zz Row of three', size: { w: 1920, h: 1080 }, cues: [],
  params: ['c1', 'c2', 'c3'].map((name) => ({ name, kind: ART_KIND })),
  elements: ['c1', 'c2', 'c3'].map((slot, i) => ({ id: `k${i + 1}`, type: 'test.frame', x: 400 + i * 500, y: 540, w: 300, h: 300, ...base, art: null, slot })) as unknown as DocElement[],
};
const open = (el: DocElement, assetPick: AssetPick) => {
  const lesson = {
    version: 2, id: 'L', title: 'L', script: 'x.md', fps: 30, width: 1920, height: 1080, wpm: 150, order: ['s1'],
    scenes: { s1: { title: 'S1', background: { kind: 'color' }, camera: [], cues: {}, elements: [el], timing: { source: 'clock', frames: {}, end: 300, words: 0 } } },
    video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: false, inserts: [], endsFade: 0 },
  } as unknown as LessonDoc;
  useStore.setState({ doc: { lesson, script: null, library: { components: {}, layouts: { [ROW3.id]: ROW3 }, templates: {} } }, lessonId: 'L', sceneId: 's1', mode: 'stage', frame: 0, parked: null, baseEdit: false, selection: [el.id], assetPick, past: [], future: [], home: false, flash: () => undefined } as never);
};
type El = React.ReactElement<Record<string, unknown>>;
const run = (el: El) => elementsIn(runComponent(el.type as React.FC<object>, el.props).out);
const named = (els: El[], name: string) => els.filter((e) => (e.type as { name?: string }).name === name);
/** Everything under `els`, each component in it run in turn, as React would draw the lot: each element once (one passed down as a child is drawn where it lands). */
const deep = (els: El[], seen = new Set<El>()): El[] =>
  els.flatMap((e) => {
    if (seen.has(e)) return [];
    seen.add(e);
    return typeof e.type === 'function' ? [e, ...deep(run(e), seen)] : [e];
  });
/** The selected element's content as the inspector draws it, all the way down. */
const content = () => deep(named(run(named(elementsIn(runComponent(Inspector, {}).out), 'ElementInspector')[0]), 'Content'));
/** The buttons of one row that picks an asset. */
const buttons = (row: El) => run(row).filter((e) => e.type === 'button');
/** Press a button of the row whose pick is under way (an element's place, or an instance's slot). */
const press = (rows: El[], label: string) => {
  const on = rows.find((r) => buttons(r).some((b) => String(b.props.className).split(' ').includes('on')));
  assert.ok(on, 'a row is picking');
  (buttons(on).find((b) => b.props.children === label)!.props.onClick as () => void)();
};
const pick = () => useStore.getState().assetPick as (NonNullable<AssetPick> & { key?: string; param?: string }) | null;
// What a tile clicked in the asset's library does: fill, then move the pick on.
const click = async (key: string) => {
  const was = useStore.getState().assetPick!;
  assert.ok(await dropAsset(ART_KIND, { key }, null, 0, 0));
  useStore.getState().setAssetPick(nextPick(was));
};
const trio = (more: Partial<TrioEl>) => ({ id: 't', type: 'test.trio', x: 960, y: 540, w: 600, h: 200, ...base, a: null, b: null, c: null, ...more }) as unknown as DocElement;

test("an element's place: Empty or a special value on the place being picked sets it and the pick moves on, past it for good", async () => {
  open(trio({ a: 'art-1' }), { kind: 'part', asset: ART_KIND, path: 't', key: 'a' });
  const places = () => {
    const { a, b, c } = useStore.getState().doc.lesson!.scenes.s1.elements[0] as unknown as TrioEl;
    return { a, b, c };
  };
  const rows = () => named(content(), 'AssetPickRow');
  // A row per place, each saying what a tile fills from there; the one being picked is lit and says where to click.
  assert.deepEqual(rows().map((r) => r.props.pick), ['a', 'b', 'c'].map((key) => ({ kind: 'part', asset: ART_KIND, path: 't', key })));
  assert.deepEqual(rows().map((r) => buttons(r)[0].props.children), ['Picking…', 'Pick art', 'Pick art']);
  press(rows(), 'Empty');
  assert.equal(places().a, null);
  assert.equal(pick()?.key, 'b');
  press(rows(), 'Blank');
  assert.equal(places().b, ART_BLANK);
  assert.equal(pick()?.key, 'c');
  // The last one: filled, the pick stops; the emptied first place isn't offered again.
  await click('art-2');
  assert.deepEqual(places(), { a: null, b: ART_BLANK, c: 'art-2' });
  assert.equal(pick(), null);
});

test("an instance's slot the same: emptied while picked, the pick goes past it and doesn't come round to it", async () => {
  open({ id: 'L', type: 'instance', ref: ROW3.id, x: 960, y: 540, w: 1920, h: 1080, ...base, args: {} } as InstanceEl, { kind: 'arg', asset: ART_KIND, path: 'L', param: 'c1' });
  const args = () => (useStore.getState().doc.lesson!.scenes.s1.elements[0] as InstanceEl).args;
  const slots = () => named(content(), 'AssetSlotRow');
  assert.equal(slots().length, 3);
  press(slots(), 'Empty');
  assert.equal(pick()?.param, 'c2');
  await click('art-2');
  assert.equal(pick()?.param, 'c3');
  await click('art-3');
  assert.deepEqual(args(), { c1: null, c2: 'art-2', c3: 'art-3' });
  assert.equal(pick(), null);
});

test("Empty on a place that isn't the one being picked leaves the pick where it is", () => {
  const at = { kind: 'part', asset: ART_KIND, path: 't', key: 'c' } as const;
  open(trio({ a: 'art-1' }), at);
  const first = named(content(), 'AssetPickRow')[0];
  (buttons(first).find((b) => b.props.children === 'Empty')!.props.onClick as () => void)();
  assert.equal((useStore.getState().doc.lesson!.scenes.s1.elements[0] as unknown as TrioEl).a, null);
  assert.deepEqual(pick(), at);
});

test('Pick on a row starts a pick there, on another moves it, and on the one picking stops it', () => {
  open(trio({}), null);
  const start = (i: number) => (buttons(named(content(), 'AssetPickRow')[i])[0].props.onClick as () => void)();
  start(1);
  assert.deepEqual(pick(), { kind: 'part', asset: ART_KIND, path: 't', key: 'b' });
  start(2);
  assert.equal(pick()?.key, 'c');
  start(2);
  assert.equal(pick(), null);
});
