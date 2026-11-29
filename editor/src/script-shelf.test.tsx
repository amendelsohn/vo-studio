// The cue shelf, in the Script tab and in Stage's cue strip: a cue nothing waits on has a × that deletes it, as one undo
// step (two or more, a button that deletes them all); one staging waits on has none. A shelf cue dropped on a cue in the VO merges into it, in both. The scene editor and the cue strip run with stand-in hooks against the real
// store. Run:
//   node scripts/test.mjs editor/src/script-shelf.test.tsx
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type React from 'react';
import type { DocElement } from '../../src/doc/types';
import { parseScript } from '../shared/script-md';
import { newLesson, syncLesson } from '../shared/sync';
import { ScriptMode } from './modes/ScriptMode';
import { ClearUnused, CueChip, CueStrip, SHELF_MIME } from './panels/CueStrip';
import { Inspector } from './panels/Inspector';
import { canvasTarget, useStore } from './store';
import { elementsIn, runComponent } from './test-hooks';
import { VoEditable } from './vo/VoEditable';

const SCRIPT = parseScript('# L\n\n## S1 · Pricing a part %%scene:one%%\n\nHere is a %%cue:kit%%kit of four.\n');
const lesson = newLesson({ id: 'L', title: 'L', script: 'x.md' });
syncLesson(lesson, SCRIPT, () => undefined);
// @a1 a template left once its elements went; @b an element still waits on.
lesson.scenes.one.cues.a1 = {};
lesson.scenes.one.cues.b = {};
lesson.scenes.one.elements.push({ id: 'w', type: 'text', x: 960, y: 540, w: 400, h: 80, rotation: 0, scale: 1, opacity: 1, text: 'w', enter: { cue: 'b', preset: 'rise' } } as unknown as DocElement);
// The locked editor: shelf cues are staging, not VO, so it deletes them too.
useStore.setState({ doc: { lesson, script: SCRIPT, library: { components: {}, layouts: {}, templates: {} } }, lessonId: 'L', sceneId: 'one', mode: 'script', past: [], future: [], approvals: {}, locked: true } as never);

/** The shelf's chips as the scene editor draws them: each one's cue, and its × if it has one. */
const shelf = () => {
  const editor = elementsIn(runComponent(ScriptMode, {}).out).find((e) => typeof e.type === 'function' && 'sec' in e.props);
  assert.ok(editor);
  return elementsIn(runComponent(editor.type as React.FC<object>, editor.props).out)
    .filter((e) => e.props.shelf)
    .map((e) => ({ id: e.props.id as string, remove: e.props.onRemove as (() => void) | undefined }));
};
const cues = () => Object.keys(useStore.getState().doc.lesson!.scenes.one.cues).sort();
/** The same, as Stage's cue strip draws them. */
const stripShelf = () => {
  useStore.setState({ mode: 'stage' } as never);
  try {
    return elementsIn(runComponent(CueStrip, { t: canvasTarget(useStore.getState())! }).out)
      .filter((e) => e.props.shelf)
      .map((e) => ({ id: e.props.id as string, remove: e.props.onRemove as (() => void) | undefined }));
  } finally {
    useStore.setState({ mode: 'script' } as never);
  }
};

test('a shelf cue nothing waits on has a × that deletes it, as one undo step; one staging waits on has none', () => {
  const chips = shelf();
  assert.deepEqual(chips.map((c) => [c.id, !!c.remove]), [['a1', true], ['b', false]]);
  const depth = useStore.getState().past.length;
  chips[0].remove?.();
  assert.deepEqual(cues(), ['b', 'kit']);
  assert.equal(useStore.getState().past.length, depth + 1);
  assert.deepEqual(shelf().map((c) => c.id), ['b']);
  useStore.getState().undo();
  assert.deepEqual(cues(), ['a1', 'b', 'kit']);
});

test("Stage's cue strip: the same, with no × on one staging waits on", () => {
  const chips = stripShelf();
  assert.deepEqual(chips.map((c) => [c.id, !!c.remove]), [['a1', true], ['b', false]]);
  const depth = useStore.getState().past.length;
  chips[0].remove?.();
  assert.deepEqual(cues(), ['b', 'kit']);
  assert.equal(useStore.getState().past.length, depth + 1);
  assert.deepEqual(stripShelf().map((c) => c.id), ['b']);
  useStore.getState().undo();
  assert.deepEqual(cues(), ['a1', 'b', 'kit']);
});

