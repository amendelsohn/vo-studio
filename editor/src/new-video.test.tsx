// The New video dialog: an empty script made from a title, an id and a folder, or, in a project whose plugins bring
// importers, a script one of them makes from text pasted in or a file picked. Run:
//   node scripts/test.mjs editor/src/new-video.test.tsx
import './test-browser';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import { parseScript, scenesOf } from '../shared/script-md';
import { newLesson, syncLesson } from '../shared/sync';
import { api, type LessonMeta, type ProjectInfo } from './api';
import { NewLesson } from './App';
import { useStore } from './store';
import { elementsIn, mountComponent } from './test-hooks';

const meta = (id: string, dir: string): LessonMeta => ({ id, title: 'T', script: `scripts/${dir ? `${dir}/` : ''}${id} T.md`, dir, staged: true });
const IMPORTERS: ProjectInfo['importers'] = [
  { id: 'demo.outline', label: 'An outline', hint: 'One line a scene: its heading, then what is said.', accept: ['.txt', '.md'] },
  { id: 'demo.plain', label: 'Plain text' },
];
const project = (more: Partial<ProjectInfo> = {}): ProjectInfo => ({ name: 'Demo', plugins: [], importers: [], exporters: [], approvals: false, obsidian: null, locked: false, git: false, ...more });

const was = { createLesson: api.createLesson, runImporter: api.runImporter, lessons: api.lessons, store: useStore.getState() };
/** What the dialog asked the server for, and the videos the store was told to open. */
let created: { id?: string; title: string; dir: string }[] = [];
let imported: [string, { text: string; fileName?: string; videoId?: string; title?: string }][] = [];
let opened: [string | null, string][] = [];
let closed = 0;
beforeEach(() => {
  created = [];
  imported = [];
  opened = [];
  closed = 0;
  api.createLesson = async (b) => (created.push(b), meta(b.id || 'made', b.dir));
  api.runImporter = async (id, input) => (imported.push([id, input]), { lesson: 'T7', script: 'scripts/T7 Imported.md' });
  api.lessons = async () => ({ lessons: [meta('T7', '')] });
  // The store opens the video made as the server has it: a script of one scene with only its heading.
  useStore.setState({
    lessons: [],
    lessonId: null,
    project: null,
    openAt: (async (id: string | null, mode: string) => {
      opened.push([id, mode]);
      const script = parseScript('# Made\n\n## S1 · Opening %%scene:opening%%\n');
      const lesson = newLesson({ id: id ?? 'x', title: 'Made', script: 'x.md' });
      syncLesson(lesson, script, () => undefined);
      useStore.setState({ doc: { ...useStore.getState().doc, lesson, script }, lessonId: id, past: [], future: [] });
    }) as never,
  });
});
afterEach(() => {
  Object.assign(api, { createLesson: was.createLesson, runImporter: was.runImporter, lessons: was.lessons });
  useStore.setState({ lessons: was.store.lessons, lessonId: was.store.lessonId, project: null, openAt: was.store.openAt, doc: was.store.doc, past: [], future: [] });
});

/** The dialog, with its fields by what they are and its form's submit. */
const dialog = () => {
  const m = mountComponent(NewLesson, { onClose: () => void closed++ });
  const els = () => elementsIn(m.out);
  // The Title and Id fields are the editor's own text fields; the folder a plain input with a list of folders.
  const fields = () => els().filter((e) => 'placeholder' in e.props && typeof e.type === 'function');
  const form = () => els().find((e) => e.type === 'form')!;
  return {
    m,
    els,
    title: () => fields()[0],
    id: () => fields()[1],
    folder: () => els().find((e) => e.props.list === 'dirs')!,
    from: () => els().find((e) => e.type === 'select'),
    source: () => els().find((e) => e.type === 'textarea'),
    file: () => els().find((e) => e.type === 'input' && e.props.type === 'file'),
    error: () => els().find((e) => e.props.className === 'chip bad')?.props.children as string | undefined,
    type: (field: React.ReactElement<Record<string, unknown>>, v: string) => m.act(() => (field.props.onChange as (v: string) => void)(v)),
    pick: (v: string) => m.act(() => (els().find((e) => e.type === 'select')!.props.onChange as (e: unknown) => void)({ target: { value: v } })),
    submit: () => (form().props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault() {} }),
    /** Until the server's answers are in and the dialog has drawn again. */
    settle: async () => {
      for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
      m.rerender({});
    },
  };
};
const blocks = () => scenesOf(useStore.getState().doc.script!)[0].blocks.map((b) => b.kind);

