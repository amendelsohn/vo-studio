// A plugin element's inspector drawn from the fields its definition declares (FieldsEditor): one test per kind of
// field. What each draws, where its edit goes (a move at the parked cue, the base, a row of a list, this use's
// override inside an instance) and what counts as one undo step. The inspector run with stand-in hooks against the
// real store, each field's handler called as React would. Run: node scripts/test.mjs editor/src/fields-editor
import './test-browser';
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import React from 'react';
import type { DocElement, InstanceEl, LessonDoc, LibraryDoc } from '../../src/doc/types';
import { installProject } from '../../src/plugin/registry';
import type { InspectorProps } from '../../src/plugin/editor';
import { toneNames } from '../../src/doc/render/tones';
import { installEditorExtensions } from './extensions';
import { FieldsEditor } from './panels/FieldsEditor';
import { CueSelect, Inspector } from './panels/Inspector';
import { canvasTarget, useStore } from './store';
import { elementsIn, runComponent } from './test-hooks';
import { ART_BLANK, ART_KIND, installKitProject, kitPlugin, registerArt, testPlugin, type FormEl } from './test-plugin';
import { Check, Field, Num, Text } from './ui';

// The inspector kit: `test.form` declares one field of every kind, a list of rows with fields of their own among them.
installKitProject();
registerArt(['art-1', 'art-2']);

const base = { rotation: 0, scale: 1, opacity: 1 };
const form = (more: Partial<FormEl> = {}) => ({ id: 'f', type: 'test.form', x: 960, y: 540, w: 600, h: 300, ...base, title: 'Totals', art: null, rows: [{ label: 'One' }, { label: 'Two' }], ...more }) as unknown as DocElement;
/** A scene with cues @a (frame 100) and @b (200), holding `elements`, the first one selected. */
const open = (elements: DocElement[], layouts: Record<string, LibraryDoc> = {}, selection = [elements[0].id]) => {
  const lesson = {
    version: 2, id: 'L', title: 'L', script: 'x.md', fps: 30, width: 1920, height: 1080, wpm: 150, order: ['s1'],
    scenes: { s1: { title: 'S1', background: { kind: 'color' }, camera: [], cues: { a: {}, b: {} }, elements, timing: { source: 'clock', frames: { a: 100, b: 200 }, end: 300, words: 0 } } },
    video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: false, inserts: [], endsFade: 0 },
  } as unknown as LessonDoc;
  useStore.setState({ doc: { lesson, script: null, library: { components: {}, layouts, templates: {} } }, lessonId: 'L', sceneId: 's1', mode: 'stage', frame: 0, parked: null, baseEdit: false, selection, assetPick: null, past: [], future: [], lastCoalesce: null, home: false, flash: () => undefined } as never);
};
const park = (cue: string | null) => useStore.setState({ parked: cue, frame: cue ? { a: 100, b: 200 }[cue]! : 0 });
/** The form as saved, and how many undo steps there are. */
const saved = () => useStore.getState().doc.lesson!.scenes.s1.elements[0] as unknown as FormEl & { steps?: { cue: string; props?: Record<string, unknown> }[] };
const steps = () => useStore.getState().past.length;
/** The burst of edits under way ends, as it does when the pointer lets go or most of a second passes: the next edit of the same field is a new step. */
const pause = () => useStore.getState().endCoalesce();

type El = React.ReactElement<Record<string, unknown>>;
const run = (el: El) => elementsIn(runComponent(el.type as React.FC<object>, el.props).out);
const named = (els: El[], name: string) => els.filter((e) => (e.type as { name?: string }).name === name);
/** Everything under `els`, each component in it run in turn: each element once (one passed down as a child is drawn where it lands). */
const deep = (els: El[], seen = new Set<El>()): El[] =>
  els.flatMap((e) => {
    if (seen.has(e)) return [];
    seen.add(e);
    return typeof e.type === 'function' ? [e, ...deep(run(e), seen)] : [e];
  });
