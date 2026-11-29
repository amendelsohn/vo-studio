// Element timing: moves, arcs, counts, pulses, instances, and what a plugin's element adds to them.
// Run: node scripts/test.mjs src/doc/render/state
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type React from 'react';
import { installProject } from '../../plugin/registry';
import type { AnyElement, CounterEl, InstanceEl, PillEl, ShapeEl, Step } from '../types';
import { animStart, applyProps, drawnDefault, elementState, instanceCue, isCount, mergeProps, turnAt, type TimeCtx } from './state';
import { mapRevealCues, plainText, revealCues, richText, tone, toneNames } from './tones';
import { libCueFrame } from '../lib-timing';
import { NEVER } from '../types';

// A plugin as a project would list one: an element that eases a prop its own way, a symbol and a tone.
installProject({
  plugins: [
    {
      name: 'test',
      symbols: { star: { w: 1, h: 1, render: () => null } },
      tones: { sky: '#3c6fd6' },
      elements: [
        {
          type: 'test.dial',
          label: 'Dial',
          Body: () => null,
          create: () => ({ w: 100, h: 100, face: 'a' }),
          counts: ['turns'],
          drawn: { size: (el) => ((el as { big?: boolean }).big ? 40 : 10) },
          mergeProps: ['parts'],
          // Its face turns over to another, as something two-sided does.
          tween: ({ key, from, to, snap, frame, fps, at, dur }) => {
            if (key !== 'face' || from === to || snap) return undefined;
            const turn = turnAt(frame, fps, at, dur);
            return { value: turn.turned ? to : from, flipY: turn.flipY, also: { turning: turn.flipY > 0 } };
          },
          applyProps: (el, props) => ({ ...el, ...props, applied: Object.keys(props).length }),
        },
      ],
    },
  ],
});

const at = (frame: number, cues: Record<string, number> = {}): TimeCtx => ({ frame, fps: 30, cue: (c) => (c === null ? 0 : (cues[c] ?? 10_000_000)) });
const base = { rotation: 0, scale: 1, opacity: 1, w: 100, h: 100 };

const pill = (extra: Partial<PillEl> = {}): PillEl => ({ id: 'p', type: 'pill', x: 0, y: 0, ...base, text: 'X', ...extra });
const dial = (extra: Record<string, unknown> = {}): AnyElement => ({ id: 'd', type: 'test.dial', x: 0, y: 0, ...base, face: 'a', ...extra }) as AnyElement;

describe('arc', () => {
  const el = pill({ steps: [{ id: 's', cue: 'go', set: { x: 400 }, ease: 'linear', dur: 20, arc: 1 }] });
  test('a straight move without one', () => {
    const flat = pill({ steps: [{ id: 's', cue: 'go', set: { x: 400 }, ease: 'linear', dur: 20 }] });
    assert.equal(elementState(flat, at(10, { go: 0 })).tf.y, 0);
  });
  test('bows up by half the distance at the middle', () => {
    const s = elementState(el, at(10, { go: 0 }));
    assert.equal(s.tf.x, 200);
    assert.equal(Math.round(s.tf.y), -200);
  });
  test('lands where the move says, no bow left', () => {
    const s = elementState(el, at(20, { go: 0 }));
    assert.equal(s.tf.x, 400);
    assert.equal(Math.round(s.tf.y), 0);
  });
  test('a negative arc bows down', () => {
    const down = pill({ steps: [{ id: 's', cue: 'go', set: { x: 400 }, ease: 'linear', dur: 20, arc: -0.5 }] });
    assert.equal(Math.round(elementState(down, at(10, { go: 0 })).tf.y), 100);
  });
  test('a move to the left still bows up', () => {
    const back = pill({ x: 400, steps: [{ id: 's', cue: 'go', set: { x: 0 }, ease: 'linear', dur: 20, arc: 1 }] });
    assert.ok(elementState(back, at(10, { go: 0 })).tf.y < 0);
  });
});

