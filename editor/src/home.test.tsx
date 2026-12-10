// The homepage: the project's videos listed by the folder their scripts are in; what colour a scene's segment is at
// each step, and what pointing at it says; what the headline and a bar's count count. Run:
//   node scripts/test.mjs editor/src/home.test.tsx
import './test-browser';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import React from 'react';
import type { LeftBehind, LessonStatus, SceneStatus, UnitStatus } from '../server/overview';
import { api, type ProjectInfo } from './api';
import { Bar, Home, STEPS, allVideos } from './modes/Home';
import { useStore } from './store';
import { lessonOrder } from '../shared/script-md';
import { elementsIn, mountComponent, runComponent } from './test-hooks';

const status = (extra: Partial<SceneStatus>): SceneStatus => ({ id: 's2', title: 'S2 · Pricing', written: true, staged: true, voiced: 'none', rendered: 'none', ...extra });
const step = (key: string) => STEPS.find((s) => s.key === key)!;

describe('Staged', () => {
  test('staging that waits on a cue its VO lost is amber, and says which cues', () => {
    assert.equal(step('staged').seg(status({})), 'done');
    const s = status({ waiting: ['intro', 'price'], starting: ['intro', 'price'] });
    assert.equal(step('staged').seg(s), 'stale');
    assert.equal(step('staged').tip(s), "@intro, @price aren't in its VO, so what comes on or moves the camera there never plays: place them from the shelf in Stage");
  });
  test('what leaves, moves or pulses at a cue its VO lacks never plays: its cue merged or it taken out, not placed', () => {
    const pulse = status({ waiting: ['close'] });
    assert.equal(step('staged').seg(pulse), 'stale');
    assert.equal(
      step('staged').tip(pulse),
      "@close isn't in its VO, so what leaves, moves or pulses there, or a part that lands, never plays: merge it into a cue the VO has from the shelf in Stage, or take out what waits on it",
    );
  });
  test("a cue a scene after places (a split leaves those): Merge into previous places it, so it isn't deleted", () => {
    const split = status({ waiting: ['stack', 'blue'], later: [{ cues: ['stack'], scene: 'S3' }, { cues: ['blue'], scene: 'S3', twice: true }] });
    assert.equal(step('staged').seg(split), 'stale');
    assert.equal(
      step('staged').tip(split),
      "@stack is in the next scene's VO, so what leaves, moves or pulses there, or a part that lands, never plays here: Merge into previous (S3's Delete, in Script) places it here; " +
        "@blue is in the VO two scenes on, so what leaves, moves or pulses there, or a part that lands, never plays here: Merge into previous (S3's Delete, twice, in Script) places it here",
    );
    assert.doesNotMatch(step('staged').tip(split), /delete it|take out/);
    // Each kind in its own words.
    assert.equal(
      step('staged').tip(status({ waiting: ['intro', 'stack', 'push'], starting: ['intro'], later: [{ cues: ['stack'], scene: 'S3' }] })),
      "@intro isn't in its VO, so what comes on or moves the camera there never plays: place it from the shelf in Stage; " +
        "@stack is in the next scene's VO, so what leaves, moves or pulses there, or a part that lands, never plays here: Merge into previous (S3's Delete, in Script) places it here; " +
        "@push isn't in its VO, so what leaves, moves or pulses there, or a part that lands, never plays: merge it into a cue the VO has from the shelf in Stage, or take out what waits on it",
    );
  });
});

describe('Voiced', () => {
  test('a take recorded for words the scene no longer has is amber, not a take still to align', () => {
    assert.equal(step('voiced').seg(status({ voiced: 'take' })), 'part');
    const s = status({ voiced: 'stale' });
    assert.equal(step('voiced').seg(s), 'stale');
    assert.match(step('voiced').tip(s), /script changed since the take was recorded/);
  });
});

