// Esc in the Layers filter leaves it, as in every other filter, keeping what is typed; a row's lock and eye are the
// inspector's toggles and say what a click does; Shift-click selects a range of rows and Ctrl-click one more. The panel run with stand-in hooks against the
// real store; the field's key and the rows' click handlers called as React would.
// Run: node scripts/test.mjs editor/src/panels/Layers
import '../test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LessonDoc } from '../../../src/doc/types';
import { useStore } from '../store';
import { elementsIn, mountComponent, runComponent } from '../test-hooks';
import { Layers } from './Layers';
import { IconToggle } from '../ui';

const lesson = {
  version: 2, id: 'L', title: 'L', script: 'x.md', fps: 30, width: 1920, height: 1080, wpm: 150, order: ['s1'],
  scenes: { s1: { title: 'S1', background: { kind: 'color' }, camera: [], cues: {}, elements: [], timing: { source: 'clock', frames: {}, end: 300, words: 0 } } },
  video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: false, inserts: [], endsFade: 0 },
} as unknown as LessonDoc;
useStore.setState({ doc: { lesson, script: null, library: { components: {}, layouts: {}, templates: {} } }, lessonId: 'L', sceneId: 's1', mode: 'stage', frame: 0, parked: null, baseEdit: false, selection: [], past: [], future: [], home: false } as never);

type Field = { onKeyDown: (e: unknown) => void; onChange: (e: unknown) => void };
const filter = () => elementsIn(runComponent(Layers, {}).out).find((e) => e.type === 'input')!.props as unknown as Field;
/** A key in the filter: what the handler did to the field and the event. */
const press = (key: string, isComposing = false) => {
  const did: string[] = [];
  filter().onKeyDown({
    key,
    nativeEvent: { isComposing },
    currentTarget: { blur: () => did.push('blur'), value: 'arrow' },
    preventDefault: () => did.push('preventDefault'),
    stopPropagation: () => did.push('stopPropagation'),
  });
  return did;
};

test('Esc leaves the filter, what is typed kept, and lets the editor have the keys', () => {
  // Blurred, and nothing else: the filter isn't cleared, and the next Esc, from the page, deselects as on the stage.
  assert.deepEqual(press('Escape'), ['blur']);
});

test('other keys type, and an Esc that ends an IME word only ends the word', () => {
  assert.deepEqual(press('a'), []);
  assert.deepEqual(press('Escape', true), []);
});

test("a row's lock and eye are the inspector's toggles: pressed while on, the title what a click does (Unlock on a locked one, Show on a hidden one), and a click sets it without selecting the row", () => {
  const base = { rotation: 0, scale: 1, opacity: 1 };
  const els = [
    { id: 'a', type: 'pill', x: 960, y: 540, w: 300, h: 80, ...base, text: 'Open', tone: 'good' },
    { id: 'b', type: 'pill', x: 960, y: 700, w: 300, h: 80, ...base, text: 'Shut', tone: 'good', locked: true, hidden: true },
  ];
  useStore.setState({ doc: { lesson: { ...lesson, scenes: { s1: { ...lesson.scenes.s1, elements: els } } }, script: null, library: { components: {}, layouts: {}, templates: {} } }, selection: [] } as never);
  const toggles = () => elementsIn(runComponent(Layers, {}).out).filter((e) => e.type === IconToggle);
  const row = (title: string) => toggles().filter((b) => b.props.title === title).map((b) => !!b.props.value);
  assert.deepEqual([row('Lock'), row('Unlock')], [[false], [true]]);
  assert.deepEqual([row('Hide'), row('Show')], [[false], [true]]);
  // Each is drawn as one button that says whether it is pressed.
  const drawn = elementsIn(runComponent(IconToggle, toggles().find((b) => b.props.title === 'Unlock')!.props as never).out).find((e) => e.type === 'button')!;
  assert.equal(drawn.props['aria-pressed'], true);
  // A click locks the open one and shows the hidden one; the row's own click (select) never runs.
  (toggles().find((b) => b.props.title === 'Lock')!.props.onChange as (v: boolean) => void)(true);
  (toggles().find((b) => b.props.title === 'Show')!.props.onChange as (v: boolean) => void)(false);
  const now = useStore.getState().doc.lesson!.scenes.s1.elements;
  assert.deepEqual(now.map((e) => [e.id, !!e.locked, !!e.hidden]), [['a', true, false], ['b', true, false]]);
  assert.deepEqual(useStore.getState().selection, []);
  const meta = elementsIn(runComponent(Layers, {}).out).find((e) => String(e.props.className).includes('layer-toggles'))!;
  let stopped = false;
  (meta.props.onClick as (ev: unknown) => void)({ stopPropagation: () => (stopped = true) });
  assert.ok(stopped);
});

test("Shift-click selects the rows from the last row clicked without Shift (or what's selected, if that row isn't) to this one, as Layers lists them; Ctrl-click adds or takes away one", () => {
  const base = { rotation: 0, scale: 1, opacity: 1 };
  // Listed top of the stack first: e, d, c, b, a.
  const els = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ id, type: 'pill', x: 960, y: 100 + i * 100, w: 300, h: 80, ...base, text: id.toUpperCase(), tone: 'good' }));
  useStore.setState({ doc: { lesson: { ...lesson, scenes: { s1: { ...lesson.scenes.s1, elements: els } } }, script: null, library: { components: {}, layouts: {}, templates: {} } }, selection: [] } as never);
  const m = mountComponent(Layers, {});
  const click = (id: string, keys: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean } = {}) => {
    const row = elementsIn(m.out).find((e) => e.key === id && String(e.props.className).startsWith('item'))!;
    (row.props.onClick as (ev: unknown) => void)({ shiftKey: false, ctrlKey: false, metaKey: false, ...keys });
    // The store changed, not the panel's own state: render again, as its subscription would.
    m.rerender({});
    return useStore.getState().selection;
  };
  assert.deepEqual(click('d'), ['d']);
  assert.deepEqual(click('b', { shiftKey: true }), ['d', 'c', 'b']);
  // The anchor stays where the plain click put it.
  assert.deepEqual(click('e', { shiftKey: true }), ['e', 'd']);
  assert.deepEqual(click('a', { ctrlKey: true }), ['e', 'd', 'a']);
  // Ctrl-click moves the anchor too, and takes away a selected row; Cmd does on a Mac.
  assert.deepEqual(click('c', { shiftKey: true }), ['c', 'b', 'a']);
  assert.deepEqual(click('b', { metaKey: true }), ['c', 'a']);
  // Selected on the stage since: the range starts from what is selected, not the row last clicked.
  useStore.setState({ selection: ['e'] } as never);
  m.rerender({});
  assert.deepEqual(click('c', { shiftKey: true }), ['e', 'd', 'c']);
  // A plain click selects just the one.
  assert.deepEqual(click('b'), ['b']);
});
