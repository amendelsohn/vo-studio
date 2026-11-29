// The Stage palette: its tabs (a plugin's first, then the core's), the elements a plugin adds under their own
// groups, and its filter: what it finds, and which tab's it is. Run: node scripts/test.mjs editor/src/palette
import './test-browser';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { DocElement, LessonDoc, Library, LibraryDoc, SceneTemplateDoc } from '../../src/doc/types';
import React from 'react';
import { readFileSync } from 'node:fs';
import { assetTab, installEditorExtensions } from './extensions';
import { LibBrowser, Palette, paletteMatches, paletteTabs } from './panels/Palette';
import { useFolders } from './lib-folders';
import { useStore } from './store';
import { elementsIn, mountComponent, runComponent } from './test-hooks';
import { PIC_KIND, installKitProject } from './test-plugin';

// The test plugin and the inspector kit, and an editor half that gives the pictures a tab of their own.
installKitProject();
const PicsPanel: React.FC = () => (
  <>
    <div className="search" />
    <div className="palette-body" />
  </>
);
installEditorExtensions([{ paletteTabs: [{ id: 'test.pics', label: 'Pictures', asset: PIC_KIND, Panel: PicsPanel }] }]);

const doc = (id: string, kind: 'component' | 'layout', name: string, folder?: string): LibraryDoc => ({ version: 1, id, kind, name, folder, size: { w: 700, h: 150 }, cues: [], params: [], elements: [] as DocElement[] });
const tpl = (id: string, name: string): SceneTemplateDoc => ({ version: 1, id, kind: 'template', name, cues: [], background: { kind: 'color' }, camera: [], elements: [] });
const library: Library = {
  components: { 'cp-verdict-good': doc('cp-verdict-good', 'component', 'Verdict: good', 'Callouts'), 'cp-stamp': doc('cp-stamp', 'component', 'Stamp', 'Callouts') },
  layouts: { 'ly-row-3': doc('ly-row-3', 'layout', 'Three tiles', 'Tiles'), 'ly-row-2': doc('ly-row-2', 'layout', 'Two tiles', 'Tiles') },
  templates: { 'tp-two-up': tpl('tp-two-up', 'Two up') },
};
useStore.setState({ doc: { lesson: null, script: null, library } } as never);
/** The tiles a filter leaves, by the doc each places. */
const tiles = (kind: 'component' | 'layout', q: string) =>
  elementsIn(runComponent(LibBrowser, { kind, q }).out)
    .filter((e) => e.props.className === 'tile')
    .map((e) => e.key);

