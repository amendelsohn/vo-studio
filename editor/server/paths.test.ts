// The project's scripts read while another program saves beside them: a file or folder that goes between a listing and
// the next read of it (`writeAtomic`'s temp file renamed over its script, a note renamed in another editor) is skipped,
// not an error that fails /api/lessons. Which files are scripts, and where a new one may be made. On a scratch project
// in a temp dir, the race made by hand. Run: node scripts/test.mjs editor/server/paths.test
import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { installProject } from '../../src/plugin/registry';

// The project is the one VO_STUDIO_PROJECT names when the paths are first imported: set here, before.
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'vo-studio-paths-')));
process.env.VO_STUDIO_PROJECT = DIR;
after(() => rmSync(DIR, { recursive: true, force: true }));
const paths = await import('./paths');
const { findScripts, newScriptDir, isScriptName, inside, projectRel, repoRel, fromRepo } = paths;

const script = (dir: string, name: string) => {
  mkdirSync(dir, { recursive: true });
  const f = join(dir, `${name}.md`);
  writeFileSync(f, `# ${name}\n`);
  return f;
};

/** `findScripts` with `race(dir, when)` run as each folder is listed: just before, and just after. */
const racing = (race: (dir: string, when: 'before' | 'after') => void) => {
  const real = fs.readdirSync;
  fs.readdirSync = ((dir: string, ...rest: never[]) => {
    race(dir, 'before');
    const names = real(dir, ...rest);
    race(dir, 'after');
    return names;
  }) as typeof fs.readdirSync;
  syncBuiltinESMExports();
  try {
    return findScripts(join(DIR, 'race'));
  } finally {
    fs.readdirSync = real;
    syncBuiltinESMExports();
  }
};

test("a save's temp file renamed over its script after the listing: the script is found, the temp file isn't", () => {
  const series = join(DIR, 'race/S1');
  const f = script(series, 'ZZ70 Race');
  writeFileSync(`${f}.tmp-4242`, '# ZZ70 Race, saved\n');
  const found = racing((dir, when) => dir === series && when === 'after' && renameSync(`${f}.tmp-4242`, f));
  assert.deepEqual(found, [f]);
});

test('a script renamed between the listing and its stat: skipped, and the rest found', () => {
  const series = join(DIR, 'race/S2');
  const a = script(series, 'ZZ71 Alpha');
  const b = script(series, 'ZZ72 Beta');
  const found = racing((dir, when) => dir === series && when === 'after' && renameSync(a, join(series, 'ZZ71 Alpha renamed.md')));
  assert.ok(!found.includes(a));
  assert.ok(found.includes(b));
});

test('a folder deleted between its stat and its listing: skipped, and the rest found', () => {
  const series = join(DIR, 'race/S3');
  const sub = join(series, 'Drafts');
  script(sub, 'ZZ73 Draft');
  const c = script(series, 'ZZ74 Kept');
  const found = racing((dir, when) => dir === sub && when === 'before' && rmSync(sub, { recursive: true }));
  assert.ok(found.includes(c));
  assert.ok(!found.some((f) => f.startsWith(sub)));
});

test("a new video's folder: one under the scripts folder that findScripts lists, never one outside it, by a climb or through a link", () => {
  const base = join(DIR, 'scripts');
  const away = join(DIR, 'elsewhere');
  mkdirSync(join(base, 'S1 - Basics'), { recursive: true });
  mkdirSync(join(away, 'deep'), { recursive: true });
  writeFileSync(join(base, 'notes.md'), 'x');
  symlinkSync(away, join(base, 'Linked'));
  symlinkSync(join(base, 'S1 - Basics'), join(base, 'Alias'));
  symlinkSync(join(DIR, 'nowhere'), join(base, 'Dangling'));
  const at = (rel: unknown) => {
    const r = newScriptDir(base, rel);
    return 'dir' in r ? r.dir : null;
  };
  // A folder there, one still to make, and the scripts folder itself.
  assert.equal(at('S1 - Basics'), join(base, 'S1 - Basics'));
  assert.equal(at('Sandbox'), join(base, 'Sandbox'));
  assert.equal(at('Sandbox/Drafts'), join(base, 'Sandbox/Drafts'));
  assert.equal(at(''), base);
  assert.equal(at(undefined), base);
  // A link that stays inside is a folder there.
  assert.equal(at('Alias'), join(base, 'Alias'));
  // Out by a climb, an absolute path, or a link that leads out (to a folder there, or to none).
  for (const rel of ['..', '../elsewhere', 'S1 - Basics/../../x', '/tmp', 'Linked', 'Linked/deep', 'Linked/new', 'Dangling', 'Dangling/x']) assert.equal(at(rel), null, rel);
  // Where findScripts never looks, the script would be made and never listed: an archive, a tool's own folder, installed packages.
  for (const rel of ['_archive', 'S1 - Basics/_old', '.obsidian', 'node_modules', 'Sandbox/node_modules/x']) assert.equal(at(rel), null, rel);
  // A file, and what isn't a folder name at all.
  for (const rel of ['notes.md', 'notes.md/x', 5, ['Sandbox'], { a: 1 }, null, 'a\0b']) assert.equal(at(rel), null, String(rel));
  // Each refusal says why, the folder named from the project.
  const why = (rel: unknown) => {
    const r = newScriptDir(base, rel);
    return 'why' in r ? r.why : '';
  };
  assert.equal(why('Linked'), 'the folder must be under scripts');
  assert.match(why('_archive'), /a script in _archive is never listed/);
  assert.match(why('notes.md'), /notes\.md is a file, not a folder/);
  // A project with no scripts folder yet: nothing in it can lead out.
  assert.deepEqual(newScriptDir(join(DIR, 'not-made-yet'), 'Sandbox'), { dir: join(DIR, 'not-made-yet/Sandbox') });
});