describe('a number the base leaves unset', () => {
  const linear = { id: 's', cue: 'go', ease: 'linear' as const, dur: 20, set: {} };
  test('eases from what the renderer draws for it, not from 0', () => {
    const el = pill({ steps: [{ ...linear, props: { size: 60 } }] });
    assert.equal(elementState(el, at(0, { go: 0 })).props.size, 40);
    assert.equal(elementState(el, at(10, { go: 0 })).props.size, 50);
  });
  test('a plate fill fades from its own alpha', () => {
    const plate: ShapeEl = { id: 'r', type: 'shape', x: 0, y: 0, ...base, shape: 'rect', fill: 'plate', steps: [{ ...linear, props: { fillAlpha: 0.4 } }] };
    assert.equal(elementState(plate, at(0, { go: 0 })).props.fillAlpha, 0.8);
  });
  test('one with no known default switches at the cue', () => {
    const el = pill({ steps: [{ ...linear, props: { mystery: 5 } }] });
    assert.equal(elementState(el, at(0, { go: 0 })).props.mystery, 5);
  });
  test("a plugin's element says what it draws unset, from the element as its moves have left it", () => {
    assert.equal(drawnDefault(dial(), 'size'), 10);
    assert.equal(drawnDefault(dial({ big: true }), 'size'), 40);
    const el = dial({ steps: [{ ...linear, props: { size: 30 } }] });
    assert.equal(elementState(el, at(10, { go: 0 })).props.size, 20);
    // A move that made it big before this one: the size eases from the big one's.
    const grown = dial({ steps: [{ id: 'b', cue: 'big', set: {}, props: { big: true } }, { ...linear, props: { size: 60 } }] });
    assert.equal(elementState(grown, at(10, { big: 0, go: 0 })).props.size, 50);
  });
});

describe('counts', () => {
  const counter = (step: Partial<Step> = {}): CounterEl => ({ id: 'n', type: 'counter', x: 0, y: 0, ...base, value: 4, label: 'N', steps: [{ id: 's', cue: 'go', set: {}, props: { value: 7 }, ...step }] });
  test("a counter's value ticks a whole unit at a time", () => {
    const ticks = [0, 2, 3, 5, 6, 9, 30].map((f) => elementState(counter(), at(f, { go: 0 })).props.value);
    assert.deepEqual(ticks, [4, 4, 5, 5, 6, 7, 7]);
  });
  test('and down, to a smaller number', () => {
    const down = counter({ props: { value: 2 } });
    assert.deepEqual([0, 3, 6, 30].map((f) => elementState(down, at(f, { go: 0 })).props.value), [4, 3, 2, 2]);
  });
  test('a snap, or a move with no time, sets it at once', () => {
    for (const how of [{ ease: 'snap' as const }, { dur: 0 }]) {
      assert.deepEqual([0, 1].map((f) => elementState(counter(how), at(f, { go: 1 })).props.value), [undefined, 7]);
    }
  });
  test("a plugin's element names its own counts; `value` is a count on the core's elements alone", () => {
    assert.equal(isCount('test.dial', 'turns'), true);
    assert.equal(isCount('test.dial', 'value'), false);
    assert.equal(isCount('counter', 'value'), true);
    assert.equal(isCount('test.dial', 'size'), false);
    assert.equal(isCount('pill', 'turns'), false);
    const el = dial({ turns: 1, steps: [{ id: 's', cue: 'go', set: {}, props: { turns: 3 } }] });
    assert.deepEqual([0, 3, 6, 30].map((f) => elementState(el, at(f, { go: 0 })).props.turns), [1, 2, 3, 3]);
  });
});