describe('an empty script', () => {
  test('Enter in a field creates: the fields are a form, Create its submit, and a second Enter while it works asks for no second video', async () => {
    let made = () => undefined as void;
    // Answers once told to, so a second submit lands while the first still waits.
    api.createLesson = (b) => {
      created.push(b);
      return new Promise((_, no) => (made = () => no(new Error('stop here'))));
    };
    const d = dialog();
    assert.deepEqual([d.title().props.placeholder, d.id().props.placeholder], ['How bond yields work', 'optional, e.g. E12']);
    d.type(d.title(), 'Scratch');
    d.type(d.id(), ' E9 ');
    const buttons = elementsIn(d.els().find((e) => e.type === 'form')!.props.children as React.ReactNode).filter((e) => e.type === 'button');
    assert.deepEqual(
      buttons.map((b) => b.props.type),
      ['button', 'submit'],
      'Cancel is no submit; Create is',
    );
    d.submit();
    d.submit();
    // The id goes without the spaces typed round it.
    assert.deepEqual(created, [{ id: 'E9', title: 'Scratch', dir: '' }]);
    made();
    // It failed: the dialog stays, says why, and Create works again.
    await d.settle();
    assert.equal(d.error(), 'stop here');
    assert.equal(closed, 0);
    d.submit();
    assert.equal(created.length, 2);
    made();
  });

  test('made, the video is listed, opened in Script with its first scene ready to type in, and the dialog closes', async () => {
    const d = dialog();
    d.type(d.title(), 'Scratch');
    d.submit();
    await d.settle();
    assert.deepEqual(created, [{ id: '', title: 'Scratch', dir: '' }]);
    assert.deepEqual(imported, []);
    assert.deepEqual(useStore.getState().lessons.map((l) => l.id), ['T7']);
    assert.deepEqual(opened, [['made', 'script']]);
    // The empty note and VO paragraph a new scene starts with, which are no undo step.
    assert.deepEqual(blocks(), ['note', 'vo']);
    assert.equal(useStore.getState().past.length, 0);
    assert.equal(closed, 1);
  });

  test('the folder is the one the open video is in, else the top of the scripts folder; a folder typed stays, and the list offers the folders there are', () => {
    useStore.setState({ lessons: [meta('T1', ''), meta('E1', 'Season 2'), meta('E2', 'Season 2'), meta('X1', 'Extras')], lessonId: 'E2' });
    const beside = dialog();
    assert.equal(beside.folder().props.value, 'Season 2');
    // Each folder once, in order; the top of the scripts folder is the field left empty.
    assert.deepEqual(
      beside
        .els()
        .filter((e) => e.type === 'option')
        .map((e) => e.props.value),
      ['Extras', 'Season 2'],
    );
    beside.m.act(() => (beside.folder().props.onChange as (e: unknown) => void)({ target: { value: 'Drafts' } }));
    beside.type(beside.id(), 'E3');
    beside.type(beside.title(), 'Third');
    assert.equal(beside.folder().props.value, 'Drafts');
    beside.submit();
    assert.deepEqual(created, [{ id: 'E3', title: 'Third', dir: 'Drafts' }]);
    for (const open of ['T1', null]) {
      useStore.setState({ lessonId: open });
      const top = dialog();
      assert.deepEqual([top.folder().props.value, top.folder().props.placeholder], ['', 'none (the top of the scripts folder)']);
    }
  });
});

