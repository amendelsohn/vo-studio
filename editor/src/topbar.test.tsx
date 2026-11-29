// The top bar on a narrow window: what gives way to keep it on one line at 1280 says what it hid in its title. The
// video picker, cut first, names the open video whole; the mode tabs, whose key hints hide below 1600, name their key;
// a save error cut short gives its reason. And what the bar takes from the project: its name on the Home button, and
// Commit only where there is a repository to commit to. Run: node scripts/test.mjs editor/src/topbar
import './test-browser';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';
import React from 'react';
import type { LessonMeta, ProjectInfo } from './api';
import { App } from './App';
import { useStore } from './store';
import { elementsIn, runComponent } from './test-hooks';

const LESSONS: LessonMeta[] = [
  { id: 'T1', title: 'Getting Started', script: 'a.md', dir: '', staged: true },
  { id: 'T2', title: 'Slow and Steady - The Central Tension', script: 'b.md', dir: '', staged: true },
];
const project = (more: Partial<ProjectInfo> = {}): ProjectInfo => ({ name: 'Demo Channel', plugins: [], importers: [], exporters: [], approvals: false, obsidian: null, locked: false, git: true, ...more });
const was = useStore.getState();
beforeEach(() => useStore.setState({ ...was, lessons: LESSONS, lessonId: 'T2', home: false, mode: 'stage', save: 'saved', saveError: null, project: null, locked: false }));

const bar = () => elementsIn(runComponent(App, {}).out);
const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
/** The declarations of a top-level rule, by its selector. */
const rule = (sel: string) => new RegExp(`^${sel.replace(/[.[\]'()>]/g, '\\$&')} \\{([^}]*)\\}`, 'm').exec(css)?.[1] ?? '';
/** The words an element shows, its children's included. */
const text = (n: React.ReactNode): string =>
  Array.isArray(n) ? n.map(text).join('') : React.isValidElement(n) ? text((n.props as { children?: React.ReactNode }).children) : typeof n === 'string' || typeof n === 'number' ? String(n) : '';

test('the video picker, the first thing a narrow bar cuts, names the open video whole in its title, and the stylesheet lets that class give way', () => {
  const pick = bar().find((e) => e.type === 'select')!;
  assert.equal(pick.props.className, 'lesson-pick');
  assert.equal(pick.props.title, 'T2 Slow and Steady - The Central Tension');
  // Laid out at 140px, so the bar's line breaks by that and the picker narrows before it wraps; up to 320px with room.
  assert.match(rule('.topbar .lesson-pick'), /flex: 1000 1 140px; min-width: 140px; max-width: 320px; text-overflow: ellipsis;/);
  // From the homepage with nothing open: no title to give.
  useStore.setState({ home: true, lessonId: null });
  assert.equal(bar().find((e) => e.type === 'select')!.props.title, '');
});

test('below 1600 wide the mode tabs hide their key hints, and each tab names its key in its title, which still says it', () => {
  assert.match(css, /^@media \(max-width: 1599px\) \{ \.topbar \.modes kbd \{ display: none; \} \.topbar \.modes button \{ padding: 4px 9px; \} \}$/m);
  const tabs = bar().filter((e) => e.type === 'button' && elementsIn(e.props.children as React.ReactNode).some((k) => k.type === 'kbd'));
  assert.deepEqual(tabs.map((t) => text(t.props.children as React.ReactNode)), ['Script1', 'Stage2', 'Voiceover3', 'Video4', 'Layouts5', 'Components6']);
  for (const [i, t] of tabs.entries()) assert.match(String(t.props.title), new RegExp(`\\(${i + 1}\\)$`));
});

test('the save status holds its usual label, not 230px, and an error cut short at 230px gives its reason whole in its title', () => {
  // One min-width, the bar's: 5.6em holds "Unsaved…", so undo and redo hold still as the status changes. The base rule
  // set a second (9.5em) that the bar's always overrode.
  assert.match(rule('.save'), /font-size: var\(--fs-sm\);.* max-width: 230px;.* white-space: nowrap; overflow: hidden; text-overflow: ellipsis;/);
  assert.doesNotMatch(rule('.save'), /min-width/);
  assert.match(rule('.topbar .save'), /^ min-width: 5\.6em; $/);
  assert.doesNotMatch(rule('.save'), /(^|[^-])width: 230px/);
  const why = 'Nothing saved: the server could not be reached, so every edit since is held here until it answers';
  useStore.setState({ save: 'error', saveError: why });
  const save = bar().find((e) => typeof e.props.className === 'string' && e.props.className.startsWith('save'))!;
  assert.equal(save.props.className, 'save error');
  assert.equal(text(save.props.children as React.ReactNode), why);
  assert.equal(save.props.title, why);
});

test("the Home button carries the project's name, and VO Studio until the server has said what the project is", () => {
  const brand = () => bar().find((e) => e.type === 'button' && String(e.props.className).startsWith('brand'))!;
  assert.equal(text(brand().props.children as React.ReactNode), 'VO Studio');
  useStore.setState({ project: project() });
  assert.equal(text(brand().props.children as React.ReactNode), 'Demo Channel');
  // It is the way Home: lit while the homepage is up.
  assert.equal(brand().props.className, 'brand');
  useStore.setState({ home: true });
  assert.equal(brand().props.className, 'brand active');
});

test('Commit is offered only in a repository, off with no video open, and the locked editor shows its lock instead', () => {
  const commit = () => bar().find((e) => e.type === 'button' && text(e.props.children as React.ReactNode) === 'Commit…');
  const lock = () => bar().find((e) => e.props.className === 'lockpill');
  // Nothing known of the project yet, or a folder outside git: no button.
  assert.equal(commit(), undefined);
  useStore.setState({ project: project({ git: false }) });
  assert.equal(commit(), undefined);
  assert.equal(lock(), undefined);
  useStore.setState({ project: project() });
  assert.equal(commit()!.props.disabled, false);
  assert.match(String(commit()!.props.title), /^Commit this video's script, staging, takes, library, downloaded assets/);
  useStore.setState({ lessonId: null, home: true });
  assert.deepEqual([commit()!.props.disabled, commit()!.props.title], [true, 'Open a video to commit it']);
  // Locked: nothing is committed from here, in a repository or not.
  useStore.setState({ locked: true });
  assert.equal(commit(), undefined);
  assert.match(String(lock()!.props.title), /^Started with vo-studio editor --locked \(VO_STUDIO_LOCKED=1\)/);
});
