// A VO paragraph's own handlers, run on a stand-in DOM and selection: typing, Backspace or Delete and Enter over a
// selection, the selection's end moved off the NEW VO tag's chip, and Esc leaving it.
// Run: node scripts/test.mjs editor/src/vo-editable-keys
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type React from 'react';
import { elementsIn, mountComponent } from './test-hooks';
import { VoEditable } from './vo/VoEditable';

const TAG = '[NEW VO: not approved] ';
const WORDS = 'TK the first line.';

/** Just enough of a DOM node for the paragraph's handlers. */
type N = { nodeType: number; nodeName: string; nodeValue?: string; dataset: Record<string, string>; childNodes: N[]; parentNode: N | null; innerHTML?: string; contains: (n: N | null) => boolean };
const g = globalThis as Record<string, unknown>;
g.Node ??= { TEXT_NODE: 3 };
const node = (name: string, kids: N[] = [], dataset: Record<string, string> = {}): N => {
  const n: N = { nodeType: 1, nodeName: name, dataset, childNodes: kids, parentNode: null, contains: (x) => x === n || kids.some((k) => k.contains(x)) };
  kids.forEach((k) => (k.parentNode = n));
  return n;
};
const textNode = (s: string): N => {
  const n: N = { nodeType: 3, nodeName: '#text', nodeValue: s, dataset: {}, childNodes: [], parentNode: null, contains: (x) => x === n };
  return n;
};

/** The selection the handlers read, and every move they make to it. */
const sel = {
  anchorNode: null as N | null,
  anchorOffset: 0,
  focusNode: null as N | null,
  focusOffset: 0,
  rangeCount: 1,
  moved: [] as [N, number, N, number][],
  get isCollapsed() {
    return this.anchorNode === this.focusNode && this.anchorOffset === this.focusOffset;
  },
  setBaseAndExtent(an: N, ao: number, fn: N, fo: number) {
    this.moved.push([an, ao, fn, fo]);
    Object.assign(this, { anchorNode: an, anchorOffset: ao, focusNode: fn, focusOffset: fo });
  },
  removeAllRanges() {},
  addRange() {},
};
const range = { setStart() {}, setStartBefore() {}, setStartAfter() {}, selectNodeContents() {}, collapse() {} };
const listeners: Record<string, () => void> = {};
const doc = g.document as Record<string, unknown>;
doc.addEventListener = (type: string, f: () => void) => (listeners[type] = f);
doc.removeEventListener = () => undefined;
doc.createRange = () => range;
g.getSelection = () => sel;

const Vo = (VoEditable as unknown as { render: (p: object, ref: unknown) => React.ReactNode }).render;

/**
 * A tagged paragraph mounted on its stand-in DOM (the tag's chip, then its words), with the selection from
 * `anchor` to `focus`. What it gives its parent is kept.
 */
const mount = (anchor: (d: { root: N; chip: N; words: N }) => [N, number], focus: (d: { root: N; chip: N; words: N }) => [N, number], props: Record<string, unknown> = {}) => {
  const chip = node('SPAN', [textNode('NEW VO')], { raw: TAG });
  const words = textNode(WORDS);
  const root = node('DIV', [chip, words]);
  const got = { changed: [] as string[], split: [] as [number, number][], cutAll: 0 };
  const m = mountComponent((p: object) => Vo(p, null), {
    text: TAG + WORDS,
    frames: {},
    active: null,
    onChange: (t: string) => got.changed.push(t),
    onDropCue: () => undefined,
    onCueClick: () => undefined,
    onInsertCue: () => undefined,
    onSplit: (a: number, z: number) => got.split.push([a, z]),
    ...props,
  });
  const div = elementsIn(m.out).find((e) => e.props.className === 'vo')!;
  (div.props.ref as { current: unknown }).current = root;
  doc.activeElement = root;
  const d = { root, chip, words };
  [sel.anchorNode, sel.anchorOffset] = anchor(d);
  [sel.focusNode, sel.focusOffset] = focus(d);
  sel.moved = [];
  let prevented = 0;
  const ev = (more: Record<string, unknown>) => ({ nativeEvent: {}, keyCode: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, preventDefault: () => prevented++, ...more });
  return {
    ...d,
    got,
    prevented: () => prevented,
    key: (key: string, more: Record<string, unknown> = {}) => (div.props.onKeyDown as (e: unknown) => void)(ev({ key, ...more })),
    type: (data: string) => (div.props.onBeforeInput as (e: unknown) => void)(ev({ data })),
  };
};
/** The selection Ctrl+A or a triple-click makes: the whole paragraph, from before the tag's chip. */
const all = { anchor: (d: { root: N }) => [d.root, 0] as [N, number], focus: (d: { root: N }) => [d.root, 2] as [N, number] };

