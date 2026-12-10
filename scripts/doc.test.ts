// `vo-studio check|sync|list` as an agent runs it after editing a script: what it prints and its exit code, on a scratch
// project with its own scripts and sidecars. Run: node scripts/test.mjs scripts/doc.test
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { scratchDir } from '../editor/server/test-scratch';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRATCH = scratchDir('doc');
const ROOT = SCRATCH.dir;
const SCRIPTS = join(ROOT, 'scripts');
const REL = 'scripts/S1/T1 Test Video.md';
const SIDECAR = join(ROOT, 'content/videos/T1.json');

const SCRIPT = `# T1 Test Video

---

## S1 · Opening %%scene:opening%%

> **Open.** The title.

Every step you take %%cue:hold%%is about three.

## S2 · Ladder %%scene:ladder%%

> **Ladder.** Four rungs in a row.

%%cue:l1%%Climb the first, then %%cue:l2%%rest on the second.

## Open flags

- None.
`;

const write = (rel: string, text: string) => {
  mkdirSync(dirname(join(ROOT, rel)), { recursive: true });
  writeFileSync(join(ROOT, rel), text);
};
const edit = (fn: (t: string) => string) => write(REL, fn(readFileSync(join(ROOT, REL), 'utf8')));
const side = () => JSON.parse(readFileSync(SIDECAR, 'utf8'));
/** The command as it is typed in the project's folder. */
const voStudio = (...args: string[]) => {
  const env = { ...process.env };
  delete env.VO_STUDIO_PROJECT;
  const r = spawnSync(process.execPath, [join(PKG, 'bin/vo-studio.mjs'), ...args], { cwd: ROOT, encoding: 'utf8', env });
  return { code: r.status, out: r.stdout, err: r.stderr, all: r.stdout + r.stderr };
};
let synced = '';

before(() => {
  write(REL, SCRIPT);
  // The sidecar as the editor writes it on opening the video: a sync named to it makes the same.
  const made = voStudio('sync', 'T1');
  assert.equal(made.code, 0, made.all);
  synced = readFileSync(SIDECAR, 'utf8');
});

after(() => SCRATCH.remove());

beforeEach(() => {
  rmSync(SCRIPTS, { recursive: true, force: true });
  rmSync(join(ROOT, 'content'), { recursive: true, force: true });
  mkdirSync(join(ROOT, 'content/videos'), { recursive: true });
  write(REL, SCRIPT);
  writeFileSync(SIDECAR, synced);
});