test('which files are scripts: every .md, but a README and a name that starts with _ or a dot; folders so named, and node_modules, are never looked in', () => {
  const base = join(DIR, 'listing');
  const a = script(base, 'welcome');
  const b = script(join(base, 'Series 1'), 'T1 Opening');
  const upper = join(base, 'LOUD.MD');
  writeFileSync(upper, '# loud\n');
  for (const no of ['README', 'readme', '_draft', '.hidden']) script(base, no);
  writeFileSync(join(base, 'notes.txt'), 'x');
  for (const dir of ['_archive', '.obsidian', 'node_modules']) script(join(base, dir), 'T9 Never');
  assert.deepEqual(findScripts(base), [upper, b, a].sort());
  assert.deepEqual(findScripts(join(DIR, 'no-such-folder')), []);
});

test("a project's scriptPattern narrows them, and its scripts folder moves with its config, once installed", () => {
  const base = join(DIR, 'vault');
  const s = script(base, 'T1 Opening - Script');
  script(base, 'T1 Opening');
  script(base, 'README');
  assert.equal(findScripts(base).length, 2);
  installProject({ scripts: 'vault', scriptPattern: '- Script\\.md$' });
  assert.equal(paths.SCRIPTS_DIR, base);
  assert.deepEqual(findScripts(), [s]);
  assert.equal(isScriptName('T1 Opening - Script.md'), true);
  assert.equal(isScriptName('T1 Opening - SCRIPT.MD'), true);
  assert.equal(isScriptName('T1 Opening.md'), false);
  assert.equal(isScriptName('_T1 Opening - Script.md'), false);
  // The default again: `scripts/`, every .md.
  installProject({});
  assert.equal(paths.SCRIPTS_DIR, join(DIR, 'scripts'));
  assert.equal(isScriptName('T1 Opening.md'), true);
});

test('a path inside a folder, or null for one that climbs out; and paths as documents and messages hold them', () => {
  assert.equal(inside('/a/b', 'c/d.json'), '/a/b/c/d.json');
  assert.equal(inside('/a/b', '.'), '/a/b');
  assert.equal(inside('/a/b', '../c'), null);
  assert.equal(inside('/a/b', '/etc/passwd'), null);
  // A sibling that only starts with the folder's name is not inside it.
  assert.equal(inside('/a/b', '../bc/x'), null);
  // The scratch project is in no git work tree: the repository root is the project itself.
  assert.equal(paths.GIT_ROOT, null);
  assert.equal(paths.REPO, DIR);
  assert.equal(repoRel(join(DIR, 'scripts/welcome.md')), 'scripts/welcome.md');
  assert.equal(fromRepo('scripts/welcome.md'), join(DIR, 'scripts/welcome.md'));
  assert.equal(projectRel(join(DIR, 'content/videos/T1.json')), 'content/videos/T1.json');
  assert.equal(projectRel(DIR), '.');
  assert.equal(paths.LESSONS_DIR, join(DIR, 'content/videos'));
});

test('a project reached through a link names its files from the repository as git does', () => {
  const real = join(DIR, 'linked-real');
  mkdirSync(real);
  spawnSync('git', ['init', '-q'], { cwd: real });
  symlinkSync(real, join(DIR, 'linked'));
  const code = `const p = await import(${JSON.stringify(join(import.meta.dirname, 'paths.ts'))}); console.log(p.repoRel(p.fromRepo(p.repoRel(p.PROJECT + '/scripts/a.md'))));`;
  const r = spawnSync(process.execPath, ['--import', paths.TSX, '--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, VO_STUDIO_PROJECT: join(DIR, 'linked') } });
  assert.equal(r.stdout.trim(), 'scripts/a.md', r.stderr);
});