test('Shift+Home in a NEW VO line leaves the selection’s end on the tag’s chip: it goes to the chip’s edge', () => {
  const p = mount((d) => [d.words, WORDS.length], (d) => [d.chip, 1]);
  listeners.selectionchange();
  assert.deepEqual(sel.moved, [[p.words, WORDS.length, p.root, 1]]);
  // Inside the chip's text, and at its start.
  const q = mount((d) => [d.words, 3], (d) => [d.chip.childNodes[0], 2]);
  listeners.selectionchange();
  assert.deepEqual(sel.moved, [[q.words, 3, q.root, 1]]);
  const r = mount((d) => [d.chip, 0], (d) => [d.words, 3]);
  listeners.selectionchange();
  assert.deepEqual(sel.moved, [[r.root, 0, r.words, 3]]);
  // In the words only: left as it is.
  mount((d) => [d.words, 0], (d) => [d.words, 3]);
  listeners.selectionchange();
  assert.deepEqual(sel.moved, []);
});

test('typed over a selection, the paragraph’s own edit: the words go, the tag stays in front of what is typed', () => {
  const p = mount((d) => [d.words, WORDS.length], (d) => [d.chip, 1]);
  p.type('Every');
  assert.equal(p.prevented(), 1);
  assert.deepEqual(p.got.changed, [`${TAG}Every`]);
  // Over the whole paragraph (Ctrl+A), the tag stays too: only the author takes it off.
  const q = mount(all.anchor, all.focus);
  q.type('R');
  assert.deepEqual(q.got.changed, [`${TAG}R`]);
});

test('Backspace or Delete over a selection, the paragraph’s own edit: its words go, never the tag of a line with words left', () => {
  for (const key of ['Backspace', 'Delete']) {
    const p = mount((d) => [d.words, 0], (d) => [d.words, 3]);
    p.key(key);
    assert.equal(p.prevented(), 1, key);
    assert.deepEqual(p.got.changed, [`${TAG}the first line.`], key);
  }
});

test('Backspace or Delete over every word: the paragraph goes, as a cut takes it; the scene’s only one is left empty, its tag gone', () => {
  for (const key of ['Backspace', 'Delete']) {
    let asked = 0;
    const p = mount(all.anchor, all.focus, { onCutAll: () => (asked++, true) });
    p.key(key);
    assert.equal(asked, 1, key);
    assert.deepEqual(p.got.changed, [], key);
    const q = mount(all.anchor, all.focus, { onCutAll: () => false });
    q.key(key);
    assert.deepEqual(q.got.changed, [''], key);
  }
});

test('Enter over a selection splits where the words start, never inside the tag', () => {
  const p = mount(all.anchor, all.focus);
  p.key('Enter');
  assert.equal(p.prevented(), 1);
  assert.deepEqual(p.got.split, [[TAG.length, TAG.length + WORDS.length]]);
  // From inside the words: as selected.
  const q = mount((d) => [d.words, 3], (d) => [d.words, 7]);
  q.key('Enter');
  assert.deepEqual(q.got.split, [[TAG.length + 3, TAG.length + 7]]);
});

