// The VO chain on made-up takes: a voice-like tone at two mic gains, a burst to time, silence, and a file that isn't
// audio. Needs ffmpeg. Run: node scripts/test.mjs editor/server/vo-chain
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { DEFAULT_CHAIN } from '../shared/vo-chain';
import { loudness, processTake } from './vo-chain';

const TARGET_LUFS = DEFAULT_CHAIN.loudness.lufs;

const DIR = mkdtempSync(join(tmpdir(), 'vo-studio-vo-chain-test-'));
after(() => rmSync(DIR, { recursive: true, force: true }));
const at = (name: string) => join(DIR, name);

/** A WAV from an aevalsrc expression in t: 48 kHz mono, `d` seconds. */
const make = (name: string, expr: string, d: number) => {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${expr}':s=48000:d=${d}`, '-c:a', 'pcm_f32le', at(name)], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return at(name);
};
/** A vowel-ish tone on 130 Hz, in syllables, with hiss under it. */
const voice = (gain: number) =>
  `${0.06 * gain}*(sin(2*PI*130*t)+0.5*sin(2*PI*260*t)+0.35*sin(2*PI*390*t)+0.2*sin(2*PI*1200*t)+0.1*sin(2*PI*3000*t))*pow(sin(PI*4*t),2)*lt(mod(t,2),1.6)+${0.0004 * gain}*(random(0)-0.5)`;
const samples = (file: string) => {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, String(r.stderr));
  return new Float32Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.length / 4);
};
const truePeak = (file: string) => {
  const err = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  return Number(/True peak:\s+Peak:\s+(-?[\d.]+) dBFS/.exec(err)?.[1]);
};
const seconds = (file: string) => Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).stdout);

describe('the VO chain', () => {
  for (const [what, gain] of [
    ['quiet', 0.5],
    ['loud', 4],
  ] as const)
    test(`a ${what} take comes out at the target loudness, true peaks at -1 dBTP or under`, async () => {
      const src = make(`${what}.wav`, voice(gain), 8);
      await processTake(src, at(`${what}.m4a`), DEFAULT_CHAIN);
      assert.ok(Math.abs((await loudness(at(`${what}.m4a`))) - TARGET_LUFS) < 0.4, `loudness ${await loudness(at(`${what}.m4a`))}`);
      assert.ok(truePeak(at(`${what}.m4a`)) <= -1, `true peak ${truePeak(at(`${what}.m4a`))}`);
    });

  test("every word stays where it was: the denoiser's 25 ms is taken back off", async () => {
    const src = make('burst.wav', 'if(between(t,1,1.3)+between(t,2,2.4), 0.05*(sin(2*PI*150*t)+0.5*sin(2*PI*300*t)+0.3*sin(2*PI*900*t)+0.2*sin(2*PI*2500*t)), 0)+0.0004*(random(0)-0.5)', 3);
    await processTake(src, at('burst.m4a'), DEFAULT_CHAIN);
    const a = samples(src);
    const b = samples(at('burst.m4a'));
    // The lag that lines the burst up best, within 40 ms either way.
    const from = 0.95 * 48000;
    const n = 0.4 * 48000;
    let best = 0;
    let lag = 0;
    for (let k = -1920; k <= 1920; k++) {
      let s = 0;
      for (let i = from; i < from + n; i++) s += a[i] * b[i + k];
      if (s > best) [best, lag] = [s, k];
    }
    // What is left is the filters' phase: a few milliseconds, well inside a frame.
    assert.ok(Math.abs(lag / 48) < 8, `${lag / 48} ms late`);
    assert.ok(Math.abs(seconds(at('burst.m4a')) - 3) < 0.05, `${seconds(at('burst.m4a'))} s`);
  });

  test('silence comes through as silence, as long as it was', async () => {
    const src = make('silence.wav', '0', 2);
    await processTake(src, at('silence.m4a'), DEFAULT_CHAIN);
    assert.equal(await loudness(at('silence.m4a')), -70);
    assert.ok(Math.abs(seconds(at('silence.m4a')) - 2) < 0.05);
  });

  test("a file that isn't audio throws with ffmpeg's reason", async () => {
    writeFileSync(at('not.webm'), 'not audio');
    await assert.rejects(processTake(at('not.webm'), at('not.m4a'), DEFAULT_CHAIN), (e: Error) => e.message.length > 0 && e.message !== 'ffmpeg is not installed');
  });
});
