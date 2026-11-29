// The server's sync, against a scratch project's library. Run: node scripts/test.mjs editor/server/lessons
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { DocElement } from '../../src/doc/types';
import { parseScript } from '../shared/script-md';
import { newLesson } from '../shared/sync';
import { scratchDir } from './test-scratch';

// The project the server reads is the one VO_STUDIO_PROJECT names when its paths are first imported: set here, before.
const SCRATCH = scratchDir('lessons');
process.env.VO_STUDIO_PROJECT = SCRATCH.dir;
after(() => SCRATCH.remove());
const { syncLesson, loadLibDocs } = await import('./lessons');

const lib = (kind: string, file: string, doc: Record<string, unknown>) => {
  mkdirSync(join(SCRATCH.dir, 'content/library', kind), { recursive: true });
  writeFileSync(join(SCRATCH.dir, 'content/library', kind, `${file}.json`), JSON.stringify(doc));
};
// A component that keeps a cue of its own, @in, and shows the words a use fills its slot with.
lib('components', 'cp-note', {
  version: 1,
  id: 'cp-note',
  kind: 'component',
  name: 'Note',
  size: { w: 600, h: 200 },
  cues: ['in'],
  params: [{ name: 'words', kind: 'text' }],
  elements: [{ id: 't', type: 'text', x: 300, y: 100, w: 580, h: 180, rotation: 0, scale: 1, opacity: 1, text: 'words', size: 40, slot: 'words' }],
});

test("the server's sync reads the library: a cue taken out outside the editor that only the doc's own mark names goes, as the editor drops it", () => {
  const md = (vo: string) => parseScript(`## S1 · Ladder %%scene:ladder%%\n\n${vo}\n`);
  const lesson = newLesson({ id: 'X', title: 'x', script: 'x.md' });
  syncLesson(lesson, md('Some %%cue:in%%words %%cue:go%%here.'));
  const use = { id: 'z', type: 'instance', x: 0, y: 0, w: 10, h: 10, rotation: 0, scale: 1, opacity: 1, ref: 'cp-note', args: { words: 'Pay {@in}first {@go}now' } };
  lesson.scenes.ladder.elements = [use as unknown as DocElement];
  syncLesson(lesson, md('Some words %%cue:go%%here.'));
  assert.deepEqual(Object.keys(lesson.scenes.ladder.cues), ['go']);
});

test('the library as read: a doc that is not JSON, or has no id, is left out and named', () => {
  lib('layouts', 'ly-no-id', { version: 1, kind: 'layout', name: 'No id', elements: [] });
  mkdirSync(join(SCRATCH.dir, 'content/library/layouts'), { recursive: true });
  writeFileSync(join(SCRATCH.dir, 'content/library/layouts/ly-torn.json'), '{ "id": "ly-torn", ');
  const { docs, broken } = loadLibDocs();
  assert.deepEqual(Object.keys(docs), ['cp-note']);
  assert.equal(broken.length, 2);
  assert.ok(broken.every((b) => /^library\/layouts\/ly-(no-id|torn)\.json: .+; the editor and renders leave it out$/.test(b)), broken.join('\n'));
});
