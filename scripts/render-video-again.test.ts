// The chunked render of a video (scripts/render-video.ts), of a scratch project, against a fake Remotion (see
// render-video.fixture.ts). Run: node scripts/test.mjs scripts/render-video
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { ASSET, esc, plan, ROOT, run, SCRATCH } from './render-video.fixture';

describe('a chunked render, again', () => {

  test('--fresh renders every chunk again', async () => {
    await run();
    const r = await run(['--fresh']);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.calls.chunks.length, plan().chunks.length);
  });

  test('a file in public/ changed since the last render renders every chunk again, and says which', async () => {
    await run();
    utimesSync(join(ROOT, 'public', ASSET), new Date(), new Date(Date.now() + 5000));
    const r = await run();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, new RegExp(`^public/${esc(ASSET)} changed since the last render, so every chunk renders again\\.$`, 'm'));
    assert.equal(r.calls.chunks.length, plan().chunks.length);
    // A file added since changes nothing rendered. Nor does a take: a scene that plays one has it in its chunks' keys.
    writeFileSync(join(ROOT, 'public/images/new.png'), 'PNG');
    mkdirSync(join(ROOT, 'public/vo/T1'), { recursive: true });
    writeFileSync(join(ROOT, 'public/vo/T1/unused.m4a'), 'take');
    assert.deepEqual((await run()).calls.chunks, []);
    utimesSync(join(ROOT, 'public/vo/T1/unused.m4a'), new Date(), new Date(Date.now() + 9000));
    assert.deepEqual((await run()).calls.chunks, []);
  });

  test('a file in public/ through a link (a shared folder) changed since the last render renders every chunk again', async () => {
    const shared = join(SCRATCH.dir, 'shared-assets');
    mkdirSync(shared, { recursive: true });
    writeFileSync(join(shared, 'badge.png'), 'PNG');
    rmSync(join(ROOT, 'public/shared'), { force: true });
    symlinkSync(shared, join(ROOT, 'public/shared'));
    // And one back to public/ itself, which is walked once.
    symlinkSync(join(ROOT, 'public'), join(shared, 'loop'));
    try {
      await run();
      utimesSync(join(shared, 'badge.png'), new Date(), new Date(Date.now() + 5000));
      const r = await run();
      assert.equal(r.code, 0, r.out);
      assert.match(r.out, /^public\/shared\/badge\.png changed since the last render/m);
      assert.equal(r.calls.chunks.length, plan().chunks.length);
    } finally {
      rmSync(join(ROOT, 'public/shared'), { force: true });
      rmSync(shared, { recursive: true, force: true });
    }
  });

  test('a project named through a link to it keeps its chunks: webpack lists the files by where they really are', async () => {
    await run();
    const link = join(SCRATCH.dir, 'linked');
    rmSync(link, { force: true });
    symlinkSync(ROOT, link);
    const r = await run([], { VO_STUDIO_PROJECT: link });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.calls.chunks, []);
  });
});