test('with two or more shelf cues nothing waits on, Delete N unused deletes them all as one undo step, in Script and the cue strip', () => {
  /** The button's cues and click, from what the scene editor or the cue strip draws; none with fewer than two. */
  const clear = (strip: boolean) => {
    const out = strip
      ? (() => {
          useStore.setState({ mode: 'stage' } as never);
          try {
            return elementsIn(runComponent(CueStrip, { t: canvasTarget(useStore.getState())! }).out);
          } finally {
            useStore.setState({ mode: 'script' } as never);
          }
        })()
      : (() => {
          const editor = elementsIn(runComponent(ScriptMode, {}).out).find((e) => typeof e.type === 'function' && 'sec' in e.props)!;
          return elementsIn(runComponent(editor.type as React.FC<object>, editor.props).out);
        })();
    const el = out.find((e) => e.type === ClearUnused);
    return el && (el.type as typeof ClearUnused)(el.props as never) ? { cues: el.props.cues as string[], onClear: el.props.onClear as () => void } : undefined;
  };
  assert.equal(clear(false), undefined);
  useStore.getState().edit((d) => {
    d.lesson!.scenes.one.cues.a2 = {};
  });
  for (const strip of [false, true]) {
    const c = clear(strip);
    assert.deepEqual(c?.cues, ['a1', 'a2']);
    const depth = useStore.getState().past.length;
    c!.onClear();
    assert.deepEqual(cues(), ['b', 'kit']);
    assert.equal(useStore.getState().past.length, depth + 1);
    useStore.getState().undo();
    assert.deepEqual(cues(), ['a1', 'a2', 'b', 'kit']);
  }
  useStore.getState().undo();
  assert.deepEqual(cues(), ['a1', 'b', 'kit']);
});

test('a shelf cue the next scene places is grouped under a line saying so, in Script and the cue strip; the rest as before', () => {
  // As a split leaves it: S1's staging waits on @b, which S2's VO places now.
  const script = parseScript('# L\n\n## S1 · Pricing a part %%scene:one%%\n\nHere is a %%cue:kit%%kit of four.\n\n## S2 · Stack %%scene:two%%\n\nThen %%cue:b%%the stack.\n');
  const l = newLesson({ id: 'L', title: 'L', script: 'x.md' });
  syncLesson(l, script, () => undefined);
  l.scenes.one.cues.a1 = {};
  l.scenes.one.cues.b = {};
  l.scenes.one.elements.push({ id: 'w', type: 'text', x: 960, y: 540, w: 400, h: 80, rotation: 0, scale: 1, opacity: 1, text: 'w', exit: { cue: 'b', preset: 'fade' } } as unknown as DocElement);
  const was = useStore.getState();
  useStore.setState({ doc: { lesson: l, script, library: { components: {}, layouts: {}, templates: {} } }, sceneId: 'one', past: [], future: [] } as never);
  try {
    const why = "nothing here plays at it, and Merge into previous (S2's Delete, in Script) would place it here.";
    const note = `In S2's VO, after this scene ends: ${why}`;
    const hints = (out: React.ReactNode) => elementsIn(out).filter((e) => e.props.className === 'hint').map((e) => String(e.props.children));
    const editor = elementsIn(runComponent(ScriptMode, {}).out).find((e) => typeof e.type === 'function' && 'sec' in e.props)!;
    const out = runComponent(editor.type as React.FC<object>, editor.props).out;
    const chips = elementsIn(out).filter((e) => e.props.shelf);
    assert.deepEqual(chips.map((e) => [e.props.id, e.props.note, !!e.props.onRemove]), [['a1', undefined, true], ['b', note, false]]);
    const ours = (h: string) => h === why || h.startsWith('In S2') || h.startsWith('Cues waiting') || h.startsWith('Shelf');
    assert.deepEqual(hints(out).filter(ours), ['Cues waiting to be placed:', "In S2's VO, after this scene ends:", why]);
    useStore.setState({ mode: 'stage' } as never);
    const strip = runComponent(CueStrip, { t: canvasTarget(useStore.getState())! }).out;
    assert.deepEqual(elementsIn(strip).filter((e) => e.props.shelf).map((e) => [e.props.id, e.props.note]), [['a1', undefined], ['b', note]]);
    assert.deepEqual(hints(strip).filter(ours), ['Shelf (not in the VO yet):', "Shelf, in S2's VO, after this scene ends:", why]);
    // The scene's settings with nothing selected leave the shelf to the strip: no cue list there to say otherwise.
    const [settings] = elementsIn(runComponent(Inspector, {}).out);
    assert.deepEqual(hints(runComponent(settings.type as React.FC<object>, settings.props).out).filter((h) => /@(a1|b)\b/.test(h)), []);
  } finally {
    useStore.setState({ doc: was.doc, sceneId: was.sceneId, mode: 'script', past: [], future: [] } as never);
  }
});