describe("a script made by a plugin's importer", () => {
  test('a project with no importer offers none: no Start from, no Source', () => {
    for (const info of [null, project()]) {
      useStore.setState({ project: info });
      const d = dialog();
      assert.deepEqual([d.from(), d.source(), d.file()], [undefined, undefined, undefined]);
    }
  });

  test('Start from lists an empty script and each importer; one picked shows its Source: its hint, a box to paste into, and a file picker where it takes files', () => {
    useStore.setState({ project: project({ importers: IMPORTERS }) });
    const d = dialog();
    const options = elementsIn(d.from()!.props.children as React.ReactNode).filter((e) => e.type === 'option');
    assert.deepEqual(
      options.map((o) => [o.props.value, o.props.children]),
      [['', 'An empty script'], ['demo.outline', 'An outline'], ['demo.plain', 'Plain text']],
    );
    // An empty script to start with: no Source, and the title is asked for.
    assert.deepEqual([d.from()!.props.value, d.source(), d.title().props.placeholder], ['', undefined, 'How bond yields work']);
    d.pick('demo.outline');
    assert.deepEqual([d.source()!.props.value, d.source()!.props.placeholder], ['', 'Paste it here']);
    assert.ok(d.els().some((e) => e.type === 'p' && e.props.children === 'One line a scene: its heading, then what is said.'));
    assert.equal(d.file()!.props.accept, '.txt,.md');
    // The importer can name the video itself: a title is optional.
    assert.equal(d.title().props.placeholder, 'optional');
    // One that takes no files and gives no hint: the box alone.
    d.pick('demo.plain');
    assert.ok(d.source());
    assert.equal(d.file(), undefined);
    assert.equal(d.els().some((e) => e.type === 'p' && e.props.children === 'One line a scene: its heading, then what is said.'), false);
    // Back to an empty script: the Source goes.
    d.pick('');
    assert.equal(d.source(), undefined);
  });

  test('Create runs the importer on what was pasted, with the id and title only where given, then lists and opens the video it made, as the importer wrote it', async () => {
    useStore.setState({ project: project({ importers: IMPORTERS }) });
    const d = dialog();
    d.pick('demo.outline');
    d.m.act(() => (d.source()!.props.onChange as (e: unknown) => void)({ target: { value: 'Opening\nHello there.' } }));
    assert.equal(d.source()!.props.value, 'Opening\nHello there.');
    d.submit();
    d.submit();
    await d.settle();
    assert.deepEqual(imported, [['demo.outline', { text: 'Opening\nHello there.', videoId: undefined, title: undefined }]]);
    assert.deepEqual(created, [], 'no empty script is made beside it');
    assert.deepEqual(useStore.getState().lessons.map((l) => l.id), ['T7']);
    assert.deepEqual(opened, [['T7', 'script']]);
    // Its scenes are the importer's: the first is not given the paragraphs a new empty script starts with.
    assert.deepEqual(blocks(), []);
    assert.equal(closed, 1);
    // With an id and a title typed, they go too, trimmed.
    const named = dialog();
    named.pick('demo.plain');
    named.m.act(() => (named.source()!.props.onChange as (e: unknown) => void)({ target: { value: 'Words.' } }));
    named.type(named.title(), ' Named ');
    named.type(named.id(), ' E4 ');
    named.submit();
    await named.settle();
    assert.deepEqual(imported[1], ['demo.plain', { text: 'Words.', videoId: 'E4', title: 'Named' }]);
  });

  test("a file picked is read into the box and goes with its name; typed over, it is the box's text again, with no file's name", async () => {
    useStore.setState({ project: project({ importers: IMPORTERS }) });
    const d = dialog();
    d.pick('demo.outline');
    const file = { name: 'outline.txt', text: async () => 'From the file.' };
    d.m.act(() => (d.file()!.props.onChange as (e: unknown) => void)({ target: { files: [file] } }));
    await d.settle();
    assert.equal(d.source()!.props.value, 'From the file.');
    d.submit();
    await d.settle();
    assert.deepEqual(imported[0], ['demo.outline', { text: 'From the file.', fileName: 'outline.txt', videoId: undefined, title: undefined }]);
    // A picker closed with nothing picked changes nothing.
    const again = dialog();
    again.pick('demo.outline');
    again.m.act(() => (again.file()!.props.onChange as (e: unknown) => void)({ target: { files: [] } }));
    again.m.act(() => (again.file()!.props.onChange as (e: unknown) => void)({ target: { files: [file] } }));
    await again.settle();
    again.m.act(() => (again.source()!.props.onChange as (e: unknown) => void)({ target: { value: 'Typed instead.' } }));
    again.submit();
    await again.settle();
    assert.deepEqual(imported[1], ['demo.outline', { text: 'Typed instead.', videoId: undefined, title: undefined }]);
  });

  test('an importer that fails says why in the dialog, which stays open with what was pasted; nothing is opened, and Create works again', async () => {
    useStore.setState({ project: project({ importers: IMPORTERS }) });
    let fail = true;
    api.runImporter = async (id, input) => {
      imported.push([id, input]);
      if (fail) throw new Error('line 3: a scene needs a heading');
      return { lesson: 'T7', script: 'scripts/T7 Imported.md' };
    };
    const d = dialog();
    d.pick('demo.outline');
    d.m.act(() => (d.source()!.props.onChange as (e: unknown) => void)({ target: { value: 'No heading.' } }));
    d.submit();
    await d.settle();
    assert.equal(d.error(), 'line 3: a scene needs a heading');
    assert.deepEqual([closed, opened, d.source()!.props.value], [0, [], 'No heading.']);
    fail = false;
    d.submit();
    await d.settle();
    assert.deepEqual([closed, opened], [1, [['T7', 'script']]]);
  });

  test('back on An empty script, Create makes an empty one: the importer is not run on what was pasted', async () => {
    useStore.setState({ project: project({ importers: IMPORTERS }) });
    const d = dialog();
    d.pick('demo.plain');
    d.m.act(() => (d.source()!.props.onChange as (e: unknown) => void)({ target: { value: 'Pasted.' } }));
    d.pick('');
    d.type(d.title(), 'Plain start');
    d.submit();
    await d.settle();
    assert.deepEqual(imported, []);
    assert.deepEqual(created, [{ id: '', title: 'Plain start', dir: '' }]);
    assert.deepEqual(blocks(), ['note', 'vo']);
  });
});