describe("a prop a plugin's element eases its own way", () => {
  const el = dial({ steps: [{ id: 's', cue: 'turn', set: {}, props: { face: 'b' }, dur: 20 }] });
  test('shows the old value for the first half, edge-on at the middle, and sets what it asks alongside', () => {
    const early = elementState(el, at(4, { turn: 0 }));
    assert.equal(early.props.face, 'a');
    assert.equal(early.props.turning, true);
    assert.ok(early.look.rotateY > 0 && early.look.rotateY < 90);
    assert.equal(Math.round(elementState(el, at(10, { turn: 0 })).look.rotateY), 90);
  });
  test('shows the new value flat once done', () => {
    const done = elementState(el, at(25, { turn: 0 }));
    assert.equal(done.props.face, 'b');
    assert.equal(done.props.turning, false);
    assert.equal(done.look.rotateY, 0);
  });
  test('where it gives the prop back (a snap), the core switches it at the cue', () => {
    const snap = dial({ steps: [{ id: 's', cue: 'turn', set: {}, props: { face: 'b' }, ease: 'snap' }] });
    const s = elementState(snap, at(1, { turn: 0 }));
    assert.equal(s.props.face, 'b');
    assert.equal(s.look.rotateY, 0);
    assert.equal('turning' in s.props, false);
  });
  test('before the cue nothing turns', () => {
    const before = elementState(el, at(0, { turn: 5 }));
    assert.equal(before.props.face, undefined);
    assert.equal(before.look.rotateY, 0);
  });
  test('two turns overlapping: the one further over shows, on top of an entrance that flips', () => {
    const two = dial({
      steps: [
        { id: 'a', cue: 'one', set: {}, props: { face: 'b' }, dur: 20 },
        { id: 'b', cue: 'two', set: {}, props: { face: 'c' }, dur: 20 },
      ],
    });
    const alone = (step: number, face: string) => elementState(dial({ face, steps: [two.steps![step]] }), at(14, { one: 0, two: 8 })).look.rotateY;
    assert.equal(elementState(two, at(14, { one: 0, two: 8 })).look.rotateY, Math.max(alone(0, 'a'), alone(1, 'b')));
  });
});

describe("a later move's props over an earlier one's", () => {
  test('a prop its definition lists merges by key; any other is replaced', () => {
    assert.deepEqual(mergeProps({ parts: { a: 1 }, glow: 1 }, { parts: { b: 2 }, glow: 2 }, 'test.dial'), { parts: { a: 1, b: 2 }, glow: 2 });
    assert.deepEqual(mergeProps({ parts: { a: 1 } }, { parts: { b: 2 } }, 'pill'), { parts: { b: 2 } });
    assert.deepEqual(mergeProps({ parts: { a: 1 } }, { parts: { b: 2 } }), { parts: { b: 2 } });
    // A list, or something that isn't a record on either side, replaces.
    assert.deepEqual(mergeProps({ parts: [1] }, { parts: { b: 2 } }, 'test.dial'), { parts: { b: 2 } });
  });
  test('merge as the moves play, in time order', () => {
    const el = dial({
      steps: [
        { id: 'b', cue: 'two', set: {}, props: { parts: { b: 2 } } },
        { id: 'a', cue: 'one', set: {}, props: { parts: { a: 1, b: 1 } } },
      ],
    });
    assert.deepEqual(elementState(el, at(50, { one: 0, two: 10 })).props.parts, { a: 1, b: 2 });
    assert.deepEqual(elementState(el, at(5, { one: 0, two: 10 })).props.parts, { a: 1, b: 1 });
  });
  test("are laid over the element, unless its definition folds them in its own way", () => {
    assert.deepEqual(applyProps(pill(), { text: 'Y' }).text, 'Y');
    assert.deepEqual(applyProps(dial(), { face: 'b' }), { ...dial(), face: 'b', applied: 1 });
  });
});

