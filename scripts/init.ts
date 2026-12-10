/**
 * `vo-studio init [dir]`: start a project. Copies the starter (a config, a sample script, an example plugin) into the
 * folder, leaving anything already there as it is.
 */
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { PKG, PROJECT } from '../editor/server/paths';

const from = join(PKG, 'templates', 'starter');
mkdirSync(PROJECT, { recursive: true });
const had = new Set(readdirSync(PROJECT));
// The starter's ignore file ships as `gitignore`: a package never carries a `.gitignore`.
cpSync(from, PROJECT, { recursive: true, force: false, errorOnExist: false, filter: (src) => basename(src) !== 'gitignore' });
// A folder with an ignore file of its own (a repo, or `gh repo create --gitignore Node`) keeps it, with the starter's
// rules it lacks added: without them, Commit… listed every take and its recording, and committed them.
const ignore = join(PROJECT, '.gitignore');
const starter = readFileSync(join(from, 'gitignore'), 'utf8');
let ignored: string[] = [];
if (!existsSync(ignore)) writeFileSync(ignore, starter);
else {
  const bare = (line: string) => line.trim().replace(/^\//, '').replace(/\/$/, '');
  const own = readFileSync(ignore, 'utf8');
  const has = new Set(own.split(/\r?\n/).map(bare));
  const lacks = starter.split('\n').filter((line) => line.trim() && !line.startsWith('#') && !has.has(bare(line)));
  ignored = lacks;
  if (lacks.length) appendFileSync(ignore, `${own && !own.endsWith('\n') ? '\n' : ''}\n# VO Studio\n${lacks.join('\n')}\n`);
}
// The core's own pack of layouts and components, as the project's to edit.
cpSync(join(PKG, 'templates', 'library'), join(PROJECT, 'content', 'library'), {
  recursive: true,
  force: false,
  errorOnExist: false,
  // The docs alone: the pack's own README stays in the package.
  filter: (src) => !/\.(md|gitkeep)$/.test(src),
});

// The project is named for its folder, in the editor as in package.json, and depends on this package as it was
// installed here.
const configFile = join(PROJECT, 'vo-studio.config.ts');
if (!had.has('vo-studio.config.ts'))
  writeFileSync(configFile, readFileSync(configFile, 'utf8').replace("name: 'My channel'", () => `name: '${basename(PROJECT).replace(/[\\']/g, '\\$&')}'`));
const pkgFile = join(PROJECT, 'package.json');
if (!had.has('package.json') && existsSync(pkgFile)) {
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8')) as { name: string; dependencies: Record<string, string> };
  pkg.name = basename(PROJECT).toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'my-channel';
  // Run from a checkout of this package (not from a project's node_modules): the project links to that checkout.
  // Otherwise it depends on the release that made it, and its patches.
  const { version } = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8')) as { version: string };
  pkg.dependencies['vo-studio'] = PKG.includes('node_modules') ? `^${version}` : `file:${relative(PROJECT, PKG) || '.'}`;
  writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);
}
const where = relative(process.env.VO_STUDIO_CWD ?? process.cwd(), PROJECT) || '.';
// Run again on a project: nothing of its own was overwritten, only what the starter has and it lacked was added.
const again = [...had].some((f) => /^vo-studio\.config\.[cm]?[jt]sx?$/.test(f));
console.log(`${again ? `${where === '.' ? 'This folder' : where} was a VO Studio project already: only starter files it was missing were added${ignored.length ? '' : ', and nothing of its own changed'}.` : `A VO Studio project is in ${where === '.' ? 'this folder' : where}.`}${ignored.length ? `\n.gitignore was kept, with ${ignored.join(', ')} added to it.` : ''}

${where === '.' ? '' : `  cd ${/[\s'&()]/.test(where) ? `"${where}"` : where}\n`}  npm install        (or pnpm install)
  npx vo-studio editor

Then open http://localhost:5180. The sample video "welcome" is in scripts/welcome.md.`);
