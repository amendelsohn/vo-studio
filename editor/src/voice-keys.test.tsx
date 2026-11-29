// Voiceover's own keys (R, Space, Up, Down) by App's rule for what a field takes: a checkbox takes only Space, and a
// held key's repeats toggle nothing. Run:
//   node scripts/test.mjs editor/src/voice-keys.test.tsx
import './test-browser';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { parseScript } from '../shared/script-md';
import { newLesson, syncLesson } from '../shared/sync';
import { api } from './api';
import { RecClock, TakeLevel, useWave, VoiceMode } from './modes/VoiceMode';
import { ClipLight, InputMeter, InputStrip, PeakReadout, RecWave, type Live } from './modes/InputStrip';
import type { Input } from './mic';
import { useStore } from './store';
import { elementsIn, mountComponent } from './test-hooks';

const g = globalThis as Record<string, unknown>;
// Every window keydown listener a component adds, to send keys to.
const keydowns = new Set<(e: unknown) => void>();
g.addEventListener = (t: string, f: (e: unknown) => void) => t === 'keydown' && keydowns.add(f);
g.removeEventListener = (t: string, f: (e: unknown) => void) => t === 'keydown' && keydowns.delete(f);
(g.document as Record<string, unknown>).querySelector = () => null;

const script = parseScript('# T\n\n## S1 · One %%scene:one%%\n\nThe first scene, read.\n\n## S2 · Two %%scene:two%%\n\nThe second scene, next.\n');
const lesson = newLesson({ id: 'L', title: 'L', script: 'x.md' });
syncLesson(lesson, script, () => undefined);

const key = (k: string, target: unknown, extra: Record<string, unknown> = {}) => {
  let prevented = false;
  const e = { key: k, target, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, preventDefault: () => void (prevented = true), ...extra };
  for (const f of [...keydowns]) f(e);
  return prevented;
};
const page = { tagName: 'BODY', isContentEditable: false };
const checkbox = { tagName: 'INPUT', type: 'checkbox', isContentEditable: false };
const text = { tagName: 'INPUT', type: 'text', isContentEditable: false };
const tick = () => new Promise((r) => setTimeout(r, 0));

const upload = api.uploadAudio;
beforeEach(() => {
  api.uploadAudio = upload;
  keydowns.clear();
  useStore.setState({ doc: { ...useStore.getState().doc, lesson, script }, lessonId: 'L', sceneId: 'one', mode: 'voice', home: false, toast: null } as never);
  mountComponent(VoiceMode, {});
});

test('Down on the page goes to the next scene', () => {
  assert.equal(key('ArrowDown', page), true);
  assert.equal(useStore.getState().sceneId, 'two');
});

test('after a checkbox is ticked from the keyboard, Down still changes scene', () => {
  assert.equal(key('ArrowDown', checkbox), true);
  assert.equal(useStore.getState().sceneId, 'two');
});

test('a checkbox keeps its Space, and a text field keeps every key', () => {
  assert.equal(key(' ', checkbox), false);
  assert.equal(key('ArrowDown', text), false);
  assert.equal(key('r', text), false);
  assert.equal(useStore.getState().sceneId, 'one');
});

test('R reaches the recorder (here it finds no microphone and says so)', async () => {
  key('r', page);
  await tick();
  assert.notEqual(useStore.getState().toast, null);
});

test('a held R (a repeat) does not toggle recording again', async () => {
  assert.equal(key('r', page, { repeat: true }), true, 'the repeat is still kept from the page');
  await tick();
  assert.equal(useStore.getState().toast, null, 'the repeat reached the recorder');
});

