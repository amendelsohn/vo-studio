// Ctrl+Z in a field that commits as it is typed in is the editor's undo, and the browser's own undo reaching one is no
// edit. Each field run with stand-in hooks; its handlers called as React would. Run:
//   node scripts/test.mjs editor/src/field-undo.test.tsx
import './test-browser';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type React from 'react';
import { Num, Text, escLeavesSelect, typing } from './ui';
import { elementsIn, mountComponent, runComponent } from './test-hooks';

let fired: string[] = [];
(globalThis as Record<string, unknown>).dispatchEvent = (e: Event) => fired.push(e.type);
beforeEach(() => (fired = []));

type Props = { onKeyDown: (e: unknown) => void; onChange: (e: unknown) => void };
const field = (out: React.ReactNode) => elementsIn(out).find((e) => e.type === 'input' || e.type === 'textarea')!.props as unknown as Props;

/** A key press in a field; `inDialog` puts it in a `.modal`. Says whether its default was prevented. */
const press = (f: Props, key: string, mods: { shift?: boolean; meta?: boolean; inDialog?: boolean } = {}) => {
  let prevented = false;
  f.onKeyDown({
    key,
    ctrlKey: !mods.meta,
    metaKey: !!mods.meta,
    shiftKey: !!mods.shift,
    altKey: false,
    preventDefault: () => (prevented = true),
    currentTarget: { closest: (sel: string) => (mods.inDialog && sel === '.modal' ? {} : null) },
  });
  return prevented;
};
const typed = (f: Props, value: string, inputType = 'insertText') => f.onChange({ target: { value }, nativeEvent: { inputType } });

test("Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y in a Text field are the editor's undo and redo, not the browser's", () => {
  const f = field(runComponent(Text, { value: 'a', onChange: () => undefined }).out);
  assert.equal(press(f, 'z'), true);
  assert.equal(press(f, 'Z', { shift: true }), true);
  assert.equal(press(f, 'y'), true);
  assert.equal(press(f, 'z', { meta: true }), true);
  assert.deepEqual(fired, ['vo-studio:undo', 'vo-studio:redo', 'vo-studio:redo', 'vo-studio:undo']);
  // Other Ctrl keys stay the browser's.
  assert.equal(press(f, 'a'), false);
  assert.deepEqual(fired, ['vo-studio:undo', 'vo-studio:redo', 'vo-studio:redo', 'vo-studio:undo']);
});

test('a number field undoes the same way', () => {
  const f = field(runComponent(Num, { value: 3, onChange: () => undefined }).out);
  assert.equal(press(f, 'z'), true);
  assert.deepEqual(fired, ['vo-studio:undo']);
});

test("a field in a dialog keeps the browser's undo", () => {
  const f = field(runComponent(Text, { value: 'a', onChange: () => undefined }).out);
  assert.equal(press(f, 'z', { inDialog: true }), false);
  assert.deepEqual(fired, []);
});

test("a lazy field's draft, not yet an edit, keeps the browser's undo; once committed, Ctrl+Z is the editor's", () => {
  const f = field(runComponent(Text, { value: 'slot', onChange: () => undefined, lazy: true }).out);
  assert.equal(press(f, 'z'), true);
  typed(f, 'slotx');
  assert.equal(press(f, 'z'), false);
  assert.deepEqual(fired, ['vo-studio:undo']);
});

test("the browser's own undo reaching a field is no edit", () => {
  const got: unknown[] = [];
  const t = field(runComponent(Text, { value: 'a', onChange: (v: string) => got.push(v) }).out);
  typed(t, 'a', 'historyUndo');
  typed(t, 'ab', 'historyRedo');
  typed(t, 'ab');
  const n = field(runComponent(Num, { value: 3, onChange: (v: number) => got.push(v) }).out);
  typed(n, '2', 'historyUndo');
  typed(n, '4');
  assert.deepEqual(got, ['ab', 4]);
});

test("the browser's undo in a dialog's field (New video's Id, the Sound dialog's numbers) takes: Ctrl+Z there is left to it", () => {
  const got: unknown[] = [];
  const modal = { closest: (sel: string) => (sel === '.modal' ? {} : null) };
  const undoneTo = (f: Props, value: string) => f.onChange({ target: { value, ...modal }, nativeEvent: { inputType: 'historyUndo' } });
  const t = field(runComponent(Text, { value: 'demo3', onChange: (v: string) => got.push(v) }).out);
  assert.equal(press(t, 'z', { inDialog: true }), false);
  undoneTo(t, 'demo');
  const n = field(runComponent(Num, { value: 12, onChange: (v: number) => got.push(v) }).out);
  assert.equal(press(n, 'z', { inDialog: true }), false);
  undoneTo(n, '1');
  assert.deepEqual(got, ['demo', 1]);
  assert.deepEqual(fired, []);
});