/** The selected element's content as the inspector draws it now, all the way down. */
const content = () => deep(named(run(named(elementsIn(runComponent(Inspector, {}).out), 'ElementInspector')[0]), 'Content'));
/** The fields labelled `label`, in the order drawn: the element's own first, then each row's. */
const labelled = (label: string) => content().filter((e) => e.type === Field && e.props.label === label);
/** The widget of type `kind` in the `i`th field labelled `label`. */
const widget = <P,>(label: string, kind: unknown, i = 0) => {
  const field = labelled(label)[i];
  assert.ok(field, `a field “${label}” (${i})`);
  const w = elementsIn(field.props.children as React.ReactNode).find((e) => e.type === kind || (e.type as { name?: string }).name === kind);
  assert.ok(w, `its ${typeof kind === 'string' ? kind : (kind as { name: string }).name}`);
  return w.props as unknown as P;
};
const text = (n: unknown): string =>
  Array.isArray(n) ? n.map(text).join('') : typeof n === 'string' || typeof n === 'number' ? String(n) : React.isValidElement(n) ? text((n.props as { children?: unknown }).children) : '';
/** A select as drawn: its value, and each option's value and words. */
const select = (label: string, i = 0) => {
  const choice = named(elementsIn(labelled(label)[i].props.children as React.ReactNode), 'Choice')[0];
  const sel = run(choice).find((e) => e.type === 'select')!;
  const options = elementsIn(sel.props.children as React.ReactNode).filter((e) => e.type === 'option');
  return { value: sel.props.value, options: options.map((o) => [o.props.value, text(o.props.children)]), pick: (v: string) => (sel.props.onChange as (e: unknown) => void)({ target: { value: v } }) };
};

type TextProps = { value: string | undefined; multiline?: boolean; onChange: (v: string) => void };
type NumProps = { value: number | undefined; min?: number; max?: number; step?: number; onChange: (v: number) => void };
type CheckProps = { value: boolean; onChange: (v: boolean) => void };
type CueProps = { value: string | undefined; startLabel?: string; onChange: (c: string | null) => void };
type AssetProps = { kind: string; value: string | null; pick?: unknown; onSet: (v: string | null) => void };

beforeEach(() => {
  installEditorExtensions([]);
  open([form()]);
});

describe('what is drawn', () => {
  test('each declared field under its label, in the order declared, a list under a heading with its rows numbered', () => {
    const all = content();
    assert.deepEqual(
      all.filter((e) => e.type === Field).map((e) => e.props.label),
      ['Title', 'Note', 'Count', 'On', 'Mode', 'Size', 'Tint', 'Lands on', 'Art', 'Mark', ...[1, 2].flatMap(() => ['Label', 'Value', 'On', 'Lands on', 'Art'])],
    );
    assert.deepEqual(all.filter((e) => e.type === 'h3').map((e) => text(e.props.children)), ['Rows']);
    assert.deepEqual(all.filter((e) => e.type === 'b').map((e) => text(e.props.children)), ['Row 1', 'Row 2']);
    // A field's hint is a line under it: only the one field that declares one has it.
    const hints = all.filter((e) => e.props.className === 'hint' && (e.props.style as React.CSSProperties | undefined)?.margin === '-2px 0 6px');
    assert.deepEqual(hints.map((e) => e.props.children), ['What it says across the top']);
    // A multi-line text and an asset picker take the rail's width.
    assert.deepEqual(['Title', 'Note', 'Art'].map((l) => !!labelled(l)[0].props.wide), [false, true, true]);
  });

  test("a plugin's own inspector for the type takes the place of its fields, given the element as saved and as drawn", () => {
    const got: InspectorProps[] = [];
    const Own: React.FC<InspectorProps> = (p) => (got.push(p), (<div className="own-panel" />));
    installEditorExtensions([{ inspectors: { 'test.form': Own } }]);
    open([{ ...form(), steps: [{ id: 's', cue: 'a', set: {}, props: { title: 'Later' } }] } as DocElement]);
    park('a');
    const all = content();
    assert.equal(all.filter((e) => e.props.className === 'own-panel').length, 1);
    assert.equal(all.filter((e) => e.type === Field).length, 0);
    assert.deepEqual(got.map((p) => [p.path, (p.el as unknown as FormEl).title, (p.shown as unknown as FormEl).title]), [['f', 'Totals', 'Later']]);
  });

  test('an element that declares no fields says so, and so does one whose type no plugin in the project has', () => {
    open([{ id: 'x', type: 'test.tile', x: 960, y: 540, w: 200, h: 200, ...base, pic: null } as unknown as DocElement]);
    assert.deepEqual(content().filter((e) => e.props.className === 'hint').map((e) => text(e.props.children)), ['Tile has no settings of its own.']);
    open([{ id: 'x', type: 'gone.thing', x: 960, y: 540, w: 200, h: 200, ...base } as unknown as DocElement]);
    assert.deepEqual(content().filter((e) => e.props.className === 'hint').map((e) => text(e.props.children)), ['No plugin in this project has a “gone.thing” element, so it has no settings here.']);
  });

  test('given fields of its own, the editor draws those in place of the ones the definition declares', () => {
    const t = canvasTarget(useStore.getState())!;
    const el = saved() as unknown as DocElement;
    const drawn = deep([<FieldsEditor key="x" path="f" el={el} shown={el} t={t} fields={[{ kind: 'text', key: 'title', label: 'Heading' }]} />] as El[]);
    assert.deepEqual(drawn.filter((e) => e.type === Field).map((e) => e.props.label), ['Heading']);
  });
});

