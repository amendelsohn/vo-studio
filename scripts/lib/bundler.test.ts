import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { scratchDir } from '../../editor/server/test-scratch';

const SCRATCH = scratchDir('bundler');
const R = SCRATCH.dir;
// The project the paths name is VO_STUDIO_PROJECT's when they are first imported: set here, before.
process.env.VO_STUDIO_PROJECT = R;
const { PKG } = await import('../../editor/server/paths');
const { bundleCodeHash } = await import('./bundler');

test("the project's own code counts by what it does: a comment or a blank line in its config or a plugin draws nothing new", () => {
  const bundle = join(R, 'bundle');
  mkdirSync(join(R, 'plugins'), { recursive: true });
  mkdirSync(bundle, { recursive: true });
  const config = join(R, 'vo-studio.config.ts');
  const plugin = join(R, 'plugins', 'meter.tsx');
  writeFileSync(join(bundle, 'vo-studio-files.json'), JSON.stringify({ files: [join(PKG, 'src', 'index.ts'), config, plugin] }));
  const key = (cfg: string, plug: string) => {
    writeFileSync(config, cfg);
    writeFileSync(plugin, plug);
    return bundleCodeHash(bundle);
  };
  const cfg = "export default { name: 'A', wpm: 150 };\n";
  const plug = 'export const Meter = ({ v }: { v: number }) => <div>{v}</div>;\n';
  const was = key(cfg, plug);
  assert.equal(key(`// The channel.\n\n${cfg}\n\n`, `/* The meter. */\n${plug.replace('<div>', '<div >')}`), was);
  assert.notEqual(key(cfg.replace('150', '160'), plug), was);
  assert.notEqual(key(cfg, plug.replace('{v}', '{v}%')), was);
  // One esbuild can't read counts by its bytes.
  assert.notEqual(key(`${cfg}export const = ;\n`, plug), key(`${cfg}export const = ;\n\n`, plug));
});