for (const [what, draft] of [
  ['a lone minus sign (the field reads empty)', ''],
  ['a number under its minimum', '0'],
] as const)
  test(`a number field holding ${what}, not yet committed: Ctrl+Z takes back the typing, not some earlier step`, () => {
    const got: number[] = [];
    const m = mountComponent(Num, { value: 300, min: 1, onChange: (v: number) => void got.push(v) });
    const f = () => elementsIn(m.out).find((e) => e.type === 'input')!.props as unknown as Props & { value: string; onFocus: () => void };
    m.act(() => f().onFocus());
    m.act(() => typed(f(), draft));
    assert.deepEqual(got, []);
    m.act(() => assert.equal(press(f(), 'z'), true));
    assert.equal(f().value, '300');
    assert.deepEqual([got, fired], [[], []]);
    // Nothing left uncommitted: Ctrl+Z is the editor's again.
    assert.equal(press(f(), 'z'), true);
    assert.deepEqual(fired, ['vo-studio:undo']);
  });

test("a whole number with a range (-9 to 9) typed 3 → 1 → 12, past its max: Ctrl+Z takes back the 2 alone, no edit, and the next is the editor's undo of the 1", () => {
  // The browser's undo took back the whole run, the 1 already committed with it, and the field committed the 3 it put
  // back as one more step: the next Ctrl+Z went to 1.
  const got: number[] = [];
  const m = mountComponent(Num, { value: 3, int: true, min: -9, max: 9, onChange: (v: number) => void got.push(v) });
  const f = () => elementsIn(m.out).find((e) => e.type === 'input')!.props as unknown as Props & { value: string; onFocus: () => void };
  m.act(() => f().onFocus());
  m.act(() => typed(f(), '1'));
  m.rerender({ value: 1 });
  m.act(() => typed(f(), '12'));
  assert.deepEqual(got, [1]);
  m.act(() => assert.equal(press(f(), 'z'), true));
  assert.deepEqual([f().value, got, fired], ['1', [1], []]);
  assert.equal(press(f(), 'z'), true);
  assert.deepEqual(fired, ['vo-studio:undo']);
});

test("a field not in the doc (the Inspector's Stagger) leaves Ctrl+Z to the browser: the editor's would undo an unrelated step", () => {
  const got: unknown[] = [];
  const n = field(runComponent(Num, { value: 6, int: true, min: 0, onChange: (v: number) => got.push(v), docUndo: false }).out);
  assert.equal(press(n, 'z'), false);
  assert.equal(press(n, 'Z', { shift: true }), false);
  typed(n, '8', 'historyUndo');
  const t = field(runComponent(Text, { value: 'a', onChange: (v: string) => got.push(v), docUndo: false }).out);
  assert.equal(press(t, 'y'), false);
  typed(t, 'ab', 'historyRedo');
  assert.deepEqual(got, [8, 'ab']);
  assert.deepEqual(fired, []);
});

test('Esc leaves a number or text field, committing what was typed as Enter does; not one in a dialog, nor an Esc ending an IME word', () => {
  type F = Props & { value: string; onFocus: () => void; onBlur: () => void };
  /** Esc in a field; its stand-in blur runs the field's onBlur, as the browser's does. Says whether it blurred. */
  const esc = (m: ReturnType<typeof mountComponent>, f: () => F, mods: { composing?: boolean; inDialog?: boolean } = {}) => {
    let left = false;
    m.act(() =>
      f().onKeyDown({
        key: 'Escape',
        nativeEvent: { isComposing: !!mods.composing },
        preventDefault: () => undefined,
        currentTarget: { closest: (sel: string) => (mods.inDialog && sel === '.modal' ? {} : null), blur: () => ((left = true), f().onBlur()) },
      }),
    );
    return left;
  };
  const [got, names]: [number[], string[]] = [[], []];
  // A number under its minimum, not yet committed: clamped and committed on Esc.
  const n = mountComponent(Num, { value: 300, min: 1, onChange: (v: number) => void got.push(v) });
  const nf = () => field(n.out) as F;
  n.act(() => nf().onFocus());
  n.act(() => typed(nf(), '0'));
  assert.deepEqual([esc(n, nf, { composing: true }), esc(n, nf, { inDialog: true }), got], [false, false, []]);
  assert.equal(esc(n, nf), true);
  assert.deepEqual(got, [1]);
  // A lazy text field's draft (a slot's name) commits once, on the way out.
  const t = mountComponent(Text, { value: 'slot', lazy: true, onChange: (v: string) => void names.push(v) });
  const tf = () => field(t.out) as F;
  t.act(() => tf().onFocus());
  t.act(() => typed(tf(), 'slotx'));
  assert.equal(esc(t, tf), true);
  assert.deepEqual([got, names], [[1], ['slotx']]);
  assert.deepEqual(fired, []);
});