/** The "on cue" list under Enters or Leaves in the inspector, for the one element selected: each option's value and words. */
const cueOptions = (id: string, label: 'Enters' | 'Leaves') => {
  useStore.setState({ mode: 'stage', selection: [id] } as never);
  try {
    const named = (out: React.ReactNode, name: string) => elementsIn(out).filter((e) => typeof e.type === 'function' && e.type.name === name);
    const [inspector] = named(runComponent(Inspector, {}).out, 'ElementInspector');
    const anim = named(runComponent(inspector.type as React.FC<object>, inspector.props).out, 'AnimEditor').find((e) => e.props.label === label)!;
    const [select] = named(runComponent(anim.type as React.FC<object>, anim.props).out, 'CueSelect');
    return elementsIn(runComponent(select.type as React.FC<object>, select.props).out)
      .filter((e) => e.type === 'option')
      .map((e) => [e.props.value, [e.props.children].flat(2).join('')]);
  } finally {
    useStore.setState({ mode: 'script', selection: [] } as never);
  }
};

test("an exit's cue list offers no start, which would take it off as it comes on, unless it is set to the start already", () => {
  const l = structuredClone(lesson);
  const el = (id: string, extra: object) => ({ id, type: 'text', x: 960, y: 540, w: 400, h: 80, rotation: 0, scale: 1, opacity: 1, text: id, ...extra }) as unknown as DocElement;
  l.scenes.one.elements.push(el('x', { exit: { cue: 'kit', preset: 'fade' } }), el('y', { exit: { cue: null, preset: 'fade' } }));
  const was = useStore.getState();
  useStore.setState({ doc: { lesson: l, script: SCRIPT, library: { components: {}, layouts: {}, templates: {} } }, sceneId: 'one', past: [], future: [] } as never);
  try {
    assert.deepEqual(cueOptions('x', 'Leaves').map(([v]) => v), ['kit']);
    assert.deepEqual(cueOptions('y', 'Leaves').map(([v]) => v), ['__start', 'kit']);
    // An entrance keeps it: on screen from the start is what it means.
    assert.deepEqual(cueOptions('w', 'Enters').map(([v]) => v), ['__start', 'kit', 'b']);
  } finally {
    useStore.setState({ doc: was.doc, sceneId: was.sceneId, mode: 'script', past: [], future: [] } as never);
  }
});

test("the inspector's cue list says where a shelf cue is as the shelf groups it, not that it's only on the shelf", () => {
  const script = parseScript('# L\n\n## S1 · Pricing a part %%scene:one%%\n\nHere is a %%cue:kit%%kit of four.\n\n## S2 · Stack %%scene:two%%\n\nThen %%cue:b%%the stack.\n');
  const l = newLesson({ id: 'L', title: 'L', script: 'x.md' });
  syncLesson(l, script, () => undefined);
  Object.assign(l.scenes.one.cues, { a1: {}, b: {} });
  const el = (id: string, extra: object) => ({ id, type: 'text', x: 960, y: 540, w: 400, h: 80, rotation: 0, scale: 1, opacity: 1, text: id, ...extra }) as unknown as DocElement;
  l.scenes.one.elements.push(el('w', { exit: { cue: 'b', preset: 'fade' } }), el('v', { exit: { cue: 'a1', preset: 'fade' } }));
  const was = useStore.getState();
  useStore.setState({ doc: { lesson: l, script, library: { components: {}, layouts: {}, templates: {} } }, sceneId: 'one', past: [], future: [] } as never);
  try {
    assert.deepEqual(cueOptions('w', 'Leaves'), [['kit', `@kit · f${l.scenes.one.timing.frames.kit}`], ['b', "@b (in S2's VO, after this scene ends)"]]);
    assert.deepEqual(cueOptions('v', 'Leaves').at(-1), ['a1', '@a1 (on the shelf, not in the VO)']);
  } finally {
    useStore.setState({ doc: was.doc, sceneId: was.sceneId, mode: 'script', past: [], future: [] } as never);
  }
});

