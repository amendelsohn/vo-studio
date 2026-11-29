// A table's Row N fields (its cue and mark) go with their row as the Rows box carries the row's cue and mark, not by
// where it stands, so one in use as the box puts its lines in lands on its own row; a row put in with Enter after the
// last adds no empty row. Each component run with stand-in
// hooks against the real store. Run: node scripts/test.mjs editor/src/inspector-table
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type React from 'react';
import type { LessonDoc, TableEl } from '../../src/doc/types';
import { carryKeys } from './doc-ops';
import { Inspector } from './panels/Inspector';
import { useStore } from './store';
import { elementsIn, mountComponent, runComponent } from './test-hooks';
import { Field, Text } from './ui';

type Row = TableEl['rows'][number];
const base = { x: 960, y: 540, w: 800, h: 400, rotation: 0, scale: 1, opacity: 1 };
const open = (rows: Row[]) =>
  useStore.setState({
    doc: {
      lesson: {
        version: 2, id: 'L', title: 'L', script: 'x.md', fps: 30, width: 1920, height: 1080, wpm: 150, order: ['s1'],
        scenes: { s1: { title: 'S1', background: { kind: 'color' }, camera: [], cues: { c1: 10, c2: 20, c3: 30 }, elements: [{ id: 'T', type: 'table', ...base, rows }], timing: { source: 'clock', frames: { c1: 10, c2: 20, c3: 30 }, end: 300, words: 0 } } },
        video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: false, inserts: [], endsFade: 0 },
      } as unknown as LessonDoc,
      script: null,
      library: { components: {}, layouts: {}, templates: {} },
    },
    lessonId: 'L', sceneId: 's1', mode: 'stage', frame: 0, parked: null, baseEdit: false, selection: ['T'], past: [], future: [], home: false,
  } as never);
const rowsNow = () => (useStore.getState().doc.lesson!.scenes.s1.elements[0] as TableEl).rows;

type El = React.ReactElement<Record<string, unknown>>;
const run = (el: El) => elementsIn(runComponent(el.type as React.FC<object>, el.props).out);
const named = (els: El[], name: string) => els.find((e) => (e.type as { name?: string }).name === name)!;
/** The table's Content, as the inspector gives it: its elements. */
const content = () => run(named(run(named(elementsIn(runComponent(Inspector, {}).out), 'ElementInspector')), 'Content'));
/** The Row N fields as drawn: each one's key, and its cue and mark handlers. */
const fields = (out: React.ReactNode) =>
  elementsIn(out)
    .filter((e) => e.type === Field)
    .map((f) => {
      const [cue, mark] = elementsIn(f.props.children as React.ReactNode).filter((e) => 'onChange' in e.props);
      return { key: f.key, label: f.props.label, cue: cue.props.onChange as (c: string | null) => void, mark: mark.props.onChange as (v: boolean) => void };
    });

test('row keys follow the row whose cue and mark the edit carries, a new row a fresh one', () => {
  let n = 0;
  const fresh = () => `new${n++}`;
  // X, Y, X with the first X gone: the X left is the second, and keeps its key.
  assert.deepEqual(carryKeys(['X', 'Y', 'X'], ['a', 'b', 'c'], ['Y', 'X'], fresh), ['b', 'c']);
  // Moved, and a row typed over (it keeps the cue of the row in its place, so its key too), and one added.
  assert.deepEqual(carryKeys(['X', 'Y', 'Z'], ['a', 'b', 'c'], ['Z', 'X', 'Q', 'W'], fresh), ['c', 'a', 'b', 'new0']);
  // One of three Xs typed over: each keeps its own key, the typed-over one too.
  assert.deepEqual(carryKeys(['X', 'X', 'X'], ['a', 'b', 'c'], ['X', 'Z', 'X'], fresh), ['a', 'b', 'c']);
});