describe('text', () => {
  test('shows the field, and typing sets it; a run of keystrokes is one undo step, another field a step of its own', () => {
    const title = () => widget<TextProps>('Title', Text);
    assert.deepEqual([title().value, !!title().multiline], ['Totals', false]);
    title().onChange('Totals s');
    title().onChange('Totals so far');
    assert.equal(saved().title, 'Totals so far');
    assert.equal(steps(), 1);
    const note = () => widget<TextProps>('Note', Text);
    assert.deepEqual([note().value, note().multiline], [undefined, true]);
    note().onChange('Up');
    note().onChange('Up to here');
    assert.equal(saved().note, 'Up to here');
    assert.equal(steps(), 2);
    useStore.getState().undo();
    assert.deepEqual([saved().title, saved().note], ['Totals so far', undefined]);
  });

  test('parked on a cue the element is on at, it is a move there: the base keeps its words, and the field shows the move', () => {
    park('a');
    widget<TextProps>('Title', Text).onChange('Later');
    assert.equal(saved().title, 'Totals');
    assert.deepEqual(saved().steps?.map((s) => [s.cue, s.props]), [['a', { title: 'Later' }]]);
    assert.equal(widget<TextProps>('Title', Text).value, 'Later');
    // Back at the start, the base's.
    park(null);
    assert.equal(widget<TextProps>('Title', Text).value, 'Totals');
    // Set back to what it was at the cue, the move goes.
    park('a');
    widget<TextProps>('Title', Text).onChange('Totals');
    assert.equal(saved().steps, undefined);
  });
});

describe('number', () => {
  test("carries the field's range and step, and typing sets it, a run of keystrokes one undo step", () => {
    const count = () => widget<NumProps>('Count', Num);
    assert.deepEqual([count().value, count().min, count().max, count().step], [undefined, 0, 99, 5]);
    count().onChange(1);
    count().onChange(12);
    assert.equal(saved().count, 12);
    assert.equal(count().value, 12);
    assert.equal(steps(), 1);
  });

  test('a value that is no number shows as unset, to be typed over', () => {
    open([form({ count: 'many' as unknown as number })]);
    assert.equal(widget<NumProps>('Count', Num).value, undefined);
  });
});

describe('toggle', () => {
  test("ticked or not as the field is truthy; a click is a step, and one clicked back at once leaves none, as the core's own fields do", () => {
    const on = () => widget<CheckProps>('On', Check);
    assert.equal(on().value, false);
    on().onChange(true);
    assert.equal(saved().on, true);
    assert.equal(on().value, true);
    assert.equal(steps(), 1);
    pause();
    on().onChange(false);
    assert.equal(saved().on, false);
    assert.equal(steps(), 2);
    // Ticked and unticked in one burst: back where it was, so nothing to undo.
    pause();
    on().onChange(true);
    on().onChange(false);
    assert.equal(steps(), 2);
  });
});

describe('select', () => {
  test('lists the options under their labels; one that can be cleared has a first choice that unsets it', () => {
    const mode = select('Mode');
    assert.deepEqual([mode.value, mode.options], ['', [['', 'none'], ['plain', 'plain'], ['loud', 'Loud']]]);
    mode.pick('loud');
    assert.equal(saved().mode, 'loud');
    assert.equal(select('Mode').value, 'loud');
    assert.equal(steps(), 1);
    pause();
    select('Mode').pick('');
    assert.equal(saved().mode, undefined);
    assert.equal(steps(), 2);
  });

  test('one that cannot be cleared says "not set" only until it is set; a value not on the list stays listed', () => {
    assert.deepEqual(select('Size').options, [['', 'not set'], ['small', 'small'], ['large', 'large']]);
    select('Size').pick('large');
    assert.deepEqual([select('Size').value, select('Size').options], ['large', [['small', 'small'], ['large', 'large']]]);
    open([form({ size: 'huge' })]);
    assert.deepEqual([select('Size').value, select('Size').options], ['huge', [['small', 'small'], ['large', 'large'], ['huge', 'huge']]]);
  });
});