test('a shelf cue dropped on a cue in the VO merges into it, in the cue strip and in Script: one undo step, the VO untouched', () => {
  const was = useStore.getState();
  const l = newLesson({ id: 'L', title: 'L', script: 'x.md' });
  syncLesson(l, SCRIPT, () => undefined);
  l.scenes.one.cues.b = {};
  l.scenes.one.elements.push({ id: 'w', type: 'text', x: 960, y: 540, w: 400, h: 80, rotation: 0, scale: 1, opacity: 1, text: 'w', enter: { cue: 'b', preset: 'rise' } } as unknown as DocElement);
  const fresh = { lesson: l, script: SCRIPT, library: { components: {}, layouts: {}, templates: {} } };
  useStore.setState({ doc: fresh, sceneId: 'one', past: [], future: [], flash: () => undefined } as never);
  const enters = () => (useStore.getState().doc.lesson!.scenes.one.elements[0] as { enter?: { cue: string } }).enter?.cue;
  type El = React.ReactElement<Record<string, unknown>>;
  const run = (el: El) => elementsIn(runComponent((el.type as unknown as { type: React.FC<object> }).type, el.props).out);
  try {
    // The shelf chip's drag says it is one, and its tooltip says where it can go.
    const shelfChip = { id: 'b', shelf: true, waits: '1 element' };
    const span = elementsIn(runComponent(CueChip, shelfChip).out)[0];
    const set: Record<string, string> = {};
    (span.props.onDragStart as (e: unknown) => void)({ dataTransfer: { setData: (k: string, v: string) => (set[k] = v) } });
    assert.equal(set[SHELF_MIME], 'b');
    assert.match(String(span.props.title), /drag it onto a word to place it, or onto a cue in the VO to merge it into that cue/);
    // Stage: dropped on @kit's chip in the VO strip.
    useStore.setState({ mode: 'stage' } as never);
    const words = elementsIn(runComponent(CueStrip, { t: canvasTarget(useStore.getState())! }).out).find((e) => 'blocks' in e.props && 'cue' in e.props)!;
    const chip = run(words).filter((e) => 'segs' in e.props).flatMap(run).find((e) => e.props.id === 'kit' && !e.props.shelf)!;
    const target = elementsIn(runComponent(CueChip, chip.props as never).out)[0];
    let stopped = false;
    let prevented = false;
    const drop = (data: Record<string, string>) =>
      (target.props.onDrop as (e: unknown) => void)({ dataTransfer: { getData: (k: string) => data[k] ?? '' }, preventDefault: () => (prevented = true), stopPropagation: () => (stopped = true) });
    // A chip from the VO dropped there is no merge: the drop goes on to the word under it, which re-times the cue.
    drop({ 'text/x-vo-studio-cue': 'kit' });
    assert.equal(enters(), 'b');
    assert.deepEqual([stopped, prevented], [false, false]);
    drop({ 'text/x-vo-studio-cue': 'b', [SHELF_MIME]: 'b' });
    assert.deepEqual([stopped, prevented], [true, true]);
    assert.equal(enters(), 'kit');
    assert.equal(useStore.getState().doc.script, SCRIPT);
    assert.equal(useStore.getState().past.length, 1);
    useStore.getState().undo();
    assert.equal(enters(), 'b');
    // Script: the paragraph's chip takes it the same way.
    useStore.setState({ mode: 'script' } as never);
    const editor = elementsIn(runComponent(ScriptMode, {}).out).find((e) => typeof e.type === 'function' && 'sec' in e.props)!;
    const para = elementsIn(runComponent(editor.type as React.FC<object>, editor.props).out).find((e) => typeof e.props.onMergeCue === 'function')!;
    const merge = para.props.onMergeCue as (id: string, onto: string) => boolean;
    assert.equal(merge('kit', 'kit'), false);
    assert.equal(merge('b', 'kit'), true);
    assert.equal(enters(), 'kit');
    assert.equal(useStore.getState().doc.script, SCRIPT);
  } finally {
    useStore.setState({ doc: was.doc, sceneId: was.sceneId, mode: 'script', past: [], future: [], flash: was.flash } as never);
  }
});