test("a lazy box of lines (a table's rows) commits on Enter, with its line break in, and on leaving it; never per keystroke", () => {
  type F = Props & { value: string; onFocus: () => void; onBlur: () => void };
  const rows: string[] = [];
  const m = mountComponent(Text, { value: 'a|1' as string, multiline: true, lazy: true, onChange: (v: string) => void rows.push(v) });
  const f = () => field(m.out) as F;
  const key = (k: string, composing = false) => m.act(() => f().onKeyDown({ key: k, nativeEvent: { isComposing: composing }, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, preventDefault() {}, currentTarget: { closest: () => null } }));
  m.act(() => f().onFocus());
  m.act(() => typed(f(), 'n|0a|1'));
  assert.deepEqual(rows, []);
  // Enter where a line starts (a row added above it) commits the two lines apart, not run together.
  key('Enter');
  m.act(() => typed(f(), 'n|0\na|1', 'insertLineBreak'));
  assert.deepEqual(rows, ['n|0\na|1']);
  m.rerender({ value: 'n|0\na|1' });
  assert.equal(f().value, 'n|0\na|1');
  // An Enter that ends an IME word is the word's; the typing after it is no commit.
  key('Enter', true);
  m.act(() => typed(f(), 'n|0\na|1\nb|2'));
  assert.deepEqual(rows, ['n|0\na|1']);
  m.act(() => f().onBlur());
  assert.deepEqual(rows, ['n|0\na|1', 'n|0\na|1\nb|2']);
  assert.deepEqual(fired, []);
});

test('Esc on a dropdown leaves it, so the editor keys (`.` B G) work after; other keys stay in it; not one in a dialog, nor an IME Esc, nor a text field', () => {
  /** A key on an element of this tag; says whether escLeavesSelect took it and whether the element let go of focus. */
  const press = (key: string, o: { tag?: string; composing?: boolean; inDialog?: boolean } = {}) => {
    let left = false;
    const target = { tagName: o.tag ?? 'SELECT', closest: (sel: string) => (o.inDialog && sel === '.modal' ? {} : null), blur: () => void (left = true) };
    const e = { key, isComposing: !!o.composing, target, ctrlKey: false, metaKey: false } as unknown as KeyboardEvent;
    return [escLeavesSelect(e), left];
  };
  assert.deepEqual(press('Escape'), [true, true]);
  // The rest are the select's: its arrows and letters pick, so typing() keeps them from the shortcuts.
  assert.deepEqual(press('.'), [false, false]);
  assert.equal(typing({ key: '.', target: { tagName: 'SELECT' }, ctrlKey: false, metaKey: false } as unknown as KeyboardEvent), true);
  assert.deepEqual(press('Escape', { inDialog: true }), [false, false]);
  assert.deepEqual(press('Escape', { composing: true }), [false, false]);
  // A text field's Esc is its own onKeyDown's (escLeaves, above).
  assert.deepEqual(press('Escape', { tag: 'INPUT' }), [false, false]);
});

test('a number field reading mixed (several sized at once) steps each from its own value: arrows, Shift x10, the spinner and the wheel; typing sets them all', () => {
  type F = Props & { onMouseDown: (e: unknown) => void; onWheel: (e: unknown) => void };
  const [steps, got]: [number[], number[]] = [[], []];
  const f = field(runComponent(Num, { value: undefined, min: 1, placeholder: 'mixed', onChange: (v: number) => void got.push(v), onStep: (by: number) => void steps.push(by) }).out) as F;
  const key = (n: Props, k: string, shift = false) => {
    let prevented = false;
    n.onKeyDown({ key: k, shiftKey: shift, ctrlKey: false, metaKey: false, altKey: false, preventDefault: () => (prevented = true), currentTarget: { closest: () => null } });
    return prevented;
  };
  // The browser would step the empty field to its minimum (or Shift to 10) and set every one to that.
  assert.deepEqual([key(f, 'ArrowUp'), key(f, 'ArrowDown'), key(f, 'ArrowUp', true), key(f, 'ArrowDown', true)], [true, true, true, true]);
  // The spinner's step reaches the field as its minimum either way, with nothing saying it was typed: which way is
  // where the press was, the top half up, the bottom half down; the wheel's, which way it turned.
  f.onMouseDown({ nativeEvent: { offsetY: 20 }, currentTarget: { clientHeight: 24 } });
  f.onChange({ target: { value: '1' }, nativeEvent: {} });
  f.onMouseDown({ nativeEvent: { offsetY: 3 }, currentTarget: { clientHeight: 24 } });
  f.onChange({ target: { value: '1' }, nativeEvent: {} });
  f.onWheel({ deltaY: 100 });
  f.onChange({ target: { value: '1' }, nativeEvent: {} });
  assert.deepEqual(steps, [1, -1, 10, -10, -1, 1, -1]);
  typed(f, '3');
  assert.deepEqual(got, [3]);
  // One element's field (a value, or no onStep) steps as it always has.
  const one: number[] = [];
  key(field(runComponent(Num, { value: 200, min: 1, onChange: (v: number) => void one.push(v), onStep: (by: number) => void steps.push(by) }).out), 'ArrowUp', true);
  key(field(runComponent(Num, { value: undefined, min: 1, onChange: (v: number) => void one.push(v) }).out), 'ArrowUp', true);
  assert.deepEqual([one, steps.length], [[210, 10], 7]);
});
