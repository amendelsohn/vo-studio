// Voiceover's input meter and what it says about a recording's level: the scale, the bar's fall and the peak tick, the
// clip count, and the verdict on the gain. Run: node scripts/test.mjs editor/src/mic
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLIP_GAP, FLAT, levelOf } from '../shared/level';
import { levelVerdict, meterAt, meterFrame, newMeter, resetMeter } from './mic';

const frame = (v: number, n = 64) => new Float32Array(n).fill(v);
const near = (a: number, b: number, why?: string) => assert.ok(Math.abs(a - b) < 1e-6, `${why ?? ''} ${a} is not ${b}`);

test('the scale gives the top 20 dB half the meter', () => {
  near(meterAt(0), 1);
  near(meterAt(-20), 0.5);
  near(meterAt(-6), 0.85);
  near(meterAt(-3), 0.925);
  near(meterAt(-60), 0.025);
  near(meterAt(-120), 0);
  near(meterAt(3), 1);
});

test("the bar falls back 20 dB a second after a peak; the peak tick holds 1.5 s, then falls with the bar", () => {
  const m = newMeter();
  meterFrame(m, frame(0.5), 1000);
  near(m.bar, 20 * Math.log10(0.5));
  near(m.hold, m.bar);
  meterFrame(m, frame(0), 1100);
  near(m.bar, 20 * Math.log10(0.5) - 2, 'the bar after 100 ms');
  near(m.hold, 20 * Math.log10(0.5), 'the tick moved inside its hold');
  meterFrame(m, frame(0), 2600);
  assert.ok(m.hold < 20 * Math.log10(0.5) - 2, 'the tick held past 1.5 s');
  near(m.hold, m.bar);
  assert.equal(m.max, 0.5, 'the loudest sample since the reset');
});

test('the RMS of a frame, and its peak from the loudest sample', () => {
  const m = newMeter();
  meterFrame(m, new Float32Array([0.5, -0.5, 0.5, -0.5]), 0);
  near(m.rms, 0.5);
  meterFrame(m, new Float32Array([0, -0.8, 0, 0]), 10);
  near(m.peak, 0.8);
  near(m.rms, 0.4);
});

test('a clip that lasts several frames counts once; a second one after a quiet frame counts again; a reset clears them', () => {
  const m = newMeter();
  meterFrame(m, frame(1), 0);
  meterFrame(m, frame(1), 16);
  assert.equal(m.clips, 1);
  meterFrame(m, frame(0.05), 32);
  meterFrame(m, frame(-1), 48);
  assert.equal(m.clips, 2);
  resetMeter(m);
  assert.deepEqual([m.clips, m.max], [0, 0]);
});

test("what a peak says about the gain: clipped, hot over -3 dB, good from -18, low under, and no signal under -40", () => {
  const tone = (db: number, clips = 0) => levelVerdict(10 ** (db / 20), clips).word;
  assert.equal(tone(-0.5, 1), 'clipped');
  assert.equal(tone(-2), 'hot');
  assert.equal(tone(-4), 'good');
  assert.equal(tone(-17), 'good');
  assert.equal(tone(-25), 'low');
  assert.equal(tone(-45), 'no signal');
  assert.match(levelVerdict(1, 3).why, /3 times/);
});

test("a recording's level: its loudest sample, and its clips, clipped samples close together counting as one", () => {
  const x = new Float32Array(20000).fill(0.1);
  x[50] = -0.5;
  assert.deepEqual(levelOf(x), { peak: 0.5, clips: 0 });
  x[100] = 1;
  x[101] = 1;
  x[100 + CLIP_GAP] = -1;
  assert.deepEqual(levelOf(x), { peak: 1, clips: 1 });
  x[102 + 2 * CLIP_GAP] = 1;
  assert.equal(levelOf(x).clips, 2);
});

