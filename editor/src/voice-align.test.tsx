// Voiceover's Align button and a take that still holds a line the scene no longer has: the forced aligner places only
// script words, so aligning that take again would hide the line (and the warning) while it keeps playing.
// Run: node scripts/test.mjs editor/src/voice-align
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseScript } from '../shared/script-md';
import { newLesson, syncLesson } from '../shared/sync';
import { VoiceMode } from './modes/VoiceMode';
import { useStore } from './store';
import { elementsIn, mountComponent } from './test-hooks';

const g = globalThis as Record<string, unknown>;
const script = parseScript('# T\n\n## S1 · One %%scene:one%%\n\nThe first scene is read here, and that is all.\n');
const lesson = newLesson({ id: 'L', title: 'L', script: 'x.md' });
syncLesson(lesson, script, () => undefined);
lesson.scenes.one.audio = { src: 'public/vo/L/one.m4a', duration: 6, take: 't1', words: 'public/vo/L/one.words.json' };

const timed = (text: string) => text.split(' ').map((w, i) => ({ word: w, start: i * 0.4, end: i * 0.4 + 0.3 }));
const said = (text: string) => {
  g.fetch = async (url: string) => {
    const body = url.startsWith('/api/takes/')
      ? { takes: [{ id: 't1', src: 'public/vo/L/takes/t1.m4a', duration: 6, aligned: true, current: true }] }
      : url.includes('t1.words.json')
        ? { words: timed(text) }
        : null;
    return { ok: !!body, status: body ? 200 : 404, statusText: '', text: async () => JSON.stringify(body ?? { error: 'no' }), json: async () => body };
  };
};
const settle = async (m: ReturnType<typeof mountComponent>) => {
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 0));
    m.act(() => undefined);
  }
};
const alignButton = (m: ReturnType<typeof mountComponent>) => {
  const b = elementsIn(m.out).find((e) => e.type === 'button' && elementsIn(e.props.children as never).length === 0 && String(e.props.children).trim() === 'Align');
  assert.ok(b, 'no Align button');
  return b.props as { disabled: boolean; title: string };
};
const mount = () => {
  useStore.setState({ doc: { ...useStore.getState().doc, lesson, script }, lessonId: 'L', sceneId: 'one', mode: 'voice', home: false, alignerReady: true } as never);
  return mountComponent(VoiceMode, {});
};

test('a take that has a line the script no longer has: Align is off, and says why', async () => {
  said('The first scene is read here, and that is all. Then a paragraph moved to the next scene since.');
  const m = mount();
  await settle(m);
  const b = alignButton(m);
  assert.equal(b.disabled, true);
  assert.match(b.title, /aligning it again would only hide them/);
});

test('a take that reads only the script: Align is on', async () => {
  said('The first scene is read here, and that is all.');
  const m = mount();
  await settle(m);
  assert.equal(alignButton(m).disabled, false);
});

test('a few extra words (an "um", a short ad-lib) leave Align on', async () => {
  said('The first scene is um you know read here, and that is all.');
  const m = mount();
  await settle(m);
  assert.equal(alignButton(m).disabled, false);
});