test("Stage's cue strip: a second marker of a name, which times nothing, takes no shelf cue; the first does", () => {
  const was = useStore.getState();
  const script = parseScript('# L\n\n## S1 · Pricing a part %%scene:one%%\n\nHere is a %%cue:kit%%kit of four %%cue:kit%%parts.\n');
  const l = newLesson({ id: 'L', title: 'L', script: 'x.md' });
  syncLesson(l, script, () => undefined);
  l.scenes.one.cues.b = {};
  useStore.setState({ doc: { lesson: l, script, library: { components: {}, layouts: {}, templates: {} } }, sceneId: 'one', mode: 'stage', past: [], future: [] } as never);
  type El = React.ReactElement<Record<string, unknown>>;
  const run = (el: El) => elementsIn(runComponent((el.type as unknown as { type: React.FC<object> }).type, el.props).out);
  try {
    const words = elementsIn(runComponent(CueStrip, { t: canvasTarget(useStore.getState())! }).out).find((e) => 'blocks' in e.props && 'cue' in e.props)!;
    const chips = run(words).filter((e) => 'segs' in e.props).flatMap(run).filter((e) => e.props.id === 'kit' && !e.props.shelf);
    assert.deepEqual(chips.map((c) => [typeof c.props.onShelfDrop, typeof c.props.onShelfOver]), [['function', 'function'], ['undefined', 'undefined']]);
  } finally {
    useStore.setState({ doc: was.doc, sceneId: was.sceneId, mode: 'script', past: [], future: [] } as never);
  }
});

test("Script's VO paragraph: a shelf cue dropped on a cue's chip merges into it; on a second marker, or one the merge doesn't take, it is placed at the word", () => {
  const g = globalThis as Record<string, unknown>;
  const doc = g.document as Record<string, unknown>;
  const hadNode = g.Node;
  g.Node = hadNode ?? { TEXT_NODE: 3 };
  const Vo = (VoEditable as unknown as { render: (p: object, ref: unknown) => React.ReactNode }).render;
  const text = 'Here is a %%cue:kit%%kit of four.';
  // The paragraph as the browser has it: the words before the chip are one text node, the caret dropped at 5 in it.
  const words = { nodeType: 3, nodeValue: 'Here is a ', childNodes: [] };
  const root = { childNodes: [words], contains: (n: unknown) => n === words };
  doc.caretPositionFromPoint = () => ({ offsetNode: words, offset: 5 });
  /** A cue's chip, as the drop's target: `closest` matches the selectors the paragraph asks with. */
  const chip = (cue: string, dup = false) => {
    const self = { dataset: { cue, ...(dup ? { dup: '1' } : {}) }, closest: (s: string) => (s === '[data-cue]' || (s === '[data-cue]:not([data-dup])' && !dup) ? self : null) };
    return self;
  };
  try {
    for (const [target, takes, merged, placed] of [
      [chip('kit'), true, [['b', 'kit']], []],
      [chip('kit', true), true, [], [['b', 5]]],
      [chip('kit'), false, [['b', 'kit']], [['b', 5]]],
    ] as const) {
      const merges: [string, string][] = [];
      const drops: [string, number][] = [];
      const props = { text, frames: {}, active: null, onChange() {}, onCueClick() {}, onInsertCue() {}, onDropCue: (id: string, at: number) => drops.push([id, at]), onMergeCue: (id: string, onto: string) => (merges.push([id, onto]), takes) };
      const div = elementsIn(runComponent((p: typeof props) => Vo(p, null), props).out).find((e) => e.type === 'div')!.props as { ref: { current: unknown }; onDrop: (e: unknown) => void };
      div.ref.current = root;
      let prevented = false;
      div.onDrop({ target, clientX: 0, clientY: 0, dataTransfer: { getData: (k: string) => (k === 'text/x-vo-studio-cue' || k === SHELF_MIME ? 'b' : '') }, preventDefault: () => (prevented = true) });
      assert.deepEqual(merges, merged);
      assert.deepEqual(drops, placed);
      assert.ok(prevented);
    }
  } finally {
    delete doc.caretPositionFromPoint;
    g.Node = hadNode;
  }
});
