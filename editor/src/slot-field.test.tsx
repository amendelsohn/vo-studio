// A lazy Text field (an instance's Slot, a library doc's slot name) whose commit asks first: the dialog takes focus and
// may give it back before the answer lands. The field kept mounted with its state; its handlers called as React would.
// Run: node scripts/test.mjs editor/src/slot-field
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type React from 'react';
import { Text } from './ui';
import { elementsIn, mountComponent } from './test-hooks';

type Props = { value: string; onFocus: () => void; onBlur: () => void; onKeyDown: (e: unknown) => void; onChange: (e: unknown) => void };
const input = (out: React.ReactNode) => elementsIn(out).find((e) => e.type === 'input')!.props as unknown as Props;
const key = (k: string) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, preventDefault() {}, currentTarget: { closest: () => null } });

for (const back of [false, true])
  test(`a slot's name cleared, Enter, "Delete slot?" confirmed${back ? ', the dialog giving the field focus back first' : ''}: the field shows the slot gone`, async () => {
    let answer: (ok: boolean) => void = () => {};
    const m = mountComponent(Text, { value: 'c1' as string | undefined, lazy: true, onChange: () => new Promise<boolean>((r) => (answer = r)) });
    m.act(() => input(m.out).onFocus());
    m.act(() => input(m.out).onChange({ target: { value: '' }, nativeEvent: { inputType: 'deleteContentBackward' } }));
    // Enter commits: the rename to nothing asks before it deletes the slot.
    m.act(() => input(m.out).onKeyDown(key('Enter')));
    // The dialog takes focus, and on "Delete slot" gives it back before the deletion lands.
    m.act(() => input(m.out).onBlur());
    if (back) m.act(() => input(m.out).onFocus());
    m.rerender({ value: undefined });
    answer(true);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(input(m.out).value, '');
  });

test('a lazy field typed in keeps what was typed when its value changes underneath', () => {
  const m = mountComponent(Text, { value: 'c1' as string | undefined, lazy: true, onChange: () => undefined });
  m.act(() => input(m.out).onFocus());
  m.act(() => input(m.out).onChange({ target: { value: 'c1x' }, nativeEvent: { inputType: 'insertText' } }));
  m.rerender({ value: 'c2' });
  assert.equal(input(m.out).value, 'c1x');
});

test('a rename that answers later and is refused shows the old name again', async () => {
  let answer: (ok: boolean) => void = () => {};
  const m = mountComponent(Text, { value: 'c1' as string | undefined, lazy: true, onChange: () => new Promise<boolean>((r) => (answer = r)) });
  m.act(() => input(m.out).onFocus());
  m.act(() => input(m.out).onChange({ target: { value: 'taken' }, nativeEvent: { inputType: 'insertText' } }));
  m.act(() => input(m.out).onKeyDown(key('Enter')));
  assert.equal(input(m.out).value, 'taken');
  m.act(() => answer(false));
  await new Promise((r) => setTimeout(r, 0));
  m.act(() => undefined);
  assert.equal(input(m.out).value, 'c1');
});