/** A paragraph's stand-in DOM from its text, as it is drawn: a chip per cue and tag, a BR per line break. */
const domOf = (t: string): N =>
  node(
    'DIV',
    t
      .split(/(%%cue:[A-Za-z0-9_-]+%%|\[NEW VO[^\]]*\] ?|\n)/)
      .filter(Boolean)
      .map((part) => {
        const cue = /^%%cue:(.+)%%$/.exec(part);
        if (cue) return node('SPAN', [textNode(`@${cue[1]}`)], { cue: cue[1] });
        if (part.startsWith('[NEW VO')) return node('SPAN', [textNode('NEW VO')], { raw: part });
        return part === '\n' ? node('BR') : textNode(part);
      }),
  );

/** Paragraph `t` mounted with the caret before its `kid`th node, then Backspace. */
const backspaceAt = (t: string, kid: number, props: Record<string, unknown> = {}) => {
  const root = domOf(t);
  const got = { changed: [] as string[], joined: [] as number[], blocked: 0, refused: [] as string[] };
  const m = mountComponent((p: object) => Vo(p, null), {
    text: t,
    frames: {},
    active: null,
    onChange: (x: string) => got.changed.push(x),
    onDropCue: () => undefined,
    onCueClick: () => undefined,
    onInsertCue: () => undefined,
    onJoin: (dir: number) => got.joined.push(dir),
    onBlocked: () => got.blocked++,
    onRefused: (why: string) => got.refused.push(why),
    ...props,
  });
  const div = elementsIn(m.out).find((e) => e.props.className === 'vo')!;
  (div.props.ref as { current: unknown }).current = root;
  doc.activeElement = root;
  [sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset] = [root, kid, root, kid];
  let prevented = 0;
  (div.props.onKeyDown as (e: unknown) => void)({ nativeEvent: {}, keyCode: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, key: 'Backspace', preventDefault: () => prevented++ });
  return { ...got, prevented };
};

test('Backspace where a NEW VO line’s words start, under a cue on a line of its own: that chip goes, not the line break', () => {
  const t = `%%cue:next%%\n%%cue:next-2%%\n${TAG}Next turn.`;
  // Nodes: @next, BR, @next-2, BR, tag, words. The caret before the words, where the tag's chip leaves it.
  const p = backspaceAt(t, 5);
  assert.equal(p.prevented, 1);
  assert.deepEqual(p.changed, [`%%cue:next%%\n${TAG}Next turn.`]);
  assert.deepEqual(p.joined, []);
  // Just after a chip: that one.
  assert.deepEqual(backspaceAt(t, 1).changed, [`%%cue:next-2%%\n${TAG}Next turn.`]);
  // In a paragraph the locked editor can't change the words of: a chip on its own line goes all the same.
  const own = `%%cue:hit%%\nAuthor words here.`;
  const q = backspaceAt(own, 2, { readOnlyText: true });
  assert.deepEqual([q.changed, q.blocked], [['Author words here.'], 0]);
  // With none above, at the paragraph's start: it joins, as before.
  assert.deepEqual(backspaceAt(`${TAG}Next turn.`, 1).joined, [-1]);
});

test('Backspace over a chip whose marker going would pair two `%%` left over: refused, with why, and nothing changes', () => {
  const t = `${TAG}A %% b\n%%cue:x%%\n${TAG}c %% d`;
  // Nodes: tag, "A %% b", BR, @x, BR, tag, "c %% d": the caret after @x.
  const p = backspaceAt(t, 4);
  assert.equal(p.prevented, 1);
  assert.deepEqual(p.changed, []);
  assert.equal(p.refused.length, 1);
  assert.match(p.refused[0], /^Taking @x out of the VO/);
});

test('Esc leaves the paragraph, changing nothing, so the editor’s keys work again; in a dialog it is the dialog’s', () => {
  let left = 0;
  const p = mount((d) => [d.words, 3], (d) => [d.words, 3]);
  p.key('Escape', { currentTarget: { blur: () => left++, closest: () => null } });
  assert.equal(left, 1);
  assert.deepEqual(p.got.changed, []);
  // Ending an input method's word, it stays.
  p.key('Escape', { nativeEvent: { isComposing: true }, currentTarget: { blur: () => left++, closest: () => null } });
  assert.equal(left, 1);
  p.key('Escape', { currentTarget: { blur: () => left++, closest: () => ({}) } });
  assert.equal(left, 1);
});