test('while a take records, its dot pulses (the rec dot gets `live`), and it goes when the take stops', async () => {
  // A microphone, a recorder and a level meter that do nothing.
  const track = { stop: () => undefined };
  Object.defineProperty(g, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } } });
  g.MediaRecorder = class {
    static isTypeSupported = () => true;
    mimeType = 'audio/webm';
    start() {}
    stop() {}
  };
  g.AudioContext = class {
    createAnalyser = () => ({ fftSize: 32, getFloatTimeDomainData: () => undefined });
    createMediaStreamSource = () => ({ connect: () => undefined });
    close = async () => undefined;
  };
  g.requestAnimationFrame = () => 0;
  g.cancelAnimationFrame = () => undefined;
  keydowns.clear();
  const m = mountComponent(VoiceMode, {});
  const live = () => elementsIn(m.out).some((e) => e.props.className === 'rec live');
  assert.equal(live(), false);
  key('r', page);
  await tick();
  m.act(() => undefined);
  assert.equal(useStore.getState().toast, null, String(useStore.getState().toast));
  assert.equal(live(), true, 'no pulsing dot while recording');
  key('r', page);
  m.act(() => undefined);
  assert.equal(live(), false);
});

/** A microphone `getUserMedia` hands out (counted in `asked`, its tracks' stops in `stopped`), and an analyser whose samples
 * are all `level`. The meter's frames run by hand: `frame()`. The recorder stops as a browser's does, handing over what
 * it took, and the server takes it as a take too short to go into use. */
const fakeMic = (level = 0) => {
  const n = { asked: 0, stopped: 0, closed: 0 };
  const track = { stop: () => void n.stopped++ };
  Object.defineProperty(g, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => (n.asked++, { getTracks: () => [track] }), enumerateDevices: async () => [] } },
  });
  g.MediaRecorder = class {
    static isTypeSupported = () => true;
    mimeType = 'audio/webm';
    onstop?: () => void;
    start() {}
    stop() {
      this.onstop?.();
    }
  };
  api.uploadAudio = async () => ({ id: '2026-10-13T10-00-00-000Z', src: 'vo/takes/L/one/x.m4a', duration: 0.1, aligned: false, current: false });
  g.AudioContext = class {
    createAnalyser = () => ({ fftSize: 4, getFloatTimeDomainData: (d: Float32Array) => d.fill(level) });
    createMediaStreamSource = () => ({ connect: () => undefined });
    close = async () => void n.closed++;
  };
  let frame: (() => void) | null = null;
  g.requestAnimationFrame = (f: () => void) => ((frame = f), 1);
  g.cancelAnimationFrame = () => undefined;
  return { n, frame: () => frame!() };
};

test("while a take records, the meter, its clip light and readout, the take's waveform and the Stop button's clock draw each of the meter's frames themselves: the tab isn't drawn again for one", async () => {
  // A microphone at half scale (-6 dB).
  const mic = fakeMic(0.5);
  keydowns.clear();
  const m = mountComponent(VoiceMode, {});
  key('r', page);
  await tick();
  m.act(() => undefined);
  const strip = elementsIn(m.out).find((e) => e.type === InputStrip);
  const input = strip?.props.input as Input | undefined;
  assert.ok(input, 'the strip has no input while recording');
  assert.ok(elementsIn(m.out).some((e) => e.type === RecClock), 'no clock on the Stop button');
  const wave = elementsIn(m.out).find((e) => e.type === RecWave);
  assert.ok(wave, "no waveform of the take as it records");
  const live = wave.props.live as Live;
  const shown = mountComponent(InputMeter, { meter: input.meter });
  const off = () => (elementsIn(shown.out).find((e) => e.props.className === 'meter-off')!.props.style as { left: string }).left;
  assert.equal(off(), '0%');
  const drawn = m.out;
  m.act(() => mic.frame());
  assert.equal(m.out, drawn, 'the whole tab was drawn again for one frame of the meter');
  assert.equal(input.meter.peak, 0.5);
  assert.equal(live.frames, 1);
  assert.equal(live.peak, 0.5);
  shown.act(() => undefined);
  // -6.02 dB on the IEC scale: (20 - 6.02) * 2.5 + 50.
  assert.match(off(), /^84\.9\d*%$/, 'the meter did not draw the frame');
  shown.unmount();
  assert.equal(input.meter.subs.size, 0, 'the meter kept listening after it went');
  key('r', page);
  m.act(() => undefined);
  assert.equal(elementsIn(m.out).some((e) => e.type === RecWave), false);
  for (let i = 0; i < 5; i++) await tick();
});