test("a Row N field in use as the Rows box puts its lines in goes with its row, and what is picked lands on that row", () => {
  open([{ cells: ['X'], cue: 'c1' }, { cells: ['Y'], cue: 'c2' }, { cells: ['X'], cue: 'c3' }]);
  const m = mountComponent(named(content(), 'RowFields').type as React.FC<object>, named(content(), 'RowFields').props);
  const before = fields(m.out);
  assert.deepEqual(before.map((f) => f.label), ['Row 1', 'Row 2', 'Row 3']);
  assert.equal(new Set(before.map((f) => f.key)).size, 3);
  // The first X taken out in the Rows box, as Enter or a click on Row 3's cue commits it.
  const box = content().find((e) => e.props.multiline && e.props.lazy)!;
  (box.props.onChange as (v: string) => void)('Y\nX');
  assert.deepEqual(rowsNow(), [{ cells: ['Y'], cue: 'c2' }, { cells: ['X'], cue: 'c3' }]);
  // Row 3's cue picked before the inspector draws again: it goes on that X, now the second row, not on what is third.
  before[2].cue('c1');
  assert.deepEqual(rowsNow(), [{ cells: ['Y'], cue: 'c2' }, { cells: ['X'], cue: 'c1' }]);
  // Drawn again: each field keeps its row's key, the X's the one Row 3 had (so its select is the same one, moved).
  m.rerender(named(content(), 'RowFields').props);
  const after = fields(m.out);
  assert.deepEqual(after.map((f) => f.key), [before[1].key, before[2].key]);
  assert.deepEqual(after.map((f) => f.label), ['Row 1', 'Row 2']);
  after[0].mark(true);
  assert.deepEqual(rowsNow(), [{ cells: ['Y'], cue: 'c2', mark: true }, { cells: ['X'], cue: 'c1' }]);
});

test("a press on a Row N mark from the Rows box keeps the focus in the box, so the fields don't move under the click", () => {
  open([{ cells: ['A'], cue: 'c1' }, { cells: ['B'], cue: 'c2' }]);
  const rowFields = named(content(), 'RowFields');
  const out = runComponent(rowFields.type as React.FC<object>, rowFields.props).out;
  const press = elementsIn(out).filter((e) => typeof e.props.onMouseDown === 'function');
  assert.equal(press.length, 2);
  const g = globalThis as Record<string, unknown>;
  const doc = g.document as { activeElement: unknown };
  class TextArea {}
  g.HTMLTextAreaElement = TextArea;
  const pressed = (focus: unknown) => {
    doc.activeElement = focus;
    let prevented = false;
    (press[0].props.onMouseDown as (e: unknown) => void)({ preventDefault: () => (prevented = true) });
    return prevented;
  };
  try {
    // From the Rows box: the press doesn't take focus, so the box isn't left (and its lines not put in) mid-click.
    assert.equal(pressed(new TextArea()), true);
    // From anywhere else: a click as any.
    assert.equal(pressed(null), false);
  } finally {
    doc.activeElement = null;
    delete g.HTMLTextAreaElement;
  }
});

test('a row typed and put in with Enter at the end of the Rows box adds that row and no empty one; empty rows between rows stay', () => {
  open([{ cells: ['A'], cue: 'c1' }, { cells: ['B'], cue: 'c2' }]);
  type Box = { value: string; onFocus: () => void; onBlur: () => void; onKeyDown: (e: unknown) => void; onChange: (e: unknown) => void };
  const props = () => content().find((e) => e.props.multiline && e.props.lazy)!.props;
  const m = mountComponent(Text, props() as Parameters<typeof Text>[0]);
  const box = () => elementsIn(m.out).find((e) => e.type === 'textarea')!.props as unknown as Box;
  const enter = () => m.act(() => box().onKeyDown({ key: 'Enter', nativeEvent: { isComposing: false }, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, preventDefault() {}, currentTarget: { closest: () => null } }));
  const typed = (value: string, inputType = 'insertText') => m.act(() => box().onChange({ target: { value }, nativeEvent: { inputType } }));
  const redraw = () => m.rerender({ value: props().value as string });
  m.act(() => box().onFocus());
  // Enter at the end of B: the line break goes in and nothing changes, the caret on the new line.
  enter();
  typed('A\nB\n', 'insertLineBreak');
  redraw();
  assert.deepEqual(rowsNow(), [{ cells: ['A'], cue: 'c1' }, { cells: ['B'], cue: 'c2' }]);
  assert.equal(box().value, 'A\nB\n');
  // C typed there and put in with Enter: three rows, and the box keeps the line break for the next.
  typed('A\nB\nC');
  enter();
  typed('A\nB\nC\n', 'insertLineBreak');
  redraw();
  assert.deepEqual(rowsNow(), [{ cells: ['A'], cue: 'c1' }, { cells: ['B'], cue: 'c2' }, { cells: ['C'] }]);
  assert.equal(box().value, 'A\nB\nC\n');
  // Left: it shows the rows.
  m.act(() => box().onBlur());
  redraw();
  assert.equal(box().value, 'A\nB\nC');
  // Empty lines and spaces at the end are no rows; an empty line between rows is one.
  (props().onChange as (v: string) => void)('A\n\nB\nC\n  \n');
  assert.deepEqual(rowsNow().map((r) => r.cells.join('|')), ['A', '', 'B', 'C']);
});