describe('pulses', () => {
  test('a pop swells and settles without moving the element', () => {
    const el = pill({ x: 50, pulses: [{ cue: 'look', kind: 'pop', dur: 20 }] });
    const mid = elementState(el, at(10, { look: 0 }));
    assert.ok(mid.look.scale > 1.1);
    assert.equal(mid.tf.x, 50);
    assert.equal(elementState(el, at(20, { look: 0 })).look.scale, 1);
  });
  test('a nod bobs up and comes back', () => {
    const el = pill({ pulses: [{ cue: 'look', kind: 'nod', dur: 20 }] });
    assert.ok(elementState(el, at(10, { look: 0 })).look.dy < -20);
    assert.equal(elementState(el, at(30, { look: 0 })).look.dy, 0);
  });
  test('a pulse on a cue still on the shelf never fires', () => {
    const el = pill({ pulses: [{ cue: 'shelf', kind: 'shake' }] });
    assert.equal(elementState(el, at(100)).look.dx, 0);
  });
  test('a pulse with no length leaves the element as it was', () => {
    const el = pill({ pulses: [{ cue: 'look', kind: 'pop', dur: 0 }] });
    assert.deepEqual(elementState(el, at(30, { look: 30 })).look, { dx: 0, dy: 0, scale: 1, opacity: 1, rotateY: 0 });
  });
});

