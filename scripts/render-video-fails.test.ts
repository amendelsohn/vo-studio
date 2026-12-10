// The chunked render of a video (scripts/render-video.ts), of a scratch project, against a fake Remotion (see
// render-video.fixture.ts). Run: node scripts/test.mjs scripts/render-video
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { CHUNKS, COMP, esc, kept, leftovers, lesson, MP4, nodeTs, OUT, PKG, plan, probe, REL, ROOT, run, SCRIPT } from './render-video.fixture';

describe('a chunked render that fails, is stopped or is refused', () => {

  test('fails after three tries, keeping the chunks before it, and the next render starts there', async () => {
    const { chunks } = plan();
    const r = await run([], { FAKE_FAIL: `${chunks[2].from}:3` });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`^Error: Chunk 3 of ${chunks.length} \\(${chunks[2].label}\\) failed 3 times: Could not take a screenshot`, 'm'));
    assert.deepEqual(
      r.calls.chunks.map((c) => c.concurrency),
      [6, 6, 6, 3, 1],
    );
    assert.equal(existsSync(MP4), false);
    assert.equal(kept().length, 4);
    assert.deepEqual(leftovers(), []);
    const again = await run();
    assert.equal(again.code, 0, again.out);
    assert.deepEqual(
      again.calls.chunks.map((c) => c.from),
      chunks.slice(2).map((c) => c.from),
    );
    assert.match(again.out, new RegExp(`^${chunks.length} chunks: 2 kept from earlier renders \\(${chunks[1].to} frames\\)`, 'm'));
    assert.match(again.out, new RegExp(`^Rendered ${chunks[1].to}/${plan().total}$`, 'm'));
    assert.equal(probe(MP4).frames, plan().total);
  });

  test('a chunk whose sound is short is not kept: it would put the sound after it out of step', async () => {
    const { chunks } = plan();
    const r = await run([], { FAKE_SHORT: String(chunks[1].from) });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /failed: its sound is \d+ samples, not \d+: it would put the sound after it out of step\. Trying it again/);
    assert.ok(Math.abs(probe(MP4).sound - plan().total / 30) < 0.05);
  });

  test('stopped part way (Cancel), leaves the chunks it finished and no part of the one it was on, nor its lock', async () => {
    const { chunks } = plan();
    const r = await run([], { FAKE_HANG: String(chunks[1].from) }, true);
    assert.equal(r.code, 143, r.out);
    assert.equal(kept().length, 2);
    assert.deepEqual(leftovers(), []);
    assert.deepEqual(readdirSync(join(OUT, '.tmp')), []);
  });

  test('one render of a video at a time: refused while another runs, and a lock whose render is gone is taken', async () => {
    mkdirSync(CHUNKS, { recursive: true });
    writeFileSync(join(CHUNKS, '.lock'), String(process.pid));
    const r = await run();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`^Error: Another render of ${COMP} is running \\(pid ${process.pid}\\): wait for it to finish\\.$`, 'm'));
    assert.equal(readFileSync(join(CHUNKS, '.lock'), 'utf8'), String(process.pid));
    const gone = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).stdout.trim();
    writeFileSync(join(CHUNKS, '.lock'), gone);
    const ok = await run();
    assert.equal(ok.code, 0, ok.out);
    assert.deepEqual(leftovers(), []);
  });

  test("refuses what is not a video's composition or a scene's, and a video out of step with its script or with a render error", async () => {
    const env = { ...process.env, VO_STUDIO_PKG: PKG, VO_STUDIO_PROJECT: ROOT };
    for (const comp of ['Ed-T1-nope', 'Ed-NOPE-Video', 'T1']) {
      const wrong = spawnSync(process.execPath, [...nodeTs, join(PKG, 'scripts/render-video.ts'), comp], { cwd: PKG, encoding: 'utf8', env });
      assert.equal(wrong.status, 2, comp);
      assert.match(wrong.stderr, new RegExp(`^render-video: ${comp} is not a video's composition \\(Ed-<Video>-Video or Ed-<Video>-Video-master\\) or a scene's \\(Ed-<Video>-<scene>\\) \\(usage: vo-studio render `), comp);
    }
    // A picture whose file is missing would fail the render part way: refused before a chunk is drawn.
    lesson((l) => (l.scenes.close.elements = [{ id: 'p', type: 'image', x: 960, y: 540, w: 300, h: 200, rotation: 0, scale: 1, opacity: 1, src: 'images/gone.png' }]));
    const bad = await run();
    assert.equal(bad.code, 1, bad.out);
    assert.match(bad.out, new RegExp(`^Error: Not rendering ${COMP}: T1/close: image gone shows public/images/gone\\.png, which is missing$`, 'm'));
    assert.deepEqual(bad.calls.chunks, []);
    lesson();
    writeFileSync(join(ROOT, REL), SCRIPT.replace('## S2 · Close %%scene:close%%', '## S2 · Close %%scene:close%%\n\nA new line.\n\n## S3 · More %%scene:more%%'));
    const r = await run();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`^Error: T1: its staging is out of step with ${esc(REL)}:$`, 'm'));
    assert.match(r.out, /^Run `vo-studio sync T1` or open it in the editor, then render again\.$/m);
    assert.deepEqual(r.calls.chunks, []);
  });
});