describe('tone', () => {
  test("lists the theme's tones and the plugins', with a first choice that goes back to the element's default", () => {
    const tint = select('Tint');
    assert.deepEqual(tint.options, [['', 'default'], ...toneNames().map((n) => [n, n])]);
    assert.ok(tint.options.some(([v]) => v === 'brand'), "the kit's own tone");
    assert.ok(tint.options.some(([v]) => v === 'accent'), "the theme's");
    tint.pick('brand');
    assert.equal(saved().tint, 'brand');
    select('Tint').pick('');
    assert.equal(saved().tint, undefined);
  });
});

describe('symbol', () => {
  test('lists the symbols the plugins registered, each by its label', () => {
    const mark = select('Mark');
    assert.deepEqual(mark.options, [['', 'none'], ['spark', 'Spark']]);
    mark.pick('spark');
    assert.equal(saved().mark, 'spark');
  });

  test('with no symbol registered there is nothing to pick: no field, unless one is set and can be taken off', () => {
    installProject({ plugins: [testPlugin, { ...kitPlugin, symbols: {} }] });
    try {
      assert.equal(labelled('Mark').length, 0);
      open([form({ mark: 'spark' })]);
      assert.deepEqual(select('Mark').options, [['', 'none'], ['spark', 'spark']]);
      select('Mark').pick('');
      assert.equal(saved().mark, undefined);
    } finally {
      installKitProject();
    }
  });
});

describe('cue', () => {
  test("lists the scene's cues after a first choice for none, in the field's own words; it sets the base, parked or not", () => {
    const lands = () => widget<CueProps>('Lands on', CueSelect);
    assert.deepEqual([lands().value, lands().startLabel], [undefined, 'with the form']);
    const drawn = elementsIn(runComponent(CueSelect, { ...(lands() as unknown as React.ComponentProps<typeof CueSelect>) }).out).filter((e) => e.type === 'option');
    assert.deepEqual(drawn.map((o) => [o.props.value, text(o.props.children)]), [['__start', 'with the form'], ['a', '@a · f100'], ['b', '@b · f200']]);
    // Parked on @a: what its content waits on is not a move at a cue.
    park('a');
    lands().onChange('b');
    assert.equal(saved().lands, 'b');
    assert.equal(saved().steps, undefined);
    assert.equal(lands().value, 'b');
    // Back to none: the field goes, rather than hold nothing.
    lands().onChange(null);
    assert.ok(!('lands' in saved()));
    assert.equal(steps(), 2);
  });
});

describe('asset', () => {
  test("the field the element's slot fills is one place a tile fills: at the start its base, parked on a cue a move there", () => {
    const art = () => widget<AssetProps>('Art', 'AssetPickRow');
    assert.deepEqual([art().kind, art().value, art().pick], [ART_KIND, null, { kind: 'element', asset: ART_KIND, path: 'f' }]);
    art().onSet('art-1');
    assert.equal(saved().art, 'art-1');
    assert.equal(art().value, 'art-1');
    park('a');
    art().onSet(ART_BLANK);
    assert.equal(saved().art, 'art-1');
    assert.deepEqual(saved().steps?.map((s) => [s.cue, s.props]), [['a', { art: ART_BLANK }]]);
    assert.equal(art().value, ART_BLANK);
    // The row offers a pick, the kind's special value and Empty.
    const row = named(content(), 'AssetPickRow')[0];
    assert.deepEqual(run(row).filter((e) => e.type === 'button').map((b) => b.props.children), ['Pick art', 'Blank', 'Empty']);
  });

  test("in a list's row it is only set there: no tile fills it, and it holds what its buttons give it", () => {
    const art = () => widget<AssetProps>('Art', 'AssetPickRow', 2);
    assert.deepEqual([art().value, art().pick], [null, undefined]);
    art().onSet('art-2');
    assert.deepEqual(saved().rows, [{ label: 'One' }, { label: 'Two', art: 'art-2' }]);
    assert.equal(art().value, 'art-2');
    // No pick to start: its special value and Empty alone.
    const row = named(content(), 'AssetPickRow')[2];
    assert.deepEqual(run(row).filter((e) => e.type === 'button').map((b) => b.props.children), ['Blank', 'Empty']);
  });
});