describe('an instance', () => {
  const inst: InstanceEl = { id: 'i', type: 'instance', x: 0, y: 0, ...base, ref: 'cp', args: {}, enter: { cue: 'show', preset: 'fade' } };
  const inside = (frame: number): TimeCtx => {
    const host = at(frame, { show: 300 });
    return { ...host, cue: instanceCue(inst, ['a'], animStart(inst.enter, host), host.cue) };
  };
  test('an element in it with no entrance starts when it enters', () => {
    assert.equal(animStart(undefined, inside(0)), 300);
  });
  test('at the top level, that is the start of the scene', () => {
    assert.equal(animStart(undefined, at(0, { show: 300 })), 0);
  });
  test("a name its doc doesn't have is the scene's cue (a reveal mark in a slot's words); the doc's own wins, and one neither has lands with the entrance", () => {
    const host = at(0, { show: 300, late: 450, a: 900 });
    const cue = instanceCue(inst, ['a'], 300, host.cue);
    assert.deepEqual(['late', 'a', 'nowhere'].map(cue), [450, 312, 300]);
  });
  test("its doc's cues: mapped on the host's, unmapped a beat apart after the entrance, mapped to the entrance with it", () => {
    const host = at(0, { show: 300, later: 500 });
    const cue = instanceCue({ ...inst, cueMap: { b: 'later', c: null } }, ['a', 'b', 'c'], 300, host.cue);
    assert.deepEqual([null, 'a', 'b', 'c'].map(cue), [300, 312, 500, 300]);
  });
  test("a clock started earlier (a copy keeping its original's) moves its start and every beat but the mapped ones there", () => {
    const host = at(0, { first: 90, show: 300, later: 500, late: 450 });
    const cue = instanceCue({ ...inst, cueMap: { b: 'later', c: null }, clockFrom: { cue: 'first', delay: 10 } }, ['a', 'b', 'c'], 300, host.cue);
    assert.deepEqual([null, 'a', 'b', 'c'].map(cue), [100, 112, 500, 100]);
    // A name the doc doesn't have stays on the scene's cue; one neither has lands at the clock's start.
    assert.deepEqual(['late', 'nowhere'].map(cue), [450, 100]);
  });
  test('the clock stays on its cue when the VO is timed again: it moves with the cue, not a fixed distance before the entrance', () => {
    const anchored = { ...inst, clockFrom: { cue: 'first' } };
    const before = instanceCue(anchored, ['a'], 300, at(0, { first: 90, show: 300 }).cue);
    const after = instanceCue(anchored, ['a'], 400, at(0, { first: 150, show: 400 }).cue);
    assert.deepEqual([before(null), before('a'), after(null), after('a')], [90, 102, 150, 162]);
  });
  test("an anchor after the entrance, or on a cue the scene doesn't have, starts the clock at the entrance", () => {
    const host = at(0, { show: 300, later: 500 });
    assert.equal(instanceCue({ ...inst, clockFrom: { cue: 'later' } }, ['a'], 300, host.cue)(null), 300);
    assert.equal(instanceCue({ ...inst, clockFrom: { cue: 'gone' } }, ['a'], 300, host.cue)(null), 300);
    assert.equal(instanceCue({ ...inst, clockFrom: { cue: null } }, ['a'], 300, host.cue)('a'), 12);
  });
  test("nested, a name neither the inner doc, the outer doc nor the scene has counts from the inner instance's entrance, as an anchor or a cue", () => {
    // The layout comes on at 100 (its cues a at 112, b at 124); the component inside it at the layout's b.
    const outer = instanceCue({ ...inst, enter: { cue: 'show', preset: 'fade' } }, ['a', 'b'], 100, at(0, { show: 100, late: 450 }).cue);
    const inner = (extra: Partial<InstanceEl>) => instanceCue({ ...inst, enter: { cue: 'b', preset: 'fade' }, ...extra }, ['x'], outer('b'), outer);
    assert.deepEqual([null, 'x', 'gone'].map(inner({ clockFrom: { cue: 'gone' } })), [124, 136, 124]);
    // The scene's own cue still reaches through both, and the layout's own cues and the outer clock's fallback hold.
    assert.deepEqual(['late', 'a', 'gone'].map(inner({})), [450, 112, 124]);
    assert.deepEqual(['late', 'gone'].map(outer), [450, 100]);
    // An anchor on the layout's a, before the component comes on, still starts its clock there.
    assert.deepEqual([null, 'x'].map(inner({ clockFrom: { cue: 'a' } })), [112, 124]);
  });
  test("in a specimen (a library doc played on its own), a name it doesn't have counts from the nested instance's entrance, not frame 0", () => {
    const lib = libCueFrame({ cues: ['a', 'b'] });
    const start = lib('b');
    const inner = (extra: Partial<InstanceEl>) => instanceCue({ ...inst, enter: { cue: 'b', preset: 'fade' }, ...extra }, ['x'], start, lib);
    assert.deepEqual([inner({})('nowhere'), inner({ clockFrom: { cue: 'gone' } })(null), inner({ clockFrom: { cue: 'a' } })(null)], [start, start, lib('a')]);
    // The specimen's own elements keep its fallback: a cue it doesn't have lands at 0.
    assert.equal(lib('nowhere'), 0);
  });
  test("a reveal mark on a name neither its doc nor the scene places holds its words back, as a text's in the scene; an element on it still comes on with the instance", () => {
    const host = at(0, { show: 300, late: 450 });
    const cue = instanceCue({ ...inst, cueMap: { b: 'shelf' } }, ['a', 'b'], 300, host.cue);
    assert.deepEqual([null, 'late', 'a', 'nowhere', 'b'].map(cue.mark!), [300, 450, 312, NEVER, NEVER]);
    assert.deepEqual(['nowhere', 'b'].map(cue), [300, NEVER]);
    // Nested, the same: what the layout keeps, or the scene places, lands; a name none of them has holds back.
    const outer = instanceCue({ ...inst, cueMap: { m: 'shelf' } }, ['a', 'm'], 100, at(0, { show: 100, late: 450 }).cue);
    const inner = instanceCue({ ...inst, enter: undefined, cueMap: { y: 'm' } }, ['x', 'y'], outer(null), outer);
    assert.deepEqual(['x', 'a', 'late', 'gone', 'm', 'y'].map(inner.mark!), [112, 112, 450, NEVER, NEVER, NEVER]);
    // Its elements and its anchor keep the entrance.
    assert.deepEqual([inner('gone'), instanceCue({ ...inst, enter: undefined, clockFrom: { cue: 'gone' } }, ['x'], outer(null), outer)(null)], [100, 100]);
  });
  test('in a specimen, which lands every name, the words of such a mark come in with the nested instance, as before', () => {
    const lib = libCueFrame({ cues: ['a', 'b'] });
    const inner = instanceCue({ ...inst, enter: { cue: 'b', preset: 'fade' } }, ['x'], lib('b'), lib);
    assert.deepEqual(['nowhere', 'a', 'x'].map(inner.mark!), [lib('b'), lib('a'), lib('b') + 12]);
  });
  test("a doc cue mapped to a name nothing above has, as the anchor of an instance inside it, counts from that instance's entrance", () => {
    const lib = libCueFrame({ cues: ['a', 'b'] });
    const outer = instanceCue({ ...inst, enter: { cue: 'b', preset: 'fade' }, cueMap: { m: 'stale' } }, ['m'], lib('b'), lib);
    const inner = instanceCue({ ...inst, enter: undefined, clockFrom: { cue: 'm' } }, ['x'], outer(null), outer);
    assert.deepEqual([inner(null), inner('x')], [lib('b'), lib('b') + 12]);
  });
});

