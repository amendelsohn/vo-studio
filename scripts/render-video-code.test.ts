// The chunked render of a video (scripts/render-video.ts), of a scratch project, against a fake Remotion (see
// render-video.fixture.ts). Run: node scripts/test.mjs scripts/render-video
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { CONFIG, plan, ROOT, run } from './render-video.fixture';

describe('a chunked render, after a change to its code', () => {

  test("a change to the project's own code (its config) renders every chunk again: what it draws differently can't be told from the files", async () => {
    await run();
    writeFileSync(join(ROOT, 'vo-studio.config.ts'), `${CONFIG}// A comment: the same project, another file.\n`);
    try {
      const r = await run();
      assert.equal(r.code, 0, r.out);
      assert.equal(r.calls.chunks.length, plan().chunks.length);
      // Said, as a change in public/ is: otherwise a render that draws everything again looks like a bug.
      assert.match(r.out, /The code the video draws with changed since the last render \(the config, a plugin or what they import\), so every chunk renders again\./);
      assert.doesNotMatch((await run()).out, /The code the video draws with changed/);
    } finally {
      writeFileSync(join(ROOT, 'vo-studio.config.ts'), CONFIG);
    }
  });

  test("a change to a plugin the bundle takes in renders every chunk again; to the project's other code, nothing", async () => {
    mkdirSync(join(ROOT, 'plugins'), { recursive: true });
    mkdirSync(join(ROOT, 'scripts'), { recursive: true });
    writeFileSync(join(ROOT, 'plugins/local.tsx'), 'export const drawn = 1;\n');
    writeFileSync(join(ROOT, 'plugins/data.json'), '{ "bars": 1 }\n');
    writeFileSync(join(ROOT, 'plugins/server.ts'), 'export const served = 1;\n');
    writeFileSync(join(ROOT, 'scripts/tool.mjs'), 'console.log(1);\n');
    const env = { FAKE_BUNDLED: JSON.stringify([join(ROOT, 'plugins/local.tsx'), join(ROOT, 'plugins/data.json')]) };
    try {
      await run([], env);
      const kept = await run([], env);
      assert.equal(kept.calls.chunks.length, 0, 'nothing changed: every chunk is kept');
      // A server half and a script: no render draws with them.
      writeFileSync(join(ROOT, 'plugins/server.ts'), 'export const served = 2;\n');
      writeFileSync(join(ROOT, 'scripts/tool.mjs'), 'console.log(2);\n');
      assert.deepEqual((await run([], env)).calls.chunks, []);
      writeFileSync(join(ROOT, 'plugins/local.tsx'), 'export const drawn = 2;\n');
      const r = await run([], env);
      assert.equal(r.code, 0, r.out);
      assert.equal(r.calls.chunks.length, plan().chunks.length);
      // Data it imports is code the render draws with too.
      writeFileSync(join(ROOT, 'plugins/data.json'), '{ "bars": 2 }\n');
      assert.equal((await run([], env)).calls.chunks.length, plan().chunks.length);
      // A package.json webpack read to resolve an import, by what resolves it: not a version, script or dependency.
      const pkg = join(ROOT, 'plugins/package.json');
      const withPkg = { FAKE_BUNDLED: JSON.stringify([...JSON.parse(env.FAKE_BUNDLED), pkg]) };
      writeFileSync(pkg, JSON.stringify({ name: 'local', version: '1.0.0', exports: './local.tsx' }));
      await run([], withPkg);
      writeFileSync(pkg, JSON.stringify({ name: 'local', version: '1.0.1', exports: './local.tsx', scripts: { x: 'y' }, dependencies: { a: '1' } }));
      assert.deepEqual((await run([], withPkg)).calls.chunks, []);
      writeFileSync(pkg, JSON.stringify({ name: 'local', version: '1.0.1', exports: './other.tsx' }));
      assert.equal((await run([], withPkg)).calls.chunks.length, plan().chunks.length);
      // A file in public/ webpack read (a manifest require.context found) is code too, from the run it is added in.
      const manifest = join(ROOT, 'public/cards/manifest.json');
      mkdirSync(dirname(manifest), { recursive: true });
      writeFileSync(manifest, '{}');
      assert.equal((await run([], { FAKE_BUNDLED: JSON.stringify([...JSON.parse(withPkg.FAKE_BUNDLED), manifest]) })).calls.chunks.length, plan().chunks.length);
    } finally {
      rmSync(join(ROOT, 'plugins'), { recursive: true, force: true });
      rmSync(join(ROOT, 'public/cards'), { recursive: true, force: true });
      rmSync(join(ROOT, 'scripts/tool.mjs'), { force: true });
    }
  });
});