// A voice clipped at the interface, then turned down 5 dB by the system's input volume: Chrome gives the page 16-bit
// samples, so every sample of a cut-off crest is the same number, well under full scale.
const voice = (n: number, gain: number, drive = 1, seed = 1, hiss = 0.002, hz = 110) => {
  let r = seed;
  const noise = () => ((r = (r * 16807) % 2147483647) / 2147483647 - 0.5) * hiss;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = drive * (0.7 * Math.sin((2 * Math.PI * hz * i) / 48000) + 0.3 * Math.sin((2 * Math.PI * 3 * hz * i) / 48000)) + noise();
    x[i] = Math.round(Math.max(-1, Math.min(1, v)) * gain * 32767) / 32768;
  }
  return x;
};

test('a crest cut flat under full scale is a clip: the interface clipped, and the input volume turned it down after', () => {
  const x = voice(2048, 10 ** (-5 / 20), 1.6);
  const m = newMeter();
  meterFrame(m, x, 0);
  assert.ok(m.peak < 0.6, `peak ${m.peak}`);
  assert.equal(m.clips, 1);
  const lv = levelOf(x);
  assert.equal(lv.clips, 1);
  assert.match(levelVerdict(lv.peak, lv.clips).why, /cut flat at -5\.0 dB.*input volume/);
});

test("a voice's own crests are not flat tops, however low or loud, and in a quiet room too", () => {
  // The last: a 30 Hz thump (a plosive) at -18 dB in a quiet room, whose crests hold one 16-bit value for 6 samples.
  for (const [gain, seed, hiss, hz] of [[10 ** (-5 / 20), 1, 0.002, 110], [0.9, 2, 0.002, 110], [0.12, 3, 0.002, 110], [0.17, 4, 1e-4, 30]]) {
    const x = voice(48000, gain, 1, seed, hiss, hz);
    assert.equal(levelOf(x).clips, 0, `at ${gain}`);
    const m = newMeter();
    for (let i = 0; i + 2048 <= x.length; i += 800) meterFrame(m, x.subarray(i, i + 2048), i);
    assert.equal(m.clips, 0, `the meter at ${gain}`);
  }
});

// A crest cut at `level` for `k` samples, the wave rising to it and falling from it at `slope` a sample.
const crest = (k: number, level = 0.5, slope = 0.02, n = 400) => {
  const x = new Float32Array(n).map((_, i) => 0.2 * Math.sin(i / 9));
  for (let i = 1; i <= 20; i++) {
    x[100 - i] = level - slope * i;
    x[100 + k - 1 + i] = level - slope * i;
  }
  for (let i = 0; i < k; i++) x[100 + i] = level;
  return x;
};

test('a flat top is FLAT samples at the peak, with the wave falling steeply away from both ends: cut while it rose', () => {
  assert.equal(levelOf(crest(FLAT - 1)).clips, 0);
  assert.equal(levelOf(crest(FLAT)).clips, 1);
  // Resampled on its way to the page, it ripples a little, and still counts.
  const rs = crest(40);
  for (let i = 0; i < 40; i++) rs[100 + i] += (i % 2 ? 1 : -1) * 6e-5;
  assert.equal(levelOf(rs).clips, 1);
  // Held as long, but round: a crest that falls away from its top slowly is the voice's own.
  assert.equal(levelOf(crest(40, 0.5, 0.0004)).clips, 0);
  // Under the recording's peak, it isn't the clip level.
  const under = crest(40, 0.25);
  under[300] = 0.6;
  assert.equal(levelOf(under).clips, 0);
});

test('a flat top is looked for in each channel apart', () => {
  const mono = crest(40);
  const st = new Float32Array(mono.length * 2);
  mono.forEach((v, i) => {
    st[2 * i] = v;
    st[2 * i + 1] = 0.3 * Math.sin(i / 5);
  });
  assert.equal(levelOf(st, 1).clips, 0);
  assert.equal(levelOf(st, 2).clips, 1);
});
