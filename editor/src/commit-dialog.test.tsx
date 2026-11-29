// The Commit dialog as the author sees it: one dialog with the VO lines that become theirs, the files, the message and
// one Commit button; what it sends back is exactly what it showed. Run:
//   node scripts/test.mjs editor/src/commit-dialog.test.tsx
import './test-browser';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import { api, ApiError, type CommitStatus, type ProjectInfo } from './api';
import { App } from './App';
import { CommitForm, openCommit, useCommit } from './commit-dialog';
import { useStore } from './store';
import { Modal } from './ui';
import { elementsIn, mountComponent, runComponent } from './test-hooks';
import { installTestProject, registerPics } from './test-plugin';

const SCRIPT = 'scripts/Series/T1 Test.md';
const SIDECAR = 'content/videos/T1.json';
const USED = 'content/library/components/cp-used.json';
const AGENT = 'content/library/components/cp-agent.json';
const TEMPLATE = 'content/library/templates/tp-agent.json';
const STRAY = 'content/library/agent-notes.json';
const SOUND = 'content/vo-chain.json';

const status = (extra: Partial<CommitStatus> = {}): CommitStatus => ({
  files: [SCRIPT, SIDECAR, USED, AGENT],
  hashes: { [SCRIPT]: 'a1', [SIDECAR]: 'b2', [USED]: 'c3', [AGENT]: 'd4' },
  library: [
    { path: USED, name: 'Used', kind: 'component' },
    { path: AGENT, name: "An agent's", kind: 'component', unused: true },
  ],
  sound: null,
  soundTakes: 0,
  unusedAssets: [],
  becomeYours: [{ text: 'Measure first, then cut.', scene: 'S1 · Opening', sceneId: 'opening' }],
  branch: 'main',
  blocked: null,
  ...extra,
});