describe('in step', () => {
  test('check, sync and list exit 0', () => {
    for (const mode of ['check', 'sync', 'list']) assert.equal(voStudio(mode, 'T1').code, 0, mode);
    assert.equal(voStudio('check', 'T1').out, 'vo-studio check: 1 video in step, no render errors\n');
    assert.equal(voStudio('sync', 'T1').out, 'vo-studio sync: T1 was in step already\n', 'a sync with nothing to write says so');
  });

  test("list counts a scene's cues and elements as one cue, 2 cues, columns kept in line", () => {
    const rows = voStudio('list', 'T1').out.split('\n').filter((l) => /^ {2}\S/.test(l));
    assert.match(rows[0], /^ {2}opening +1 cue {3}/);
    assert.match(rows[1], /^ {2}ladder +2 cues {2}/);
    // The seconds still line up: "1 cue" is padded to the width of "2 cues".
    assert.equal(rows[0].search(/\d\.\ds /), rows[1].search(/\d\.\ds /));
    assert.doesNotMatch(rows.join('\n'), /\b1 (cues|elements)\b/);
  });

  test('the project is the folder the command is run in, or the one --project or VO_STUDIO_PROJECT names', () => {
    const elsewhere = (args: string[], env: Record<string, string> = {}, cwd = PKG) => {
      const base = { ...process.env, ...env };
      if (!env.VO_STUDIO_PROJECT) delete base.VO_STUDIO_PROJECT;
      return spawnSync(process.execPath, [join(PKG, 'bin/vo-studio.mjs'), ...args], { cwd, encoding: 'utf8', env: base });
    };
    assert.match(elsewhere(['list', '--project', ROOT]).stdout, /^T1 Test Video$/m);
    assert.match(elsewhere(['list'], { VO_STUDIO_PROJECT: ROOT }).stdout, /^T1 Test Video$/m);
    // A relative one is from the folder the command is run in, as --project's is.
    assert.match(elsewhere(['list'], { VO_STUDIO_PROJECT: basename(ROOT) }, dirname(ROOT)).stdout, /^T1 Test Video$/m);
    const none = elsewhere(['list', '--project', join(ROOT, 'no-such-folder')]);
    assert.equal(none.status, 2);
    assert.match(none.stderr, /^vo-studio: no such folder: /);
  });

  test('--version, -v and version print the version, for a bug report', () => {
    const { version } = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8')) as { version: string };
    for (const v of ['--version', '-v', 'version']) assert.deepEqual([voStudio(v).code, voStudio(v).out], [0, `${version}\n`], v);
  });

  test('render names a flag it does not know, before the usage', () => {
    const r = voStudio('render', 'T1', '--scnee', 'opening');
    assert.equal(r.code, 2, r.all);
    assert.match(r.err, /^vo-studio render: unknown flag --scnee\nusage: vo-studio render /);
  });

  test("a command's --help prints the commands, and does nothing else: init --help made a project", () => {
    const empty = join(ROOT, 'help-here');
    mkdirSync(empty, { recursive: true });
    try {
      for (const args of [['init', '--help'], ['editor', '-h'], ['check', '--help']]) {
        const r = voStudio('--project', empty, ...args);
        assert.equal(r.code, 0, `${args.join(' ')}: ${r.all}`);
        assert.match(r.out, /^vo-studio: script-first video editor/, args.join(' '));
      }
      assert.deepEqual(readdirSync(empty), []);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  test("init into a repo keeps its ignore file, adding the rules that keep takes and renders out of commits", () => {
    const repo = join(ROOT, 'has-ignore');
    mkdirSync(repo, { recursive: true });
    writeFileSync(join(repo, '.gitignore'), '/node_modules\n*.tmp');
    try {
      for (let i = 0; i < 2; i++) assert.equal(voStudio('init', repo).code, 0);
      assert.match(readFileSync(join(repo, 'vo-studio.config.ts'), 'utf8'), /^  name: 'has-ignore',$/m, 'named for its folder');
      const lines = readFileSync(join(repo, '.gitignore'), 'utf8').split('\n');
      assert.deepEqual(lines.slice(0, 2), ['/node_modules', '*.tmp']);
      for (const rule of ['out/', 'public/vo/*/takes/']) assert.equal(lines.filter((l) => l === rule).length, 1, rule);
      assert.ok(!lines.includes('node_modules/'), 'node_modules was ignored already');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  test('the editor names a flag it does not know, rather than handing it to Vite; --open it knows', () => {
    const r = voStudio('editor', '--open', '--lock');
    assert.equal(r.code, 2, r.all);
    assert.match(r.err, /^vo-studio: unknown flag --lock: vo-studio editor \[--port n\]/);
  });

  test('--cert and --key name PEM files, said before anything starts: a key given as the certificate, say', () => {
    write('k.pem', '-----BEGIN PRIVATE KEY-----\nnot one\n-----END PRIVATE KEY-----\n');
    try {
      const r = voStudio('editor', '--cert', 'k.pem', '--key', 'k.pem');
      assert.equal(r.code, 2, r.all);
      assert.match(r.err, /^vo-studio: --cert k\.pem is not a certificate \(a PEM file\)\n/);
    } finally {
      rmSync(join(ROOT, 'k.pem'));
    }
  });

  test("an exporter that returns something other than the files it wrote is said, naming its plugin", () => {
    write('vo-studio.config.ts', "export default { plugins: [{ name: 'meter', server: './meter.server.ts' }] };\n");
    write('meter.server.ts', "export default { exporters: [{ id: 'meter.x', label: 'X', run: async () => 'oops' }] };\n");
    try {
      const r = voStudio('export', 'T1', 'meter.x');
      assert.equal(r.code, 1, r.all);
      assert.equal(r.err, 'vo-studio: plugin meter: exporter meter.x returned "oops", not the list of files it wrote\n');
    } finally {
      for (const f of ['vo-studio.config.ts', 'meter.server.ts']) rmSync(join(ROOT, f));
      rmSync(join(ROOT, 'out'), { recursive: true, force: true });
    }
  });

  test("a word that is no command is taken for a plugin's, and with no such plugin it says so", () => {
    const r = voStudio('frobnicate');
    assert.equal(r.code, 2, r.all);
    assert.equal(r.err, 'vo-studio: no command "frobnicate" (vo-studio help lists them), and no plugin of that name in this project.\n');
  });

  test("a plugin's command that it doesn't have: says so, then lists the ones it has", () => {
    write('vo-studio.config.ts', "export default { plugins: [{ name: 'meter', server: './meter.server.ts' }] };\n");
    write('meter.server.ts', "export default { commands: { where: { summary: 'Print where', run: async () => { console.log('here'); } } } };\n");
    try {
      const r = voStudio('meter', 'nope');
      assert.equal(r.code, 2, r.all);
      assert.equal(r.err, 'vo-studio: meter has no command "nope". Its commands:\n');
      assert.equal(r.out, 'vo-studio meter where        Print where\n');
      assert.equal(voStudio('meter', 'where').out, 'here\n');
    } finally {
      for (const f of ['vo-studio.config.ts', 'meter.server.ts']) rmSync(join(ROOT, f));
    }
  });

  test("a plugin's importer or exporter id that is taken stops the load, naming the plugin; so does an init that throws", () => {
    write('vo-studio.config.ts', "export default { plugins: [{ name: 'meter', server: './meter.server.ts' }] };\n");
    write('meter.server.ts', "export default { exporters: [{ id: 'subtitles.srt', label: 'My SRT', run: async () => [] }] };\n");
    try {
      const r = voStudio('check', 'T1');
      assert.equal(r.code, 1, r.all);
      assert.match(r.err, /^vo-studio: The server half of plugin meter could not be loaded: its exporter id subtitles\.srt is a core exporter’s: give it another$/m);
      write('meter.server.ts', "export default { init() { throw new Error('boom in init'); } };\n");
      assert.match(voStudio('check', 'T1').err, /^vo-studio: The server half of plugin meter \(its init\) could not be loaded: boom in init$/m);
    } finally {
      for (const f of ['vo-studio.config.ts', 'meter.server.ts']) rmSync(join(ROOT, f));
    }
  });

  test('review settings that would do nothing are said: a tag nothing reads as one, a file of approved lines that is missing or has no rule', () => {
    write('vo-studio.config.ts', "export default { review: { tag: '[DRAFT]', approvedLines: 'nope.md' } };\n");
    try {
      const r = voStudio('check', 'T1');
      assert.equal(r.code, 0, r.all);
      assert.match(r.err, /review\.tag "\[DRAFT\]" does not open with \[NEW VO and close with \], so the lines it tags are not read as drafts, and the tag is spoken\n/);
      assert.match(r.err, /review\.approvedLines: nope\.md is missing, so it approves no lines\n/);
      write('nope.md', 'A line.\n');
      assert.match(voStudio('check', 'T1').err, /review\.approvedLines: nope\.md has no --- rule, and only the lines after the first one are read\n/);
      write('nope.md', '# Mine\n\n---\nA line.\n');
      write('vo-studio.config.ts', "export default { review: { tag: '[NEW VO: draft]', approvedLines: 'nope.md' } };\n");
      assert.equal(voStudio('check', 'T1').err, '');
    } finally {
      for (const f of ['vo-studio.config.ts', 'nope.md']) rmSync(join(ROOT, f), { force: true });
    }
  });

  test('export writes what an exporter makes under out/export/<video>, and says which files', () => {
    const r = voStudio('export', 'T1', 'subtitles.srt');
    assert.equal(r.code, 0, r.all);
    assert.equal(r.out, 'out/export/T1/T1.srt\n');
    assert.match(readFileSync(join(ROOT, 'out/export/T1/T1.srt'), 'utf8'), /^1\n00:00:00,000 --> [\d:,]+\nEvery step you take is about three\.\n/);
    assert.match(voStudio('export', '--list').out, /^subtitles\.srt +Subtitles \(SRT\)$/m);
    const none = voStudio('export', 'NOPE');
    assert.equal(none.code, 1);
    assert.equal(none.err, 'No video NOPE. Videos: T1.\n');
    rmSync(join(ROOT, 'out'), { recursive: true, force: true });
  });
});

describe('a video with no sidecar', () => {
  test('a script with no staging yet: check and list say how to make it, and sync makes it as the editor would', () => {
    rmSync(SIDECAR);
    // Named, it's the project's state (1), not a mistake on the command line (2).
    for (const mode of ['check', 'list']) {
      const r = voStudio(mode, 'T1');
      assert.equal(r.code, 1, `${mode}: ${r.all}`);
      assert.equal(r.err, 'T1 has no staging yet (content/videos/T1.json): open it in the editor once, or run `vo-studio sync T1`.\n', mode);
    }
    const r = voStudio('sync', 'T1');
    assert.equal(r.code, 0, r.all);
    assert.equal(r.out, 'synced T1 (made content/videos/T1.json)\n');
    assert.equal(readFileSync(SIDECAR, 'utf8'), synced);
    assert.equal(voStudio('check', 'T1').code, 0);
  });

  test("a check of every video names a script with no staging yet, since it can't render", () => {
    rmSync(SIDECAR);
    const r = voStudio('check');
    assert.equal(r.code, 0, r.all);
    assert.match(r.err, /warning T1: no staging yet, so it can't render: open it in the editor once, or run `vo-studio sync T1`/);
    assert.equal(r.out, 'vo-studio check: 0 videos in step, no render errors; not staged yet: T1\n');
    // --tracked (a shared check) reads what is in git: in a project that isn't, it says so rather than pass on nothing.
    const outside = voStudio('check', '--tracked');
    assert.equal(outside.code, 1, outside.all);
    assert.equal(outside.err, 'vo-studio check: --tracked checks the videos whose staging is in git, and this project is not in a git repository.\n');
    assert.match(voStudio('sync', '--tracked').err, /^vo-studio sync: --tracked/);
    // In git, it leaves out what isn't, staged or not.
    spawnSync('git', ['init', '-q'], { cwd: ROOT });
    try {
      const inGit = voStudio('check', '--tracked');
      assert.equal(inGit.code, 0, inGit.all);
      assert.doesNotMatch(inGit.err, /no staging yet/);
    } finally {
      rmSync(join(ROOT, '.git'), { recursive: true, force: true });
    }
  });

  test('sync writes the ids it gave headings with no marker into them, and nothing else in the script', () => {
    const rel = 'scripts/T2 Bare.md';
    const md = '# T2 Bare\r\n\r\nNotes.\r\n\r\n## Intro\r\n\r\nHello  there,\r\nwrapped.\r\n\r\n## Notes\r\n\r\nNot a scene.\r\n\r\n## Intro\r\n\r\nAgain.';
    write(rel, md);
    try {
      const r = voStudio('sync', 'T2');
      assert.equal(r.code, 0, r.all);
      assert.equal(r.out, "T2: scene markers written into scripts/T2 Bare.md's headings\nsynced T2 (made content/videos/T2.json)\n");
      assert.equal(readFileSync(join(ROOT, rel), 'utf8'), md.replace('## Intro\r', '## Intro %%scene:intro%%\r').replace('## Intro\r', '## Intro %%scene:intro-2%%\r'));
      assert.equal(voStudio('sync', 'T2').out, 'vo-studio sync: T2 was in step already\n');
    } finally {
      rmSync(join(ROOT, rel));
      rmSync(join(ROOT, 'content/videos/T2.json'), { force: true });
    }
  });

  test('two videos registering one composition id fail the check, which names both and the marker to change', () => {
    write('scripts/T2 Two.md', '# T2 Two\n\n## A b %%scene:a-b%%\n\nHello.\n');
    write('scripts/T2-a Other.md', '# T2-a Other\n\n## B %%scene:b%%\n\nHello.\n');
    try {
      for (const id of ['T2', 'T2-a']) assert.equal(voStudio('sync', id).code, 0);
      const r = voStudio('check');
      assert.equal(r.code, 1, r.all);
      assert.match(r.err, /error {3}T2-a's scene "b" and T2's scene "a-b" both render as Ed-T2-a-b, so Remotion refuses every render in the project: change the %%scene:b%% marker in T2-a's script\n/);
    } finally {
      for (const f of ['scripts/T2 Two.md', 'scripts/T2-a Other.md', 'content/videos/T2.json', 'content/videos/T2-a.json']) rmSync(join(ROOT, f), { force: true });
    }
  });

  test('a setting the config misspells is named, with the one it meant, and the command runs on', () => {
    write('vo-studio.config.ts', "export default { scriptsuffix: ' - Script', theme: { acent: '#fff', accent: '#000' }, review: { approval: true } };\n");
    try {
      const r = voStudio('check', 'T1');
      assert.equal(r.code, 0, r.all);
      assert.equal(
        r.err,
        [
          'vo-studio: vo-studio.config.ts: scriptsuffix is not a setting, so nothing reads it: did you mean scriptSuffix?',
          'vo-studio: vo-studio.config.ts: review.approval is not a setting, so nothing reads it: did you mean review.approvals?',
          'vo-studio: vo-studio.config.ts: theme.acent is not a setting, so nothing reads it: did you mean theme.accent?',
          '',
        ].join('\n'),
      );
    } finally {
      rmSync(join(ROOT, 'vo-studio.config.ts'));
    }
  });

  test('no script is that video: every mode says so, listing the videos there are, and makes nothing', () => {
    write('scripts/S2/T2 Another.md', SCRIPT);
    for (const mode of ['check', 'sync', 'list']) {
      const r = voStudio(mode, 'NOPE');
      assert.equal(r.code, 2, `${mode}: ${r.all}`);
      assert.equal(r.err, 'No video NOPE: no script in scripts has that id. Videos: T1, T2.\n', mode);
    }
    assert.ok(!existsSync(join(ROOT, 'content/videos/NOPE.json')));
  });

  test('a project with no scripts at all says that', () => {
    rmSync(SCRIPTS, { recursive: true, force: true });
    rmSync(SIDECAR);
    const r = voStudio('check', 'T1');
    assert.equal(r.code, 2, r.all);
    assert.equal(r.err, 'No video T1: no script in scripts has that id. It has no scripts.\n');
  });
});

describe('an error printed is a non-zero exit, in every mode', () => {
  test('a sidecar that is not valid JSON: named once, and every mode exits 1', () => {
    writeFileSync(SIDECAR, '{ broken');
    for (const mode of ['check', 'sync', 'list']) {
      const r = voStudio(mode, 'T1');
      assert.equal(r.code, 1, `${mode}: ${r.all}`);
      assert.match(r.err, /content\/videos\/T1\.json: not valid JSON/, mode);
      assert.equal(r.err.match(/error/g)?.length, 1, `${mode} reports it once: ${r.err}`);
    }
    assert.equal(readFileSync(SIDECAR, 'utf8'), '{ broken', 'sync leaves it as it is');
  });

  test('a library doc that is not valid JSON fails the check, by its path from the project', () => {
    write('content/library/layouts/ly-torn.json', '{ "id": ');
    const r = voStudio('check', 'T1');
    assert.equal(r.code, 1, r.all);
    assert.match(r.err, /^ {2}error {3}content\/library\/layouts\/ly-torn\.json: not valid JSON/m);
  });

  test('a script left mid-merge fails the check, and sync stages neither side', () => {
    const line = '%%cue:l1%%Climb the first, then %%cue:l2%%rest on the second.';
    edit((t) => t.replace(line, `<<<<<<< HEAD\n${line}\n=======\n${line.replace('then ', '')}\n>>>>>>> theirs`));
    for (const mode of ['check', 'sync']) {
      const r = voStudio(mode, 'T1');
      assert.equal(r.code, 1, `${mode}: ${r.all}`);
      assert.match(r.err, /T1: scripts\/S1\/T1 Test Video\.md has an unresolved merge conflict from line 15: /, mode);
    }
    assert.equal(readFileSync(SIDECAR, 'utf8'), synced);
  });

  test('VO effects settings that are not valid JSON fail the check: every recording would. A sync reads none of them', () => {
    write('content/vo-chain.json', '<<<<<<< HEAD\n');
    const r = voStudio('check', 'T1');
    assert.equal(r.code, 1, r.all);
    assert.match(r.err, /^ {2}error {3}content\/vo-chain\.json: not valid JSON/m);
    const sync = voStudio('sync', 'T1');
    assert.equal(sync.code, 0, sync.all);
    assert.doesNotMatch(sync.err, /vo-chain/);
  });

  test('a sidecar saved by a newer editor: every mode exits 1', () => {
    writeFileSync(SIDECAR, JSON.stringify({ ...side(), version: 99 }));
    for (const mode of ['check', 'sync', 'list']) {
      const r = voStudio(mode, 'T1');
      assert.equal(r.code, 1, `${mode}: ${r.all}`);
      assert.match(r.err, /video T1 was saved by a newer editor/, mode);
    }
  });

  test('two scripts claim the video: every mode says so and exits 1', () => {
    write('scripts/S0/T1 Old Draft.md', SCRIPT);
    for (const mode of ['check', 'sync', 'list']) {
      const r = voStudio(mode, 'T1');
      assert.equal(r.code, 1, `${mode}: ${r.all}`);
      assert.match(r.err, /T1: 2 scripts claim it \(scripts\/S0\/T1 Old Draft\.md, scripts\/S1\/T1 Test Video\.md\)/, mode);
    }
    // The list is of the script the sidecar names, not the draft that sorts first.
    assert.match(voStudio('list', 'T1').out, /^T1 Test Video$/m);
  });

  test('a sync that writes and prints no error exits 0', () => {
    edit((t) => t.replace('is about three.', 'is about %%cue:three%%three.'));
    const r = voStudio('sync', 'T1');
    assert.equal(r.code, 0, r.all);
    assert.match(r.out, /^synced T1$/m);
    assert.ok(side().scenes.opening.timing.frames.three);
  });

  test('a render error fails the check, and only the check: a picture whose file is missing', () => {
    const s = side();
    s.scenes.opening.elements = [{ id: 'p', type: 'image', x: 960, y: 540, w: 300, h: 200, rotation: 0, scale: 1, opacity: 1, src: 'images/gone.png' }];
    writeFileSync(SIDECAR, JSON.stringify(s, null, 2) + '\n');
    const check = voStudio('check', 'T1');
    assert.equal(check.code, 1, check.all);
    assert.match(check.err, /^ {2}error {3}T1\/opening: image gone shows public\/images\/gone\.png, which is missing$/m);
    assert.equal(voStudio('sync', 'T1').code, 0);
    assert.equal(voStudio('list', 'T1').code, 0);
  });
});

describe('check says what is out of step, scene by scene', () => {
  test('a cue and a scene added, a cue taken out: each named, then the fix', () => {
    edit((t) =>
      t
        .replace('is about three.', 'is about %%cue:three%%three.')
        .replace('%%cue:l2%%', '')
        .replace('## Open flags', '## S3 · Recap %%scene:recap%%\n\nNow you know.\n\n## Open flags'),
    );
    const r = voStudio('check', 'T1');
    assert.equal(r.code, 1, r.all);
    assert.match(r.err, /^T1: its staging is out of step with scripts\/S1\/T1 Test Video\.md:$/m);
    assert.match(r.err, /^ {2}scene opening: @three in the script, not in its staging$/m);
    assert.match(r.err, /^ {2}scene ladder: @l2 in its staging, no longer in the script$/m);
    assert.match(r.err, /^ {2}scene recap: in the script, not in its staging$/m);
    assert.match(r.err, /^Run `vo-studio sync T1` or open it in the editor\.$/m);
  });

  test('VO reworded, its cues on other words', () => {
    edit((t) => t.replace('Climb the first, then', 'Climb the first rung up, and then'));
    assert.match(voStudio('check', 'T1').err, /^ {2}scene ladder: its staging no longer matches what the script times it to$/m);
  });

  test('what no render draws: a heading retitled, a hand-formatted file', () => {
    edit((t) => t.replace('## S1 · Opening %%scene:opening%%', '## S1 · Every step counts %%scene:opening%%'));
    const r = voStudio('check', 'T1');
    assert.equal(r.code, 1, r.all);
    assert.match(r.err, /^ {2}scene opening: heading "S1 · Every step counts" in the script, "S1 · Opening" in its staging$/m);
    write(REL, SCRIPT);
    writeFileSync(SIDECAR, JSON.stringify(side()));
    assert.match(voStudio('check', 'T1').err, /^ {2}nothing a render draws: the file is laid out as an older editor or a hand edit left it$/m);
  });

  test('a script moved to another folder: the sidecar names where it was, and a sync follows it', () => {
    write('scripts/S9/T1 Test Video.md', SCRIPT);
    rmSync(join(ROOT, REL));
    const r = voStudio('check', 'T1');
    assert.equal(r.code, 1, r.all);
    assert.match(r.err, /^ {2}the script is scripts\/S9\/T1 Test Video\.md now; the staging names scripts\/S1\/T1 Test Video\.md$/m);
    assert.equal(voStudio('sync', 'T1').code, 0);
    assert.equal(side().script, 'scripts/S9/T1 Test Video.md');
    assert.equal(voStudio('check', 'T1').code, 0);
  });
});

describe('with no video named', () => {
  test('every staged video is checked, and a sidecar no script names is warned of', () => {
    write('scripts/S2/T2 Another.md', SCRIPT);
    assert.equal(voStudio('sync', 'T2').code, 0);
    writeFileSync(join(ROOT, 'content/videos/GONE.json'), JSON.stringify({ ...side(), id: 'GONE' }));
    const r = voStudio('check');
    assert.equal(r.code, 0, r.all);
    assert.equal(r.out, 'vo-studio check: 2 videos in step, no render errors\n');
    assert.match(r.err, /^ {2}warning content\/videos\/GONE\.json: no script is video GONE \(renamed to another id, or deleted\?\)$/m);
  });
});

describe('markers the parser passes over', () => {
  test('check and sync warn, with the line and the marker as it would be read; the exit code is the sync state', () => {
    edit((t) =>
      t
        .replace('%%scene:ladder%%', '%%scene:Odd Name%%')
        .replace('is about three.', 'is %%cue:Bad Name%%worth %%cue:bot.tom%%three %%cue: spaced%%times.'),
    );
    const sync = voStudio('sync', 'T1');
    assert.equal(sync.code, 0, sync.all);
    const want = [
      'warning T1 line 9: %%cue:Bad Name%% is no cue (an id is letters, digits, - and _), so nothing is timed to it: write %%cue:Bad-Name%%',
      'warning T1 line 9: %%cue:bot.tom%% is no cue (an id is letters, digits, - and _), so nothing is timed to it: write %%cue:bot-tom%%',
      'warning T1 line 9: %%cue: spaced%% is no cue (an id is letters, digits, - and _), so nothing is timed to it: write %%cue:spaced%%',
      'warning T1 line 11: %%scene:Odd Name%% is no scene marker (an id is letters, digits, - and _), so the heading reads it as part of its title: write %%scene:Odd-Name%%',
    ];
    for (const w of want) assert.ok(sync.err.includes(`  ${w}\n`), `${w}\n${sync.err}`);
    const check = voStudio('check', 'T1');
    assert.equal(check.code, 0, check.all);
    for (const w of want) assert.ok(check.err.includes(`  ${w}\n`), w);
  });
});

describe('staging kept for a scene no longer in the script', () => {
  const staged = (ladder: { elements?: unknown[]; camera?: unknown[] }) => {
    const s = side();
    Object.assign(s.scenes.ladder, ladder);
    writeFileSync(SIDECAR, JSON.stringify(s, null, 2) + '\n');
  };
  const pill = { id: 'p', type: 'pill', x: 960, y: 540, w: 300, h: 80, rotation: 0, scale: 1, opacity: 1, text: 'CLIMB', enter: { cue: 'l1', preset: 'fade' } };
  const dropLadder = () => edit((t) => t.replace(/## S2 · Ladder[\s\S]*?(?=## Open flags)/, ''));

  test('with elements or camera: check and sync warn, naming it, what it holds and the fix; the exit code is the sync state', () => {
    staged({ elements: [pill, { ...pill, id: 'q' }], camera: [{ id: 'k', cue: 'l1', x: 960, y: 540, zoom: 1.5 }] });
    dropLadder();
    const warning =
      /^ {2}warning T1\/ladder: staging kept for a scene no longer in the script \("S2 · Ladder": 2 elements and 1 camera shot\)\. If its heading lost its %%scene:ladder%% marker, put the marker back; else open T1's Script tab in the editor and use "Move its staging into…" there, or Discard it\.$/m;
    const sync = voStudio('sync', 'T1');
    assert.equal(sync.code, 0, sync.all);
    assert.match(sync.err, warning);
    const check = voStudio('check', 'T1');
    assert.equal(check.code, 0, check.all);
    assert.match(check.err, warning);
    assert.match(voStudio('list', 'T1').out, /^ {2}\(staging kept for scenes no longer in the script: ladder\)$/m);
  });

  test('with nothing staged: no warning', () => {
    dropLadder();
    assert.equal(voStudio('sync', 'T1').code, 0);
    const r = voStudio('check', 'T1');
    assert.equal(r.code, 0, r.all);
    assert.doesNotMatch(r.all, /ladder/);
  });
});

describe('a project with a config', () => {
  test("its scriptPattern says which files are scripts, and its plugins' checks run with the core's", () => {
    // Notes kept beside the scripts: only a name ending " - Script" is one.
    rmSync(SCRIPTS, { recursive: true, force: true });
    write('scripts/T1 Test Video - Script.md', SCRIPT);
    write('scripts/T1 Outline.md', '# An outline, not a script\n\n## Some heading\n\nWords.\n');
    write(
      'vo-studio.config.ts',
      [
        'export default {',
        "  scriptPattern: '- Script\\\\.md$',",
        "  plugins: [{ name: 'house', checks: [{ id: 'house.rule', scene: (scene) => (scene.title.includes('Ladder') ? [{ level: 'warn', message: 'the house rule on ladders' }] : []) }] }],",
        '};',
        '',
      ].join('\n'),
    );
    try {
      const sync = voStudio('sync', 'T1');
      assert.equal(sync.code, 0, sync.all);
      assert.equal(side().script, 'scripts/T1 Test Video - Script.md');
      const check = voStudio('check');
      assert.equal(check.code, 0, check.all);
      assert.equal(check.out, 'vo-studio check: 1 video in step, no render errors\n');
      assert.match(check.err, /^ {2}warning T1\/ladder: the house rule on ladders$/m);
      assert.match(voStudio('list').out, /^T1 Test Video$/m);
    } finally {
      rmSync(join(ROOT, 'vo-studio.config.ts'));
    }
  });
});