describe('text markup', () => {
  test('reads without its marks', () => {
    assert.equal(plainText('Paid *3*, got {good:4}'), 'Paid 3, got 4');
  });
  test('leaves text with no marks alone', () => {
    assert.equal(plainText('a {b} c'), 'a {b} c');
  });
  test('an icon reads as its name: a line icon, or a symbol a plugin registered', () => {
    assert.equal(plainText('+1 {up}, {check} kept'), '+1 up, check kept');
    assert.equal(plainText('4 {star} × 3 per {star} + 1 = 13'), '4 star × 3 per star + 1 = 13');
  });
  test("a plugin's tone colours its words; its name alone, with no colon, is not an icon", () => {
    assert.equal(plainText('-2 {sky} wasted, {sky:3}'), '-2 {sky} wasted, 3');
    assert.equal(tone('sky'), '#3c6fd6');
    assert.ok(toneNames().includes('sky'));
  });
  test('only a known name is an icon', () => {
    assert.equal(plainText('{sword} {good} {Check} { check } {attack}'), '{sword} {good} {Check} { check } {attack}');
  });
  test('an icon inside a tone or the accent', () => {
    assert.equal(plainText('{bad:-2 {cross} wasted} and *4 {star}*'), '-2 cross wasted and 4 star');
  });
  test('a tone without its close still ends at the first brace', () => {
    assert.equal(plainText('{good:a {check} b'), 'a {check b');
  });
  test('an icon can be spelled another way, as measuring does', () => {
    assert.equal(plainText('{good:+1 {up}} {star}', (n) => `[${n}]`), '+1 [up] [star]');
  });
  test('a reveal mark reads as nothing, and names its cue', () => {
    assert.equal(plainText('4 {star} {@times}× 3 {@sum}= {good:12}'), '4 star × 3 = 12');
    assert.deepEqual(revealCues('a {@b} c {@d-2} e'), ['b', 'd-2']);
    assert.equal(mapRevealCues('a {@b} c {@d} e', (c) => (c === 'b' ? 'x' : null)), 'a {@x} c  e');
  });
  test('the words after a reveal mark take the opacity of its cue, in their place', () => {
    const out = richText('4 {@b}× 3 {@c}= 12', undefined, (c) => (c === 'b' ? 1 : 0)) as React.ReactElement<{ style?: { opacity: number }; children: unknown }>[];
    assert.equal(out.length, 3);
    assert.equal(out[1].props.style!.opacity, 1);
    assert.equal(out[2].props.style!.opacity, 0);
    assert.equal(out[2].props.children, '= 12');
    const all = richText('4 {@b}× 3') as React.ReactElement<{ style?: { opacity: number } }>[];
    assert.equal(all[1].props.style!.opacity, 1);
  });
  test('draws an icon as its own element in the line', () => {
    const out = richText('+1 {check} {star}') as React.ReactElement<{ name: string }>[];
    assert.equal(out[0], '+1 ');
    assert.equal(out[1].props.name, 'check');
    assert.equal(out[3].props.name, 'star');
    assert.equal(richText('plain words'), 'plain words');
  });
});
