// The chunked render of a video (scripts/render-video.ts), of a scratch project, against a fake Remotion (see
// render-video.fixture.ts). Run: node scripts/test.mjs scripts/render-video
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { CALLS, calls, COMP, esc, FAKE, kept, leftovers, lesson, MP4, nodeTs, OUT, PKG, plan, probe, ROOT, run, sounds } from './render-video.fixture';

describe('a chunked render', () => {
  test('renders every chunk, joins them into the whole video, frames and sound, and keeps them', async () => {
    const { total, chunks } = plan();
    assert.ok(chunks.length >= 5, `${chunks.length} chunks`);
    const r = await run();
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(
      r.calls.chunks.map((c) => [c.from, c.to]),
      chunks.map((c) => [c.from, c.to]),
    );
    assert.deepEqual(probe(MP4).frames, total);
    assert.ok(Math.abs(probe(MP4).sound - total / 30) < 0.05, String(probe(MP4).sound));
    assert.equal(kept().length, 2 * chunks.length);
    assert.equal(sounds().length, 1);
    assert.deepEqual(leftovers(), []);
    assert.match(r.out, new RegExp(`^Rendered ${total}/${total}$`, 'm'));
    assert.match(r.out, new RegExp(`^Encoded ${total}/${total}$`, 'm'));
    // The last line names the file where it is: the editor's job reads it to know it is whole.
    assert.match(r.out, new RegExp(`^\\+ ${esc(MP4)} [\\d.]+ MB$`, 'm'));
    // Its tmp went with it.
    assert.deepEqual(readdirSync(join(OUT, '.tmp')), []);
  });

  test('told where to write it (as the editor does, to a part it renames once whole), it writes there and keeps its chunks where they were', async () => {
    const part = join(OUT, `.${COMP}.123-j1.mp4`);
    const r = await run([part]);
    assert.equal(r.code, 0, r.out);
    assert.equal(probe(part).frames, plan().total);
    assert.equal(existsSync(MP4), false);
    assert.match(r.out, new RegExp(`^\\+ ${esc(part)} [\\d.]+ MB$`, 'm'));
    assert.equal(kept().length, 2 * plan().chunks.length);
  });

  test('again, unchanged, renders nothing and joins the same video', async () => {
    await run();
    const before = kept();
    const r = await run();
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.calls.chunks, []);
    assert.match(r.out, new RegExp(`^${plan().chunks.length} chunks: ${plan().chunks.length} kept from earlier renders`, 'm'));
    assert.equal(probe(MP4).frames, plan().total);
    assert.deepEqual(kept(), before);
  });

  test("after an edit to one scene, renders that scene's chunks and the transition into it, and drops the chunks it replaced", async () => {
    await run();
    const before = kept();
    const sound = sounds();
    lesson((l) => (l.scenes.close.background = { kind: 'color', color: '#123456' }));
    const r = await run();
    assert.equal(r.code, 0, r.out);
    const want = plan().chunks.filter((c) => c.scenes.includes('close'));
    assert.deepEqual([want.length, want[0].label, want[2].label], [3, 'opening → close', 'close → comp:test.outro']);
    assert.deepEqual(
      r.calls.chunks.map((c) => [c.from, c.to]),
      want.map((c) => [c.from, c.to]),
    );
    assert.equal(probe(MP4).frames, plan().total);
    // Three chunks replaced, none added beside them.
    assert.equal(kept().length, before.length);
    assert.equal(kept().filter((f) => !before.includes(f)).length, 6);
    // It sounds the same, so its sound wasn't encoded again.
    assert.deepEqual(sounds(), sound);
  });

  test('the master is the same video at 4/3 the frame size, with chunks of its own', async () => {
    const master = `${COMP}-master`;
    await run();
    rmSync(CALLS, { force: true });
    const argv = ['--import', pathToFileURL(join(FAKE, 'register.mjs')).href, ...nodeTs, join(PKG, 'scripts/render-video.ts'), master];
    const r = spawnSync(process.execPath, argv, { cwd: PKG, encoding: 'utf8', env: { ...process.env, VO_STUDIO_PKG: PKG, VO_STUDIO_PROJECT: ROOT, VO_STUDIO_CONCURRENCY: '6', VO_STUDIO_BROWSERS: '1' } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // None of the preview's chunks is the master's: the frame size is in every key.
    assert.equal(calls().chunks.length, plan().chunks.length);
    assert.equal(probe(join(OUT, `${master}.mp4`)).frames, plan().total);
    assert.equal(readdirSync(join(OUT, '.chunks', master)).filter((f) => /\.ts$/.test(f)).length, plan().chunks.length);
    assert.equal(kept().length, 2 * plan().chunks.length);
  });

  test("`vo-studio render --master` says what the editor asks about before a publish render, and renders", () => {
    const argv = ['--import', pathToFileURL(join(FAKE, 'register.mjs')).href, ...nodeTs, join(PKG, 'scripts/render.ts'), 'T1', '--master'];
    const r = spawnSync(process.execPath, argv, { cwd: PKG, encoding: 'utf8', env: { ...process.env, VO_STUDIO_PKG: PKG, VO_STUDIO_PROJECT: ROOT, VO_STUDIO_CONCURRENCY: '6', VO_STUDIO_BROWSERS: '1' } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stderr, /^warning: No take: /m);
    assert.match(r.stdout, new RegExp(`^\\+ ${esc(join(OUT, `${COMP}-master.mp4`))} `, 'm'));
  });
});