describe('the palette filter', () => {
  test("finds a doc by its id, as a project's notes may name it, as well as by its name", () => {
    assert.deepEqual(tiles('component', 'cp-verdict'), ['cp-verdict-good']);
    assert.deepEqual(tiles('layout', 'ly-row-3'), ['ly-row-3']);
    assert.deepEqual(tiles('layout', 'Two tiles'), ['ly-row-2']);
    assert.deepEqual(tiles('component', 'stamp'), ['cp-stamp']);
    // And a template, in its own tab.
    assert.deepEqual([paletteMatches(library.templates['tp-two-up'], 'tp-two'), paletteMatches(library.templates['tp-two-up'], 'tp-odds')], [true, false]);
  });

  test("the starter library's notes list ly-bars as the layout has it: each bar follows a number's slot, so nobody sets a height", () => {
    const bars = JSON.parse(readFileSync(new URL('../../templates/library/layouts/ly-bars.json', import.meta.url), 'utf8')) as LibraryDoc;
    // Every bar of the layout follows a number's slot, so the author fills in numbers, not heights.
    const shapes = bars.elements.filter((e) => e.type === 'shape' && e.id.startsWith('bar'));
    assert.equal(shapes.length, 4);
    assert.ok(shapes.every((e) => e.type === 'shape' && !!e.heightOf && bars.params.some((p) => p.name === e.heightOf)));
    const row = readFileSync(new URL('../../templates/library/README.md', import.meta.url), 'utf8').split('\n').find((l) => l.includes('| `ly-bars`'));
    assert.ok(row, 'the layouts table has a ly-bars row');
    assert.doesNotMatch(row, /set (each|a|the) bar's height|height of each bar/i);
    // Its slots are the ones the layout declares, the bars' numbers among them.
    for (const p of bars.params) assert.ok(row.includes(`\`${p.name}\``), p.name);
  });

  test('is kept per tab: what was typed in Layouts stays there, and Components and Templates have their own', () => {
    useStore.setState({ paletteTab: 'layouts' } as never);
    const m = mountComponent(Palette, {});
    const input = () => elementsIn(m.out).find((e) => e.type === 'input')!;
    const browsed = () => elementsIn(m.out).find((e) => e.type === LibBrowser)?.props.q;
    m.act(() => (input().props.onChange as (e: unknown) => void)({ target: { value: 'two tiles' } }));
    assert.deepEqual([input().props.value, browsed()], ['two tiles', 'two tiles']);
    for (const tab of ['components', 'templates'] as const) {
      useStore.setState({ paletteTab: tab } as never);
      m.rerender({});
      assert.equal(input().props.value, '', tab);
    }
    assert.equal(browsed(), undefined);
    useStore.setState({ paletteTab: 'components' } as never);
    m.rerender({});
    assert.equal(browsed(), '');
    useStore.setState({ paletteTab: 'layouts' } as never);
    m.rerender({});
    assert.deepEqual([input().props.value, browsed()], ['two tiles', 'two tiles']);
  });

  test('Esc in the Components and Layouts filters leaves the field with what is typed kept, as in Layers and an asset search', () => {
    for (const tab of ['components', 'layouts'] as const) {
      useStore.setState({ paletteTab: tab } as never);
      const m = mountComponent(Palette, {});
      const input = () => elementsIn(m.out).find((e) => e.type === 'input')!.props as { value: string; onChange: (e: unknown) => void; onKeyDown: (e: unknown) => void };
      m.act(() => input().onChange({ target: { value: 'two' } }));
      /** A key in the filter: what the handler did to the field and the event. */
      const press = (key: string, isComposing = false) => {
        const did: string[] = [];
        m.act(() =>
          input().onKeyDown({
            key,
            nativeEvent: { isComposing },
            currentTarget: { blur: () => did.push('blur') },
            preventDefault: () => did.push('preventDefault'),
            stopPropagation: () => did.push('stopPropagation'),
          }),
        );
        return did;
      };
      // Blurred and nothing else, so the next Esc, from the page, deselects as on the stage.
      assert.deepEqual(press('Escape'), ['blur'], tab);
      assert.equal(input().value, 'two', tab);
      // Other keys type, and an Esc that ends an IME word only ends the word.
      assert.deepEqual([press('a'), press('Escape', true)], [[], []], tab);
    }
  });
});

test("a layout's or component's tile is titled by its name, then its description, as a template's is", () => {
  const was = library.layouts['ly-row-3'];
  library.layouts['ly-row-3'] = { ...was, description: 'Three tiles in a row, each with a role under it.' };
  try {
    const titles = (q: string) =>
      elementsIn(runComponent(LibBrowser, { kind: 'layout', q }).out)
        .filter((e) => e.props.className === 'tile')
        .map((e) => e.props.title);
    // Found by a filter, its folder under it; browsed, in the folder it is in, just the name and description.
    assert.deepEqual(titles('tiles'), ['Three tiles: Three tiles in a row, each with a role under it.\nin Tiles', 'Two tiles\nin Tiles']);
    useFolders.setState((s) => ({ browsing: { ...s.browsing, layout: 'Tiles' } }));
    assert.deepEqual(titles(''), ['Three tiles: Three tiles in a row, each with a role under it.', 'Two tiles']);
  } finally {
    library.layouts['ly-row-3'] = was;
    useFolders.setState((s) => ({ browsing: { ...s.browsing, layout: '' } }));
  }
});

/** The parts a component's output stacks, in order: each one's class, or its component. */
const parts = (out: React.ReactNode) =>
  ([out].flat(3) as unknown[])
    .flatMap((k) => (React.isValidElement(k) && k.type === React.Fragment ? [(k.props as { children: unknown }).children].flat(3) : [k]))
    .filter((k): k is React.ReactElement<Record<string, unknown>> => React.isValidElement(k))
    .map((k) => (k.props.className as string | undefined) ?? k.type);

describe('the tabs', () => {
  test("a plugin's tabs come first, then the core's; the tab that browses an asset kind is found by the kind", () => {
    assert.deepEqual(paletteTabs(), ['test.pics', 'elements', 'components', 'layouts', 'templates']);
    // Where only some of the core's are offered (a library doc open on its own), the plugin's are still there.
    assert.deepEqual(paletteTabs(['elements', 'components']), ['test.pics', 'elements', 'components']);
    assert.equal(assetTab(PIC_KIND)?.id, 'test.pics');
    assert.equal(assetTab('no.such.kind'), undefined);
    // Each is a button under its own label; the plugin's says what the plugin called it.
    useStore.setState({ paletteTab: 'elements' } as never);
    const [pane] = elementsIn(runComponent(Palette, {}).out);
    const row = elementsIn([pane.props.children].flat(3) as React.ReactNode).find((e) => typeof e.props.className === 'string' && e.props.className.startsWith('tabs'))!;
    const buttons = ([row.props.children].flat(3) as unknown[]).filter((k): k is React.ReactElement<Record<string, unknown>> => React.isValidElement(k) && k.type === 'button');
    assert.deepEqual(buttons.map((b) => [b.key, b.props.children, b.props.className]), [
      ['test.pics', 'Pictures', ''],
      ['elements', 'Elements', 'active'],
      ['components', 'Components', ''],
      ['layouts', 'Layouts', ''],
      ['templates', 'Templates', ''],
    ]);
    (buttons[0].props.onClick as () => void)();
    assert.equal(useStore.getState().paletteTab, 'test.pics');
  });

  test('a tab kept from before that is not offered here gives way to the first that is', () => {
    useStore.setState({ paletteTab: 'no.such.tab' } as never);
    const [pane] = elementsIn(runComponent(Palette, { allow: ['components', 'layouts'] }).out);
    const browser = elementsIn([pane.props.children].flat(3) as React.ReactNode).find((e) => e.type === LibBrowser);
    assert.equal(browser?.props.kind, 'component');
  });

  test('the tabs and the filter stay put over the tiles: only the tiles are in the part that scrolls', () => {
    for (const tab of ['elements', 'components', 'layouts', 'templates'] as const) {
      useStore.setState({ paletteTab: tab } as never);
      const [pane] = elementsIn(runComponent(Palette, {}).out);
      assert.equal(pane.props.className, 'palette-pane', tab);
      assert.deepEqual(parts(pane.props.children as React.ReactNode), tab === 'elements' ? ['tabs', 'palette-body'] : ['tabs', 'search', 'palette-body'], tab);
    }
    // In a plugin's tab the panel is the plugin's own, search and all: the core draws neither a filter nor tiles under it.
    useStore.setState({ paletteTab: 'test.pics' } as never);
    const [pane] = elementsIn(runComponent(Palette, {}).out);
    assert.deepEqual(parts(pane.props.children as React.ReactNode), ['tabs', PicsPanel]);
    assert.deepEqual(parts(runComponent(PicsPanel, {}).out), ['search', 'palette-body']);
  });

  test("the Library's tabs: all of them when they fit, else as many as fit beside More, at least one", async () => {
    const { tabFit } = await import('./panels/Palette');
    // The widths measured at 1280 (a 272px rail: 245px of row) and over 1360 (300px: 273px).
    const w = [50, 68, 88, 61, 74];
    assert.equal(tabFit(w, 400, 2, 70), 5);
    assert.equal(tabFit(w, 245, 2, 70), 2);
    assert.equal(tabFit(w, 273, 2, 70), 2);
    assert.equal(tabFit(w, 300, 2, 70), 3);
    assert.equal(tabFit(w, 40, 2, 70), 1);
  });
});

describe('the Elements tab', () => {
  type El = React.ReactElement<Record<string, unknown>>;
  /** The tab as drawn: each group's heading, and its tiles in order. */
  const groups = () => {
    useStore.setState({ paletteTab: 'elements' } as never);
    const [pane] = elementsIn(runComponent(Palette, {}).out);
    const body = ([pane.props.children].flat(3) as unknown[]).find((k): k is El => React.isValidElement(k) && (k as El).props.className === 'palette-body')!;
    return ([body.props.children].flat(3) as unknown[])
      .filter((k): k is El => React.isValidElement(k))
      .map((g) => {
        const inside = elementsIn(g.props.children as React.ReactNode) as El[];
        return { label: String(inside.find((e) => e.type === 'h3')!.props.children), tiles: inside.filter((e) => e.props.className === 'tile') };
      });
  };

  test("a plugin's element has a tile under the group its definition names, in the order it gives; one kept out of the palette has none", () => {
    const all = groups();
    const kit = all.find((g) => g.label === 'Kit')!;
    // The dial before the form, by their `order`, each under its label.
    assert.deepEqual(kit.tiles.map((t) => t.key), ['test.dial', 'test.form']);
    const names = kit.tiles.map((t) => elementsIn(t.props.children as React.ReactNode).find((e) => e.props.className === 'name')!.props.children);
    assert.deepEqual(names, ['Dial', 'Form']);
    // `palette: false`: made by code only.
    const every = all.flatMap((g) => g.tiles.map((t) => t.key));
    assert.ok(!every.includes('test.frame') && !every.includes('test.trio'));
    // One that names no group is under More.
    assert.ok(all.find((g) => g.label === 'More')!.tiles.some((t) => t.key === 'test.tile'));
  });

  test("the plugins' groups come before the core's, which keep their own order and tiles", () => {
    const labels = groups().map((g) => g.label);
    assert.deepEqual(labels.slice(-3), ['Writing', 'Drawing', 'Media']);
    assert.ok(labels.indexOf('Kit') >= 0 && labels.indexOf('Kit') < labels.indexOf('Writing'));
    const core = Object.fromEntries(groups().map((g) => [g.label, g.tiles.map((t) => t.key)]));
    assert.deepEqual([core.Writing, core.Drawing, core.Media], [['text', 'pill', 'table', 'counter'], ['shape', 'icon'], ['image', 'video', 'audio']]);
  });

  test("its tile shows the glyph and the hint its definition gives, drags as an element of its type, and a click adds a new one as its definition makes it", () => {
    const tile = () => groups().find((g) => g.label === 'Kit')!.tiles.find((t) => t.key === 'test.form')!;
    assert.equal(tile().props.title, 'One field of every kind\nDrag onto the stage, or click to add in the middle');
    assert.equal(elementsIn(tile().props.children as React.ReactNode)[0].props.children, 'F');
    // One with neither: a plain diamond, and only how to place it.
    const plain = groups().find((g) => g.label === 'More')!.tiles.find((t) => t.key === 'test.tile')!;
    assert.equal(plain.props.title, 'Drag onto the stage, or click to add in the middle');
    assert.equal(elementsIn(plain.props.children as React.ReactNode)[0].props.children, '◇');
    const sent: Record<string, string> = {};
    (tile().props.onDragStart as (e: unknown) => void)({ dataTransfer: { setData: (k: string, v: string) => (sent[k] = v), effectAllowed: '' } });
    assert.deepEqual(Object.values(sent).map((v) => JSON.parse(v)), [{ kind: 'element', type: 'test.form' }]);
    const lesson = {
      version: 2, id: 'T1', title: 'T1', script: 'x.md', fps: 30, width: 1920, height: 1080, wpm: 150, order: ['s1'],
      scenes: { s1: { title: 'S1', background: { kind: 'color' }, camera: [], cues: {}, elements: [], timing: { source: 'clock', frames: {}, end: 300, words: 0 } } },
      video: { defaultTransition: { kind: 'cut' }, transitions: {}, exclude: [], outro: false, inserts: [], endsFade: 0 },
    } as unknown as LessonDoc;
    const was = useStore.getState().doc;
    useStore.setState({ doc: { ...was, lesson }, lessonId: 'T1', sceneId: 's1', mode: 'stage', frame: 0, parked: null, baseEdit: false, selection: [], past: [], future: [], home: false } as never);
    try {
      (tile().props.onClick as () => void)();
      const [made] = useStore.getState().doc.lesson!.scenes.s1.elements as unknown as Record<string, unknown>[];
      assert.deepEqual([made.type, made.title, made.rows, made.w, made.h], ['test.form', 'Title', [{ label: 'One' }], 600, 300]);
      assert.deepEqual(useStore.getState().selection, [made.id]);
    } finally {
      useStore.setState({ doc: was, lessonId: null, sceneId: null, selection: [], past: [], future: [] } as never);
    }
  });
});