test("with the mic on, the meter's microphone is open before R, and a take records from it: R doesn't ask for it again, and stopping leaves it open", async () => {
  const mic = fakeMic(0.2);
  keydowns.clear();
  localStorage.setItem('vo-studio.mic', '1');
  const m = mountComponent(VoiceMode, {});
  await tick();
  m.act(() => undefined);
  assert.equal(mic.n.asked, 1, 'the tab did not open the microphone for its meter');
  assert.ok(elementsIn(m.out).find((e) => e.type === InputStrip)?.props.input, 'no meter before a take');
  key('r', page);
  await tick();
  m.act(() => undefined);
  assert.equal(elementsIn(m.out).some((e) => e.props.className === 'rec live'), true, 'not recording');
  assert.equal(mic.n.asked, 1, 'R opened the microphone again');
  key('r', page);
  m.act(() => undefined);
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(mic.n.stopped, 0, 'the take closed the meter\'s microphone');
  m.unmount();
  assert.equal(mic.n.stopped, 1, 'leaving the tab left the microphone open');
  assert.equal(mic.n.closed, 1, "leaving the tab left the meter's audio open");
});

test('with the mic off, nothing is opened until R, and the microphone a take opens is closed as it stops', async () => {
  const mic = fakeMic(0.2);
  keydowns.clear();
  localStorage.setItem('vo-studio.mic', '0');
  try {
    const m = mountComponent(VoiceMode, {});
    await tick();
    m.act(() => undefined);
    assert.equal(mic.n.asked, 0, 'the microphone opened with the mic off');
    key('r', page);
    await tick();
    m.act(() => undefined);
    assert.equal(mic.n.asked, 1);
    assert.ok(elementsIn(m.out).find((e) => e.type === InputStrip)?.props.input, 'no meter while the take records');
    key('r', page);
    m.act(() => undefined);
    for (let i = 0; i < 5; i++) await tick();
    assert.equal(mic.n.stopped, 1, 'the take left the microphone open');
    assert.equal(elementsIn(m.out).find((e) => e.type === InputStrip)?.props.input, null);
  } finally {
    localStorage.setItem('vo-studio.mic', '1');
  }
});

test('the clip light lights on a clip and stays lit, the readout says so, and a click clears both', async () => {
  const mic = fakeMic(1);
  keydowns.clear();
  const m = mountComponent(VoiceMode, {});
  await tick();
  m.act(() => undefined);
  const input = elementsIn(m.out).find((e) => e.type === InputStrip)?.props.input as Input;
  const light = mountComponent(ClipLight, { meter: input.meter });
  const read = mountComponent(PeakReadout, { meter: input.meter, recording: false });
  const lit = () => elementsIn(light.out)[0].props.className === 'clip-light on';
  const chip = () => elementsIn(read.out).find((e) => typeof e.props.className === 'string' && e.props.className.startsWith('chip'))?.props.children;
  assert.equal(lit(), false);
  mic.frame();
  light.act(() => undefined);
  read.act(() => undefined);
  assert.equal(lit(), true);
  assert.equal(chip(), 'clipped');
  light.act(() => (elementsIn(light.out)[0].props.onClick as () => void)());
  read.act(() => undefined);
  assert.equal(lit(), false);
  assert.equal(chip(), undefined, 'the readout kept the clip after the light was cleared');
});

test("a take's row says how loud it was recorded: its peak, and a chip when it clipped or ran hot", () => {
  const text = (level: { peak: number; clips: number }) =>
    elementsIn(mountComponent(TakeLevel, { level }).out)
      .map((e) => [e.props.className, [e.props.children].flat().join('')])
      .filter(([c]) => c);
  assert.deepEqual(text({ peak: 0.5, clips: 0 }), [['meta', 'peak -6.0 dB']]);
  assert.deepEqual(text({ peak: 1, clips: 2 }), [
    ['meta', 'peak 0.0 dB'],
    ['chip bad', 'clipped'],
  ]);
  assert.deepEqual(text({ peak: 0.9, clips: 0 }), [
    ['meta', 'peak -0.9 dB'],
    ['chip warn', 'hot'],
  ]);
});

