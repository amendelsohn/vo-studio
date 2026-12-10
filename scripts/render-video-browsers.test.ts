// The chunked render of a video (scripts/render-video.ts), of a scratch project, against a fake Remotion (see
// render-video.fixture.ts). Run: node scripts/test.mjs scripts/render-video
import assert from 'node:assert/strict';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { CHUNKS, esc, kept, leftovers, MP4, OUT, plan, probe, run, sounds } from './render-video.fixture';

describe('a chunked render, on browsers', () => {

  test('tries a chunk that fails again with a new browser and half the tabs, and keeps the fewer tabs after it', async () => {
    const { chunks } = plan();
    const r = await run([], { FAKE_FAIL: `${chunks[1].from}:1` });
    assert.equal(r.code, 0, r.out);
    assert.match(
      r.out,
      new RegExp(`^Chunk 2 of ${chunks.length} \\(${chunks[1].label}\\) failed: Could not take a screenshot because Google Chrome ran out of memory or disk space\\. Decrease the concurrency to use less RAM\\. Trying it again with a new browser and 3 tabs \\(try 2 of 3\\)\\.$`, 'm'),
    );
    assert.deepEqual(
      r.calls.chunks.map((c) => [c.from, c.concurrency]),
      [[chunks[0].from, 6], [chunks[1].from, 6], ...chunks.slice(1).map((c) => [c.from, 3])],
    );
    assert.equal(r.calls.browsers, 2);
    assert.equal(probe(MP4).frames, plan().total);
  });

  test('with two browsers, draws every chunk once between them and joins them in order', async () => {
    const r = await run([], { VO_STUDIO_BROWSERS: '2' });
    assert.equal(r.code, 0, r.out);
    assert.equal(r.calls.browsers, 2);
    assert.deepEqual(r.calls.chunks.map((c) => c.from).sort((a, b) => a - b), plan().chunks.map((c) => c.from));
    assert.equal(probe(MP4).frames, plan().total);
    assert.match(r.out, new RegExp(`^Rendered ${plan().total}/${plan().total}$`, 'm'));
  });

  test('with two browsers and one long chunk to draw, draws it in two parts at once, and it joins as drawn whole', async () => {
    await run();
    const sound = sounds();
    // The longest chunk's files go: its sound is the largest.
    const [key] = kept()
      .filter((f) => f.endsWith('.wav'))
      .sort((a, b) => statSync(join(CHUNKS, b)).size - statSync(join(CHUNKS, a)).size)[0]
      .split('.');
    for (const ext of ['ts', 'wav']) rmSync(join(CHUNKS, `${key}.${ext}`));
    const r = await run([], { VO_STUDIO_BROWSERS: '2' });
    assert.equal(r.code, 0, r.out);
    assert.equal(r.calls.chunks.length, 2);
    const [a, b] = r.calls.chunks.map((c) => [c.from, c.to]).sort((x, y) => x[0] - y[0]);
    const long = plan().chunks.find((c) => c.from === a[0])!;
    assert.ok(long.to - long.from >= 600, `${long.to - long.from} frames`);
    const mid = long.from + Math.round((long.to - long.from) / 2);
    assert.deepEqual([a, b], [[long.from, mid], [mid, long.to]]);
    assert.equal(r.calls.browsers, 2);
    assert.equal(kept().length, 2 * plan().chunks.length);
    assert.deepEqual(leftovers(), []);
    assert.equal(probe(MP4).frames, plan().total);
    assert.ok(Math.abs(probe(MP4).sound - plan().total / 30) < 0.05, String(probe(MP4).sound));
    // Its sound is the same, so it wasn't encoded again.
    assert.deepEqual(sounds(), sound);
    assert.match(r.out, new RegExp(`^Rendered ${plan().total}/${plan().total}$`, 'm'));
  });

  test('with two browsers, a chunk that fails for good fails the render, keeping what the other finished', async () => {
    const { chunks } = plan();
    const r = await run([], { VO_STUDIO_BROWSERS: '2', FAKE_FAIL: `${chunks[1].from}:3` });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`^Error: Chunk 2 of ${chunks.length} \\(${chunks[1].label}\\) failed 3 times`, 'm'));
    assert.equal(existsSync(MP4), false);
    assert.deepEqual(leftovers(), []);
    const kept0 = r.calls.chunks.map((c) => c.from).filter((f) => f !== chunks[1].from);
    const again = await run([], { VO_STUDIO_BROWSERS: '2' });
    assert.equal(again.code, 0, again.out);
    assert.ok(!again.calls.chunks.some((c) => kept0.includes(c.from)), 'a chunk the failed render finished was drawn again');
    assert.equal(probe(MP4).frames, plan().total);
  });

  test("a scene's composition, on one browser, renders whole, straight to the file, keeping no chunks", async () => {
    const file = join(OUT, 'Ed-T1-close.mp4');
    const r = await run([], {}, false, 'Ed-T1-close');
    assert.equal(r.code, 0, r.out);
    const [call, ...more] = r.calls.chunks;
    assert.deepEqual(more, []);
    assert.equal(call.from, 0);
    assert.equal(probe(file).frames, call.to);
    assert.match(r.out, new RegExp(`^Rendered ${call.to}/${call.to}$`, 'm'));
    // Said once every frame is drawn, so the editor's progress bar doesn't jump ahead and back.
    assert.ok(r.out.lastIndexOf('Rendered') < r.out.indexOf('Encoded'), r.out);
    assert.match(r.out, new RegExp(`^\\+ ${esc(file)} [\\d.]+ MB$`, 'm'));
    assert.equal(existsSync(CHUNKS), false);
    assert.deepEqual(readdirSync(join(OUT, '.tmp')), []);
  });

  test("a scene's composition, on two browsers, is drawn in two halves at once and joined, keeping no chunks", async () => {
    const file = join(OUT, 'Ed-T1-opening.mp4');
    const r = await run([], { VO_STUDIO_BROWSERS: '2' }, false, 'Ed-T1-opening');
    assert.equal(r.code, 0, r.out);
    const [a, b, ...more] = r.calls.chunks.sort((x, y) => x.from - y.from);
    assert.deepEqual(more, []);
    assert.equal(a.from, 0);
    assert.equal(b.from, a.to);
    assert.ok(Math.abs(a.to - a.from - (b.to - b.from)) <= 1, JSON.stringify([a, b]));
    const got = probe(file);
    assert.equal(got.frames, b.to);
    assert.ok(Math.abs(got.sound - b.to / 30) < 0.05, `${got.sound}s of sound for ${b.to} frames`);
    assert.match(r.out, new RegExp(`^Rendered ${b.to}/${b.to}$`, 'm'));
    assert.ok(r.out.lastIndexOf('Rendered') < r.out.indexOf('Encoded'), r.out);
    assert.match(r.out, new RegExp(`^Encoded ${b.to}/${b.to}$`, 'm'));
    assert.match(r.out, new RegExp(`^\\+ ${esc(file)} [\\d.]+ MB$`, 'm'));
    assert.equal(existsSync(CHUNKS), false);
    assert.deepEqual(readdirSync(join(OUT, '.tmp')), []);
  });
});
