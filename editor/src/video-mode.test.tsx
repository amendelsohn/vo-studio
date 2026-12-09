// Video mode: its scene list and Render scene (the scene Render scene renders is the one marked in the list, the one
// last clicked there), its seams, the outro (a coded clip a plugin registered, which a video names or doesn't), the
// render buttons and the project's exporters. Run:
//   node scripts/test.mjs editor/src/video-mode.test.tsx
import './test-browser';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { sceneComp, videoComp } from '../../src/doc/comp-id';
import { flowOf, videoDuration } from '../../src/doc/flow';
import { installProject } from '../../src/plugin/registry';
import { parseScript } from '../shared/script-md';
import { newLesson, syncLesson } from '../shared/sync';
import { api, type Job, type ProjectInfo } from './api';
import { ClipRow, Still, VideoMode, outroRow, seamText, wheelSideways } from './modes/VideoMode';
import { useStore } from './store';
import { elementsIn, mountComponent } from './test-hooks';
import { END_CLIP, END_CLIP_FRAMES, installClipProject } from './test-plugin';

// A project with one coded clip, "End screen". A new video in it ends on no clip until it names one.
installClipProject();
const OUTRO = `comp:${END_CLIP}`;

const script = parseScript('# T\n\n## S1 · One %%scene:one%%\n\nThe first scene, read.\n\n## S2 · Two %%scene:two%%\n\nThe second scene, next.\n');
const lesson = newLesson({ id: 'L', title: 'L', script: 'x.md' });
syncLesson(lesson, script, () => undefined);
// This one ends on the clip, but where a test says otherwise.
lesson.video.outro = END_CLIP;

const project = (more: Partial<ProjectInfo> = {}): ProjectInfo => ({ name: 'Demo', plugins: [], importers: [], exporters: [], approvals: false, obsidian: null, locked: false, git: false, ...more });

/** Video mode with `sceneId` current (last opened in Stage, or clicked in the list), as a server render draws it. */
const video = (sceneId: string, more: Record<string, unknown> = {}) => {
  Object.assign(useStore.getInitialState(), { doc: { ...useStore.getState().doc, lesson, script }, lessonId: 'L', sceneId, mode: 'video', project: null, ...more });
  return renderToStaticMarkup(<VideoMode />);
};
/** What an element draws inside it: a clip row's own elements (ClipRow is a memo with no hooks, called as is), else its children. */
const inside = (n: { type?: unknown; props?: { children?: unknown } }): unknown =>
  n.type === ClipRow ? (ClipRow as unknown as { type: (p: unknown) => unknown }).type(n.props) : n.props?.children;