test("a take recorded while the meter never ran a frame (the tab hidden), which this browser can't decode, isn't called silent", async () => {
  // A microphone, and a recorder that hands over what it took when stopped. No frame of the meter ever runs, and the
  // take doesn't decode here, so nothing says how loud it was.
  const track = { stop: () => undefined };
  Object.defineProperty(g, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } } });
  g.MediaRecorder = class {
    static isTypeSupported = () => true;
    mimeType = 'audio/webm';
    ondataavailable?: (e: { data: Blob }) => void;
    onstop?: () => void;
    start() {}
    stop() {
      this.ondataavailable?.({ data: new Blob(['take']) });
      this.onstop?.();
    }
  };
  g.AudioContext = class {
    createAnalyser = () => ({ fftSize: 4, getFloatTimeDomainData: () => undefined });
    createMediaStreamSource = () => ({ connect: () => undefined });
    decodeAudioData = async () => {
      throw new Error('cannot decode');
    };
    close = async () => undefined;
  };
  g.requestAnimationFrame = () => 0;
  g.cancelAnimationFrame = () => undefined;
  const sent = api.uploadAudio;
  const using = api.useTake;
  // Long enough for the scene's words, so only a silence check could keep it out of use.
  api.uploadAudio = async () => ({ id: 'take-1', duration: 30 }) as Awaited<ReturnType<typeof api.uploadAudio>>;
  let used: string | null = null;
  api.useTake = async (_l: string, _s: string, take: string) => {
    used = take;
    throw new Error('not here');
  };
  try {
    keydowns.clear();
    const m = mountComponent(VoiceMode, {});
    key('r', page);
    await tick();
    m.act(() => undefined);
    key('r', page);
    for (let i = 0; i < 20 && used === null; i++) await tick();
    assert.doesNotMatch(String(useStore.getState().toast ?? ''), /silent/);
    assert.equal(used, 'take-1', "the scene's first take, not silent as far as anyone knows, wasn't put in use");
  } finally {
    api.uploadAudio = sent;
    api.useTake = using;
  }
});

test("after Down, the scene before's takes aren't shown (or picked from) while the next scene's are on their way", async () => {
  const take = { id: '2026-10-12T10-00-00-000Z', src: 'vo/takes/L/one/2026-10-12T10-00-00-000Z.m4a', duration: 3, aligned: false, current: false };
  const asked = api.takes;
  // Scene one has a take; scene two's never come.
  api.takes = (_l: string, scene: string) => (scene === 'one' ? Promise.resolve({ takes: [take] }) : new Promise(() => undefined));
  try {
    keydowns.clear();
    const m = mountComponent(VoiceMode, {});
    const rows = () => elementsIn(m.out).filter((e) => typeof e.props.className === 'string' && /^take( on)?$/.test(e.props.className)).length;
    await tick();
    m.act(() => undefined);
    assert.equal(rows(), 1, "scene one's take isn't listed");
    key('ArrowDown', page);
    // The store's change draws the tab again.
    m.rerender({});
    assert.equal(useStore.getState().sceneId, 'two');
    assert.equal(rows(), 0, "scene one's take is still listed under scene two");
  } finally {
    api.takes = asked;
  }
});

test("a take's waveform is its own: listening to another, no drawing of it has the one before's peaks, not even the first", async () => {
  // Take a decodes to a loud sample; take b's file never comes.
  g.fetch = async (url: string) => (url === 'a.m4a' ? { arrayBuffer: async () => new ArrayBuffer(4) } : new Promise(() => undefined));
  g.AudioContext = class {
    decodeAudioData = async () => ({ getChannelData: () => new Float32Array([0.5, 0.5]) });
    close = async () => undefined;
  };
  // Every drawing: the take it was for, and the peaks it had.
  const drawn: [string | undefined, number | undefined][] = [];
  const Probe = ({ url }: { url?: string }) => {
    drawn.push([url, useWave(url)?.[0]]);
    return null;
  };
  const m = mountComponent(Probe, { url: 'a.m4a' });
  for (let i = 0; i < 5; i++) await tick();
  m.act(() => undefined);
  assert.deepEqual(drawn.at(-1), ['a.m4a', 0.5]);
  drawn.length = 0;
  m.rerender({ url: 'b.m4a' });
  assert.deepEqual(drawn, drawn.map(() => ['b.m4a', undefined]), "take b was drawn with take a's waveform");
});