/** Everything a node says, as one string: what the author reads. */
const textOf = (n: React.ReactNode): string => {
  if (n === null || n === undefined || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(textOf).join('');
  if (React.isValidElement(n)) return textOf((n.props as { children?: React.ReactNode }).children);
  return '';
};

const MESSAGE = 'content(T1): edit in VO Studio';
const open = (st: CommitStatus, held: { file: string; name: string }[] = [], unticked?: string[], changed?: string[]) => {
  const m = mountComponent(CommitForm, { lesson: 'T1', st, message: MESSAGE, held, unticked, changed });
  const els = () => elementsIn(m.out);
  return {
    m,
    title: () => String(els()[0].props.title),
    text: () => textOf(m.out),
    ticks: () => els().filter((e) => e.props.type === 'checkbox'),
    buttons: () => els().filter((e) => e.type === 'button').map((e) => textOf(e.props.children as React.ReactNode)),
    button: (name: string) => els().find((e) => e.type === 'button' && textOf(e.props.children as React.ReactNode) === name),
    form: () => els().find((e) => e.type === 'form')!,
    commitButton: () => els().find((e) => e.props.type === 'submit')!,
    submit: async () => {
      m.act(() => (els().find((e) => e.type === 'form')!.props.onSubmit as (e: unknown) => void)({ preventDefault() {} }));
      await new Promise((r) => setTimeout(r, 0));
      m.rerender({});
    },
  };
};

let sent: { lesson: string; message: string; drop: string[]; seen: unknown }[] = [];
let flashes: string[] = [];
const was = { commit: api.commit, status: api.status, store: useStore.getState() };
beforeEach(() => {
  sent = [];
  flashes = [];
  api.commit = async (lesson, message, drop, seen) => {
    sent.push({ lesson, message, drop, seen });
    return { sha: 'abc1234', branch: 'main', files: [], dropped: [], left: [] };
  };
  useStore.setState({ flash: (m: string) => void flashes.push(m), refreshApprovals: async () => undefined, saveNow: async () => undefined });
});
afterEach(() => {
  api.commit = was.commit;
  api.status = was.status;
  useStore.setState({ flash: was.store.flash, refreshApprovals: was.store.refreshApprovals, saveNow: was.store.saveNow, save: 'saved', saveError: null });
  useCommit.setState({ open: null });
});

const tick = () => new Promise((r) => setTimeout(r, 0));
/** api.status as a slow server has it: each read waits for `answer`. `asked`: the reads. */
const slowStatus = () => {
  const waiting: ((st: CommitStatus) => void)[] = [];
  const asked: string[] = [];
  api.status = (lesson) => {
    asked.push(lesson);
    return new Promise((r) => waiting.push(r));
  };
  return { asked, answer: (st: CommitStatus) => waiting.shift()!(st) };
};

describe('one dialog, one click', () => {
  test('the VO lines that become yours come first, then the files, and one Commit button commits', async () => {
    const d = open(status());
    const text = d.text();
    assert.ok(text.indexOf('1 VO line will count as yours') < text.indexOf('Video (2)'), text);
    assert.match(text, /Committed without an AI trailer, these lines count as approved by you\./);
    assert.match(text, /Measure first, then cut\./);
    assert.equal(textOf(d.commitButton().props.children as React.ReactNode), 'Commit');
    await d.submit();
    assert.equal(sent.length, 1);
    assert.match(flashes[0], /^Committed abc1234 on main\./);
  });

  test("what goes back is what the dialog showed: each file's blob id and the VO lines, as the server listed them", async () => {
    const st = status({ becomeYours: [{ text: 'Count your screws.', draft: 'tag' }, { text: 'Once more.' }] });
    const d = open(st);
    await d.submit();
    assert.deepEqual(sent[0].seen, { files: st.hashes, lines: st.becomeYours });
    assert.equal(sent[0].message, 'content(T1): edit in VO Studio');
  });

  test('the message Commit… starts from names the video', async () => {
    api.status = async () => status();
    await openCommit('T1');
    assert.equal(useCommit.getState().open?.message, 'content(T1): edit in VO Studio');
  });

  test('no VO line becomes yours: no VO list, only the files', () => {
    const d = open(status({ becomeYours: [] }));
    assert.doesNotMatch(d.text(), /VO line/);
  });

  test("a library doc this video doesn't use starts unticked, and stays out unless it is ticked; one it uses starts ticked", async () => {
    const d = open(status());
    assert.deepEqual(
      d.ticks().map((t) => t.props.checked),
      [true, false],
    );
    assert.equal(d.title(), 'Commit 3 files');
    assert.match(d.text(), /Library \(2\), shared by every video\./);
    assert.match(d.text(), /One not known to be this video's starts unticked: it may be another video's, or an agent's\./);
    assert.match(d.text(), /An agent's \(component\) not used by this video/);
    await d.submit();
    assert.deepEqual(sent[0].drop, [AGENT]);
    const e = open(status());
    e.m.act(() => (e.ticks()[1].props.onChange as (x: unknown) => void)({ target: { checked: true } }));
    assert.equal(e.title(), 'Commit 4 files');
    await e.submit();
    assert.deepEqual(sent[1].drop, []);
  });

  test('the title counts the files ticked, in words', () => {
    const d = open(status({ library: [{ path: USED, name: 'Used', kind: 'component' }, { path: AGENT, name: "An agent's", kind: 'component' }] }));
    assert.equal(d.title(), 'Commit 4 files');
    d.m.act(() => (d.ticks()[0].props.onChange as (e: unknown) => void)({ target: { checked: false } }));
    d.m.act(() => (d.ticks()[1].props.onChange as (e: unknown) => void)({ target: { checked: false } }));
    assert.equal(d.title(), 'Commit 2 files');
    const one = open(status({ files: [SIDECAR], hashes: { [SIDECAR]: 'b2' }, library: [], becomeYours: [] }));
    assert.equal(one.title(), 'Commit 1 file');
  });

  test("a template, or a file there that is no component, layout or template, starts unticked too, each saying why", async () => {
    const d = open(
      status({
        files: [SIDECAR, TEMPLATE, STRAY],
        hashes: { [SIDECAR]: 'b2', [TEMPLATE]: 'c3', [STRAY]: 'd4' },
        library: [
          { path: TEMPLATE, name: "An agent's template", kind: 'template', unused: true },
          { path: STRAY, name: 'agent-notes.json', unused: true },
        ],
      }),
    );
    assert.deepEqual(
      d.ticks().map((t) => t.props.checked),
      [false, false],
    );
    assert.match(d.text(), /An agent's template \(template\) a template: nothing says which video's/);
    assert.match(d.text(), /agent-notes\.json\s+not a component, layout or template/);
    await d.submit();
    assert.deepEqual(sent[0].drop, [TEMPLATE, STRAY]);
  });

  test('every file left out: Commit is off, and the dialog says why', async () => {
    const st = status({ files: [USED], hashes: { [USED]: 'c3' }, library: [{ path: USED, name: 'Used', kind: 'component' }], becomeYours: [] });
    const d = open(st);
    d.m.act(() => (d.ticks()[0].props.onChange as (e: unknown) => void)({ target: { checked: false } }));
    assert.equal(d.commitButton().props.disabled, true);
    assert.match(d.text(), /Every file is left out/);
    await d.submit();
    assert.equal(sent.length, 0);
  });
});

describe('the Sound settings', () => {
  /** The Sound settings changed too, with the blob id `id`. */
  const withSound = (id = 'e5') => {
    const st = status();
    return status({ files: [SCRIPT, SIDECAR, SOUND, USED, AGENT], hashes: { ...st.hashes, [SOUND]: id }, sound: SOUND });
  };
  /** The tick on the row that names the Sound settings. */
  const soundTick = (d: ReturnType<typeof open>) => {
    const row = elementsIn(d.m.out).find((e) => e.type === 'label' && /^Sound settings \(all videos\)/.test(textOf(e.props.children as React.ReactNode).trim()))!;
    return elementsIn(row.props.children as React.ReactNode).find((e) => e.props.type === 'checkbox')!;
  };

  test("changed: a row of their own, not among the video's files, ticked to start, and committed", async () => {
    const st = withSound();
    const d = open(st);
    assert.match(d.text(), /Video \(2\)/);
    assert.match(d.text(), /Sound settings \(all videos\)/);
    assert.deepEqual(
      d.ticks().map((t) => t.props.checked),
      [true, true, false],
    );
    assert.equal(d.title(), 'Commit 4 files');
    await d.submit();
    assert.deepEqual(sent[0].drop, [AGENT]);
    assert.deepEqual(sent[0].seen, { files: st.hashes, lines: st.becomeYours });
    // Not changed: no row.
    assert.doesNotMatch(open(status()).text(), /Sound settings/);
  });

  test('unticked: left out, and the flash says so', async () => {
    api.commit = async (lesson, message, drop, seen) => {
      sent.push({ lesson, message, drop, seen });
      return { sha: 'abc1234', branch: 'main', files: [], dropped: [], left: drop };
    };
    const d = open(withSound());
    d.m.act(() => (soundTick(d).props.onChange as (e: unknown) => void)({ target: { checked: false } }));
    assert.equal(d.title(), 'Commit 3 files');
    await d.submit();
    assert.deepEqual(sent[0].drop, [AGENT, SOUND]);
    assert.deepEqual(flashes, ["Committed abc1234 on main. Left out: An agent's and Sound settings."]);
  });

  test('unticked, with takes of this video they made: a line under the row says those takes will show as made with other settings', () => {
    const untick = (d: ReturnType<typeof open>) => d.m.act(() => (soundTick(d).props.onChange as (e: unknown) => void)({ target: { checked: false } }));
    const HINT = /Left out, (the \d+ takes|the take) of T1 made with these settings will show as made with other settings in a checkout of this commit\./;
    const d = open({ ...withSound(), soundTakes: 3 });
    // Ticked: they go in, so nothing to say.
    assert.doesNotMatch(d.text(), HINT);
    untick(d);
    assert.match(d.text(), /Left out, the 3 takes of T1 made with these settings/);
    // Ticked again: gone.
    d.m.act(() => (soundTick(d).props.onChange as (e: unknown) => void)({ target: { checked: true } }));
    assert.doesNotMatch(d.text(), HINT);
    const one = open({ ...withSound(), soundTakes: 1 });
    untick(one);
    assert.match(one.text(), /Left out, the take of T1 made with these settings/);
    // No take of this video made with them: nothing to warn of.
    const none = open(withSound());
    untick(none);
    assert.doesNotMatch(none.text(), HINT);
  });

  test('unticked, then refused: Look again keeps them unticked, changed or not, and marks them when changed', async () => {
    api.commit = async (lesson, message, drop, seen) => {
      sent.push({ lesson, message, drop, seen });
      throw new ApiError(409, 'changed since you looked: T1.json; look again', { error: 'x', committed: false });
    };
    /** Unticked, refused, and looked at again with the Sound settings' blob id now `id`: the dialog Look again opens. */
    const lookAgain = async (id: string) => {
      useCommit.setState((c) => ({ open: { lesson: 'T1', st: withSound(), message: MESSAGE }, n: c.n + 1 }));
      const d = open(withSound());
      d.m.act(() => (soundTick(d).props.onChange as (e: unknown) => void)({ target: { checked: false } }));
      await d.submit();
      assert.equal(d.title(), 'Nothing was committed');
      api.status = async () => withSound(id);
      d.m.act(() => (d.button('Look again')!.props.onClick as () => void)());
      await tick();
      const again = useCommit.getState().open!;
      assert.equal(again.st.hashes[SOUND], id);
      return open(again.st, again.held, again.unticked, again.changed);
    };
    const CHANGED = /Sound settings \(all videos\) changed since/;
    // As they were: still unticked, so one more click doesn't commit what was left out.
    const same = await lookAgain('e5');
    assert.equal(soundTick(same).props.checked, false);
    assert.doesNotMatch(same.text(), CHANGED);
    assert.equal(same.title(), 'Commit 3 files');
    await same.submit();
    assert.deepEqual(sent.at(-1)?.drop, [AGENT, SOUND]);
    // Changed since: still unticked, as they were left, and the row says they changed, to be looked at before they are ticked.
    const changed = await lookAgain('f6');
    assert.equal(soundTick(changed).props.checked, false);
    assert.match(changed.text(), CHANGED);
    await changed.submit();
    assert.deepEqual(sent.at(-1)?.drop, [AGENT, SOUND]);
    // Looked at again once more, unchanged since: still marked, since they were unticked as they were before.
    changed.m.act(() => (changed.button('Look again')!.props.onClick as () => void)());
    await tick();
    const again = useCommit.getState().open!;
    assert.deepEqual([again.unticked, again.changed], [[SOUND], [SOUND]]);
  });
});

describe('what the dialog says of each VO line', () => {
  const lines = [
    { text: 'Count your screws before you commit to the cut.', scene: 'S1 · Opening', sceneId: 'opening', draft: 'tag' as const },
    { text: 'Measure first, then cut.', scene: 'S1 · Opening', sceneId: 'opening' },
    { text: 'Keep the big board for later.', scene: 'S2 · Sanding', sceneId: 'sanding' },
  ];
  const heads = (d: ReturnType<typeof open>) =>
    elementsIn(d.m.out)
      .filter((e) => e.props.className === 'commit-scene')
      .map((e) => textOf(e.props.children as React.ReactNode));

  test('each line under its scene, the scene named once for its run of lines', () => {
    const d = open(status({ becomeYours: lines }));
    const text = d.text();
    assert.equal(text.match(/S1 · Opening/g)?.length, 1);
    assert.ok(text.indexOf('S1 · Opening') < text.indexOf('Count your screws'));
    assert.ok(text.indexOf('Measure first') < text.indexOf('S2 · Sanding'));
    assert.ok(text.indexOf('S2 · Sanding') < text.indexOf('Keep the big board'));
    // A draft whose tag was taken off says so beside its line.
    assert.match(text, /Count your screws before you commit to the cut\. an AI draft, its NEW VO tag taken off/);
  });

  test('a scene whose heading was cleared is named as untitled, and two scenes with one heading are two runs', () => {
    const d = open(
      status({
        becomeYours: [
          { text: 'A line in S1.', scene: 'S1 · Opening', sceneId: 'opening' },
          { text: 'A line in the untitled scene.', scene: '', sceneId: 'intro' },
          { text: 'First recap line.', scene: 'Recap', sceneId: 'recap-1' },
          { text: 'Second recap line.', scene: 'Recap', sceneId: 'recap-2' },
        ],
      }),
    );
    assert.deepEqual(heads(d), ['S1 · Opening', '(untitled scene)', 'Recap', 'Recap']);
    const text = d.text();
    assert.ok(text.indexOf('(untitled scene)') < text.indexOf('A line in the untitled scene.'));
  });

  test("lines still tagged NEW VO aren't listed, and it says so", () => {
    assert.match(open(status({ becomeYours: lines })).text(), /Lines still tagged NEW VO stay AI drafts, so they aren't listed\./);
  });

  test('the under-10-letters note shows only when a line that short is listed', () => {
    assert.doesNotMatch(open(status({ becomeYours: lines })).text(), /under 10 letters/);
    const d = open(status({ becomeYours: [...lines, { text: 'Once more.', scene: 'S2 · Sanding', draft: 'moved' as const }] }));
    assert.match(d.text(), /A line of under 10 letters and digits is the exception: git can't follow one that short, so once moved it counts as new\./);
  });

  test("a long draft listed as moved or copied: the note says why git lost it, and doesn't say moved drafts aren't listed", () => {
    const moved = { text: 'Every coat we brush onto the board buys exactly one more year of wear.', scene: 'S2 · Middle', sceneId: 'middle', draft: 'moved' as const };
    const text = open(status({ becomeYours: [moved] })).text();
    assert.match(text, /an AI draft, moved or copied/);
    assert.match(text, /Nor is an AI draft you only cued, or moved where git can follow it:/);
    assert.match(text, /A longer draft marked moved or copied is one git lost track of: its script was renamed and rewritten too far for git to call it a rename\./);
    assert.doesNotMatch(open(status({ becomeYours: lines })).text(), /lost track/);
  });
});

describe('keys', () => {
  test('Enter on a tick is kept from submitting the form; Enter in the message is not', () => {
    const d = open(status());
    const enter = (type: string) => {
      let kept = false;
      d.m.act(() => (d.form().props.onKeyDown as (e: unknown) => void)({ key: 'Enter', target: { tagName: 'INPUT', type }, preventDefault: () => (kept = true) }));
      return kept;
    };
    assert.equal(enter('checkbox'), true, 'a tick');
    assert.equal(enter('text'), false, 'the message');
    assert.equal(sent.length, 0);
  });
});

describe('saved first', () => {
  test("edits not saved, before the dialog opened or since (an alignment re-timing the staging): it says this commit doesn't have them, as long as that is so", () => {
    const d = open(status());
    const said = () => {
      d.m.rerender({});
      const p = elementsIn(d.m.out).find((e) => e.props.className === 'commit-unsaved');
      return p ? textOf(p.props.children as React.ReactNode) : null;
    };
    assert.equal(said(), null);
    useStore.setState({ save: 'dirty' });
    assert.equal(said(), "Some of your edits on screen aren't saved yet, so this commit doesn't have them.");
    useStore.setState({ save: 'saving' });
    assert.equal(said(), "Some of your edits on screen aren't saved yet, so this commit doesn't have them.");
    useStore.setState({ save: 'saved' });
    assert.equal(said(), null);
  });

  test("a save error with no edit waiting (the staging file gone): it says what the top bar says, not that there are edits", () => {
    const d = open(status());
    useStore.setState({ save: 'error', saveError: 'the staging file is gone' });
    d.m.rerender({});
    assert.match(d.text(), /Not saved: the staging file is gone\. This commit takes the files as they are on disk, not as the editor shows them\./);
    assert.doesNotMatch(d.text(), /your edits/);
    useStore.setState({ saveError: 'Save failed: the server is restarting.' });
    d.m.rerender({});
    assert.match(d.text(), /Not saved: Save failed: the server is restarting\. This commit/);
  });

  test('Commit… while the dialog is up (Tab reaches the top bar behind it) does nothing', async () => {
    let asked = 0;
    api.status = async () => (asked++, status());
    useCommit.setState((c) => ({ open: { lesson: 'T1', st: status(), message: MESSAGE }, n: c.n + 1 }));
    const { n, open: was } = useCommit.getState();
    await openCommit('T1');
    assert.equal(asked, 0);
    assert.equal(useCommit.getState().n, n);
    assert.equal(useCommit.getState().open, was);
  });

  test('two clicks on Commit… while it reads: one dialog', async () => {
    const s = slowStatus();
    const n = useCommit.getState().n;
    const first = openCommit('T1');
    const second = openCommit('T1');
    await tick();
    s.answer(status());
    s.answer(status({ becomeYours: [] }));
    await Promise.all([first, second]);
    assert.equal(useCommit.getState().n, n + 1);
    assert.equal(useCommit.getState().open?.st.becomeYours.length, 1, 'the first answer');
  });
});

describe('pictures, clips and assets', () => {
  // An asset library (the test plugin's pictures) knows two of these keys: it names them. The third only its manifest names.
  installTestProject();
  registerPics(['zz-sky-blue', 'zz-sky-red']);
  const ART = 'public/pics/zz-sky-blue.png';
  const MANIFEST = 'public/pics/manifest.json';

  test("every changed file under public/ is listed in a group of its own, but for takes, which are the video's", () => {
    const PICTURE = 'public/images/chart.png';
    const CLIP = 'public/clips/intro.mp4';
    const TAKE = 'public/vo/T1/opening/take-1.wav';
    const files = [SCRIPT, SIDECAR, TAKE, ART, MANIFEST, PICTURE, CLIP];
    const d = open(status({ files, hashes: Object.fromEntries(files.map((f, i) => [f, `h${i}`])), library: [], becomeYours: [] }));
    const groups = elementsIn(d.m.out)
      .filter((e) => e.type === 'ul' && e.props.className === 'commit-list')
      .map((ul) => elementsIn(ul.props.children as React.ReactNode).filter((e) => e.type === 'li').map((li) => textOf(li.props.children as React.ReactNode)));
    assert.deepEqual(groups, [[SCRIPT, SIDECAR, TAKE], [ART, MANIFEST, PICTURE, CLIP]]);
    assert.match(d.text(), /Video \(3\)/);
    assert.match(d.text(), /Pictures, clips and assets \(4\)/);
    assert.equal(d.title(), 'Commit 7 files');
    // A project that is a folder of a bigger repository: its paths are from the repository, and group the same.
    const deep = ['site/video/content/videos/T1.json', 'site/video/public/images/chart.png', 'site/video/public/vo/T1/opening/take-1.wav'];
    const e = open(status({ files: deep, hashes: Object.fromEntries(deep.map((f) => [f, 'h'])), library: [], becomeYours: [] }));
    assert.match(e.text(), /Video \(2\)/);
    assert.match(e.text(), /Pictures, clips and assets \(1\)/);
    // None changed: no group.
    assert.doesNotMatch(open(status()).text(), /Pictures, clips and assets/);
  });

  test('a file the commit deletes says so', () => {
    const d = open(status({ files: [SIDECAR, ART], hashes: { [SIDECAR]: 'b2', [ART]: null }, library: [], becomeYours: [] }));
    assert.match(d.text(), /zz-sky-blue\.png \(deleted\)/);
  });

  test('a download kept because undo could still put it back says so, named as its library names it, and how to drop it', async () => {
    const d = open(status({ files: [SIDECAR, ART, MANIFEST], hashes: { [SIDECAR]: 'b2', [ART]: 'e5', [MANIFEST]: 'f6' }, library: [], becomeYours: [] }), [
      { file: 'zz-sky-blue', name: 'Sky' },
    ]);
    assert.match(d.text(), /Pictures, clips and assets \(2\)/);
    assert.match(
      d.text(),
      /picture zz-sky-blue: its file and manifest entry go in though nothing places it now, since undo, redo or the clipboard could still put it back\. Reload the page to drop it\./,
    );
    await d.submit();
    assert.deepEqual(sent[0].drop, [], 'a kept download is not dropped');
    // Two of them: said of both.
    const two = open(status({ files: [SIDECAR, ART, MANIFEST], hashes: { [SIDECAR]: 'b2', [ART]: 'e5', [MANIFEST]: 'f6' }, library: [], becomeYours: [] }), [
      { file: 'zz-sky-blue', name: 'Sky' },
      { file: 'zz-anvil', name: 'Anvil' },
    ]);
    assert.match(two.text(), /picture zz-sky-blue, Anvil: their files and manifest entries go in though nothing places them now, .* could still put them back\. Reload the page to drop them\./);
  });

  test('downloads no video uses are named the same way (one no library knows, as the manifest names it), and dropped', async () => {
    const unusedAssets = [
      { file: 'zz-sky-red', name: 'Sky', bytes: 600_000 },
      { file: 'zz-anvil', name: 'Anvil', bytes: 500_000 },
    ];
    const d = open(status({ files: [SIDECAR], hashes: { [SIDECAR]: 'b2' }, library: [], becomeYours: [], unusedAssets }));
    assert.match(d.text(), /Leaves out downloaded assets no video uses \(picture zz-sky-red, Anvil; 1\.1 MB\) and deletes them here: placing one again downloads it again\./);
    assert.doesNotMatch(d.text(), /could still put/);
    await d.submit();
    assert.deepEqual(sent[0].drop, ['zz-sky-red', 'zz-anvil']);
  });
});

describe('when it fails, or goes in with a warning', () => {
  const HOOK = 'git commit failed: pre-commit: lint failed\n  src/a.ts:3 unused import\n  src/b.ts:9 missing semicolon';

  test("a hook says no: the dialog stays, says once that nothing was committed, and keeps the hook's output to read and copy", async () => {
    api.commit = async () => {
      throw new ApiError(500, HOOK, { error: HOOK, committed: false });
    };
    const d = open(status());
    await d.submit();
    assert.equal(d.title(), 'Nothing was committed');
    const all = `${d.title()}\n${d.text()}`;
    assert.equal(all.match(/othing was committed/gi)?.length, 1, all);
    assert.equal(all.match(/failed/g)?.length, 2, 'the title adds no "failed" to git\'s and the hook\'s');
    const out = elementsIn(d.m.out).find((e) => e.type === 'pre')!;
    assert.equal(textOf(out.props.children as React.ReactNode), HOOK, 'as git said it, line breaks and all');
    assert.deepEqual(d.buttons().slice(-2), ['Look again', 'Close']);
    assert.deepEqual(flashes, [], 'not a flash that times out');
  });

  test("no answer from the server: it says it doesn't know whether the commit went in", async () => {
    api.commit = async () => {
      throw new TypeError('Failed to fetch');
    };
    const d = open(status());
    await d.submit();
    assert.equal(d.title(), 'Commit failed');
    assert.match(d.text(), /Failed to fetch/);
    assert.match(d.text(), /Whether anything was committed isn't known: git log shows it\./);
  });

  test('a commit that went in with a warning stays on screen with it, and offers no look again', async () => {
    const warning = "git's index still has the committed files as they were (another git holds index.lock). Run git reset -q -- 'a.json' first.";
    api.commit = async () => ({ sha: 'abc1234', branch: 'main', files: [], dropped: [], left: [], warning });
    const d = open(status());
    await d.submit();
    assert.equal(d.title(), 'Committed abc1234 on main');
    assert.equal(`${d.title()}\n${d.text()}`.match(/abc1234/g)?.length, 1, 'the commit named once');
    assert.match(d.text(), /Run git reset -q -- 'a\.json' first\./);
    assert.deepEqual(d.buttons().slice(-1), ['Close']);
    assert.ok(!d.buttons().includes('Look again'));
  });

  test("in, then a failure: the badges are refreshed (the lines are the committer's now), and any warning from before it kept", async () => {
    let refreshed = 0;
    useStore.setState({ refreshApprovals: async () => void refreshed++ });
    const warning = "git's index still has the committed files as they were (EISDIR). Run git reset -q -- 'a.json' first.";
    api.commit = async () => {
      throw new ApiError(500, 'EISDIR: illegal operation on a directory, unlink', { error: 'x', committed: true, warning });
    };
    const d = open(status());
    await d.submit();
    assert.equal(d.title(), 'Committed, then this failed');
    assert.equal(refreshed, 1);
    const out = elementsIn(d.m.out).find((e) => e.type === 'pre')!;
    assert.equal(textOf(out.props.children as React.ReactNode), `EISDIR: illegal operation on a directory, unlink\n\n${warning}`);
    // Nothing went in: nothing to refresh.
    api.commit = async () => {
      throw new ApiError(500, 'git commit failed: hook says no', { error: 'x', committed: false });
    };
    await open(status()).submit();
    assert.equal(refreshed, 1);
  });

  test("the badges failing to refresh after a commit that went in is no failed commit", async () => {
    useStore.setState({
      refreshApprovals: async () => {
        throw new ApiError(500, 'the server is restarting', {});
      },
    });
    const d = open(status());
    await d.submit();
    assert.match(flashes[0], /^Committed abc1234 on main\./);
    assert.equal(d.title(), 'Commit 3 files', 'no failure shown');
  });

  test('the success flash names the downloads it deleted and the docs it left out, briefly', async () => {
    const unusedAssets = [
      { file: 'zz-sky-red', name: 'Sky', bytes: 600_000 },
      { file: 'zz-anvil', name: 'Anvil', bytes: 500_000 },
    ];
    api.commit = async (_l, _m, drop) => ({ sha: 'abc1234', branch: 'main', files: [], dropped: drop.filter((f) => !f.includes('/')), left: drop.filter((f) => f.includes('/')) });
    const d = open(status({ unusedAssets }));
    await d.submit();
    assert.deepEqual(flashes, ["Committed abc1234 on main. Deleted unused downloads: picture zz-sky-red and Anvil. Left out: An agent's."]);
  });
});

describe('Look again', () => {
  /** A commit that failed, in the dialog the store has open, which offers to look again. */
  const failed = async () => {
    api.commit = async () => {
      throw new ApiError(409, 'changed since you looked: T1.json; look again', { error: 'x', committed: false });
    };
    useCommit.setState((c) => ({ open: { lesson: 'T1', st: status(), message: MESSAGE }, n: c.n + 1 }));
    const d = open(status());
    await d.submit();
    assert.equal(d.title(), 'Nothing was committed');
    return d;
  };
  const click = (d: ReturnType<typeof open>, name: string) => d.m.act(() => (d.button(name)!.props.onClick as () => void)());

  test('it reads once, says it is reading, and opens what it read afresh, with the message as typed', async () => {
    const d = await failed();
    const s = slowStatus();
    const n = useCommit.getState().n;
    click(d, 'Look again');
    assert.equal(d.button('Looking again…')?.props.disabled, true);
    click(d, 'Looking again…');
    await tick();
    assert.equal(s.asked.length, 1, 'read once');
    s.answer(status({ becomeYours: [] }));
    await tick();
    const now = useCommit.getState();
    assert.equal(now.n, n + 1);
    assert.equal(now.open?.message, MESSAGE);
    assert.deepEqual(now.open?.st.becomeYours, []);
  });

  test('a library doc unticked by hand stays unticked, changed or not, and is marked when changed; one ticked by hand starts as it would', async () => {
    api.commit = async () => {
      throw new ApiError(409, 'changed since you looked: T1.json; look again', { error: 'x', committed: false });
    };
    const tickOf = (e: ReturnType<typeof open>, path: string) => {
      const row = elementsIn(e.m.out).find((x) => x.type === 'label' && x.props.title === path)!;
      return elementsIn(row.props.children as React.ReactNode).find((x) => x.props.type === 'checkbox')!;
    };
    const set = (e: ReturnType<typeof open>, path: string, checked: boolean) => e.m.act(() => (tickOf(e, path).props.onChange as (x: unknown) => void)({ target: { checked } }));
    /** The doc this video uses unticked and the agent's ticked, the commit refused, and a look again at `now`. */
    const lookAgain = async (now: CommitStatus) => {
      useCommit.setState((c) => ({ open: { lesson: 'T1', st: status(), message: MESSAGE }, n: c.n + 1 }));
      const d = open(status());
      set(d, USED, false);
      set(d, AGENT, true);
      await d.submit();
      assert.equal(d.title(), 'Nothing was committed');
      api.status = async () => now;
      click(d, 'Look again');
      await tick();
      const again = useCommit.getState().open!;
      return open(again.st, again.held, again.unticked, again.changed);
    };
    const marked = (e: ReturnType<typeof open>, path: string) =>
      /changed since/.test(textOf(elementsIn(e.m.out).find((x) => x.type === 'label' && x.props.title === path)!.props.children as React.ReactNode));
    const same = await lookAgain(status());
    assert.equal(tickOf(same, USED).props.checked, false);
    assert.equal(marked(same, USED), false);
    assert.equal(tickOf(same, AGENT).props.checked, false, "an agent's doc is ticked only by hand, in the dialog that commits it");
    // Changed since: still unticked, and marked. The agent's doc changed too, but it wasn't unticked by hand: not marked.
    const changed = await lookAgain(status({ hashes: { ...status().hashes, [USED]: 'c9', [AGENT]: 'd9' } }));
    assert.equal(tickOf(changed, USED).props.checked, false);
    assert.equal(marked(changed, USED), true);
    assert.equal(marked(changed, AGENT), false);
    assert.equal(changed.title(), 'Commit 2 files');
  });

  test('closed while it reads: the dialog stays closed', async () => {
    const d = await failed();
    const s = slowStatus();
    click(d, 'Look again');
    click(d, 'Close');
    assert.equal(useCommit.getState().open, null);
    await tick();
    s.answer(status());
    await tick();
    assert.equal(useCommit.getState().open, null);
    assert.deepEqual(flashes, []);
  });

  test('the repository blocked: it says so in the dialog, not in a flash behind it, and offers to look again', async () => {
    const d = await failed();
    api.status = async () => status({ blocked: 'a merge is under way in the repository. Finish it, or stop it with git merge --abort, then commit.' });
    click(d, 'Look again');
    await tick();
    d.m.rerender({});
    assert.equal(d.title(), "Can't commit");
    assert.match(d.text(), /^Looked again: a merge is under way in the repository\./);
    assert.deepEqual(d.buttons().slice(-2), ['Look again', 'Close']);
    assert.deepEqual(flashes, []);
  });

  test('nothing left to commit: it says so in the dialog', async () => {
    const d = await failed();
    api.status = async () => status({ files: [], hashes: {}, library: [], becomeYours: [] });
    click(d, 'Look again');
    await tick();
    d.m.rerender({});
    assert.equal(d.title(), 'Nothing to commit');
    assert.match(d.text(), /Looked again: nothing for this video is left to commit\./);
    assert.deepEqual(d.buttons().slice(-1), ['Close']);
    assert.ok(!d.buttons().includes('Look again'));
    assert.deepEqual(flashes, []);
  });
});

describe("the top bar's Commit…", () => {
  test('is there only where the project is in a git repository, and opens the dialog on the open video', async () => {
    const was = useStore.getState();
    const button = () => elementsIn(runComponent(App, {}).out).find((e) => e.type === 'button' && textOf(e.props.children as React.ReactNode).trim() === 'Commit…');
    const info = (git: boolean): ProjectInfo => ({ name: 'Demo', plugins: [], importers: [], exporters: [], approvals: false, obsidian: null, locked: false, git });
    try {
      useStore.setState({ lessons: [{ id: 'T1', title: 'Test', script: SCRIPT, dir: 'Series', staged: true }], lessonId: 'T1', home: false, mode: 'stage', locked: false, project: null });
      // Nothing known of the project yet, or a folder that is in no repository: nothing to commit to.
      assert.equal(button(), undefined);
      useStore.setState({ project: info(false) });
      assert.equal(button(), undefined);
      useStore.setState({ project: info(true) });
      const asked: string[] = [];
      api.status = async (lesson) => (asked.push(lesson), status());
      (button()!.props.onClick as () => void)();
      await tick();
      await tick();
      assert.deepEqual(asked, ['T1']);
      assert.deepEqual([useCommit.getState().open?.lesson, useCommit.getState().open?.message], ['T1', MESSAGE]);
    } finally {
      useStore.setState({ lessons: was.lessons, lessonId: was.lessonId, home: was.home, mode: was.mode, locked: was.locked, project: was.project });
    }
  });
});

describe('the backdrop', () => {
  test('a press on it closes the dialog, but not the second press of the double-click that opened it', () => {
    let closed = 0;
    const m = mountComponent(Modal, { title: 'Commit 3 files', onClose: () => void closed++, children: null });
    const back = elementsIn(m.out)[0];
    const press = (detail: number) => (back.props.onMouseDown as (e: unknown) => void)({ target: back, currentTarget: back, detail });
    press(2);
    assert.equal(closed, 0);
    press(1);
    assert.equal(closed, 1);
  });
});