/** The scene titles of the clips marked current. */
const marked = (html: string) => [...html.matchAll(/<div class="clip active"[\s\S]*?<div style="font-size:12px[^>]*>([^<]*)</g)].map((m) => m[1]);
/** The scene Render scene names, in its one line ("Render S2 · Two · 1920×1080", cut with … if it must) and its tooltip whole. */
const renderScene = (html: string) => {
  const m = /title="Render scene “([^”]*)” at 1920×1080"[^>]*>Render (.*?) · 1920×1080</.exec(html);
  if (m) assert.equal(m[2], m[1], 'the button names the scene its tooltip does');
  return m?.[1];
};
/** The elements VideoMode returns (a server render has no DOM to click): called inside a component's render, its hooks run as they would there. */
const grab = (): unknown => {
  let tree: unknown;
  const Grab = () => ((tree = VideoMode({})), null);
  renderToStaticMarkup(<Grab />);
  return tree;
};

describe('Video mode', () => {
  test('marks the scene Render scene renders in the list', () => {
    for (const [id, title] of [
      ['one', 'S1 · One'],
      ['two', 'S2 · Two'],
    ]) {
      const html = video(id);
      assert.equal(renderScene(html), title);
      assert.deepEqual(marked(html), [title]);
    }
  });

  test('clicking a scene in the list makes it the one Render scene renders', () => {
    video('one');
    type Props = { className?: string; onClick?: () => void; children?: unknown };
    const clips: Props[] = [];
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(walk);
      const props = (n as { props?: Props } | null)?.props;
      if (!props) return;
      if (/^clip\b/.test(props.className ?? '')) clips.push(props);
      walk(inside(n as object));
    };
    walk(grab());
    assert.equal(clips.length, 3, 'two scenes and the outro');
    useStore.setState({ sceneId: 'one' });
    clips[1].onClick?.();
    assert.equal(useStore.getState().sceneId, 'two');
    assert.equal(renderScene(video(useStore.getState().sceneId!)), 'S2 · Two');
  });

  test("a seam set to a transition that plays as a cut, the outgoing scene's held tail under 2 frames, says why", () => {
    const why = /cut: S1 · One's tail is too short/;
    assert.doesNotMatch(video('one').replace(/&#x27;/g, "'"), why);
    const was = lesson.scenes.one.tail;
    lesson.scenes.one.tail = 1;
    try {
      assert.match(video('one').replace(/&#x27;/g, "'"), why);
    } finally {
      lesson.scenes.one.tail = was;
    }
  });

  test('an insert whose scene is left out says where it plays now', () => {
    const was = structuredClone(lesson.video);
    try {
      lesson.video.inserts = [{ id: 'cold', ref: 'comp:demo.cold-open', before: 'one' }];
      assert.doesNotMatch(video('one'), / is out: plays /);
      lesson.video.exclude = ['one'];
      assert.match(video('one'), /S1 · One is out: plays before S2 · Two/);
      lesson.video.inserts[0].before = 'two';
      lesson.video.exclude = ['two'];
      assert.match(video('one'), /S2 · Two is out: plays at the end/);
    } finally {
      lesson.video = was;
    }
  });

  test("a seam's length typed is one undo step, each seam's and field's its own", () => {
    type Seam = { to?: string; t?: { kind: string; dur: number }; onChange?: (t: unknown, field?: string) => void; children?: unknown };
    // The seams' editors, from the elements VideoMode returns, as the clips are found above.
    const seams = () => {
      const out: Seam[] = [];
      const walk = (n: unknown): void => {
        if (Array.isArray(n)) return n.forEach(walk);
        const props = (n as { props?: Seam } | null)?.props;
        if (!props) return;
        if (props.to && props.onChange) out.push(props);
        walk(inside(n as object));
      };
      walk(grab());
      return out;
    };
    const l = structuredClone(lesson);
    l.video.defaultTransition = { kind: 'fade', dur: 12 };
    useStore.setState({ doc: { ...useStore.getState().doc, lesson: l, script }, lessonId: 'L', sceneId: 'one', mode: 'video', past: [], future: [], lastCoalesce: null });
    const steps = () => useStore.getState().past.length;
    const type = (to: string, field: string, t: { kind: string; dur: number }) => seams().find((x) => x.to === to)!.onChange!(t, field);
    type('S2 · Two', 'dur', { kind: 'fade', dur: 1 });
    type('S2 · Two', 'dur', { kind: 'fade', dur: 18 });
    assert.equal(steps(), 1);
    assert.equal(useStore.getState().doc.lesson!.video.transitions.two.dur, 18);
    type('S2 · Two', 'kind', { kind: 'dip', dur: 18 });
    assert.equal(steps(), 2, 'another field: its own step');
    // The seam into the outro is kept under the clip's ref.
    type('End screen', 'dur', { kind: 'fade', dur: 9 });
    assert.equal(steps(), 3, 'another seam: its own step');
    assert.equal(useStore.getState().doc.lesson!.video.transitions[OUTRO].dur, 9);
  });

  test("each seam is a chip naming its kind and length, its title the clips it joins, its controls a click away", () => {
    const html = video('one').replace(/&#x27;/g, "'");
    const chips = [...html.matchAll(/<button class="seam-chip([^"]*)"[^>]*title="([^"]*)"[^>]*>([^<]*)</g)].map((m) => ({ cls: m[1], title: m[2], text: m[3] }));
    assert.deepEqual(
      chips.map((c) => c.title.split(':')[0]),
      ['The seam from S1 · One into S2 · Two', 'The seam from S2 · Two into End screen'],
    );
    const d = lesson.video.defaultTransition;
    assert.deepEqual(
      chips.map((c) => c.text),
      [seamText(d), seamText(d)],
    );
    // Neither is set by hand, and no popover is open until one is clicked.
    assert.deepEqual(
      chips.map((c) => c.cls),
      ['', ''],
    );
    assert.doesNotMatch(html, /seam-pop/);
    assert.equal(seamText({ kind: 'cut', dur: 0 }), 'cut');
    assert.equal(seamText({ kind: 'fade', dur: 12 }), 'fade 12');
    assert.equal(seamText({ kind: 'slide', dur: 15, direction: 'from-left' }), 'slide → 15');
  });

  test('a scene left out keeps the seam column before it, empty, so its box and those after it stay where they were', () => {
    // Each seam column's title: a seam's, inside its editor, or the empty column's.
    const columns = (html: string) =>
      [...html.matchAll(/<div class="seam"[^>]*>(?:<button class="seam-chip[^"]*"[^>]*title="The seam from [^"]*? into ([^":]*):|<div class="hint seam-none"[^>]*>([^<]*)<\/div>)/g)].map((m) =>
        m[1] ? `into ${m[1]}` : m[2],
      );
    assert.deepEqual(columns(video('one')), ['into S2 · Two', 'into End screen']);
    const was = lesson.video.exclude;
    try {
      lesson.video.exclude = ['two'];
      assert.deepEqual(columns(video('one')), ['out', 'into End screen']);
      // The first scene left out: the second plays first, with no seam into it, in the same column.
      lesson.video.exclude = ['one'];
      assert.deepEqual(columns(video('two')), ['first', 'into End screen']);
    } finally {
      lesson.video.exclude = was;
    }
  });

  test('nothing in the cut: no player, a plain line saying why, and the video renders off saying so', () => {
    const was = structuredClone(lesson.video);
    // The player (it draws its audio tags, even server side), and each of the video's render buttons with its disabled flag and title.
    const player = (html: string) => /<audio preload=/.test(html);
    const renders = (html: string) =>
      [...html.matchAll(/<button([^>]*)>Render video · (preview|master) [^<]*<\/button>/g)].map((m) => [m[2], /\bdisabled=""/.test(m[1]), /title="([^"]*)"/.exec(m[1])?.[1] ?? null]);
    try {
      let html = video('one');
      assert.ok(player(html));
      assert.deepEqual(renders(html), [['preview', false, null], ['master', false, 'The publish render. Several minutes for a ten-minute video.']]);
      lesson.video.exclude = ['one', 'two'];
      lesson.video.outro = null;
      html = video('one');
      const why = 'Nothing is in the video: every scene is left out and it has no outro.';
      assert.ok(!player(html));
      assert.match(html, /Nothing is in the video: every scene is left out and it has no outro\. Tick “in” on a scene below to put it back\./);
      assert.match(html, /nothing in the video/);
      assert.doesNotMatch(html, /0:00(\.00)? · 0 clips/);
      assert.deepEqual(renders(html), [['preview', true, why], ['master', true, why]]);
      // Render scene renders the scene on its own, cut or not, and the storyboard every scene: those stay on.
      assert.match(html, /<button(?![^>]*disabled)[^>]*title="Render scene[^>]*>Render [^<]* · 1920×1080</);
      assert.match(html, /<button(?![^>]*disabled)[^>]*>Export storyboard/);
      // The outro back on: it plays, so the player is back.
      lesson.video.outro = END_CLIP;
      assert.ok(player(video('one')));
    } finally {
      lesson.video = was;
    }
  });

  test('Video opens with every clip\'s box empty and the same size: the stills are drawn after it paints', () => {
    const html = video('one');
    const thumbs = [...html.matchAll(/<div class="thumb">(.*?)<\/div><div style="font-size:12px/g)].map((m) => m[1]);
    assert.deepEqual(thumbs, ['', '', ''], 'two scenes and the outro, nothing drawn in them yet');
    assert.doesNotMatch(html, /data-test-end/);
  });

  test("the outro's clip shows the clip as it stands 70% in, as a scene's still does, not its first frame", () => {
    // What each clip's Still draws once it is shown, from the elements VideoMode returns: the outro's is the last.
    video('one');
    const stills: React.ReactNode[] = [];
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(walk);
      const el = n as { type?: unknown; props?: { children?: unknown } } | null;
      if (!el?.props) return;
      if (el.type === Still) stills.push(el.props.children as React.ReactNode);
      else walk(inside(el));
    };
    walk(grab());
    assert.equal(stills.length, 3, 'two scenes and the outro');
    const outro = renderToStaticMarkup(<>{stills[2]}</>);
    assert.match(outro, new RegExp(`data-test-end="${Math.floor(END_CLIP_FRAMES * 0.7)}"`));
  });
});

/** The clip rows VideoMode draws, as the strip gives them to ClipRow. */
type Row = Record<string, unknown> & { rowRef: string; inVideo: boolean; title: string; actions: { toggle: (ref: string) => void } };
const rowsIn = (out: React.ReactNode) => elementsIn(out).filter((e) => e.type === ClipRow).map((e) => e.props as Row);

describe('the outro', () => {
  /** Video open on a copy of the video, as saved with `outro`. */
  const open = (outro: string | null) => {
    const l = structuredClone(lesson);
    l.video.outro = outro;
    useStore.setState({ doc: { ...useStore.getState().doc, lesson: l, script }, lessonId: 'L', sceneId: 'one', mode: 'video', past: [], future: [], lastCoalesce: null });
    return l;
  };
  const now = () => useStore.getState().doc.lesson!;
  afterEach(() => installClipProject());

  test('a new video ends on no clip, unless the project names one for its videos', () => {
    assert.equal(newLesson({ id: 'N', title: 'N', script: 'n.md' }).video.outro, null);
    installClipProject({ outro: END_CLIP });
    assert.equal(newLesson({ id: 'N', title: 'N', script: 'n.md' }).video.outro, END_CLIP);
  });

  test('a video with no outro still lists the clip it would end on, out of the video: its tick puts it in, and takes it out again', () => {
    const l = open(null);
    assert.deepEqual(flowOf(l).map((c) => c.ref), ['one', 'two']);
    const m = mountComponent(VideoMode, {});
    const rows = () => (m.rerender({}), rowsIn(m.out));
    assert.deepEqual(rows().map((r) => [r.rowRef, r.inVideo, r.title]), [['one', true, 'S1 · One'], ['two', true, 'S2 · Two'], [OUTRO, false, 'End screen']]);
    const before = videoDuration(now());
    rows()[2].actions.toggle(OUTRO);
    assert.equal(now().video.outro, END_CLIP);
    assert.deepEqual(flowOf(now()).map((c) => c.ref), ['one', 'two', OUTRO]);
    assert.equal(rows()[2].inVideo, true);
    // It is that much longer, less the seam into the clip.
    const seam = now().video.defaultTransition.dur;
    assert.equal(videoDuration(now()), before + END_CLIP_FRAMES - seam);
    // One undo step.
    assert.equal(useStore.getState().past.length, 1);
    rows()[2].actions.toggle(OUTRO);
    assert.equal(now().video.outro, null);
    assert.equal(rows()[2].inVideo, false);
    m.unmount();
  });

  test("the row is the video's own clip where it names one; else the project's; else the first a plugin registered", () => {
    const other = { id: 'demo.credits', label: 'Credits', component: () => null, durationInFrames: 60 };
    installClipProject({ plugins: [{ name: 'demo', clips: [other] }] });
    assert.equal(outroRow(open(null)), OUTRO);
    assert.equal(outroRow(open('demo.credits')), 'comp:demo.credits');
    installClipProject({ outro: 'demo.credits', plugins: [{ name: 'demo', clips: [other] }] });
    assert.equal(outroRow(open(null)), 'comp:demo.credits');
    assert.equal(outroRow(open(END_CLIP)), OUTRO);
  });

  test('a project with no coded clip has no outro row, and nothing to insert', () => {
    installProject({});
    const l = open(null);
    assert.equal(outroRow(l), null);
    const m = mountComponent(VideoMode, {});
    assert.deepEqual(rowsIn(m.out).map((r) => r.rowRef), ['one', 'two']);
    const insert = elementsIn(m.out).find((e) => e.props.className === 'insert-group')!;
    assert.deepEqual(insert.props.style, { display: 'none' });
    m.unmount();
    // With one, it is offered as an insert while the video doesn't end on it.
    installClipProject();
    const offered = () => {
      const v = mountComponent(VideoMode, {});
      const group = elementsIn(v.out).find((e) => e.props.className === 'insert-group')!;
      const out = { shown: group.props.style === undefined, clips: elementsIn(group.props.children as React.ReactNode).filter((e) => e.type === 'option' && e.key === END_CLIP).length };
      v.unmount();
      return out;
    };
    assert.deepEqual(offered(), { shown: true, clips: 1 });
    open(END_CLIP);
    assert.deepEqual(offered(), { shown: false, clips: 0 });
  });
});

describe('renders and exports', () => {
  const was = { render: api.render, job: api.job, jobs: api.jobs, runExporter: api.runExporter, store: useStore.getState() };
  let flashes: string[] = [];
  afterEach(() => {
    Object.assign(api, { render: was.render, job: was.job, jobs: was.jobs, runExporter: was.runExporter });
    useStore.setState({ flash: was.store.flash, saveNow: was.store.saveNow, trackJob: was.store.trackJob, jobs: [], project: null });
    flashes = [];
  });
  /** Video open on a copy of the video, the store's saves and jobs stood in for, and its buttons by their words. */
  const open = (more: { width?: number; height?: number; exclude?: string[]; outro?: string | null } = {}, info: ProjectInfo | null = null) => {
    const l = structuredClone(lesson);
    Object.assign(l, { width: more.width ?? l.width, height: more.height ?? l.height });
    Object.assign(l.video, { exclude: more.exclude ?? [], outro: more.outro === undefined ? l.video.outro : more.outro });
    api.jobs = async () => ({ jobs: [] });
    useStore.setState({
      doc: { ...useStore.getState().doc, lesson: l, script },
      lessonId: 'L',
      sceneId: 'two',
      mode: 'video',
      jobs: [],
      project: info,
      flash: (m: string) => void flashes.push(m),
      saveNow: async () => undefined,
      trackJob: () => undefined,
    });
    const m = mountComponent(VideoMode, {});
    const words = (e: React.ReactElement<Record<string, unknown>>) => [e.props.children].flat(3).filter((c) => typeof c === 'string').join('');
    const buttons = () => elementsIn(m.out).filter((e) => e.type === 'button');
    return { m, buttons, words, button: (label: string) => buttons().find((e) => words(e) === label) };
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  test("the render buttons name the frame each renders: the video's own for the preview and a scene, the master's for the publish render", () => {
    const wide = open();
    assert.ok(wide.button('Render video · preview 1920×1080'));
    assert.ok(wide.button('Render video · master 2560×1440'));
    assert.equal(wide.button('Render S2 · Two · 1920×1080')!.props.title, 'Render scene “S2 · Two” at 1920×1080');
    wide.m.unmount();
    // A video framed upright says so on each.
    const tall = open({ width: 1080, height: 1920 });
    assert.ok(tall.button('Render video · preview 1080×1920'));
    assert.ok(tall.button('Render video · master 1440×2560'));
    assert.equal(tall.button('Render S2 · Two · 1080×1920')!.props.title, 'Render scene “S2 · Two” at 1080×1920');
    tall.m.unmount();
  });

  test('each render button saves, then starts the render of its composition, and says when it is done', async () => {
    const asked: [string, boolean | undefined][] = [];
    const job = (label: string, status: Job['status']): Job => ({ id: `j-${label}`, kind: 'render', label, status, progress: 1, started: 0 }) as Job;
    api.render = async (comp, anyway) => (asked.push([comp, anyway]), job(`Render ${comp}`, 'running'));
    api.job = async (id) => job(id.slice(2), 'done');
    const v = open();
    for (const label of ['Render video · preview 1920×1080', 'Render video · master 2560×1440', 'Render S2 · Two · 1920×1080']) {
      (v.button(label)!.props.onClick as () => void)();
      for (let i = 0; i < 5; i++) await settle();
    }
    assert.deepEqual(asked, [[videoComp('L'), undefined], [videoComp('L', true), undefined], [sceneComp('L', 'two'), undefined]]);
    assert.deepEqual(flashes, [videoComp('L'), videoComp('L', true), sceneComp('L', 'two')].map((c) => `Render ${c} is done: open it from Jobs below.`));
    v.m.unmount();
  });

  test("Export lists the project's exporters, one button each: a click runs it for this video and says what it wrote, or why it failed", async () => {
    const exporters = [{ id: 'srt', label: 'Subtitles (.srt)' }, { id: 'demo.chapters', label: 'Chapters' }];
    const ran: [string, string][] = [];
    api.runExporter = async (id, video) => {
      ran.push([id, video]);
      if (id === 'demo.chapters') throw new Error('no scene has a title');
      return { files: ['out/export/L.srt', 'out/export/L.vtt'], urls: ['/out/export/L.srt', null] };
    };
    const v = open({}, project({ exporters }));
    // Under the Export heading, after the renders and the storyboard, in the order the project lists them.
    const all = elementsIn(v.m.out);
    const heading = all.findIndex((e) => e.type === 'h3' && v.words(e) === 'Export');
    assert.equal(all[heading].props.title, 'Files made from the video as saved, in out/export/ in the project');
    const labels = v.buttons().map(v.words);
    assert.deepEqual(labels.slice(labels.indexOf('Export storyboard') + 1, labels.indexOf('Export storyboard') + 3), ['Subtitles (.srt)', 'Chapters']);
    assert.ok(all.indexOf(v.button('Subtitles (.srt)')!) > heading);
    assert.equal(v.button('Subtitles (.srt)')!.props.disabled, false);
    (v.button('Subtitles (.srt)')!.props.onClick as () => void)();
    await settle();
    (v.button('Chapters')!.props.onClick as () => void)();
    await settle();
    assert.deepEqual(ran, [['srt', 'L'], ['demo.chapters', 'L']]);
    assert.deepEqual(flashes, ['Wrote out/export/L.srt, out/export/L.vtt', 'Chapters failed: no scene has a title']);
    // What it wrote stays listed under the buttons: a link to each file the editor serves, the name alone for another.
    v.m.rerender({});
    const shown = elementsIn(v.m.out).filter((e) => (e.type === 'a' || e.type === 'span') && /^out\/export\//.test(v.words(e)));
    assert.deepEqual(
      shown.map((e) => [e.type, v.words(e), e.props.href ?? null]),
      [
        ['a', 'out/export/L.srt', '/out/export/L.srt'],
        ['span', 'out/export/L.vtt', null],
      ],
    );
    v.m.unmount();
  });

  test('with nothing in the video its exports are off, saying why; a project with no exporter has the heading and no button', () => {
    const exporters = [{ id: 'srt', label: 'Subtitles (.srt)' }];
    const empty = open({ exclude: ['one', 'two'], outro: null }, project({ exporters }));
    const b = empty.button('Subtitles (.srt)')!;
    assert.deepEqual([b.props.disabled, b.props.title], [true, 'Nothing is in the video: every scene is left out and it has no outro.']);
    empty.m.unmount();
    for (const info of [null, project()]) {
      const none = open({}, info);
      const labels = none.buttons().map(none.words);
      assert.ok(elementsIn(none.m.out).some((e) => e.type === 'h3' && none.words(e) === 'Export'));
      assert.equal(labels.at(labels.indexOf('Export storyboard') + 1), undefined, labels.join(' | '));
      none.m.unmount();
    }
  });
});

describe("the clip strip's rows", () => {
  /** A video of `n` scenes, s1 to sn, and Video open on it. */
  const open = (n: number) => {
    const md = Array.from({ length: n }, (_, k) => `## S${k + 1} · Scene ${k + 1} %%scene:s${k + 1}%%\n\nScene ${k + 1} says a few words here.\n`).join('\n');
    const sc = parseScript(`# T\n\n${md}`);
    const l = newLesson({ id: 'L', title: 'L', script: 'x.md' });
    syncLesson(l, sc, () => undefined);
    const st = { doc: { ...useStore.getState().doc, lesson: l, script: sc }, lessonId: 'L', sceneId: 's1', mode: 'video' as const, save: 'saved' as const };
    Object.assign(useStore.getInitialState(), st);
    useStore.setState(st);
  };
  /** The rows whose props differ, `actions` (one object for the life of Video) included: those the memo draws again. */
  const redrawn = (a: Row[], b: Row[]) => b.filter((r, k) => Object.keys({ ...r, ...a[k] }).some((key) => !Object.is(r[key], a[k]?.[key]))).map((r) => r.rowRef);
  const lesson = () => useStore.getState().doc.lesson!;
  const setLesson = (l: ReturnType<typeof lesson>) => useStore.setState({ doc: { ...useStore.getState().doc, lesson: l } });

  test("a change that isn't a row's leaves its props as they were, so the memo skips it", () => {
    open(6);
    const m = mountComponent(VideoMode, {});
    let was = rowsIn(m.out);
    assert.deepEqual(
      was.map((r) => r.rowRef),
      ['s1', 's2', 's3', 's4', 's5', 's6', OUTRO],
    );
    const step = (f: () => void) => {
      f();
      m.rerender({});
      const now = rowsIn(m.out);
      const out = redrawn(was, now);
      was = now;
      return out;
    };
    // A save's status: Video draws again, no row does.
    assert.deepEqual(
      step(() => useStore.setState({ save: 'saving' })),
      [],
    );
    // A scene's title: its row, and the next one, whose seam names it.
    assert.deepEqual(
      step(() => setLesson({ ...lesson(), scenes: { ...lesson().scenes, s3: { ...lesson().scenes.s3, title: 'S3 · Renamed' } } })),
      ['s3', 's4'],
    );
    // A scene left out: the rows before it stay as they were.
    const out = step(() => setLesson({ ...lesson(), video: { ...lesson().video, exclude: ['s4'] } }));
    assert.deepEqual(
      out.filter((r) => ['s1', 's2', 's3'].includes(r)),
      [],
    );
    assert.ok(out.includes('s4') && out.includes('s5'));
    // Another scene made current: its row and the one it leaves.
    assert.deepEqual(
      step(() => useStore.setState({ sceneId: 's2' })),
      ['s1', 's2'],
    );
    m.unmount();
  });

  test('a long video opens Video with its first 12 rows, and the rest come once it has painted', () => {
    const g = globalThis as Record<string, unknown>;
    const frames: (() => void)[] = [];
    g.requestAnimationFrame = (f: () => void) => frames.push(f);
    g.cancelAnimationFrame = () => undefined;
    try {
      open(20);
      const m = mountComponent(VideoMode, {});
      assert.equal(rowsIn(m.out).length, 12);
      assert.equal(frames.length, 1);
      m.act(() => frames.shift()!());
      assert.equal(rowsIn(m.out).length, 21, 'twenty scenes and the outro');
      // A short one draws every row at once.
      open(8);
      const short = mountComponent(VideoMode, {});
      assert.equal(rowsIn(short.out).length, 9);
      m.unmount();
      short.unmount();
    } finally {
      delete g.requestAnimationFrame;
      delete g.cancelAnimationFrame;
    }
  });
});

describe("the clip strip's wheel", () => {
  /** A strip `width` wide holding `content`, its wheel listener as wheelSideways adds it. */
  const strip = (width: number, content: number) => {
    let on: ((e: WheelEvent) => void) | undefined;
    const el = {
      clientWidth: width,
      scrollWidth: content,
      scrollLeft: 0,
      addEventListener: (_: string, f: (e: WheelEvent) => void, o: AddEventListenerOptions) => {
        assert.equal(o.passive, false);
        on = f;
      },
      removeEventListener: () => (on = undefined),
    };
    const off = wheelSideways(el as unknown as HTMLElement);
    const wheel = (w: Partial<WheelEvent>) => {
      let prevented = false;
      on!({ deltaX: 0, deltaY: 0, deltaMode: 0, shiftKey: false, ctrlKey: false, preventDefault: () => (prevented = true), ...w } as WheelEvent);
      return prevented;
    };
    return { el, wheel, off, listening: () => !!on };
  };

  test('a plain wheel scrolls it sideways, by lines and pages too', () => {
    const s = strip(800, 3000);
    assert.equal(s.wheel({ deltaY: 100 }), true);
    assert.equal(s.el.scrollLeft, 100);
    s.wheel({ deltaY: 3, deltaMode: 1 });
    assert.equal(s.el.scrollLeft, 148);
    s.wheel({ deltaY: -1, deltaMode: 2 });
    assert.equal(s.el.scrollLeft, -652);
  });

  test("a sideways swipe, Shift, Ctrl, or a strip that fits keeps the browser's own", () => {
    const s = strip(800, 3000);
    assert.equal(s.wheel({ deltaX: 40, deltaY: 10 }), false);
    assert.equal(s.wheel({ deltaY: 100, shiftKey: true }), false);
    assert.equal(s.wheel({ deltaY: 100, ctrlKey: true }), false);
    assert.equal(s.el.scrollLeft, 0);
    assert.equal(strip(800, 800).wheel({ deltaY: 100 }), false);
  });

  test('at the end it is turned towards, the wheel scrolls the page', () => {
    const s = strip(800, 3000);
    assert.equal(s.wheel({ deltaY: -100 }), false);
    assert.equal(s.el.scrollLeft, 0);
    s.el.scrollLeft = 2200;
    assert.equal(s.wheel({ deltaY: 100 }), false);
    assert.equal(s.el.scrollLeft, 2200);
    assert.equal(s.wheel({ deltaY: -100 }), true);
    assert.equal(s.el.scrollLeft, 2100);
  });

  test('its cleanup takes the listener off', () => {
    const s = strip(800, 3000);
    s.off!();
    assert.equal(s.listening(), false);
  });
});
