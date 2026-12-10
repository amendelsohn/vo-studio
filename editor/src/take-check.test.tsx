// A take that can't be a reading of its scene (silent, or too short for its words) is kept but not put in use by
// itself, and says why. Run: node scripts/test.mjs editor/src/take-check
import './test-browser';
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { parseScript, sceneVO, scenesOf } from '../shared/script-md';
import { newLesson, readKey, syncLesson } from '../shared/sync';
import { VoiceMode } from './modes/VoiceMode';
import { useStore } from './store';
import { loudest, takeTrouble } from './take-check';
import { elementsIn, mountComponent } from './test-hooks';

describe('takeTrouble', () => {
  test('a take long enough for its words, with speech in it, is fine', () => {
    assert.equal(takeTrouble(12, 43, 0.4), null);
    assert.equal(takeTrouble(12, 43), null, 'silence unknown');
  });
  test('an R pressed twice (20 ms) is too short for any words', () => {
    assert.deepEqual(takeTrouble(0.02, 3, 0.3)?.chip, 'too short');
    assert.match(takeTrouble(0.02, 3)!.why, /^is 0\.0s long, too short to read 3 words \(1\.0s read fast\)$/);
  });
  test('1.8 s for 43 words is too short; 9 s is not', () => {
    assert.equal(takeTrouble(1.8, 43)?.chip, 'too short');
    assert.equal(takeTrouble(9, 43), null);
  });
  test('a muted microphone is silent, whatever its length', () => {
    assert.equal(takeTrouble(20, 43, 0)?.chip, 'silent');
    assert.equal(takeTrouble(20, 43, 0.004)?.chip, 'silent');
    assert.equal(takeTrouble(20, 43, 0.05), null, 'quiet speech is speech');
  });
  test('loudest reads every channel', () => {
    assert.equal(loudest([new Float32Array([0, -0.5, 0.25]), new Float32Array([0.75])]), 0.75);
    assert.equal(loudest([]), 0);
  });
});

describe('uploading a take into a scene with none in use', () => {
  const g = globalThis as Record<string, unknown>;
  const script = parseScript('# T\n\n## S1 · One %%scene:one%%\n\nThe first scene is read here, and that is all.\n');
  const lesson = newLesson({ id: 'L', title: 'L', script: 'x.md' });
  syncLesson(lesson, script, () => undefined);
  let posted: string[] = [];
  const serve = (duration: number, read?: string) => {
    posted = [];
    g.fetch = async (url: string, init?: { method?: string }) => {
      if (init?.method === 'POST') posted.push(url);
      const body = url.startsWith('/api/audio/')
        ? { id: 't1', src: 'public/vo/L/takes/t1.m4a', duration, aligned: false, current: false, ...(read ? { read } : {}) }
        : url.endsWith('/use')
          ? { src: 'public/vo/L/one.m4a', duration, take: 't1' }
          : url.startsWith('/api/takes/')
            ? { takes: [] }
            : null;
      return { ok: !!body, status: body ? 200 : 404, statusText: '', text: async () => JSON.stringify(body ?? { error: 'no' }), json: async () => body, arrayBuffer: async () => new ArrayBuffer(8) };
    };
  };
  const decodes = (peak: number) => {
    g.AudioContext = class {
      decodeAudioData = async () => ({ numberOfChannels: 1, getChannelData: () => new Float32Array([0, peak, -peak / 2]) });
      close = async () => undefined;
    };
  };
  const upload = async () => {
    const m = mountComponent(VoiceMode, {});
    const input = elementsIn(m.out).find((e) => e.type === 'input' && e.props.type === 'file');
    assert.ok(input);
    (input.props.onChange as (e: unknown) => void)({ target: { files: [{ arrayBuffer: async () => new ArrayBuffer(8), type: 'audio/wav' }] } });
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
    return useStore.getState().toast;
  };
  beforeEach(() => {
    lesson.scenes.one.audio = undefined;
    useStore.setState({ doc: { ...useStore.getState().doc, lesson, script }, lessonId: 'L', sceneId: 'one', mode: 'voice', home: false, alignerReady: false, toast: null } as never);
  });

  test('a reading goes straight into use', async () => {
    serve(6);
    decodes(0.4);
    await upload();
    assert.ok(posted.some((u) => u.endsWith('/t1/use')), posted.join(' '));
  });
  test('a take of the words as they are replaces one in use that reads others (the script changed); one that fits stays', async () => {
    const read = readKey(sceneVO(scenesOf(script)[0]));
    for (const [was, replaced] of [['4-0000000', true], [read, false]] as const) {
      lesson.scenes.one.audio = { src: 'public/vo/L/one.m4a', duration: 3, take: 't0', read: was };
      serve(6, read);
      decodes(0.4);
      await upload();
      assert.equal(posted.some((u) => u.endsWith('/t1/use')), replaced, `${was}: ${posted.join(' ')}`);
    }
  });
  test('an R pressed twice is kept, not put in use, and the flash says why', async () => {
    serve(0.02);
    decodes(0.4);
    const toast = await upload();
    assert.ok(!posted.some((u) => u.endsWith('/use')), posted.join(' '));
    assert.match(String(toast), /^Take saved, but it is 0\.0s long, too short to read 10 words \(2\.0s read fast\), so it isn't put in use\. Record again, or Use it if it is right\.$/);
  });
  test('a silent take is kept, not put in use, and the flash says it is silent', async () => {
    serve(20);
    decodes(0);
    const toast = await upload();
    assert.ok(!posted.some((u) => u.endsWith('/use')));
    assert.match(String(toast), /but it is silent \(nothing in it is louder than a quiet room\), so it isn't put in use/);
  });
});

describe('a recording sent twice', () => {
  const g = globalThis as Record<string, unknown>;
  const script = parseScript('# T\n\n## S1 · One %%scene:one%%\n\nThe first scene is read here, and that is all.\n');
  const lesson = newLesson({ id: 'L', title: 'L', script: 'x.md' });
  syncLesson(lesson, script, () => undefined);
  test('is two takes alike to the byte, both current to the server: the one the scene names is in use, the other can be deleted', async () => {
    const take = (id: string) => ({ id, src: `public/vo/L/takes/one.${id}.m4a`, duration: 6, aligned: false, current: true });
    g.fetch = async (url: string) => {
      const body = url.startsWith('/api/takes/') ? { takes: [take('ta'), take('tb')] } : null;
      return { ok: !!body, status: body ? 200 : 404, statusText: '', text: async () => JSON.stringify(body ?? { error: 'no' }), json: async () => body };
    };
    lesson.scenes.one.audio = { src: 'public/vo/L/one.m4a', duration: 6, take: 'tb' };
    useStore.setState({ doc: { ...useStore.getState().doc, lesson, script }, lessonId: 'L', sceneId: 'one', mode: 'voice', home: false, alignerReady: false, toast: null } as never);
    const m = mountComponent(VoiceMode, {});
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
    m.rerender({});
    const els = elementsIn(m.out);
    assert.equal(els.filter((e) => e.props.className === 'chip good' && e.props.children === 'in use').length, 1);
    assert.equal(els.filter((e) => e.props.title === 'Delete this take').length, 1);
    assert.equal(els.filter((e) => e.props.title === 'Time the scene to this take').length, 1);
  });
});
