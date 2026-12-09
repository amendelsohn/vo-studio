#!/usr/bin/env node
/**
 * The library's specimen sheet: every layout, component and template in
 * content/library rendered on the project's backdrop with its slot defaults, each
 * internal cue fired (the `Lib-<id>` compositions, src/doc/specimens.tsx).
 *
 *   vo-studio specimens [--only id,id] [--width 640]
 *
 * Writes one full-size PNG per doc to out/specimens/<id>.png and a contact
 * sheet, out/specimens/index.html (stills embedded, grouped by folder), to
 * review the library at a glance. With --only, the sheet is
 * out/specimens/partial.html, so index.html stays the whole library.
 */
import { bundle } from '@remotion/bundler';
import { getCompositions, openBrowser, renderStill } from '@remotion/renderer';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runDir } from './lib/run-dir.mjs';
import { bundleOptions } from './lib/bundler.ts';
import { CONCURRENCY, browserOptions } from '../render-settings.ts';
import { ensureProjectDirs, loadProject } from '../editor/server/project.ts';
import { OUT } from '../editor/server/paths.ts';

await loadProject();
ensureProjectDirs();

const usage = (why) => {
  console.error(`specimens: ${why} (usage: vo-studio specimens [--only id,id] [--width 640])`);
  process.exit(2);
};
let only = null;
let width = 640;
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === '--only') only = (process.argv[++i] ?? '').split(',').filter(Boolean);
  else if (a === '--width') width = Number(process.argv[++i]);
  else usage(`unknown argument ${a}`);
}
if (only && !only.length) usage('--only needs a doc id');
if (!(width >= 64 && width <= 1920)) usage('--width is from 64 to 1920');

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const outDir = join(OUT, 'specimens');
mkdirSync(outDir, { recursive: true });

console.log('bundling…');
// The bundle, in this run's directory in tmp: gone however the run ends (lib/run-dir.mjs).
const run = runDir('specimens');
const groups = new Map();
let failed = 0;
let browser = null;
try {
  const serveUrl = await bundle({ ...bundleOptions(), outDir: join(run.dir, 'bundle') });
  browser = await openBrowser('chrome', browserOptions());
  const comps = (await getCompositions({ serveUrl, inputProps: {}, puppeteerInstance: browser })).filter((c) => c.id.startsWith('Lib-'));
  const targets = only ? comps.filter((c) => only.includes(c.id.slice(4))) : comps;
  if (only && targets.length !== only.length) usage(`no such doc: ${only.filter((o) => !comps.some((c) => c.id === `Lib-${o}`)).join(', ')}`);
  // Several docs at once, each in a tab of its own on the one browser; the sheet keeps the library's order.
  const drawn = new Array(targets.length);
  let next = 0;
  const draw = async () => {
    for (let i; (i = next++) < targets.length; ) {
      const comp = targets[i];
      const doc = comp.props.doc;
      const frame = comp.durationInFrames - 1;
      try {
        await renderStill({ ...browserOptions(), composition: comp, serveUrl, output: join(outDir, `${doc.id}.png`), frame, puppeteerInstance: browser, overwrite: true });
        const thumb = join(outDir, `.${doc.id}.jpeg`);
        await renderStill({ ...browserOptions(), composition: comp, serveUrl, output: thumb, frame, scale: width / 1920, imageFormat: 'jpeg', jpegQuality: 82, puppeteerInstance: browser, overwrite: true });
        drawn[i] = thumb;
        console.log(`  ${doc.id}`);
      } catch (e) {
        failed++;
        console.error(`  ✗ ${doc.id}: ${e.message.split('\n')[0]}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, draw));
  for (const [i, comp] of targets.entries()) {
    const thumb = drawn[i];
    if (!thumb) continue;
    const doc = comp.props.doc;
    const kind = doc.kind;
    const group = `${kind === 'template' ? 'Templates' : kind === 'layout' ? 'Layouts' : 'Components'}${doc.folder ? ` / ${doc.folder}` : ''}`;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(`
      <figure>
        <img src="data:image/jpeg;base64,${readFileSync(thumb).toString('base64')}" width="${width}" alt="">
        <figcaption>
          <div class="name">${esc(doc.name)} <span class="id">${esc(doc.id)}</span></div>
          <div class="desc">${esc(doc.description)}</div>
          ${doc.cues?.length ? `<div class="meta">cues: ${doc.cues.map(esc).join(', ')}</div>` : ''}
          ${doc.params?.length ? `<div class="meta">slots: ${doc.params.map((p) => `${esc(p.name)} <i>${p.kind}</i>`).join(', ')}</div>` : ''}
        </figcaption>
      </figure>`);
  }
} finally {
  if (browser) await browser.close({ silent: true }).catch(() => {});
  run.remove();
}

const sections = [...groups.entries()]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([g, tiles]) => `<section><h2>${esc(g)}</h2><div class="grid">${tiles.join('')}</div></section>`)
  .join('\n');
writeFileSync(
  join(outDir, only ? 'partial.html' : 'index.html'),
  `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Library specimens</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { margin: 0; padding: 24px; background: #0f1218; color: #e8e4d8; font: 14px/1.5 Inter, system-ui, sans-serif; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  h2 { font-size: 17px; margin: 34px 0 12px; border-bottom: 1px solid #2a3342; padding-bottom: 6px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(${width}px, 1fr)); gap: 18px; }
  figure { margin: 0; background: #161b24; border: 1px solid #2a3342; border-radius: 8px; overflow: hidden; }
  img { display: block; width: 100%; height: auto; }
  figcaption { padding: 8px 10px 10px; }
  .name { font-weight: 700; } .id { color: #9aa3b5; font-weight: 400; font-size: 12px; }
  .desc { margin: 4px 0; } .meta { color: #9aa3b5; font-size: 12px; }
</style></head><body>
<h1>Library specimens</h1>
<div class="meta">Each doc with its slot defaults, every cue fired. Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')}.</div>
${sections}
</body></html>
`,
);
console.log(`specimens: out/specimens/${only ? 'partial' : 'index'}.html`);
process.exit(failed ? 1 : 0);