const scenes = (n: number, extra: Partial<SceneStatus> = {}) => Array.from({ length: n }, (_, i) => status({ id: `s${i}`, ...extra }));
const video = (id: string, title: string, dir: string, more: Partial<LessonStatus> = {}): LessonStatus => ({ id, title, script: `scripts/${dir ? `${dir}/` : ''}${id} ${title}.md`, dir, scenes: scenes(2), ...more });
// The videos as the server lists them: the scripts at the top of the scripts folder, then a group a folder.
const UNITS: UnitStatus[] = [
  { id: 'videos', name: 'Videos', lessons: [video('T1', 'Welcome', '', { scenes: scenes(3, { voiced: 'aligned', rendered: 'current' }) })] },
  { id: 'Season 1', name: 'Season 1', lessons: [video('E1', 'Pilot', 'Season 1', { scenes: scenes(9) }), video('E2', 'Second', 'Season 1', { scenes: [] })] },
  { id: 'Season 1/Extras', name: 'Season 1/Extras', lessons: [video('X1', 'Outtakes', 'Season 1/Extras', { scenes: undefined, error: 'E1 Outtakes.md: not valid Markdown' })] },
];

describe('Counts', () => {
  test('the headline counts every video the project has, whatever folder its script is in, and their scenes', () => {
    const all = allVideos(UNITS);
    assert.deepEqual(all.map((l) => l.id), ['T1', 'E1', 'E2', 'X1']);
    assert.equal(all.flatMap((l) => l.scenes ?? []).length, 12);
  });
  test('the count after a bar says in its tooltip what +N is: the scenes started at that step and not done, light green or amber', () => {
    const lesson = (scenes: SceneStatus[]): LessonStatus => ({ id: 'T1', title: 'A', script: 'a.md', scenes });
    const title = (step: string, scenes: SceneStatus[]) => {
      const out = runComponent(Bar, { lesson: lesson(scenes), step: STEPS.find((s) => s.key === step)! }).out;
      return elementsIn(out).find((e) => typeof e.props.className === 'string' && e.props.className.startsWith('count'))!.props.title;
    };
    const voiced = [status({ voiced: 'aligned' }), status({ voiced: 'take' }), status({ voiced: 'stale' }), status({})];
    assert.equal(
      title('voiced', voiced),
      '1 of 4 scenes voiced. +2: 1 with a take not aligned (light green) and 1 out of step (amber), so not counted as voiced. Point at a segment for why',
    );
    assert.equal(title('written', [status({})]), '1 of 1 scene written');
  });
});

