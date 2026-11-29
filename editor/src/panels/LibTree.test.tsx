// The Layouts and Components lists: a doc opened with the mouse leaves the keys to the editor (Space previews it), a
// folder clicked keeps them for F2 and Delete, and Esc in the filter leaves it with what is typed kept, as every other
// filter does. The panel run with stand-in hooks against the real store; handlers called as React would.
// Run: node scripts/test.mjs editor/src/panels/LibTree
import '../test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DocElement, LibraryDoc } from '../../../src/doc/types';
import { useStore } from '../store';
import { elementsIn, mountComponent } from '../test-hooks';
import { LibTree } from './LibTree';

const doc = (id: string, name: string, folder?: string): LibraryDoc => ({ version: 1, id, kind: 'layout', name, folder, size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [] as DocElement[] });
const layouts = Object.fromEntries(
  [doc('ly-row-2', 'Two tiles', 'Tiles'), doc('ly-row-3', 'Three tiles', 'Tiles'), doc('ly-bars', 'Bars'), doc('ly-split', 'Split'), doc('ly-steps', 'Steps'), doc('ly-quote', 'Quote'), doc('ly-odds', 'Odds')].map((d) => [d.id, d]),
);
const reset = () =>
  useStore.setState({
    doc: { lesson: null, script: null, library: { components: {}, layouts, templates: {} } },
    libSel: { layout: null, component: null },
    mode: 'layouts',
    home: false,
    trail: [],
    selection: [],
  } as never);

const mount = () => {
  reset();
  const m = mountComponent(LibTree, { kind: 'layout', onCreate: () => undefined });
  const rows = () => elementsIn(m.out).filter((e) => typeof e.props['data-row'] === 'string');
  const row = (key: string) => rows().find((e) => e.props['data-row'] === key)!;
  const input = () => elementsIn(m.out).find((e) => e.type === 'input')!;
  return { m, row, input };
};

/** A click on a row: whether the list it sits in let go of the focus. */
const click = (onClick: unknown) => {
  let blurred = false;
  (onClick as (e: unknown) => void)({ stopPropagation: () => undefined, currentTarget: { parentElement: { blur: () => void (blurred = true) } } });
  return blurred;
};

test('a doc clicked opens and leaves the keys to the editor, so Space previews it', () => {
  const { m, row } = mount();
  let blurred = false;
  m.act(() => (blurred = click(row('d:ly-bars').props.onClick)));
  assert.equal(useStore.getState().libSel.layout, 'ly-bars');
  assert.equal(blurred, true);
});

test('a folder clicked keeps the keys in the list, for F2 and Delete', () => {
  const { m, row } = mount();
  let blurred = true;
  m.act(() => (blurred = click(row('f:Tiles').props.onClick)));
  assert.equal(blurred, false);
});

test('Esc in the filter leaves it, keeping what is typed; an Esc that ends an IME word only ends the word', () => {
  const { m, input } = mount();
  m.act(() => (input().props.onChange as (e: unknown) => void)({ target: { value: 'tiles' } }));
  const press = (isComposing: boolean) => {
    const did: string[] = [];
    m.act(() =>
      (input().props.onKeyDown as (e: unknown) => void)({
        key: 'Escape',
        nativeEvent: { isComposing },
        currentTarget: { blur: () => did.push('blur') },
        preventDefault: () => did.push('preventDefault'),
      }),
    );
    return did;
  };
  assert.deepEqual(press(true), []);
  assert.deepEqual(press(false), ['blur']);
  assert.equal(input().props.value, 'tiles');
});