describe('list', () => {
  test("a row's fields edit that row, in the base whatever is parked; a run of keystrokes in one is one undo step", () => {
    park('a');
    const label = (i: number) => widget<TextProps>('Label', Text, i);
    assert.deepEqual([label(0).value, label(1).value], ['One', 'Two']);
    label(1).onChange('Two s');
    label(1).onChange('Two sides');
    assert.equal(steps(), 1);
    // The same field of another row is another step.
    label(0).onChange('First');
    assert.equal(steps(), 2);
    widget<NumProps>('Value', Num, 1).onChange(7);
    // The element's own toggle comes first; each row's after it.
    widget<CheckProps>('On', Check, 1).onChange(true);
    widget<CueProps>('Lands on', CueSelect, 2).onChange('b');
    assert.deepEqual(saved().rows, [{ label: 'First', on: true }, { label: 'Two sides', value: 7, cue: 'b' }]);
    assert.equal(saved().steps, undefined, 'rows are not per-cue');
    assert.equal(saved().on, undefined);
    // A row's cue set back to none leaves no field behind.
    widget<CueProps>('Lands on', CueSelect, 2).onChange(null);
    assert.deepEqual(saved().rows[1], { label: 'Two sides', value: 7 });
  });

  test("the button under the rows adds a row as the field's `create` makes it, and a row's ✕ takes it out; each is a step", () => {
    const buttons = () => content().filter((e) => e.type === 'button');
    const add = buttons().find((b) => text(b.props.children) === '+ row')!;
    (add.props.onClick as () => void)();
    assert.deepEqual(saved().rows, [{ label: 'One' }, { label: 'Two' }, { label: 'New' }]);
    assert.deepEqual(content().filter((e) => e.type === 'b').map((e) => text(e.props.children)), ['Row 1', 'Row 2', 'Row 3']);
    const remove = buttons().filter((b) => /^Remove row/.test(String(b.props['aria-label'])));
    assert.deepEqual(remove.map((b) => b.props['aria-label']), ['Remove row 1', 'Remove row 2', 'Remove row 3']);
    (remove[0].props.onClick as () => void)();
    assert.deepEqual(saved().rows, [{ label: 'Two' }, { label: 'New' }]);
    assert.equal(steps(), 2);
    useStore.getState().undo();
    assert.deepEqual(saved().rows, [{ label: 'One' }, { label: 'Two' }, { label: 'New' }]);
  });

  test('a field that should hold a list and holds none draws no rows, and the first one added makes the list', () => {
    open([form({ rows: undefined as unknown as FormEl['rows'] })]);
    assert.equal(labelled('Label').length, 0);
    const add = content().find((e) => e.type === 'button' && text(e.props.children) === '+ row')!;
    (add.props.onClick as () => void)();
    assert.deepEqual(saved().rows, [{ label: 'New' }]);
  });
});

describe('a part of an instance', () => {
  const HOLD: LibraryDoc = {
    version: 1, id: 'ly-zz-hold', kind: 'layout', name: 'zz Hold', size: { w: 1920, h: 1080 }, cues: ['k'], params: [],
    elements: [form()],
  };
  const use = () => useStore.getState().doc.lesson!.scenes.s1.elements[0] as InstanceEl;
  beforeEach(() => open([{ id: 'L', type: 'instance', ref: HOLD.id, x: 960, y: 540, w: 1920, h: 1080, ...base, args: {} } as InstanceEl], { [HOLD.id]: structuredClone(HOLD) }, ['L/f']));

  test("its fields edit this use's override of the part, the layout's own left as it is", () => {
    widget<TextProps>('Title', Text).onChange('Here');
    widget<CheckProps>('On', Check).onChange(true);
    assert.deepEqual(use().overrides, { f: { title: 'Here', on: true } });
    assert.equal((useStore.getState().doc.library.layouts[HOLD.id].elements[0] as unknown as FormEl).title, 'Totals');
    // The field shows the override.
    assert.equal(widget<TextProps>('Title', Text).value, 'Here');
    // Typed back to the layout's own words, the override of that field goes.
    widget<TextProps>('Title', Text).onChange('Totals');
    assert.deepEqual(use().overrides, { f: { on: true } });
  });

  test("a row's field is kept as this use's whole list, and its cue picker offers the layout's cues, not the scene's", () => {
    widget<TextProps>('Label', Text, 1).onChange('Second');
    assert.deepEqual(use().overrides, { f: { rows: [{ label: 'One' }, { label: 'Second' }] } });
    const lands = widget<CueProps & { t: { cueOrder: string[] } }>('Lands on', CueSelect);
    assert.deepEqual(lands.t.cueOrder, ['k']);
  });
});