describe('the page', () => {
  const was = { overview: api.overview, store: useStore.getState() };
  afterEach(() => {
    api.overview = was.overview;
    useStore.setState({ project: null, lessonId: was.store.lessonId, mode: was.store.mode, openAt: was.store.openAt, jobs: [] });
  });
  const project = (more: Partial<ProjectInfo> = {}): ProjectInfo => ({ name: 'Demo Channel', plugins: [], importers: [], exporters: [], approvals: false, obsidian: null, locked: false, git: false, ...more });
  const text = (n: React.ReactNode): string =>
    Array.isArray(n) ? n.map(text).join('') : React.isValidElement(n) ? text((n.props as { children?: React.ReactNode }).children) : typeof n === 'string' || typeof n === 'number' ? String(n) : '';
  /** The homepage once the server has answered with `units` (or failed with `units`, an Error). */
  const home = async (units: UnitStatus[] | Error, left: LeftBehind[] = []) => {
    api.overview = async () => {
      if (units instanceof Error) throw units;
      return { vault: '', units, left };
    };
    const m = mountComponent(Home, {});
    const first = text(m.out);
    await new Promise((r) => setTimeout(r, 0));
    m.rerender({});
    return { m, first, els: () => elementsIn(m.out), text: () => text(m.out) };
  };
  /** A video's row, as LessonRow draws it. */
  const row = (el: React.ReactElement<Record<string, unknown>>) => elementsIn(runComponent(el.type as React.FC<object>, el.props).out);

  test('the videos are listed by the folder their scripts are in: a section a folder, named for it with its count, in the order the server gives them', async () => {
    const h = await home(UNITS);
    assert.equal(h.first, 'Loading…');
    const sections = h.els().filter((e) => e.type === 'section');
    assert.deepEqual(
      sections.map((s) => text(elementsIn(s.props.children as React.ReactNode).find((e) => e.type === 'h2'))),
      ['Videos1 video', 'Season 12 videos', 'Season 1/Extras1 video'],
    );
    // Each section's rows are its folder's videos, in order: none is listed under another folder, or twice.
    const rows = (s: React.ReactElement<Record<string, unknown>>) =>
      elementsIn(s.props.children as React.ReactNode)
        .filter((e) => typeof e.type === 'function' && 'l' in e.props)
        .map((e) => (e.props.l as LessonStatus).id);
    assert.deepEqual(sections.map(rows), [['T1'], ['E1', 'E2'], ['X1']]);
    // Each has the steps' column heads over its rows.
    for (const s of sections) assert.deepEqual(elementsIn(s.props.children as React.ReactNode).filter((e) => e.props.className === 'lrow head').map(text), ['WrittenStagedVoicedRenderedVideo']);
    h.m.unmount();
  });

  test('two videos with one id, in two folders, are two rows: a row is its script', async () => {
    const twins: UnitStatus[] = [
      { id: 'a', name: 'a', lessons: [video('T1', 'Welcome', 'a')] },
      { id: 'b', name: 'b', lessons: [video('T1', 'Welcome', 'b')] },
    ];
    const h = await home(twins);
    const keys = h.els().filter((e) => typeof e.type === 'function' && 'l' in e.props).map((e) => e.key);
    assert.deepEqual(keys, ['scripts/a/T1 Welcome.md', 'scripts/b/T1 Welcome.md']);
    h.m.unmount();
  });

  test("the headline names the project and counts its videos and scenes, and how many scenes are at each step", async () => {
    useStore.setState({ project: project() });
    const h = await home(UNITS);
    const head = h.els().find((e) => e.props.className === 'homehead')!;
    assert.equal(text(head), 'Demo Channel4 videos · 12 scenes: 12 written, 12 staged, 3 voiced, 3 rendered');
    h.m.unmount();
    // As the rows count: a take recorded for other words, or not aligned, isn't voiced yet.
    const takes = await home([{ id: 'videos', name: 'Videos', lessons: [video('T1', 'Welcome', '', { scenes: [status({ id: 'a', voiced: 'stale' }), status({ id: 'b', voiced: 'take' }), status({ id: 'c', voiced: 'aligned' })] })] }]);
    assert.match(text(takes.els().find((e) => e.props.className === 'homehead')), /3 scenes: 3 written, 3 staged, 1 voiced, 0 rendered$/);
    takes.m.unmount();
    // Nothing known of the project yet: the editor's own name.
    useStore.setState({ project: null });
    const bare = await home(UNITS);
    assert.match(text(bare.els().find((e) => e.props.className === 'homehead')), /^VO Studio4 videos/);
    bare.m.unmount();
  });

  test('a project with no video says how to make one, and draws no legend; a list that could not be read says why', async () => {
    const none = await home([]);
    assert.match(none.text(), /No videos yet\. \+ in the top bar makes one: a Markdown script in the project's scripts folder, where each ## heading is a scene\./);
    assert.equal(none.els().some((e) => e.props.className === 'legend hint'), false);
    assert.match(none.text(), /0 videos · 0 scenes/);
    none.m.unmount();
    const some = await home(UNITS);
    assert.equal(some.els().some((e) => e.props.className === 'legend hint'), true);
    some.m.unmount();
    const failed = await home(new Error('the server is restarting'));
    assert.equal(failed.text(), "Couldn't read the videos: the server is restarting");
    failed.m.unmount();
  });

  test("a video's row opens it in Script, or goes back to it in the mode it is open in; one whose script could not be read says why in place of its bars", async () => {
    const opened: unknown[][] = [];
    useStore.setState({ lessonId: 'E1', mode: 'stage', openAt: (async (...a: unknown[]) => void opened.push(a)) as never });
    const h = await home(UNITS);
    const rows = h.els().filter((e) => typeof e.type === 'function' && 'l' in e.props);
    const [t1, e1, , x1] = rows.map(row);
    const name = (r: ReturnType<typeof row>) => r.find((e) => e.props.className === 'linkish lname')!;
    assert.equal(name(t1).props.title, 'Welcome: open it in Script');
    (name(t1).props.onClick as () => void)();
    assert.equal(name(e1).props.title, 'Pilot: back to it');
    (name(e1).props.onClick as () => void)();
    assert.deepEqual(opened, [['T1', 'script'], ['E1', 'stage']]);
    assert.deepEqual([t1, e1].map((r) => r.some((e) => e.props.className === 'chip good' && text(e) === 'open')), [false, true]);
    // A bar a step for a video that was read; the reason alone for one that wasn't.
    assert.deepEqual([t1, x1].map((r) => r.filter((e) => e.type === Bar).length), [4, 0]);
    assert.equal(text(x1.find((e) => e.props.className === 'chip bad')), 'E1 Outtakes.md: not valid Markdown');
    h.m.unmount();
  });

  test("a row's renders: a link to the master and to the preview once each is on disk, a faint label until then", async () => {
    const h = await home([{ id: 'videos', name: 'Videos', lessons: [video('T1', 'Welcome', '', { video: { final: 'stale', preview: 'none' } })] }]);
    const r = row(h.els().find((e) => typeof e.type === 'function' && 'l' in e.props)!);
    const states = r.filter((e) => typeof e.props.className === 'string' && e.props.className.startsWith('vstate'));
    assert.deepEqual(
      states.map((e) => [e.type, e.props.className, e.props.title, e.props.href]),
      [
        ['a', 'vstate stale', 'Rendered master: rendered, but the video changed since. Click to open it.', '/out/Ed-T1-Video-master.mp4'],
        ['span', 'vstate none', 'Rendered preview: none yet', undefined],
      ],
    );
    h.m.unmount();
  });

  test('a row links to its script in Obsidian only in a project that names a vault', async () => {
    const link = async () => {
      const h = await home(UNITS);
      const r = row(h.els().filter((e) => typeof e.type === 'function' && 'l' in e.props)[1]);
      h.m.unmount();
      return r.find((e) => e.type === 'a' && e.props.title === 'Open the script in Obsidian')?.props.href;
    };
    useStore.setState({ project: project() });
    assert.equal(await link(), undefined);
    useStore.setState({ project: project({ obsidian: { vault: 'Notes', root: 'scripts' } }) });
    assert.equal(await link(), 'obsidian://open?vault=Notes&file=Season%201%2FE1%20Pilot');
  });

  test("the project's plugins are named under the list, each with what it is in the tooltip; none, no line", async () => {
    useStore.setState({ project: project({ plugins: [{ name: 'charts', version: '1.2.0', description: 'Bar and line charts' }, { name: 'maps' }] }) });
    const h = await home(UNITS);
    const line = h.els().find((e) => typeof e.props.title === 'string' && text(e).startsWith('Plugins:'))!;
    assert.equal(text(line), 'Plugins: charts, maps');
    assert.equal(line.props.title, 'charts 1.2.0: Bar and line charts\nmaps');
    h.m.unmount();
    useStore.setState({ project: project() });
    const bare = await home(UNITS);
    assert.doesNotMatch(bare.text(), /Plugins:/);
    bare.m.unmount();
  });
});

describe('staging left behind', () => {
  test("a sidecar no script claims is named, with the script it was made for and its takes; none, no line", async () => {
    const was = api.overview;
    api.overview = async () => ({ vault: null, units: UNITS, left: [{ id: 'how-yields-work', script: 'scripts/How Yields Work.md', takes: true }, { id: 'old', takes: false }] });
    const m = mountComponent(Home, {});
    await new Promise((r) => setTimeout(r, 0));
    m.rerender({});
    const lines = elementsIn(m.out).filter((e) => e.props.className === 'hint warn left-behind');
    const text = (n: React.ReactNode): string =>
      Array.isArray(n) ? n.map(text).join('') : React.isValidElement(n) ? text((n.props as { children?: React.ReactNode }).children) : typeof n === 'string' || typeof n === 'number' ? String(n) : '';
    assert.deepEqual(lines.map(text), [
      'how-yields-work: no script has this id now, so its staging and takes are left behind (content/videos/how-yields-work.json, public/vo/how-yields-work/). It was made for scripts/How Yields Work.md. Renamed it? A script whose name gives the id how-yields-work picks them up again.',
      'old: no script has this id now, so its staging is left behind (content/videos/old.json). Renamed it? A script whose name gives the id old picks it up again.',
    ]);
    m.unmount();
    api.overview = was;
  });
});

describe('lessonOrder', () => {
  test('videos in order by id, numbers read as numbers', () => {
    assert.deepEqual(['E10', 'intro', 'E2', 'S2E1', 'E1', 'S1E12'].sort(lessonOrder), ['E1', 'E2', 'E10', 'intro', 'S1E12', 'S2E1']);
  });
});
