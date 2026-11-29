// A number field for an amount whose sign is drawn for it (`unsigned`: an element that prints the minus sign itself):
// -5 typed with its sign, as it shows, is the same amount, 5, not 0 or nothing; a step still stops at the minimum. The
// field run with stand-in hooks, its handlers called as React would. Run: node scripts/test.mjs editor/src/num-unsigned
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type React from 'react';
import { elementsIn, runComponent } from './test-hooks';
import { Num } from './ui';

type Input = { min?: number; onChange: (e: unknown) => void; onKeyDown: (e: unknown) => void };
/** A field holding `value`, drawn again after each change as the panel around it would: what it holds now, and its <input>. */
const field = (value: number, props: Partial<React.ComponentProps<typeof Num>> = { min: 0, unsigned: true }) => {
  const at = { value };
  const input = () => elementsIn(runComponent(Num, { value: at.value, onChange: (v: number) => void (at.value = v), ...props }).out).find((e) => e.type === 'input')!.props as unknown as Input;
  return {
    amount: () => at.value,
    min: () => input().min,
    typed: (text: string) => input().onChange({ target: { value: text }, nativeEvent: { inputType: 'insertText' } }),
    // A step by the spinner or the wheel: the browser sets the value, and nothing says it was typed.
    stepped: (text: string) => input().onChange({ target: { value: text }, nativeEvent: {} }),
    shiftDown: () => input().onKeyDown({ key: 'ArrowDown', shiftKey: true, ctrlKey: false, metaKey: false, altKey: false, preventDefault() {}, currentTarget: { closest: () => null } }),
  };
};

test('-5 typed with its minus sign, as the element shows it, is 5', () => {
  const f = field(3);
  f.typed('-');
  assert.equal(f.amount(), 3, 'a lone minus sign is nothing yet');
  f.typed('-5');
  assert.equal(f.amount(), 5);
  f.typed('7');
  assert.equal(f.amount(), 7);
});

test('a step stops at the minimum: the spinner or ArrowDown at 0 does not come back up as 1, nor Shift+Down from 3 as 7', () => {
  const zero = field(0);
  // The browser stops the spinner and the arrows at the field's minimum.
  assert.equal(zero.min(), 0);
  // Were a step to bring -1, it is not typed: out of range, nothing is committed.
  zero.stepped('-1');
  assert.equal(zero.amount(), 0);
  const three = field(3);
  three.shiftDown();
  assert.equal(three.amount(), 0);
});

test('a field that is not unsigned reads the sign as typed: -5 is -5, and under its minimum it is nothing', () => {
  const free = field(3, {});
  free.typed('-5');
  assert.equal(free.amount(), -5);
  const floor = field(3, { min: 0 });
  floor.typed('-5');
  assert.equal(floor.amount(), 3);
});
