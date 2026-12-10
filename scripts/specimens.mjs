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
 *
 * Each doc's drawings are kept in out/.specimens/ by what they draw (the doc, the docs it draws through, the code and
 * the size), so a run after an edit to one doc draws that doc and those drawn through it. A change to a file in public/
 * draws them all again, as the storyboard's stills.
 */
import { bundle } from '@remotion/bundler';
import { getCompositions, renderStill } from '@remotion/renderer';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runDir } from './lib/run-dir.mjs';
import { bundleCodeHash, bundleOptions } from './lib/bundler.ts';
import { assetStamps, changedAssets, libraryOf, sha256 } from './lib/chunks.ts';
import { CONCURRENCY, GL, browserOptions, openChrome } from '../render-settings.ts';
import { ensureProjectDirs, loadProject } from '../editor/server/project.ts';
import { OUT, PUBLIC } from '../editor/server/paths.ts';
import { unreadableContent } from '../editor/server/lessons.ts';

await loadProject();
ensureProjectDirs();

const FFMPEG = !spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).error;
/** `png` as a JPEG `w` pixels wide, at `out`: its exit code, 0 when it made it. */
const scaled = (png, out, w) =>
  new Promise((done) => {
    const p = spawn('ffmpeg', ['-v', 'error', '-y', '-i', png, '-vf', `scale=${w}:-1:flags=lanczos`, '-q:v', '3', out], { stdio: 'ignore' });
    p.on('error', () => done(1));
    p.on('exit', (code) => done(code ?? 1));
  });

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

// Drawings kept from earlier runs: all of them gone if a file they may have drawn changed since (the stamps are written
// once this run is done, so a file changed while it runs draws them again next time).
const kept = join(OUT, '.specimens');
mkdirSync(kept, { recursive: true });
const stampsFile = join(kept, 'assets.json');
const stamps = assetStamps(PUBLIC);
const drawing = /^[0-9a-f]{64}\.(png|jpeg)$/;
const changed = changedAssets(existsSync(stampsFile) ? JSON.parse(readFileSync(stampsFile, 'utf8')) : {}, stamps);
if (changed.length) {
  console.log(`public/${changed[0]}${changed.length > 1 ? ` and ${changed.length - 1} more` : ''} changed since the last specimens, so every doc is drawn again.`);
  for (const f of readdirSync(kept)) if (drawing.test(f)) rmSync(join(kept, f), { force: true });
}
const used = new Set();
let reused = 0;
const started = Date.now();

const unreadable = unreadableContent();
if (unreadable.length) {
  for (const u of unreadable) console.error(u);
  process.exit(1);
}
console.log('bundling…');
// The bundle, in this run's directory in tmp: gone however the run ends (lib/run-dir.mjs).
const run = runDir('specimens');
const groups = new Map();
let failed = 0;
let browser = null;
try {
  const serveUrl = await bundle({ ...bundleOptions(), outDir: join(run.dir, 'bundle') });
  const code = bundleCodeHash(join(run.dir, 'bundle'));
  browser = await openChrome();
  const comps = (await getCompositions({ serveUrl, inputProps: {}, puppeteerInstance: browser })).filter((c) => c.id.startsWith('Lib-'));
  const targets = only ? comps.filter((c) => only.includes(c.id.slice(4))) : comps;
  if (only && targets.length !== only.length) usage(`no such doc: ${only.filter((o) => !comps.some((c) => c.id === `Lib-${o}`)).join(', ')}`);
  // Several docs at once, each in a tab of its own on the one browser; the sheet keeps the library's order.
  const drawn = new Array(targets.length);
  let next = 0;
  const draw = async () => {
    for (let i; (i = next++) < targets.length; ) {
      const comp = targets[i];
      const { doc, library } = comp.props;
      const frame = comp.durationInFrames - 1;
      // By what it draws: the doc, and the docs it draws through without what doesn't change how they draw.
      const key = sha256(JSON.stringify({ doc, lib: libraryOf(doc, library), frame, size: [comp.width, comp.height, width], code, ...(GL ? { gl: GL } : {}) }));
      const png = join(kept, `${key}.png`);
      const thumb = join(kept, `${key}.jpeg`);
      used.add(key);
      try {
        if (existsSync(png) && existsSync(thumb)) reused++;
        else {
          // Whole or not there: drawn to parts first, which another run's prune leaves alone while they are new.
          const part = (ext) => join(kept, `.${key}.${process.pid}.${ext}`);
          await renderStill({ ...browserOptions(), composition: comp, serveUrl, output: part('png'), frame, puppeteerInstance: browser, overwrite: true });
          // The thumbnail scaled from the drawing, by ffmpeg when there is one: drawn again, it loaded a page of its own,
          // as long as the drawing took.
          const thumbWidth = Math.round((comp.width * width) / 1920);
          if (!FFMPEG || (await scaled(part('png'), part('jpeg'), thumbWidth)))
            await renderStill({ ...browserOptions(), composition: comp, serveUrl, output: part('jpeg'), frame, scale: width / 1920, imageFormat: 'jpeg', jpegQuality: 82, puppeteerInstance: browser, overwrite: true });
          renameSync(part('png'), png);
          renameSync(part('jpeg'), thumb);
        }
        copyFileSync(png, join(outDir, `${doc.id}.png`));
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
// Drawings no doc drew with this time are of an earlier library (unless only some were drawn, or another run made them
// meanwhile), and parts a run stopped part way left are nothing.
for (const f of readdirSync(kept)) {
  const p = join(kept, f);
  const made = statSync(p, { throwIfNoEntry: false })?.mtimeMs ?? Date.now();
  const stale = f.startsWith('.') && Date.now() - made > 600_000;
  if ((!only && drawing.test(f) && !used.has(f.split('.')[0]) && made < started) || stale) rmSync(p, { force: true });
}
writeFileSync(stampsFile, JSON.stringify(stamps));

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
console.log(`specimens: out/specimens/${only ? 'partial' : 'index'}.html (${used.size} docs${reused ? `, ${reused} kept from earlier runs` : ''})`);
process.exit(failed ? 1 : 0);
