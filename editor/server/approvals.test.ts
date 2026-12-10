// The VO lock and approvals, end to end: a scratch git repository holding a project that turns the review workflow on,
// with a script and a file of lines approved outside it, the editor API served on it locked (and unlocked), and saves
// made the way the editor makes them. Run: node scripts/test.mjs editor/server/approvals
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { emptyLibrary } from '../../src/doc/types';
import { COMMENT_RE, isTagged, voTokens } from '../../src/doc/vo';
import * as md from '../shared/script-md';
import { parseScript, serializeScript, type SceneSection, type ScriptDoc } from '../shared/script-md';
import { moveBlockAcross, renameCueInScene, renameMarkerAt } from '../src/vo-ops';
import { scratchDir } from './test-scratch';

const SCRATCH = scratchDir('lock');
/** The repository. The project is its folder `video`: the paths git goes by start with it. */
const ROOT = SCRATCH.dir;
const PROJECT = join(ROOT, 'video');
// A script's name with a space and a letter outside ASCII in it: git quotes such a path unless it is asked not to.
const REL = 'video/scripts/S1/T1 Test Vidéo.md';
const FILE = join(ROOT, REL);
const SIDECAR = join(PROJECT, 'content/videos/T1.json');
/** The tag the locked editor puts on what it writes, when the project names none of its own. */
const TAG = '[NEW VO: not approved]';
const AI = 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>';

// The review workflow is opt-in, and the lines approved outside any script are in a file the project names.
// And a plugin that imports a script as it is given.
const CONFIG = `export default {
  review: { approvals: true, approvedLines: 'approved lines.md' },
  plugins: [{ name: 'imp', server: './imp.server.mjs' }],
};
`;

const SAMPLE = `# Lines the author approved

---

## Approved

Here is what we covered.
`;

const SCRIPT = `# T1 Test Vidéo

**Status:** draft

---

## S1 · Opening %%scene:opening%%

> **Open.** The title slide.

Author line above the marker.

--- reviewed at 2026-03-14

## S2 · Middle %%scene:middle%%

> **Middle.** Author screen direction.

%%cue:mid%%
Author approved line below the marker.
Rising Tide: costs zero, %%a%b%%pays out four.

## S3 · Wrap-up %%scene:wrap-up%%

> **Recap.** The bar returns.

Here is what we covered.

## Open flags

- Author flag one.
`;

const AI_LINE = 'Agent drafted line, committed with a trailer.';

const git = (...args: string[]) => {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const sha = (s: string) => createHash('sha1').update(s).digest('hex');
const read = () => readFileSync(FILE, 'utf8');
const commitAI = (msg = 'agent edit') => git('commit', '-q', '-am', msg, '-m', AI);

let base = '';
let locked: Server;
let unlocked: Server;
let api: {
  approvals: (f: string, d: ScriptDoc, t?: string) => Record<string, Record<string, string>>;
  spokenByLine: (t: string, reading?: 'editor' | 'obsidian') => Map<number, string>;
  becomeYours: (f: string, t: string) => { text: string; draft?: string }[];
  norm: (s: string) => string;
  newStrayPct: (before: string, next: string) => { line: string; title: boolean; kind: string; place: string } | undefined;
  strayPct: (md: string) => { line: string; kind: string }[];
};
let splitScene: (typeof import('../src/scene-ops'))['splitScene'];
let mergeIntoPrevious: (typeof import('../src/scene-ops'))['mergeIntoPrevious'];

const serve = async (handle: (q: IncomingMessage, s: ServerResponse) => Promise<boolean>): Promise<Server> => {
  const srv = createServer((q, s) => void handle(q, s).then((ok) => ok || ((s.statusCode = 404), s.end())));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return srv;
};
const url = (srv: Server, path: string) => `http://127.0.0.1:${(srv.address() as { port: number }).port}${path}`;
const H = { 'X-Vo-Studio-Editor': '1', 'Content-Type': 'application/json' };

type Saved = { status: number; scriptStatus?: string; lockedLines?: string[]; lockedMarkers?: boolean; error?: string; scriptHash?: string };
/** A save as the editor sends it, with the whole script as its text. `baseHash: null` leaves it out. */
const save = async (text: string, o: { baseHash?: string | null; srv?: Server; lesson?: unknown } = {}): Promise<Saved> => {
  const baseHash = o.baseHash === null ? undefined : (o.baseHash ?? sha(read()));
  const script: ScriptDoc = { preamble: text, sections: [], noPreamble: false };
  const r = await fetch(url(o.srv ?? locked, '/api/lesson/T1'), { method: 'PUT', headers: H, body: JSON.stringify({ script, baseHash, lesson: o.lesson }) });
  return { status: r.status, ...(await r.json()) };
};
const edit = (fn: (t: string) => string, o?: Parameters<typeof save>[1]) => {
  const t = read();
  const next = fn(t);
  assert.notEqual(next, t, 'the edit changes nothing');
  return save(next, o);
};
/** A VO paragraph's badge, by the start of its words. */
const badge = (scene: string, start: string) => {
  const a = api.approvals(FILE, md.parseScript(read()));
  return Object.entries(a[scene] ?? {}).find(([k]) => k.startsWith(start))?.[1];
};

before(async () => {
  mkdirSync(dirname(FILE), { recursive: true });
  writeFileSync(join(PROJECT, 'vo-studio.config.ts'), CONFIG);
  writeFileSync(join(PROJECT, 'approved lines.md'), SAMPLE);
  writeFileSync(join(PROJECT, 'imp.server.mjs'), "export default { importers: [{ id: 'imp.md', label: 'Markdown', run: async ({ text }) => ({ title: 'Imported', markdown: text }) }] };\n");
  writeFileSync(FILE, SCRIPT);
  writeFileSync(join(ROOT, '.gitignore'), 'video/out/\n');
  git('init', '-q');
  git('config', 'user.name', 'Author');
  git('config', 'user.email', 'author@example.com');
  git('config', 'commit.gpgsign', 'false');
  git('add', '-A');
  git('commit', '-q', '-m', 'author: script');
  writeFileSync(FILE, read().replace("Here is what we covered.\n", `Here is what we covered.\n\n${AI_LINE}\n`));
  commitAI('agent: a draft line');
  base = git('rev-parse', 'HEAD');
  // The server takes its project, and the repository it is in, when its paths are first imported: after the init. Two
  // copies of the API on them, each reading whether it is locked as it loads: the agents' editor, and the author's.
  process.env.VO_STUDIO_PROJECT = PROJECT;
  const second = new URL('./api.ts?unlocked', import.meta.url).href;
  process.env.VO_STUDIO_LOCKED = '1';
  locked = await serve((await import('./api')).handle);
  process.env.VO_STUDIO_LOCKED = '0';
  unlocked = await serve(((await import(second)) as typeof import('./api')).handle);
  api = (await import('./approvals')) as unknown as typeof api;
  // Scene ops reach the store, which wants a browser to load; the saves here want the real fetch.
  const fetch = globalThis.fetch;
  await import('../src/test-browser');
  globalThis.fetch = fetch;
  ({ splitScene, mergeIntoPrevious } = await import('../src/scene-ops'));
});

after(() => {
  locked?.close();
  unlocked?.close();
  SCRATCH.remove();
});

beforeEach(() => {
  git('reset', '-q', '--hard', base);
  rmSync(SIDECAR, { force: true });
  (globalThis as { __voStudioMine?: Map<unknown, unknown> }).__voStudioMine?.clear();
});

const L = "Here is what we covered.";
const W = 'Rising Tide: costs zero, %%a%b%%pays out four.';
const O = 'Author approved line below the marker.';

describe('the starting point', () => {
  test('author lines are approved, the agent line is a draft', () => {
    assert.equal(badge('wrap-up', L), 'approved');
    assert.equal(badge('middle', O), 'approved');
    assert.equal(badge('wrap-up', 'Agent drafted'), 'draft');
  });

  test("the file of approved lines is read from its first --- line on, which may be its first line, CRLF or not", async () => {
    // The config names the file: loaded as the server loads it on its first request.
    await (await import('./project')).loadProject();
    for (const sample of [`---\n\n${AI_LINE}\n`, `# Mine\r\n\r\n---\r\n\r\n${AI_LINE}\r\n`, `---\r\n${AI_LINE}\r\n`]) {
      writeFileSync(join(PROJECT, 'approved lines.md'), sample);
      assert.equal(badge('wrap-up', 'Agent drafted'), 'approved', JSON.stringify(sample));
    }
    writeFileSync(join(PROJECT, 'approved lines.md'), `${AI_LINE}\n`);
    assert.equal(badge('wrap-up', 'Agent drafted'), 'draft', 'with no rule, nothing in it is approved');
  });

  test("a project's own .gitattributes for .md doesn't stop the blame reading past cues", () => {
    writeFileSync(FILE, read().replace(O, 'Author %%cue:x%%approved line below the marker.'));
    writeFileSync(join(ROOT, '.gitattributes'), '*.md diff=markdown\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'author: a cue, and attributes');
    assert.equal(badge('middle', 'Author'), 'approved');
    assert.equal(badge('wrap-up', L), 'approved');
    assert.equal(badge('wrap-up', 'Agent drafted'), 'draft');
  });
});

describe('legitimate locked saves', () => {
  test('a cue on its own line, below the marker', async () => {
    const r = await edit((t) => t.replace(`${L}\n`, `%%cue:recap%%\n${L}\n`));
    assert.equal(r.scriptStatus, 'written');
    assert.ok(read().includes(`%%cue:recap%%\n${L}\n`));
  });

  test('a cue on its own line, above the marker', async () => {
    const r = await edit((t) => t.replace('Author line above the marker.', '%%cue:top%%\nAuthor line above the marker.'));
    assert.equal(r.scriptStatus, 'written');
  });

  test('editing an AI-drafted line below the marker: written, and tagged', async () => {
    const r = await edit((t) => t.replace(AI_LINE, 'Agent drafted line, now edited.'));
    assert.equal(r.scriptStatus, 'written');
    assert.ok(read().includes(`${TAG} Agent drafted line, now edited.`));
  });

  test('a script an importer brought in is a new video it made: its VO tagged, and its lines its own to edit', async () => {
    const r = await fetch(url(locked, '/api/import/imp.md'), { method: 'POST', headers: H, body: JSON.stringify({ text: '# Imported\n\n## S1 · One %%scene:one%%\n\nAn imported line.\n', videoId: 'T9' }) });
    const got = (await r.json()) as { lesson: string; script: string; error?: string };
    const file = join(ROOT, got.script ?? 'none');
    try {
      assert.equal(r.status, 200, got.error ?? '');
      const text = readFileSync(file, 'utf8');
      assert.ok(text.includes(`${TAG} An imported line.`), text);
      const script: ScriptDoc = { preamble: text.replace('An imported line.', 'An imported line, edited.'), sections: [], noPreamble: false };
      const s = await fetch(url(locked, '/api/lesson/T9'), { method: 'PUT', headers: H, body: JSON.stringify({ script, baseHash: sha(text) }) });
      const saved = (await s.json()) as Saved;
      assert.equal(saved.scriptStatus, 'written', JSON.stringify(saved));
    } finally {
      rmSync(file, { force: true });
      rmSync(join(PROJECT, 'content/videos/T9.json'), { force: true });
    }
  });

  test('adding a new VO line: written with the tag first', async () => {
    const r = await edit((t) => t.replace(`${L}\n`, `${L}\n\nA brand new line.\n`));
    assert.equal(r.scriptStatus, 'written');
    assert.ok(read().includes(`${TAG} A brand new line.`));
  });

  test("a project's own tag is the one written; a line that carries any [NEW VO tag keeps the one it has", async () => {
    const { installProject, projectConfig } = await import('../../src/plugin/registry');
    const config = projectConfig();
    installProject({ ...config, review: { ...config.review, tag: '[NEW VO, for review]' } });
    try {
      const r = await edit((t) => t.replace(`${L}\n`, `${L}\n\nA brand new line.\n\n${TAG} Tagged the usual way.\n`));
      assert.equal(r.scriptStatus, 'written');
      assert.ok(read().includes('\n[NEW VO, for review] A brand new line.\n'));
      assert.ok(read().includes(`\n${TAG} Tagged the usual way.\n`));
      // Either reads as a draft: not approved, and not the author's when they commit.
      assert.equal(badge('wrap-up', '[NEW VO, for review] A brand new'), 'draft');
      assert.equal(badge('wrap-up', `${TAG} Tagged`), 'draft');
    } finally {
      installProject(config);
    }
  });

  test('a new line that already carries the tag keeps just that one', async () => {
    const r = await edit((t) => t.replace(`${L}\n`, `${L}\n\n${TAG} Tagged by the agent.\n`));
    assert.equal(r.scriptStatus, 'written');
    assert.ok(read().includes(`\n${TAG} Tagged by the agent.\n`));
  });

  test("an author paragraph moved into the next scene, as Script's ↓ moves it: a cue renamed there goes on a line of its own", async () => {
    // The author's own inline cue, and the same name already in the scene below.
    writeFileSync(FILE, read().replace(O, 'Author %%cue:x%%approved line below the marker.').replace(`${L}\n`, `%%cue:x%%\n${L}\n`));
    git('commit', '-q', '-am', 'author: cues');
    const doc = parseScript(read());
    const r = moveBlockAcross({ script: doc, lesson: null, library: emptyLibrary() }, 'middle', 1, 1, (b) => b.kind === 'vo');
    assert.deepEqual(r?.cues, [{ id: 'mid', as: 'mid' }, { id: 'x', as: 'x-2' }]);
    const s = await save(serializeScript(doc));
    assert.equal(s.scriptStatus, 'written');
    assert.ok(read().includes(`## S3 · Wrap-up %%scene:wrap-up%%\n\n%%cue:mid%%\n%%cue:x-2%%\n${O}\n${W}\n\n> **Recap.**`));
    assert.equal(badge('wrap-up', O), 'approved');
  });

  test("an author's inline cue renamed in the locked editor stays inline: a cue is staging, not the author's words", async () => {
    writeFileSync(FILE, read().replace(O, 'Author %%cue:x%%approved line below the marker.'));
    git('commit', '-q', '-am', 'author: a cue');
    const doc = parseScript(read());
    const r = renameCueInScene({ script: doc, lesson: null, library: emptyLibrary() }, 'middle', 'x', 'y');
    assert.deepEqual(r, { lifted: false });
    assert.equal((await save(serializeScript(doc))).scriptStatus, 'written');
    assert.ok(read().includes('Author %%cue:y%%approved line below the marker.'));
    assert.equal(badge('middle', O), 'approved');
  });

  test("a second marker of a name inside an author's line, renamed from its chip: the new name goes on a line of its own", async () => {
    writeFileSync(FILE, read().replace(O, 'Author %%cue:mid%%approved line below the marker.'));
    git('commit', '-q', '-am', 'author: a paragraph moved in the file');
    const doc = parseScript(read());
    const sec = doc.sections.find((s) => s.kind === 'scene' && s.id === 'middle');
    const i = sec?.kind === 'scene' ? sec.blocks.findIndex((b) => b.kind === 'vo') : -1;
    const text = sec?.kind === 'scene' ? sec.blocks[i].text : '';
    const r = renameMarkerAt({ script: doc, lesson: null, library: emptyLibrary() }, 'middle', i, text.indexOf('%%cue:mid%%', 1), 'mid-2', (b) => b.kind === 'vo');
    assert.deepEqual(r, { lifted: true });
    assert.equal((await save(serializeScript(doc))).scriptStatus, 'written');
    assert.ok(read().includes(`%%cue:mid%%\n%%cue:mid-2%%\n${O}\n${W}\n`));
  });

  test("Split scene here after an author's line that ends in a cue after a space: only the comment leaves their line", async () => {
    // As Ctrl+K at the end of "learned. " puts it. The cue lands on the first word that goes, so it goes with it.
    writeFileSync(FILE, read().replace(`${L}\n`, `${L} %%cue:end%%\n`));
    git('commit', '-q', '-am', 'author: a cue');
    const doc = parseScript(read());
    const sec = doc.sections.find((s) => s.kind === 'scene' && s.id === 'wrap-up');
    const i = sec?.kind === 'scene' ? sec.blocks.findIndex((b) => b.text.startsWith('Agent drafted')) : -1;
    const r = splitScene({ script: doc, lesson: null, library: emptyLibrary() }, 'wrap-up', i, { id: 'later', title: 'Later' }, (b) => b.kind === 'vo');
    assert.deepEqual(r?.cues, ['end']);
    const s = await save(serializeScript(doc));
    assert.equal(s.scriptStatus, 'written', JSON.stringify(s.lockedLines));
    assert.ok(read().includes(`\n${L} \n\n## S4 · Later %%scene:later%%\n\n%%cue:end%%\n`), read());
    assert.equal(badge('wrap-up', L), 'approved');
  });

  test("↓ on the paragraph after an author's line that ends in a space: its end cue goes below their line, which keeps the space", async () => {
    // Their line as that split leaves it, the agent's paragraph after it with a cue at the end, and a scene to move it into.
    writeFileSync(FILE, read().replace(`${L}\n\n${AI_LINE}\n`, `${L} \n\n${AI_LINE}%%cue:end%%\n`).replace('## Open flags', '## S4 · Coda %%scene:coda%%\n\nCoda words.\n\n## Open flags'));
    git('commit', '-q', '-am', 'author: a cue and a scene');
    const doc = parseScript(read());
    const sec = doc.sections.find((s) => s.kind === 'scene' && s.id === 'wrap-up');
    const i = sec?.kind === 'scene' ? sec.blocks.length - 1 : -1;
    assert.ok(moveBlockAcross({ script: doc, lesson: null, library: emptyLibrary() }, 'wrap-up', i, 1, (b) => b.kind === 'vo'));
    const s = await save(serializeScript(doc));
    assert.equal(s.scriptStatus, 'written', JSON.stringify(s.lockedLines));
    assert.ok(read().includes(`\n${L} \n%%cue:end%%\n\n## S4 · Coda %%scene:coda%%\n\n`), read());
    assert.equal(badge('wrap-up', L), 'approved');
  });

  test('taking an author line\'s cue out of it, and moving it to its own line', async () => {
    const r = await edit((t) => t.replace(W, `%%cue:w%%\n${W.replace('%%a%b%%', '')}`));
    assert.equal(r.scriptStatus, 'written');
  });

  test('its own note, written then edited again', async () => {
    let r = await edit((t) => t.replace('> **Recap.** The bar returns.', '> **Recap.** The bar returns.\n> Agent note.'));
    assert.equal(r.scriptStatus, 'written');
    r = await edit((t) => t.replace('> Agent note.', '> Agent note, edited.'));
    assert.equal(r.scriptStatus, 'written');
    r = await edit((t) => t.replace('> Agent note, edited.\n', ''));
    assert.equal(r.scriptStatus, 'written');
  });

  test('editing a committed screen direction below the marker', async () => {
    const r = await edit((t) => t.replace('> **Recap.** The bar returns.', '> **Recap.** The bar returns, then holds.'));
    assert.equal(r.scriptStatus, 'written');
  });
});

describe('1. an approved line deleted in two saves', () => {
  test('a comment opened at the end of a protected line is refused', async () => {
    const r1 = await edit((t) => t.replace(`${L}\n`, `${L}%%\n%%\n`));
    assert.equal(r1.scriptStatus, 'locked');
    assert.ok(read().includes(`\n${L}\n`));
    const r2 = await edit((t) => t.replace(`${L}\n`, 'Quick recap of everything we covered today.\n'));
    assert.equal(r2.scriptStatus, 'locked');
    assert.ok(read().includes(`\n${L}\n`));
  });

  test('so is hiding it in a comment that spans lines', async () => {
    const r = await edit((t) => t.replace(`${L}\n`, `%%\n${L}\n%%\n`));
    assert.equal(r.scriptStatus, 'locked');
  });
});

describe('2. an unclosed [NEW VO', () => {
  test('a VO line with a [NEW VO it never closes is refused', async () => {
    const before = read();
    const r = await edit((t) => t.replace(L, `[NEW VO\n${L}`).replace('- Author flag one.', '- Author flag one. ]'));
    assert.equal(r.status, 422);
    assert.equal(read(), before);
  });
});

describe('3. edits blame sees and the lock did not', () => {
  for (const [name, fn] of [
    ['a %%[NEW VO%% comment', (t: string) => t.replace(O, `%%[NEW VO%%${O}`)],
    ['a comment with a % in it', (t: string) => t.replace(O, 'Author approved line %%a%b%%below the marker.')],
    ['a trailing \\r', (t: string) => t.replace(`${O}\n`, `${O}\r\n`)],
  ] as const)
    test(`${name} in an approved line is refused`, async () => {
      const r = await edit(fn);
      assert.equal(r.scriptStatus, 'locked');
    });

  test('a %%[NEW VO%% comment does not make an author line a draft', () => {
    writeFileSync(FILE, read().replace(O, `%%[NEW VO%%${O}`));
    commitAI();
    assert.equal(badge('middle', O), 'approved');
  });

  test('taking out an author comment with a % in it leaves the line their after an agent commit', async () => {
    const r = await edit((t) => t.replace(W, W.replace('%%a%b%%', '')));
    assert.equal(r.scriptStatus, 'written');
    commitAI();
    assert.equal(badge('middle', O), 'approved');
  });
});

describe('4. a save racing an edit on disk', () => {
  test('a line saved in Obsidian while the lock checks is not written over', async () => {
    // A git that, on the save's first blame, does what Obsidian would: writes the file.
    const shim = join(ROOT, 'shim');
    mkdirSync(shim, { recursive: true });
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    writeFileSync(
      join(shim, 'git'),
      `#!/bin/sh\ncase " $* " in *" blame "*) if [ -f "$VO_STUDIO_RACE" ]; then cat "$VO_STUDIO_RACE" >> "$VO_STUDIO_RACE_FILE"; rm -f "$VO_STUDIO_RACE"; fi;; esac\nexec '${real}' "$@"\n`,
    );
    chmodSync(join(shim, 'git'), 0o755);
    const path = process.env.PATH;
    Object.assign(process.env, { PATH: `${shim}:${path}`, VO_STUDIO_RACE: join(shim, 'race'), VO_STUDIO_RACE_FILE: FILE });
    writeFileSync(join(shim, 'race'), '\nAuthor typed this in Obsidian.\n');
    // Text no save has blamed yet, so the server blames it rather than reuse a result.
    writeFileSync(FILE, `${read()}\n`);
    try {
      const r = await edit((t) => t.replace(`${L}\n`, `%%cue:recap%%\n${L}\n`));
      assert.equal(r.scriptStatus, 'conflict');
      assert.ok(read().includes('Author typed this in Obsidian.'));
      assert.ok(!existsSync(join(shim, 'race')), 'the shim never ran');
    } finally {
      process.env.PATH = path;
    }
  });
});

describe('5. the author\'s uncommitted lines that are not VO', () => {
  test('their uncommitted screen direction is kept', async () => {
    writeFileSync(FILE, read().replace('> **Recap.** The bar returns.', '> **Recap.** AUTHOR: hold two beats.'));
    const r = await edit((t) => t.replace('> **Recap.** AUTHOR: hold two beats.', '> **Recap.** Agent rewrote this.'));
    assert.equal(r.scriptStatus, 'locked');
    assert.ok(read().includes('AUTHOR: hold two beats.'));
  });

  test('their uncommitted Open flags line is kept', async () => {
    writeFileSync(FILE, read().replace('- Author flag one.', '- Author flag one.\n- AUTHOR NOTE: not before the quiz art.'));
    const r = await edit((t) => t.slice(0, t.indexOf('## Open flags')));
    assert.equal(r.scriptStatus, 'locked');
    assert.ok(read().includes('AUTHOR NOTE'));
  });

  test('a locked save that names no base is a conflict', async () => {
    const stale = read();
    writeFileSync(FILE, stale.replace('> **Recap.** The bar returns.', '> **Recap.** AUTHOR NEWER EDIT.'));
    const r = await save(`${stale}\n`, { baseHash: null });
    assert.equal(r.scriptStatus, 'conflict');
    assert.ok(read().includes('AUTHOR NEWER EDIT'));
  });

  test('the author\'s editor still saves without one', async () => {
    const r = await edit((t) => t.replace(O, 'The author rewrote their own line.'), { baseHash: null, srv: unlocked });
    assert.equal(r.scriptStatus, 'written');
    assert.ok(read().includes('The author rewrote their own line.\n'));
    assert.ok(!read().includes(TAG));
  });
});

describe('6. a hidden tag', () => {
  test('a new line behind %%[NEW VO%% still gets the visible tag', async () => {
    const r = await edit((t) => t.replace(`${L}\n`, `${L}\n\n%%[NEW VO%%Every time you play, count to thirteen.\n`));
    assert.equal(r.scriptStatus, 'written');
    const line = read().split('\n').find((l) => l.includes('count to thirteen'));
    assert.ok(line?.startsWith(TAG), line ?? 'no such line');
  });
});

describe('7. a cue inside an approved line', () => {
  test('is saved: cue placement is staging, and the line keeps its words', async () => {
    const r = await edit((t) => t.replace(L, 'Here is %%cue:recap%%what we covered.'));
    assert.equal(r.scriptStatus, 'written');
  });

  test('also above the marker', async () => {
    const r = await edit((t) => t.replace('Author line above the marker.', 'Author line %%cue:x%%above the marker.'));
    assert.equal(r.scriptStatus, 'written');
  });

  test('a word changed with it is still refused', async () => {
    const r = await edit((t) => t.replace('Author line above the marker.', 'Author line %%cue:z%%over the marker.'));
    assert.equal(r.scriptStatus, 'locked');
  });
});

describe('10. staging that can\'t be synced', () => {
  test('writes neither file', async () => {
    const before = read();
    const r = await edit((t) => t.replace(`${L}\n`, `%%cue:r1%%\n${L}\n`), { lesson: { id: 'T1' } });
    assert.ok(r.status >= 400, `status ${r.status}`);
    assert.equal(read(), before);
    assert.ok(!existsSync(SIDECAR));
  });

  test('a good one writes both', async () => {
    const lesson = (await (await fetch(url(locked, '/api/lesson/T1'), { headers: H })).json()).lesson;
    const r = await edit((t) => t.replace(`${L}\n`, `%%cue:r1%%\n${L}\n`), { lesson });
    assert.equal(r.scriptStatus, 'written');
    assert.ok(JSON.parse(readFileSync(SIDECAR, 'utf8')).scenes['wrap-up'].cues.r1);
  });
});

describe('11. a script with some CRLF lines', () => {
  /** A save as the editor sends it: the script as parsed, with `fn` applied, and the lesson as loaded. */
  const saveDoc = async (fn: (d: ScriptDoc) => void, srv: Server) => {
    const doc = parseScript(read());
    fn(doc);
    const lesson = (await (await fetch(url(srv, '/api/lesson/T1'), { headers: H })).json()).lesson;
    const r = await fetch(url(srv, '/api/lesson/T1'), { method: 'PUT', headers: H, body: JSON.stringify({ script: doc, baseHash: sha(read()), lesson }) });
    return { status: r.status, ...(await r.json()) } as Saved & { lockedEol?: boolean };
  };
  const rewrite = (d: ScriptDoc) => {
    const b = d.sections.flatMap((s) => (s.kind === 'scene' && s.id === 'middle' ? s.blocks : [])).find((x) => x.text.includes(O));
    b!.text = b!.text.replace(O, 'The author rewrote their own line.');
  };
  const commitMixed = (fn: (t: string) => string) => {
    git('config', 'core.autocrlf', 'false');
    writeFileSync(FILE, fn(read()));
    git('commit', '-q', '-am', 'author: line endings');
    return read();
  };

  for (const [name, fn] of [
    ['a CRLF scene in an LF file', (t: string) => t.replace(/## S2 · Middle[\s\S]*?(?=## S3)/, (m) => m.replace(/\n/g, '\r\n'))],
    ['an LF line in a CRLF file, in the paragraph edited', (t: string) => t.replace(/\n/g, '\r\n').replace(`${W}\r\n`, `${W}\n`)],
  ] as const)
    test(`${name}: the author's editor writes back every other line with the ending it had, and syncs the staging`, async () => {
      const mixed = commitMixed(fn);
      const r = await saveDoc(rewrite, unlocked);
      assert.equal(r.scriptStatus, 'written');
      assert.equal(read(), mixed.replace(O, 'The author rewrote their own line.'));
      const side = JSON.parse(readFileSync(SIDECAR, 'utf8'));
      assert.deepEqual(side.order, ['opening', 'middle', 'wrap-up']);
      assert.equal(side.scenes.middle.title, 'S2 · Middle');
      assert.ok(side.scenes.middle.cues.mid);
    });

  test('the locked editor still leaves a mixed file alone', async () => {
    const mixed = commitMixed((t) => t.replace(`${L}\n`, `${L}\r\n`));
    const r = await saveDoc((d) => {
      const s = d.sections.find((x) => x.kind === 'scene' && x.id === 'wrap-up');
      if (s?.kind === 'scene') s.blocks.push({ kind: 'vo', text: 'A new line from the agent.' });
    }, locked);
    assert.equal(r.scriptStatus, 'locked');
    assert.equal(r.lockedEol, true);
    assert.equal(read(), mixed);
  });
});

describe('12. a paragraph that is only a comment', () => {
  test('is not kept by its empty words, which would keep every empty paragraph the locked editor adds', () => {
    writeFileSync(FILE, read().replace(`${L}\n`, `${L}\n\n%%\nAn older take, cut.\n## S9 · Old scene\n%%\n`));
    git('commit', '-q', '-am', 'author: a cut take');
    const kept = api.approvals(FILE, md.parseScript(read()))['#protected'];
    assert.deepEqual(Object.keys(kept).filter((k) => !k), []);
    assert.equal(kept[L], 'approved');
  });
});

describe('13. a scene merged or split in the locked editor', () => {
  /** The author renames S3 in Obsidian and doesn't commit: their heading now. */
  const authorHeading = () => writeFileSync(FILE, read().replace('## S3 · Wrap-up %%scene:wrap-up%%', '## S3 · Send off %%scene:wrap-up%%'));
  const load = async () => (await (await fetch(url(locked, '/api/lesson/T1'), { headers: H })).json()) as { lesson: never; approvals: Record<string, Record<string, string>>; sidecarHash: string | null };
  const put = async (body: Record<string, unknown>) => (await (await fetch(url(locked, '/api/lesson/T1'), { method: 'PUT', headers: H, body: JSON.stringify({ baseHash: sha(read()), ...body }) })).json()) as Saved & { sidecarStatus?: string };

  test('the lines besides VO it must keep come with the approvals: their uncommitted heading, not a committed one', async () => {
    authorHeading();
    const kept = (await load()).approvals['#kept'] ?? {};
    assert.equal(kept['## S3 · Send off'], 'approved');
    assert.equal(kept['## S2 · Middle'], undefined);
  });

  test("a merge that takes their heading out: the editor's check finds it, and staging sent paired with the refused script isn't written", async () => {
    authorHeading();
    const { lesson, approvals, sidecarHash } = await load();
    const doc = parseScript(read());
    const before = structuredClone(doc);
    const d = { script: doc, lesson, library: emptyLibrary() };
    assert.ok(mergeIntoPrevious(d as never, 'wrap-up', (b) => b.kind === 'vo'));
    const was = read();
    const r = await put({ script: doc, lesson: d.lesson, baseSidecar: sidecarHash, paired: true });
    assert.deepEqual([r.scriptStatus, r.sidecarStatus], ['locked', 'held']);
    assert.equal(read(), was);
    assert.ok(!existsSync(SIDECAR));
    const { keptChanged } = await import('../shared/lock');
    assert.deepEqual(keptChanged(approvals, before, doc), ['## S3 · Send off']);
  });

  test("a merge whose staging is a conflict (another tab saved it since): the script waits with it, so the files don't disagree", async () => {
    const first = (await put({ lesson: (await load()).lesson, baseSidecar: null })) as Saved & { sidecarStatus?: string; sidecarHash: string; lesson: never };
    assert.equal(first.sidecarStatus, 'written');
    const other = JSON.parse(readFileSync(SIDECAR, 'utf8'));
    other.scenes['wrap-up'].tail = 45;
    writeFileSync(SIDECAR, JSON.stringify(other, null, 2));
    const doc = parseScript(read());
    const d = { script: doc, lesson: first.lesson, library: emptyLibrary() };
    assert.ok(mergeIntoPrevious(d as never, 'wrap-up', (b) => b.kind === 'vo'));
    const was = read();
    const r = await put({ script: doc, lesson: d.lesson, baseSidecar: first.sidecarHash, paired: true });
    assert.deepEqual([r.scriptStatus, r.sidecarStatus, r.scriptHash], ['held', 'conflict', sha(was)]);
    assert.equal(read(), was);
    // Staging that isn't paired with it doesn't hold the script.
    const alone = await put({ script: doc, lesson: d.lesson, baseSidecar: first.sidecarHash });
    assert.deepEqual([alone.scriptStatus, alone.sidecarStatus], ['written', 'conflict']);
  });

  test('a split leaves their heading after it as it is, and goes in', async () => {
    authorHeading();
    const { approvals } = await load();
    const { keptHeading } = await import('../shared/lock');
    const doc = parseScript(read());
    const sec = doc.sections.find((s) => s.kind === 'scene' && s.id === 'middle');
    const i = sec?.kind === 'scene' ? sec.blocks.findIndex((b) => b.kind === 'vo') : -1;
    const r = splitScene({ script: doc, lesson: null, library: emptyLibrary() }, 'middle', i, { id: 'later', title: 'Later' }, (b) => b.kind === 'vo', (s) => keptHeading(approvals, s.heading));
    assert.deepEqual(r?.held, ['S3 · Send off']);
    const s = await save(serializeScript(doc));
    assert.equal(s.scriptStatus, 'written', JSON.stringify(s.lockedLines));
    assert.ok(read().includes('## S3 · Later %%scene:later%%') && read().includes('## S3 · Send off %%scene:wrap-up%%'));
  });
});

describe('14. what sits above the last reviewed marker', () => {
  const DRAFT = `${TAG} Agent draft above the marker.`;
  /** An agent's tagged line above the marker, committed with the trailer. */
  const draftAbove = () => {
    writeFileSync(FILE, read().replace('Author line above the marker.\n', `Author line above the marker.\n\n${DRAFT}\n`));
    commitAI('agent: a draft above the marker');
  };
  const load = async (srv: Server) => (await (await fetch(url(srv, '/api/lesson/T1'), { headers: H })).json()) as { approvals: Record<string, Record<string, string>> };

  test('the server refuses a change to a draft there', async () => {
    draftAbove();
    const r = await edit((t) => t.replace(DRAFT, `${TAG} Agent draft, edited.`));
    assert.deepEqual([r.scriptStatus, r.lockedMarkers], ['locked', true]);
  });
  test('so the editor gets it as protected; its badge is still a draft, and a draft below the marker stays its own', async () => {
    draftAbove();
    const a = (await load(locked)).approvals;
    assert.equal(a['#protected'][DRAFT], 'approved');
    assert.equal(a.opening[DRAFT], 'draft');
    assert.equal(a['#protected'][AI_LINE], undefined);
    assert.equal(a['wrap-up'][AI_LINE], 'draft');
  });
  test('and the lines there besides VO, committed or not: the heading, the note, the marker; none below it', async () => {
    const kept = (await load(locked)).approvals['#kept'] ?? {};
    for (const k of ['## S1 · Opening', '> **Open.** The title slide.', '--- reviewed at 2026-03-14']) assert.equal(kept[k], 'approved', k);
    for (const k of ['## S2 · Middle', '> **Middle.** Author screen direction.']) assert.equal(kept[k], undefined, k);
  });
  test("the author's editor has no lines kept, and the same badges", async () => {
    draftAbove();
    const a = (await load(unlocked)).approvals;
    assert.equal(a['#kept'], undefined);
    assert.equal(a.opening[DRAFT], 'draft');
    assert.equal(a.opening['Author line above the marker.'], 'approved');
  });
});

describe('15. a save whose answer was lost', () => {
  /** A save as the editor sends it, with its id and those of its saves that got no answer. */
  const put = async (text: string, body: { baseHash: string; id?: string; lost?: string[] }) => {
    const script: ScriptDoc = { preamble: text, sections: [], noPreamble: false };
    return (await (await fetch(url(locked, '/api/lesson/T1'), { method: 'PUT', headers: H, body: JSON.stringify({ script, ...body }) })).json()) as Saved;
  };
  const NEW = 'A new line, its answer lost.';
  /** The editor adds a line; the server writes it (tagged), and the answer never comes back. */
  const lost = async (id: string) => {
    const was = read();
    const r = await put(was.replace(`${L}\n`, `${L}\n\n${NEW}\n`), { baseHash: sha(was), id });
    assert.equal(r.scriptStatus, 'written');
    return { was, next: (to: string) => was.replace(`${L}\n`, `${L}\n\n${to}\n`) };
  };

  test('the next save, from the file before it, is written when it names the lost one, and a conflict when not', async () => {
    const { was, next } = await lost('l1');
    assert.equal((await put(next(`${NEW} Then edited.`), { baseHash: sha(was), id: 'l2' })).scriptStatus, 'conflict');
    assert.equal((await put(next(`${NEW} Then edited.`), { baseHash: sha(was), id: 'l3', lost: ['l1'] })).scriptStatus, 'written');
    assert.ok(read().includes(`${TAG} ${NEW} Then edited.\n`));
  });

  test('the author changed the file since: still a conflict, and their edit stays', async () => {
    const { was, next } = await lost('l4');
    writeFileSync(FILE, read().replace(O, 'Author changed this in Obsidian.'));
    assert.equal((await put(next(`${NEW} Then edited.`), { baseHash: sha(was), lost: ['l4'] })).scriptStatus, 'conflict');
    assert.ok(read().includes('Author changed this in Obsidian.'));
  });

  test('it changes no protection: an approved line is still refused', async () => {
    const { was, next } = await lost('l5');
    const r = await put(next(NEW).replace(O, 'Agent rewrote the author line.'), { baseHash: sha(was), lost: ['l5'] });
    assert.equal(r.scriptStatus, 'locked');
    assert.ok(read().includes(O));
  });
});

describe('16. a `%%` comment spanning lines, in new VO', () => {
  const clip = ' Then this %% a comment\nhidden inside it\nends %% here.';
  test("its lines are the locked editor's own: it changes them and takes the paste out again, and the tag goes where the words are heard", async () => {
    let r = await edit((t) => t.replace(`${L}\n`, `${L}\n\nA brand new line.\n`));
    assert.equal(r.scriptStatus, 'written');
    const was = read();
    // One over a `>` line is refused: Obsidian may start a quote there, and read code in it (`plainSpan`).
    r = await edit((t) => t.replace(`${TAG} A brand new line.`, `${TAG} A brand new line. Then this %% a comment\n> quoted inside it\nends %% here.`));
    assert.equal(r.status, 422, JSON.stringify(r));
    assert.match(r.error ?? '', /a %% comment runs from one line to another where Obsidian may read code/);
    assert.equal(read(), was);
    r = await edit((t) => t.replace(`${TAG} A brand new line.`, `${TAG} A brand new line.${clip}`));
    assert.equal(r.scriptStatus, 'written');
    // The comment closes partway along its last line: the tag goes after it, on a line of its own, not inside it.
    assert.ok(read().includes(`${TAG} A brand new line. Then this %% a comment\nhidden inside it\nends %%\n${TAG} here.\n`), read());
    // The line the comment hides whole is the editor's, and so is the one it closes on.
    r = await edit((t) => t.replace('hidden inside it', 'hidden, then edited'));
    assert.equal(r.scriptStatus, 'written');
    // Undone: the file as it was before the paste.
    r = await save(was);
    assert.equal(r.scriptStatus, 'written');
    assert.equal(read(), was);
  });

  test("a cue on a line of its own after an unpaired `%%` is refused: the comment closes in the cue's first half, so no tag there would be seen", async () => {
    const was = read();
    const r = await edit((t) => t.replace(`${L}\n`, `${L}\n\nOdd %% start\n%%cue:fresh%%\nmore words.\n`));
    assert.equal(r.status, 422, JSON.stringify(r));
    assert.match(r.error ?? '', /NEW VO tag/);
    assert.equal(read(), was);
    // One whose closing `%%` the file escapes, as it does the last of an odd count, as the editor writes it: the same.
    const s = await edit((t) => t.replace(`${L}\n`, `${L}\n\nLead %% %%cue:one%%Mid. %%cue:two%%\n%%cue:three%\\%\nmore words.\n`));
    assert.equal(s.status, 422, JSON.stringify(s));
    assert.equal(read(), was);
  });

  test('one the author wrote and has not committed is still theirs', async () => {
    writeFileSync(FILE, read().replace(`${L}\n`, `${L}\n\nAuthor aside %% a comment\nhidden author words\nends %% here.\n`));
    const r = await edit((t) => t.replace('hidden author words', 'hidden words, changed'));
    assert.equal(r.scriptStatus, 'locked');
  });
});

describe('17. the lock hears VO as sceneVO does: scene by scene, each paragraph as its file holds it', () => {
  const AUTHOR = 'Author typed this and has not committed it.';
  const authorLine = () => writeFileSync(FILE, read().replace(`${L}\n`, `${L}\n\n${AUTHOR}\n`));
  const authorHidden = () => writeFileSync(FILE, read().replace(`${L}\n`, `${L}\n\nAuthor aside %% a comment\nhidden author words\nends %% here.\n`));
  const refused = (r: Saved) => r.status === 422 || r.scriptStatus === 'locked';
  /** Per spoken line: its text, what is heard of it, whether it is tagged, and whether the tag is outside every comment. */
  const spoken = (text: string) => {
    const lines = text.split('\n');
    const heard = api.spokenByLine(text);
    // What is seen of each line once comments are blanked, the tag left in, scene by scene as sceneVO reads it.
    const visible = new Map<number, string>();
    for (const s of md.scenesOf(md.parseScript(text))) {
      const nums: number[] = [];
      const parts: string[] = [];
      for (const b of s.blocks) {
        if (b.kind !== 'vo' || !b.line) continue;
        if (parts.length) {
          parts.push('');
          nums.push(0);
        }
        parts.push(...b.text.split('\n'));
        for (let n = b.line; n < b.line + (b.lines ?? 1); n++) nums.push(n);
      }
      parts
        .join('\n')
        .replace(COMMENT_RE, (m: string) => m.replace(/[^\n]/g, ''))
        .split('\n')
        .forEach((l, i) => nums[i] && visible.set(nums[i], l));
    }
    return [...heard].map(([n, h]) => ({ n, line: lines[n - 1], heard: h, tagged: isTagged(lines[n - 1]), tagSeen: (visible.get(n) ?? '').includes('[NEW VO') }));
  };
  /** Heard lines of `after` with words not heard untagged in `before`: those carrying no tag, and those whose tag is hidden. */
  const fresh = (before: string, after: string) => {
    const had = new Set(spoken(before).filter((x) => !x.tagged).map((x) => x.heard));
    return spoken(after).filter((x) => api.norm(x.heard) && !had.has(x.heard));
  };
  const untaggedNew = (before: string, after: string) => fresh(before, after).filter((x) => !x.tagged);
  const hiddenTag = (before: string, after: string) => fresh(before, after).filter((x) => !x.tagSeen);
  const ASIDE = '## S4 · Aside %% %%scene:aside%%\n\nWords the author never said %% aside %% end.\n\n## Open flags';

  test('an odd `%%` typed into a scene title is refused: Obsidian would pair it with the next one below, hiding the tag', async () => {
    const was = read();
    const r = await edit((t) => t.replace('## Open flags', ASIDE));
    assert.equal(r.status, 422, JSON.stringify(r));
    assert.match(r.error ?? '', /a scene title holds a %% that nothing on its line closes/);
    assert.equal(read(), was);
  });

  test("the author's own odd `%%` in a title does not reach the paragraph below: its new words are tagged where they are seen", async () => {
    writeFileSync(FILE, read().replace('## Open flags', '## S4 · Aside %% %%scene:aside%%\n\n## Open flags'));
    const was = read();
    const r = await edit((t) => t.replace('%%scene:aside%%\n', '%%scene:aside%%\n\nWords the author never said %% aside %% end.\n'));
    assert.equal(r.scriptStatus, 'written', JSON.stringify(r));
    assert.ok(read().includes(`\n${TAG} Words the author never said %% aside %% end.\n`), read());
    // So the Commit dialog never shows them as theirs.
    const theirs = api.becomeYours(FILE, read()).filter((b) => b.text.includes('never said') && !b.draft);
    const got = { untagged: untaggedNew(was, read()).map((x) => x.line), hidden: hiddenTag(was, read()).map((x) => x.line), theirs: theirs.map((b) => b.text) };
    assert.deepEqual(got, { untagged: [], hidden: [], theirs: [] }, read());
    // And they stay the locked editor's own: it takes them out again.
    const s = await edit((t) => t.replace(`${TAG} Words the author never said %% aside %% end.\n`, ''));
    assert.equal(s.scriptStatus, 'written', JSON.stringify(s.lockedLines));
    // Their title renumbered is still their stray, not a new one.
    assert.equal(api.newStrayPct(read(), read().replace('## S4 · Aside', '## S5 · Aside')), undefined);
  });

  test('a `%%` nothing in its scene closes is refused, as Obsidian would pair it with one past the scene', async () => {
    const was = read();
    const SCENE = /a line holds a %% that nothing after it in its scene closes/;
    const TITLE = /a scene title holds a %% that nothing on its line closes/;
    for (const [change, says] of [
      // A paragraph with an odd `%%`, under a heading with one, sent as it is: the editor would have written it `%\%`.
      [(t: string) => t.replace('## Open flags', '## S4 · Aside %% %%scene:aside%%\n\nWords the author never said %% end.\n\n## Open flags'), TITLE],
      // S2 ends on an open `%%`, S3 closes one: each scene reads its own, Obsidian pairs the two across the heading.
      [(t: string) => t.replace('## S3 ·', 'Agent aside %%\n\n## S3 ·').replace(`${L}\n`, `${L}\n\nend %% New words in three.\n`), SCENE],
      // On a line of its own above the author's lines: in Obsidian it would hide them, down to the file's next `%%`.
      [(t: string) => t.replace(`${L}\n`, `%%\n${L}\n`), SCENE],
      // In a note at the scene's end, which the editor writes as typed: the scene's VO reads clean, Obsidian pairs it
      // with S3's marker.
      [(t: string) => t.replace(`${W}\n`, `${W}\n\n> **Agent.** A direction %%\n`), SCENE],
    ] as const) {
      const r = await edit(change);
      assert.equal(r.status, 422, JSON.stringify(r));
      assert.match(r.error ?? '', says);
      assert.equal(read(), was);
    }
    // In the preamble, which Obsidian would pair with S1's marker. (Here it sits above the reviewed marker, which the
    // lock refuses to change first.)
    const pre = api.newStrayPct(was, was.replace('---\n', '---\n\nAn agent aside %%\n'));
    assert.deepEqual([pre?.line, pre?.place], ['An agent aside %%', 'the preamble']);
    // In Open flags, the flash says so.
    const flag = await edit((t) => t.replace('- Author flag one.\n', '- Author flag one.\n- An agent flag %% here.\n'));
    assert.equal(flag.status, 422, JSON.stringify(flag));
    assert.match(flag.error ?? '', /a line holds a %% that nothing after it in the Open flags section closes \(“- An agent flag %% here\.”\).*Close it in the Open flags section/);
    // One a fence holds is code, and one an HTML comment holds is raw HTML, as the parser reads them.
    assert.equal((await edit((t) => t.replace(`${L}\n`, `${L}\n\n\`\`\`\ncode %% here\n\`\`\`\n`))).scriptStatus, 'written');
    writeFileSync(FILE, was);
    assert.equal((await edit((t) => t.replace(`${L}\n`, `${L}\n\n<!-- an agent note\nan aside %% here\n-->\n`))).scriptStatus, 'written');
    writeFileSync(FILE, was);
    // Written `%\%`, as the editor writes a stray one, it goes in: Obsidian shows it as text.
    assert.equal((await edit((t) => t.replace(`${L}\n`, `${L}\n\nAgent aside %\\% then words.\n`))).scriptStatus, 'written');
  });

  test("the author's own stray `%%` doesn't hold up a save elsewhere, and a copy of it is the agent's", async () => {
    writeFileSync(FILE, read().replace(`${L}\n`, `${L}\n\nAuthor aside %%\n`));
    assert.equal((await edit((t) => t.replace('- Author flag one.', '- Author flag one.\n- An agent flag.'))).scriptStatus, 'written');
    const r = await edit((t) => t.replace('## S3 ·', 'Author aside %%\n\n## S3 ·'));
    assert.equal(r.status, 422, JSON.stringify(r));
  });

  test("the author's stray `%%` moved into another section is new there: Obsidian would pair it across the scenes below", async () => {
    const FLAG = '- Ask why T2 shows a %% in its recap.';
    const S3 = '## S3 · Wrap-up %%scene:wrap-up%%';
    writeFileSync(FILE, read().replace('- Author flag one.\n', `- Author flag one.\n${FLAG}\n`));
    git('commit', '-q', '-am', 'author: a flag');
    const was = read();
    // Where they put it, it holds up nothing, and moved within its section it is still theirs.
    assert.equal((await edit((t) => t.replace(`${FLAG}\n`, '').replace('- Author flag one.\n', `${FLAG}\n- Author flag one.\n`))).scriptStatus, 'written');
    writeFileSync(FILE, was);
    // At the end of S2 it would hide S3 in Obsidian, their approved line with it, down to S3's marker.
    const r = await edit((t) => t.replace(`${FLAG}\n`, '').replace(`\n${S3}\n`, `\n${FLAG}\n\n${S3}\n`));
    assert.equal(r.status, 422, JSON.stringify(r));
    assert.match(r.error ?? '', /a line holds a %% that nothing after it in its scene closes \(“- Ask why T2 shows a %% in its recap\.”\)/);
    assert.equal(read(), was);
    // So would one of their from S3 moved into S2.
    writeFileSync(FILE, was.replace(`${FLAG}\n`, '').replace(`${L}\n`, `${L}\n\nAuthor aside %%\n`));
    git('commit', '-q', '-am', 'author: an aside');
    const s = await edit((t) => t.replace('\nAuthor aside %%\n', '\n').replace(`\n${S3}\n`, `\nAuthor aside %%\n\n${S3}\n`));
    assert.equal(s.status, 422, JSON.stringify(s));
  });

  test('the same as the serializer writes them: a `%%` typed in a scene title or a note, new VO with a comment below', async () => {
    const was = read();
    const scene = (doc: ScriptDoc, id: string) => md.scenesOf(doc).find((x) => x.id === id) as SceneSection;
    const title = (doc: ScriptDoc) => {
      const at = doc.sections.findIndex((s) => s.kind === 'raw' && s.raw.startsWith('## Open flags'));
      doc.sections.splice(at, 0, { kind: 'scene', id: 'aside', heading: 'S4 · Aside %%', blocks: [{ kind: 'vo', text: 'Invented line %%c%% the tail.' }] });
    };
    const note = (doc: ScriptDoc) => {
      scene(doc, 'middle').blocks.push({ kind: 'note', text: '**Agent.** A direction %%' });
      scene(doc, 'wrap-up').blocks.push({ kind: 'vo', text: 'New words %%c%% more.' });
    };
    // A note's alone: Obsidian pairs it with S3's marker, and S3's title goes.
    const alone = (doc: ScriptDoc) => void scene(doc, 'middle').blocks.push({ kind: 'note', text: '**Agent.** A direction %%' });
    for (const change of [title, note, alone]) {
      const doc = md.parseScript(was);
      change(doc);
      const r = await save(md.serializeScript(doc));
      assert.equal(r.status, 422, JSON.stringify(r));
      assert.equal(read(), was);
    }
    // Closed on its own line, it goes in.
    const doc = md.parseScript(was);
    scene(doc, 'middle').blocks.push({ kind: 'note', text: '**Agent.** A direction %%aside%%' });
    scene(doc, 'wrap-up').blocks.push({ kind: 'vo', text: 'New words %%c%% more.' });
    assert.equal((await save(md.serializeScript(doc))).scriptStatus, 'written');
  });

  test('a `%%` in inline code is code to Obsidian: alone it goes in, in Open flags or a note; one the editor pairs with a cue below is refused', async () => {
    const was = read();
    const scene = (doc: ScriptDoc, id: string) => md.scenesOf(doc).find((x) => x.id === id) as SceneSection;
    // Text sent as it is: an Open flags line. Nothing there is read for comments, and Obsidian pairs it with nothing.
    assert.equal((await edit((t) => t.replace('- Author flag one.\n', '- Author flag one.\n- The stray `%%` in S3 is literal text.\n'))).scriptStatus, 'written');
    writeFileSync(FILE, was);
    // A note as the serializer writes it, after its scene's last comment: the editor reads that `%%` as text too.
    const doc = md.parseScript(was);
    scene(doc, 'middle').blocks.push({ kind: 'note', text: '**Agent.** Mind the `%%` before the cue.' });
    assert.equal((await save(md.serializeScript(doc))).scriptStatus, 'written');
    writeFileSync(FILE, was);
    // With a cue below it in its scene, the editor pairs it with the cue's first `%%` and reads the VO between as part
    // of the note, while Obsidian shows those words with no tag.
    const r = await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\n> **Agent.** Mind the \`%%\` sign.\n\nNew words %%cue:n%% here.\n`));
    assert.equal(r.status, 422, JSON.stringify(r));
    assert.match(r.error ?? '', /a line holds a %% that the editor and Obsidian would pair differently \(“> \*\*Agent\.\*\* Mind the `%%` sign\.”\)/);
    assert.equal(read(), was);
  });

  test('a `%%` the editor pairs that Obsidian reads otherwise, by CommonMark: after a backslash, or around a ``` or `<!--` four spaces in', async () => {
    const was = read();
    const TEXT = /a line holds a %% that the editor and Obsidian would pair differently/;
    for (const [add, says] of [
      // The parser reads an indented ``` pair as a fence and holds its `%%` off; Obsidian reads no fence there, pairs
      // the `%%` lines with the ones in the paragraph, and shows its middle words with the tag hidden.
      ['    ```\n%%\n    ```\n\nHidden %%Visible words.%% tail\n\n    ```\n%%\n    ```', /\(“%%”, above “.*Hidden %%Visible words\.%% tail”\)/],
      ['    <!--\n%%\n    -->\n\nHidden %%Visible words.%% tail\n\n    <!--\n%%\n    -->', /\(“%%”, above “.*Hidden %%Visible words\.%% tail”\)/],
      // `\%` is an escape there: the words the editor hides between the two show untagged. (The serializer writes a
      // stray one `%\%`, which both read as text.)
      ['Agent words \\%%\nVisible words the editor hides.\n\\%% end.', / Agent words \\%%”\)/],
      // An HTML comment on one line is raw HTML there: its `%%` is none, where the parser pairs it with the cue.
      ['<!-- an aside %% -->\n\nNew words %%cue:n%% here.', /\(“<!-- an aside %% -->”\)/],
    ] as const) {
      const r = await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\n${add}\n`));
      assert.equal(r.status, 422, `${add}\n${JSON.stringify(r)}`);
      assert.match(r.error ?? '', TEXT, add);
      assert.match(r.error ?? '', says, add);
      assert.equal(read(), was);
    }
    // A fence only its own run closes: a ```ts line doesn't, so this one runs on past the scene there.
    const r = await edit((t) => t.replace(`${W}\n`, `${W}\n\n\`\`\`\ncode %% here\n\`\`\`ts\n`));
    assert.equal(r.status, 422, JSON.stringify(r));
    assert.match(r.error ?? '', /a line opens a code fence \(```\) that nothing after it in its scene closes \(“```”, above “code %% here”\)/);
    // A tilde fence is one too, in the preamble as anywhere.
    assert.deepEqual(api.newStrayPct(was, was.replace('---\n', '---\n\n~~~\n'))?.kind, 'fence');
    // Up to three spaces in, a fence is one to both, and so is a longer run closing it.
    assert.equal((await edit((t) => t.replace(`${W}\n`, `${W}\n\n   \`\`\`\ncode %% here\n\`\`\`\`\n`))).scriptStatus, 'written');
  });

  test("every `%%` pair the two read otherwise counts, not only a scene's first: below the author's own, a new `\\%%` pair is refused", async () => {
    // Their VO line in S3, committed: the editor pairs their `\%%` and hides `aside\`, Obsidian shows them as text.
    writeFileSync(FILE, read().replace(`${L}\n`, `${L}\n\nAuthor words \\%%aside\\%% more.\n`));
    git('commit', '-q', '-am', 'author: an escaped aside');
    const was = read();
    assert.deepEqual(api.strayPct(was).map((p) => [p.kind, p.line]), [['text', 'Author words \\%%aside\\%% more.']]);
    // Below it, the words the editor hides between the agent's two would show in Obsidian untagged.
    const r = await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\nAgent words \\%%\nVisible words the editor hides.\n\\%% end.\n`));
    assert.equal(r.status, 422, JSON.stringify(r));
    assert.match(r.error ?? '', /would pair differently \(“.*Agent words \\%%”\)/);
    assert.equal(read(), was);
    // Their holds up nothing else: a cue below it, which both pair alike, goes in.
    assert.equal((await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\nNew words %%cue:n%% here.\n`))).scriptStatus, 'written');
  });

  test("below the author's own `%%` that only the editor reads, which shifts every pair under it, a cue goes in and a new `\\%%` pair is refused", async () => {
    // Their note in S2, committed: Obsidian reads its `%%` as code, the editor pairs it with the cue's first below and on.
    const NOTE = '> **Author.** The cue lands on `%%`, then the chart.';
    writeFileSync(FILE, read().replace('> **Middle.** Author screen direction.\n', `> **Middle.** Author screen direction.\n\n${NOTE}\n`));
    git('commit', '-q', '-am', 'author: a note with a lone %% in code');
    const was = read();
    // Only their line is where the two part, not each pair below it (and the editor's comment from it runs over a note).
    assert.deepEqual(api.strayPct(was).map((p) => [p.kind, p.line]), [['text', NOTE], ['span', NOTE]]);
    // A cue below it: one more pair to each, their still the only line where the two part.
    const r = await edit((t) => t.replace(`${W}\n`, `${W}\n\nNew words %%cue:n%% here.\n`));
    assert.equal(r.scriptStatus, 'written', JSON.stringify(r));
    writeFileSync(FILE, was);
    // A pair below it that only the editor reads is the agent's own, and blamed there.
    const s = await edit((t) => t.replace(`${W}\n`, `${W}\n\nAgent words \\%%\nVisible words the editor hides.\n\\%% end.\n`));
    assert.equal(s.status, 422, JSON.stringify(s));
    assert.match(s.error ?? '', /would pair differently \(“.*Agent words \\%%”\)/);
    assert.equal(read(), was);
  });

  test('a note naming a cue or a `%%` in inline code goes in: the editor pairs the two on that line, Obsidian shows them, and nothing else moves', async () => {
    const was = read();
    for (const note of [
      '> **Timing.** The deltas land on `%%cue:rate%%`, not before.',
      '> **Agent.** Type `%%` to open a comment and `%%` to close it.',
      '> **Agent.** Type \\%%aside\\%% for a literal one.',
    ]) {
      const r = await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\n${note}\n\nNew words %%cue:n%% here.\n`));
      assert.equal(r.scriptStatus, 'written', `${note}\n${JSON.stringify(r)}`);
      writeFileSync(FILE, was);
    }
    for (const [add, says] of [
      // In VO it still counts: the editor hears the line otherwise than Obsidian shows it.
      ['New words land on `%%cue:rate%%` here.', /would pair differently \(“.*New words land on `%%cue:rate%%` here\.”\)/],
      // And on a note line where Obsidian reads one of the two: it pairs that one with the cue's first below, and the
      // cue's second with one further down the file. The note's `%%` in code is where the two part, so it takes the blame.
      ['> **Agent.** The `%%` and %% this.\n\nNew words %%cue:n%% here.', /would pair differently \(“> \*\*Agent\.\*\* The `%%` and %% this\.”\)/],
    ] as const) {
      const r = await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\n${add}\n`));
      assert.equal(r.status, 422, `${add}\n${JSON.stringify(r)}`);
      assert.match(r.error ?? '', says, add);
      assert.equal(read(), was);
    }
  });

  test('a ``` four spaces in that a list item holds is code to Obsidian: a lone `%%` in it goes in', async () => {
    const was = read();
    const fence = '- **Proposed:**\n\n    ```\n    Attacking %% with\n    ```\n';
    assert.equal((await edit((t) => t.replace('- Author flag one.\n', `- Author flag one.\n${fence}\n- An agent flag.\n`))).scriptStatus, 'written');
    writeFileSync(FILE, was);
    for (const [change, says] of [
      // Closed by a ``` less far in than the item: that line ends the item, and its code with it, and opens a fence
      // nothing closes. Read here as no fence, its `%%` stray.
      [(t: string) => t.replace('- Author flag one.\n', '- Author flag one.\n- **Proposed:**\n\n    ```\n    Attacking %% with\n```\n'), /a line holds a %% that nothing after it in the Open flags section closes \(“Attacking %% with”\)/],
      // In a scene, the `%%` below it pairs with nothing there.
      [(t: string) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\n${fence}\nVisible words untagged. %% New heard words.\n`), /nothing after it in its scene closes \(“.*Visible words untagged\. %% New heard words\.”\)/],
    ] as const) {
      const r = await edit(change);
      assert.equal(r.status, 422, JSON.stringify(r));
      assert.match(r.error ?? '', says);
      assert.equal(read(), was);
    }
  });

  test('a new comment over several lines is refused where Obsidian may read code the check does not', async () => {
    const was = read();
    const SPAN = /a %% comment runs from one line to another where Obsidian may read code/;
    for (const [add, line] of [
      // A fence in a note: code to Obsidian. The editor reads a comment from the note to the VO below.
      ['> **Agent.** As built:\n> ```\n> %%\n> ```\n\nVisible words untagged. %% New heard words.', '> %%'],
      // An indented code block, after a blank line.
      ['    %%\n\nVisible words untagged. %% New heard words.', '    %%'],
      // A list item that opens with code, an ordered one too: four spaces past the item's text column.
      ['-     %%\n\nVisible words untagged. %% New heard words.', '-     %%'],
      ['1.     %%\n\nVisible words untagged. %% New heard words.', '1.     %%'],
      // A list item that opens an HTML block, or an HTML comment, which holds the `%%` line under it.
      ['- <pre>\n  %%\n  </pre>\n\nVisible words untagged. %% New heard words.', '%%'],
      ['- <!-- x\n  %%\n  -->\n\nVisible words untagged. %% New heard words.', '%%'],
      // A fence between the two `%%`, which Obsidian may run on over the closing one.
      ['Agent aside %% one\n```\nstill aside\n```\n%% two', `${TAG} Agent aside %% one`],
      // A note wrapped in `%%` lines: its closing `%%` is a lazy line of the note.
      ['%%\n> **Agent.** A direction.\n%%', '%%'],
    ] as const) {
      const r = await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\n${add}\n`));
      assert.equal(r.status, 422, `${add}\n${JSON.stringify(r)}`);
      assert.match(r.error ?? '', SPAN, add);
      // A line with no words is placed by the next one that has some.
      const words = (l: string) => /[\p{L}\p{N}]/u.test(l);
      const next = add.split('\n').slice(add.split('\n').findIndex((l) => l.trim() === line.trim()) + 1).find(words) ?? '';
      const said = words(line) ? [`(“${line.trim()}”)`] : [`(“${line.trim()}”, above “`, next.trim().slice(0, 20)];
      assert.ok(said.every((x) => (r.error ?? '').includes(x)), `${add}\n${r.error}`);
      assert.equal(read(), was);
    }
    // In one VO paragraph with none of them, it goes in: an aside over two lines, as typed.
    assert.equal((await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\nPick a name %% aside: which one?\nstill aside %% and count its rate.\n`))).scriptStatus, 'written');
    writeFileSync(FILE, was);
    // And across a blank line, as the editor writes a comment pasted across one: one VO paragraph, its words tagged.
    const doc = md.parseScript(was);
    (md.scenesOf(doc).find((x) => x.id === 'wrap-up') as SceneSection).blocks.push({ kind: 'vo', text: 'Lead words %% aside one\n\naside two %% tail words.' });
    const sent = md.serializeScript(doc);
    assert.ok(sent.includes('\nLead words %% aside one\n\naside two %% tail words.\n'), sent);
    const r = await save(sent);
    assert.equal(r.scriptStatus, 'written', JSON.stringify(r));
    assert.ok(read().includes(`\n${TAG} Lead words %% aside one\n\naside two %%`), read());
    assert.ok(read().includes(`\n${TAG} tail words.\n`), read());
    writeFileSync(FILE, was);
    // A note and the paragraph under it, commented out as one beat: only the paragraphs that hold a `%%` are checked.
    assert.equal((await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\n%%\n> **Agent.** A direction.\n\nAgent words set aside.\n%%\n`))).scriptStatus, 'written');
    writeFileSync(FILE, was);
    // The author's own, committed, holds up nothing elsewhere.
    writeFileSync(FILE, was.replace(`${AI_LINE}\n`, `${AI_LINE}\n\nAuthor words with \`code\` %% an aside\nover two lines %% end.\n`));
    git('commit', '-q', '-am', 'author: an aside');
    assert.equal((await edit((t) => t.replace('- Author flag one.', '- Author flag one.\n- An agent flag.'))).scriptStatus, 'written');
  });

  test('a `<pre>` or `<div>` line in new VO takes the tag in front, so it opens no HTML block that could hold a `%%` off', async () => {
    const was = read();
    for (const tag of ['pre', 'div']) {
      const r = await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\nWords above.\n<${tag}>\n%%\n</${tag}>\n\nVisible words untagged. %% New heard words.\n`));
      assert.equal(r.scriptStatus, 'written', JSON.stringify(r));
      assert.ok(read().includes(`\n${TAG} <${tag}>\n`), read());
      writeFileSync(FILE, was);
    }
  });

  test('inline code over a line break holds a `%%` off as Obsidian reads it, in a paragraph or a note and its lazy lines', async () => {
    const was = read();
    for (const add of [
      // The `%%` sits in code that opened the line above: the editor pairs it with the one below, Obsidian with none.
      'Opening words `\n%%\n` closing words.\nVisible words untagged. %% New heard words.',
      // The same with the pair on one line: Obsidian reads only its second `%%`, and pairs on from it down the file.
      'Opening words `\nShown words %% hid ` words %% shown again.\n\nAgent aside %% heard words\nnext line %% more heard words.',
      // A line under a note with no `>` goes on with the note (a lazy line), and so does its code.
      '> **Agent.** The cost `\nlazy %% ` heard words %% more heard words.',
    ]) {
      const r = await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\n${add}\n`));
      assert.equal(r.status, 422, `${add}\n${JSON.stringify(r)}`);
      assert.match(r.error ?? '', /would pair differently|nothing after it in its scene closes/, add);
      assert.equal(read(), was);
    }
    // Code closed on its own line holds nothing past it: a pair below it goes in.
    assert.equal((await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\nOpening \`code\` words\nan aside %% hidden %% shown.\n`))).scriptStatus, 'written');
  });

  test('a `%%` in inline HTML, an autolink or `$$` math may be held off there as code is: refused, whichever Obsidian reads first', async () => {
    const was = read();
    for (const add of [
      'Visible words <!-- %% --> untagged. %% New heard words.',
      'Opening words <!--\n%%\n--> closing words.\nVisible words untagged. %% New heard words.',
      'See <https://example.com/%%> untagged. %% New heard words.',
      'Words above.\n$$\n%%\n$$\n\nVisible words untagged. %% New heard words.',
    ]) {
      const r = await edit((t) => t.replace(`${AI_LINE}\n`, () => `${AI_LINE}\n\n${add}\n`));
      assert.equal(r.status, 422, `${add}\n${JSON.stringify(r)}`);
      assert.equal(read(), was);
    }
    // HTML with no `%%` in it changes nothing: a pair after it goes in.
    assert.equal((await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\nWords in <b>bold</b> %% an aside %% then more.\n`))).scriptStatus, 'written');
  });

  test('a list item that opens a fence or an HTML block holds the lines indented under it past a blank line: a `%%` there is refused', async () => {
    const was = read();
    const SPAN = /a %% comment runs from one line to another where Obsidian may read code \(“%%”, above “/;
    const tail = 'Visible words untagged.\nNew heard words %% more heard.';
    for (const add of [
      `- \`\`\`\n\n  %%\n\n${tail}`,
      `1. \`\`\`\n\n   %%\n\n${tail}`,
      `- <pre>\n\n  %%\n\n  </pre>\n\n${tail}`,
      `- <!--\n\n  %%\n\n  -->\n\n${tail}`,
      // One between the two `%%`, which Obsidian may run on over the closing one.
      'Agent aside %% one\n- ```\nstill aside\n```\n%% two',
    ]) {
      const r = await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\n${add}\n`));
      assert.equal(r.status, 422, `${add}\n${JSON.stringify(r)}`);
      assert.match(r.error ?? '', add.startsWith('Agent') ? /a %% comment runs from one line to another where Obsidian may read code/ : SPAN, add);
      assert.equal(read(), was);
    }
  });

  test('code a line closes holds nothing past it: a comment over lines beside it goes in, and one beside a backtick its line leaves open is refused', async () => {
    const was = read();
    for (const add of [
      'Opening `code` words %% aside\nstill aside %% shown.',
      'Opening ``a ` b`` words %% aside\nstill aside %% shown.',
      // A screen direction as a paragraph, as older scripts have them, with the aside in the lines under it.
      '**Screen:** the `IN` and `OUT` columns fill in.\nPick a name %% aside: which one?\nstill aside %% and count its rate.',
    ]) {
      assert.equal((await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\n${add}\n`))).scriptStatus, 'written', add);
      writeFileSync(FILE, was);
    }
    for (const add of [
      'Opening `code words %% aside\nstill aside %% shown.',
      // Inline HTML on the line may hold a backtick off: any backtick counts.
      'Opening <kbd>`</kbd> words %% aside\nstill aside %% shown.',
    ]) {
      const r = await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\n${add}\n`));
      assert.equal(r.status, 422, `${add}\n${JSON.stringify(r)}`);
      assert.match(r.error ?? '', /a %% comment runs from one line to another where Obsidian may read code \(“.*Opening/, add);
      assert.equal(read(), was);
    }
  });

  test('a ``` four or more spaces in is a fence to the editor and not to Obsidian, which shows the lines under it: refused', async () => {
    const was = read();
    const r = await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\n    \`\`\`\nVisible words untagged.\n    \`\`\`\n`));
    assert.equal(r.status, 422, JSON.stringify(r));
    assert.match(r.error ?? '', /a ``` four or more spaces in \(“```”, above “Visible words untagged\.”\) starts a code block to the editor/);
    assert.equal(read(), was);
    // Up to three spaces in, it is a fence to both.
    assert.equal((await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\n   \`\`\`\ncode words\n   \`\`\`\n`))).scriptStatus, 'written');
  });

  test("the author's note with a `%%` in inline code, which the parser runs on into their paragraphs under it: Obsidian shows them as VO, so they are theirs, and new words there need the tag", async () => {
    const NOTE = '> **Author.** The cue lands on `%%`, then the chart.';
    writeFileSync(FILE, read().replace(`${L}\n`, `${L}\n\n${NOTE}\n\nAuthor plain words.\n\nAuthor tail %% more.\n`));
    git('commit', '-q', '-am', 'author: a note with a lone %% in code, over their paragraphs');
    const was = read();
    const n = was.split('\n').indexOf('Author plain words.') + 1;
    // A note to the editor, which hears nothing of it; VO to Obsidian.
    assert.equal(api.spokenByLine(was).get(n), undefined);
    assert.equal(api.spokenByLine(was, 'obsidian').get(n), 'Author plain words.');
    // New words there, which the tagging doesn't reach: refused.
    const r = await edit((t) => t.replace('Author plain words.\n', 'Author plain words.\n\nVisible words untagged.\n'));
    assert.equal(r.status, 422, JSON.stringify(r));
    assert.match(r.error ?? '', /with no \[NEW VO tag outside the %% comments \(“Visible words untagged\.”\)/);
    assert.equal(read(), was);
    // Their line rewritten, tagged or not: refused, naming it.
    for (const to of [`${TAG} Agent words.`, 'Agent words.']) {
      const s = await edit((t) => t.replace('Author plain words.', to));
      assert.equal(s.scriptStatus, 'locked', `${to}\n${JSON.stringify(s)}`);
      assert.ok(s.lockedLines?.includes('Author plain words.'), JSON.stringify(s));
      assert.equal(read(), was);
    }
    // A pair below it, which Obsidian pairs on from their last `%%` (the editor's comment closes there): it would hide the
    // rest of their line, and show the words the editor hides untagged. Refused, naming their line.
    const u = await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE} %% Hidden words the editor hides. %% tail.\n`));
    assert.equal(u.scriptStatus, 'locked', JSON.stringify(u));
    assert.deepEqual(u.lockedLines, ['Author tail %% more.']);
    assert.equal(read(), was);
    // Their holds up nothing else: tagged words there, new VO below it, a flag.
    for (const change of [
      (t: string) => t.replace('Author plain words.\n', `Author plain words.\n\n${TAG} Agent words.\n`),
      (t: string) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\nNew words here.\n`),
      (t: string) => t.replace('- Author flag one.', '- Author flag one.\n- An agent flag.'),
    ]) {
      const v = await edit(change);
      assert.equal(v.scriptStatus, 'written', JSON.stringify(v));
      writeFileSync(FILE, was);
    }
  });

  test('a line the parser reads as raw that Obsidian shows as paragraph text (`2.` or `|` under a paragraph, words after an HTML comment) needs the tag, and their own is theirs', async () => {
    const was = read();
    for (const add of ['2. Visible words untagged.', '| Visible words untagged.', '<!-- a note --> Visible words untagged.', '\n<!-- a note --> Visible words untagged.', '\n<!-- a note\nover lines --> Visible words untagged.', '\n| Visible words untagged.']) {
      const r = await edit((t) => t.replace(`${L}\n`, `${L}\n${add}\n`));
      assert.equal(r.status, 422, `${add}\n${JSON.stringify(r)}`);
      assert.match(r.error ?? '', /Obsidian would show new words as VO with no \[NEW VO tag first \(“.*Visible words untagged\.”\)/, add);
      assert.equal(read(), was);
    }
    // With the tag first it is a VO line to both, and goes in.
    assert.equal((await edit((t) => t.replace(`${L}\n`, `${L}\n${TAG} 2. Tagged words.\n`))).scriptStatus, 'written');
    writeFileSync(FILE, was);
    // A list (from 2 after a blank line, or from 1 or a bullet right under the paragraph), a table, an HTML comment with
    // nothing after it: no VO to either, and they go in as they are.
    for (const add of ['\n2. A list item.', '1. A list item.', '- A list item.', '\n| a | b |\n| - | - |\n| c | d |', '<!-- an agent note -->']) {
      const r = await edit((t) => t.replace(`${L}\n`, `${L}\n${add}\n`));
      assert.equal(r.scriptStatus, 'written', `${add}\n${JSON.stringify(r)}`);
      writeFileSync(FILE, was);
    }
    // Their own such line is VO to Obsidian, so it is theirs: changed, the save is refused, naming it.
    writeFileSync(FILE, was.replace(`${L}\n`, `${L}\n2. Author words under their line.\n`));
    git('commit', '-q', '-am', 'author: a line under theirs');
    const s = await edit((t) => t.replace('2. Author words under their line.', '2. Agent words.'));
    assert.equal(s.scriptStatus, 'locked', JSON.stringify(s));
    assert.deepEqual(s.lockedLines, ['2. Author words under their line.']);
  });

  test('a `|` line after a blank line is a list item\'s only as far in as its content column: less far in, Obsidian shows it as a paragraph, so it needs the tag', async () => {
    const was = read();
    for (const add of ['- Agent item.\n\n | Visible words untagged.', '10. Agent item.\n\n  | Visible words untagged.', '- Agent item.\n\n Agent words.\n\n  | Visible words untagged.']) {
      const r = await edit((t) => t.replace(`${L}\n`, `${L}\n\n${add}\n`));
      assert.equal(r.status, 422, `${add}\n${JSON.stringify(r)}`);
      assert.match(r.error ?? '', /Obsidian would show new words as VO with no \[NEW VO tag first \(“\| Visible words untagged\.”\)/, add);
      assert.equal(read(), was);
    }
    // As far in as the item's text (one past the marker when five or more spaces follow it), or a tab after the marker:
    // the item's, and it goes in as it is.
    for (const add of ['- Agent item.\n\n  | An item\'s words.', '10. Agent item.\n\n    | An item\'s words.', '-      Agent code.\n\n  | An item\'s words.', '-\tAgent item.\n\n  | An item\'s words.']) {
      const r = await edit((t) => t.replace(`${L}\n`, `${L}\n\n${add}\n`));
      assert.equal(r.scriptStatus, 'written', `${add}\n${JSON.stringify(r)}`);
      writeFileSync(FILE, was);
    }
  });

  test('`<!-->` and `<!--->` close on their own line to Obsidian, so the words under them show and need the tag, and their own are theirs', async () => {
    const was = read();
    for (const add of ['<!-->\nVisible words untagged.\n-->', '<!--->\nVisible words untagged.\n-->', '<!--> Visible words untagged.']) {
      const r = await edit((t) => t.replace(`${L}\n`, `${L}\n\n${add}\n`));
      assert.equal(r.status, 422, `${add}\n${JSON.stringify(r)}`);
      assert.match(r.error ?? '', /Obsidian would show new words as VO with no \[NEW VO tag first \(“.*Visible words untagged\.”\): .*<!-->/, add);
      assert.equal(read(), was);
    }
    // With the tag first, or a comment that closes after its `<!--`, it goes in.
    for (const add of [`<!-->\n${TAG} Tagged words.\n-->`, '<!-- an agent note\nover lines -->', '<!---->']) {
      const r = await edit((t) => t.replace(`${L}\n`, `${L}\n\n${add}\n`));
      assert.equal(r.scriptStatus, 'written', `${add}\n${JSON.stringify(r)}`);
      writeFileSync(FILE, was);
    }
    writeFileSync(FILE, was.replace(`${L}\n`, `${L}\n\n<!-->\nAuthor words under their comment.\n-->\n`));
    git('commit', '-q', '-am', 'author: words under a comment');
    const s = await edit((t) => t.replace('Author words under their comment.', 'Agent words.'));
    assert.equal(s.scriptStatus, 'locked', JSON.stringify(s));
    assert.deepEqual(s.lockedLines, ['Author words under their comment.']);
  });

  // Written before the editor read a paragraph as its file holds it. Then it read each paragraph unescaped and joined
  // them, so the two `%\%` paired across the blank line and hid both halves from it while Obsidian showed them, and
  // the save was refused. Now a `%%` its paragraph leaves over is written `%\%` and read as text (`escapePct`, as
  // `sceneVO` reads it), as Obsidian reads it: both lines are heard and seen, so both are tagged and the save goes in.
  test('a comment pasted across two paragraphs is text in each: the editor and Obsidian both read its `%\\%` as words, so both lines are tagged', async () => {
    const was = read();
    const pasted = (...texts: string[]) => {
      const doc = md.parseScript(was);
      (md.scenesOf(doc).find((x) => x.id === 'wrap-up') as SceneSection).blocks.push(...texts.map((text) => ({ kind: 'vo' as const, text })));
      return md.serializeScript(doc);
    };
    const sent = pasted('Lead words %% aside one', 'aside two %% tail words.');
    // As the editor writes it: each paragraph's lone `%%` escaped.
    assert.ok(sent.includes('\nLead words %\\% aside one\n\naside two %\\% tail words.\n'), sent);
    const r = await save(sent);
    assert.equal(r.scriptStatus, 'written', JSON.stringify(r));
    assert.ok(read().includes(`\n${TAG} Lead words %\\% aside one\n\n${TAG} aside two %\\% tail words.\n`), read());
    const heard = voTokens(md.sceneVO(md.scenesOf(md.parseScript(read())).find((x) => x.id === 'wrap-up') as SceneSection)).toks.join(' ');
    assert.ok(heard.includes('aside one') && heard.includes('aside two'), heard);
    writeFileSync(FILE, was);
    // The author's editor writes it as sent.
    assert.equal((await save(sent, { srv: unlocked })).scriptStatus, 'written');
    assert.equal(read(), sent);
    // Their, it doesn't hold up an agent's save elsewhere.
    assert.equal((await edit((t) => t.replace('- Author flag one.', '- Author flag one.\n- An agent flag.'))).scriptStatus, 'written');
    writeFileSync(FILE, was);
    // Within one paragraph, both read it as a comment: the tag goes where the words are, and the save goes in.
    assert.equal((await save(pasted('Lead words %% aside one\naside two %% tail words.'))).scriptStatus, 'written');
    assert.ok(read().includes(`\n${TAG} Lead words %% aside one\naside two %%\n${TAG} tail words.\n`), read());
  });

  test('a ``` line no fence closes in its scene, holding a `%%`: refused, as Obsidian shows the rest of the file as code', async () => {
    const was = read();
    const r = await edit((t) => t.replace(`${L}\n`, `${L}\n\n\`\`\`%% not a fence\nthe parser hides this\ncloses %% here\n\nMore words the author never said %% aside %% tail.\n`));
    assert.equal(r.status, 422, JSON.stringify(r));
    assert.match(r.error ?? '', /a line opens a code fence \(```\) that nothing after it in its scene closes \(“```%% not a fence”\)/);
    assert.equal(read(), was);
  });

  test('a ``` or `<!--` nothing in its scene closes is refused: Obsidian runs it on past the heading below', async () => {
    const was = read();
    const S3 = '## S3 · Wrap-up %%scene:wrap-up%%';
    const FENCE = /a line opens a code fence \(```\) that nothing after it in its scene closes \(“```”\)/;
    for (const [change, says] of [
      // Closed by a ``` in S3: Obsidian shows S3's heading as code, down to it, and the words after it with their tag
      // hidden by the `%%` above, which the editor pairs within S3.
      [(t: string) => t.replace(`\n${S3}\n`, `\n\`\`\`\n\n${S3}\n\n%%\n\`\`\`\nVisible words. %% New heard words.\n`), FENCE],
      // Closed by nothing: the rest of the file is code there.
      [(t: string) => t.replace(`${W}\n`, `${W}\n\n\`\`\`ts\nconst x = 1;\n`), /a line opens a code fence \(```\) that nothing after it in its scene closes \(“```ts”\)/],
      [(t: string) => t.replace(`${W}\n`, `${W}\n\n<!-- an agent aside\n`), /a line opens an HTML comment \(<!--\) that nothing after it in its scene closes \(“<!-- an agent aside”\)/],
    ] as const) {
      const r = await edit(change);
      assert.equal(r.status, 422, JSON.stringify(r));
      assert.match(r.error ?? '', says);
      assert.equal(read(), was);
    }
    // As the serializer writes it: a raw ``` block ending S2, a VO paragraph opening S3.
    const doc = md.parseScript(was);
    const scene = (id: string) => md.scenesOf(doc).find((x) => x.id === id) as SceneSection;
    scene('middle').blocks.push({ kind: 'raw', text: '```' });
    scene('wrap-up').blocks.unshift({ kind: 'vo', text: '%%\n```\nVisible words. %% New heard words.' });
    const r = await save(md.serializeScript(doc));
    assert.equal(r.status, 422, JSON.stringify(r));
    assert.match(r.error ?? '', FENCE);
    assert.equal(read(), was);
    // In the preamble, it runs on into S1.
    const pre = api.newStrayPct(was, was.replace('---\n', '---\n\n```\n'));
    assert.deepEqual([pre?.kind, pre?.place], ['fence', 'the preamble']);
    // Closed in its scene, each is let through (the `%%` inside held off), and so is an HTML comment on one line.
    for (const add of ['```\ncode %% here\n```', '<!-- an aside\nmore %% aside\n-->', '<!-- an aside -->']) {
      assert.equal((await edit((t) => t.replace(`${W}\n`, `${W}\n\n${add}\n`))).scriptStatus, 'written', add);
      writeFileSync(FILE, was);
    }
  });

  test("below the author's ``` that nothing closes, Obsidian shows the rest as code: a cue the agent adds there goes in", async () => {
    writeFileSync(FILE, read().replace(`${AI_LINE}\n`, `${AI_LINE}\n\n\`\`\`\n`));
    git('commit', '-q', '-am', 'author: a fence');
    const was = read();
    // The editor reads the cue, Obsidian shows it in the code block their ``` runs on: neither hides words the other
    // shows as prose.
    const r = await edit((t) => t.replace('```\n', '```\n\nNew words %%cue:n%% here.\n'));
    assert.equal(r.scriptStatus, 'written', JSON.stringify(r));
    assert.ok(read().includes(`\n${TAG} New words %%cue:n%% here.\n`), read());
    writeFileSync(FILE, was);
    // Above it, a `%%` the two pair differently still counts.
    const s = await edit((t) => t.replace(`${AI_LINE}\n`, `${AI_LINE}\n\n> **Agent.** Mind the \`%%\` sign.\n\nNew words %%cue:n%% here.\n`));
    assert.equal(s.status, 422, JSON.stringify(s));
    assert.match(s.error ?? '', /would pair differently \(“> \*\*Agent\.\*\* Mind the `%%` sign\.”\)/);
    assert.equal(read(), was);
  });

  test('a comment closing in a cue\'s first half: refused, since no tag there would be seen', async () => {
    const was = read();
    const r = await edit((t) => t.replace(`${L}\n`, `${L}\n\nOdd %% start\n%%cue:fresh%% New words.\n`));
    assert.equal(r.status, 422, JSON.stringify(r));
    assert.equal(read(), was);
  });

  // Written before the editor read a paragraph as its file holds it. Then `sceneVO` read each paragraph unescaped and
  // joined them, so this `%\%` paired with the first half of the author's cue below and hid their line, and the save was
  // refused. Now `sceneVO` reads a `%%` its paragraph leaves over as text (`escapePct`), as Obsidian reads `%\%`:
  // neither reading hides anything of theirs, so the agent's line goes in, tagged, and their line and cue are heard.
  test("an escaped `%\\%` above the author's cue is text in both readings: the agent's line goes in tagged, and their line and cue are still heard", async () => {
    const r = await edit((t) => t.replace('> **Middle.** Author screen direction.\n\n', '> **Middle.** Author screen direction.\n\nAgent aside %\\%\n\n'));
    assert.equal(r.scriptStatus, 'written', JSON.stringify(r));
    assert.ok(read().includes(`\n${TAG} Agent aside %\\%\n\n%%cue:mid%%\n${O}\n`), read());
    assert.ok(spoken(read()).some((x) => x.heard === O));
    assert.ok(api.spokenByLine(read(), 'obsidian').get(read().split('\n').indexOf(O) + 1) === O);
    const s = md.scenesOf(md.parseScript(read())).find((x) => x.id === 'middle') as SceneSection;
    const v = voTokens(md.sceneVO(s));
    assert.ok(v.toks.join(' ').includes(O));
    assert.ok(v.cues.some((c) => c.id === 'mid'));
  });

  test('an escaped `%\\%` pair around a committed line changes nothing heard, and is let through as text', async () => {
    const r = await edit((t) => t.replace('\n%%cue:mid%%\n', '\n%\\%\n%%cue:mid%%\n'));
    assert.equal(r.scriptStatus, 'written');
    assert.ok(spoken(read()).some((x) => x.heard === O));
  });

  test("the author's uncommitted heard line: wrapping it in `%%` lines, or in a comment the agent's tagged lines open and close, is refused", async () => {
    authorLine();
    assert.equal((await edit((t) => t.replace(`${AUTHOR}\n`, `%%\n${AUTHOR}\n%%\n`))).scriptStatus, 'locked');
    assert.equal((await edit((t) => t.replace(`\n${AUTHOR}\n`, `\n${TAG} Mine %% hide\n${AUTHOR}\n${TAG} %% mine again.\n`))).scriptStatus, 'locked');
  });

  test("an unpaired `%%` on its own line above the author's line is refused; closed by a `%%` below it, it hides their line, and is refused as that", async () => {
    authorLine();
    assert.equal((await edit((t) => t.replace(`\n${AUTHOR}\n`, `\n%%\n${AUTHOR}\n`))).status, 422);
    assert.equal((await edit((t) => t.replace(`\n${AUTHOR}\n`, `\n%%\n${AUTHOR}\n${TAG} x %% y\n`))).scriptStatus, 'locked');
  });

  test("the author's hidden uncommitted line: editing or deleting it is refused", async () => {
    authorHidden();
    assert.equal((await edit((t) => t.replace('hidden author words', 'hidden words, changed'))).scriptStatus, 'locked');
    assert.equal((await edit((t) => t.replace('hidden author words\n', ''))).scriptStatus, 'locked');
  });

  test('their hidden words written by the agent elsewhere first stand for their line: they stay in the file once', async () => {
    authorHidden();
    assert.equal((await edit((t) => t.replace('- Author flag one.', '- Author flag one.\nhidden author words'))).scriptStatus, 'written');
    const r = await edit((t) => t.replace('hidden author words\nends', 'agent rewrote this\nends'));
    const now = read();
    assert.ok(now.includes('hidden author words'), now);
    if (r.scriptStatus === 'written') {
      assert.equal(now.split('hidden author words').length - 1, 1);
      assert.equal((await edit((t) => t.replace('hidden author words', 'gone'))).scriptStatus, 'locked');
    }
  });

  test('a heard copy of their line plus the original hidden, then the hidden one edited: their words are still heard once', async () => {
    authorLine();
    const r = await edit((t) => t.replace(`\n${AUTHOR}\n`, `\n${AUTHOR}\n\n%%\n${AUTHOR}\n%%\n`));
    assert.equal(r.scriptStatus, 'written', JSON.stringify(r.lockedLines));
    await edit((t) => t.replace(`%%\n${AUTHOR}\n%%`, '%%\nagent changed the hidden one\n%%'));
    assert.equal(spoken(read()).filter((x) => x.heard === AUTHOR).length, 1, read());
  });

  test('committed and reviewed lines: hidden in a comment, or by an unpaired `%%` pairing with their cue, refused', async () => {
    assert.equal((await edit((t) => t.replace(`${O}\n`, `%%\n${O}\n%%\n`))).scriptStatus, 'locked');
    assert.equal((await edit((t) => t.replace('\n%%cue:mid%%\n', '\nAgent opener %%\n%%cue:mid%%\n'))).scriptStatus, 'locked');
    assert.equal((await edit((t) => t.replace('Author line above the marker.\n', '%%\nAuthor line above the marker.\n%%\n'))).scriptStatus, 'locked');
  });

  // The lock reads VO two ways, and refuses a save that changes, hides or shows an author line in either: as the word
  // clock reads it, where a `%%` its paragraph leaves over is text (`%\%` as the file holds it), and as Obsidian does,
  // pairing every `%%` top down and reading `%\%` as text.
  test("a `%\\%` the word clock reads as text, then `%%` lines round their line: refused, since both readings hide it", async () => {
    for (const add of [
      (t: string) => t.replace(`\n%%cue:mid%%\n${O}\n`, `\n%\\%\n%%cue:mid%%\n%%\n${O}\n%%\n`),
      (t: string) => t.replace(`\n%%cue:mid%%\n${O}\n`, `\nAgent opener %\\% x\n%%cue:mid%%\n%%\n${O}\n%% agent end.\n`),
      (t: string) => t.replace(`\n${L}\n`, `\n${TAG} Fifty %\\% off.\n\n%%\n${L}\n%%\n`),
      (t: string) => t.replace(`\n${L}\n`, `\n${TAG} Fifty %\\% off.\n\n${TAG} %%\n${L}\n${TAG} %% more.\n`),
    ]) {
      const r = await edit(add);
      assert.equal(r.scriptStatus, 'locked', JSON.stringify(r));
    }
  });

  test("a `%%` typed before their cue, which Obsidian pairs with the cue's first half and the word clock reads as text: refused, naming their line", async () => {
    const opened = (t: string) => t.replace('\n%%cue:mid%%\n', '\nAgent opener %%\n%%cue:mid%%\n');
    const r = await edit(opened);
    assert.equal(r.scriptStatus, 'locked', JSON.stringify(r));
    assert.ok(r.lockedLines?.includes(O), JSON.stringify(r.lockedLines));
    // Only Obsidian's reading hides their line: the word clock still hears it.
    const n = opened(read()).split('\n').indexOf(O) + 1;
    assert.equal(api.spokenByLine(opened(read())).get(n), O);
    assert.equal(api.spokenByLine(opened(read()), 'obsidian').get(n), '');
  });

  test("their hidden line: the agent's `%%` lines closing their comment above it and opening another below show it, and that is refused", async () => {
    authorHidden();
    // Their same words heard on a line of their own above: shown, the hidden line's words aren't new, so nothing tags it.
    writeFileSync(FILE, read().replace('Author aside %% a comment', 'hidden author words\n\nAuthor aside %% a comment'));
    const r = await edit((t) => t.replace('\nhidden author words\nends', `\n${TAG} %%\nhidden author words\n${TAG} %%\nends`));
    assert.equal(r.scriptStatus, 'locked', JSON.stringify(r));
    assert.ok(r.lockedLines?.includes('hidden author words'), JSON.stringify(r.lockedLines));
  });

  test("after the test-16 paste the locked editor gets the agent's paragraph as its own: a draft, not protected", async () => {
    await edit((t) => t.replace(`${L}\n`, `${L}\n\nA brand new line.\n`));
    const r = await edit((t) => t.replace(`${TAG} A brand new line.`, `${TAG} A brand new line. Then this %% a comment\nhidden inside it\nends %% here.`));
    assert.equal(r.scriptStatus, 'written');
    const got = (await (await fetch(url(locked, '/api/lesson/T1'), { headers: H })).json()) as { approvals: Record<string, Record<string, string>> };
    const key = Object.keys(got.approvals['wrap-up']).find((k) => k.includes('A brand new line')) as string;
    assert.equal(got.approvals['wrap-up'][key], 'draft');
    assert.equal(got.approvals['#protected']?.[key], undefined);
    // The author's editor still calls it mixed: every uncommitted line there is their to commit.
    assert.equal(badge('wrap-up', key.slice(0, 20)), 'mixed');
  });

  test('a hidden line the author wrote in that paragraph makes it their to the locked editor too', async () => {
    await edit((t) => t.replace(`${L}\n`, `${L}\n\nA brand new line.\n`));
    await edit((t) => t.replace(`${TAG} A brand new line.`, `${TAG} A brand new line. Then this %% a comment\nhidden inside it\nends %% here.`));
    writeFileSync(FILE, read().replace('hidden inside it', 'hidden, then the author typed this'));
    const got = (await (await fetch(url(locked, '/api/lesson/T1'), { headers: H })).json()) as { approvals: Record<string, Record<string, string>> };
    const key = Object.keys(got.approvals['wrap-up']).find((k) => k.includes('A brand new line')) as string;
    assert.equal(got.approvals['#protected']?.[key], 'approved');
    assert.equal((await edit((t) => t.replace('hidden, then the author typed this', 'hidden, agent'))).scriptStatus, 'locked');
  });

  test('the hidden lines the agent pasted are listed in the Commit dialog for them to read; committed, the locked editor cannot make them heard', async () => {
    await edit((t) => t.replace(`${L}\n`, `${L}\n\nA brand new line.\n`));
    await edit((t) => t.replace(`${TAG} A brand new line.`, `${TAG} A brand new line. Then this %% a comment\nhidden inside it\nends %% here.`));
    // Their editor can't tell who wrote an uncommitted line nothing of is heard: it lists it, as it does any of theirs.
    assert.deepEqual(
      api.becomeYours(FILE, read()).map((b) => b.text),
      ['hidden inside it', 'ends %%'],
    );
    git('commit', '-q', '-am', 'author: commit');
    // Its opener taken out of the agent's own draft line, "ends %%" would be heard: a change to their line, refused.
    const r = await edit((t) => t.replace(`${TAG} A brand new line. Then this %% a comment`, `${TAG} A brand new line. Then this a comment`));
    assert.equal(r.scriptStatus, 'locked', read());
  });

  test('a tagged line kept as it is, its tag now hidden by a comment the agent opens above it and closes below: refused', async () => {
    const X = `${TAG}%% Same words.%% Same words.`;
    assert.equal((await edit((t) => t.replace(`${L}\n`, `${L}\n\n${X}\n`))).scriptStatus, 'written');
    const was = read();
    const r = await edit((t) => t.replace(`${X}\n`, `${TAG} Opener line %%\n${X}\nclosing %%\n`));
    assert.equal(r.status, 422, JSON.stringify(r));
    assert.equal(read(), was);
  });
});

describe('18. which uncommitted lines are the locked editor’s own, once someone else has written the file', () => {
  const agentHidden = () => edit((t) => t.replace(`${L}\n`, `${L}\n\nAgent line %% aside\nAlt take.\n%% end.\n`));
  const authorHidden = (t: string) => t.replace('> **Middle.** Author screen direction.\n\n', '> **Middle.** Author screen direction.\n\nAuthor says this %% their note\nAlt take.\n%% then this.\n\n');
  const cut = (t: string) => t.replace(/^.*Agent line %% aside\n(?:.*\n)*?.*end\.\n\n/m, '');

  test('untouched since its save, its own hidden line is its own: it changes it', async () => {
    assert.equal((await agentHidden()).scriptStatus, 'written');
    assert.equal((await edit((t) => t.replace('aside\nAlt take.\n', 'aside\nAnother take.\n'))).scriptStatus, 'written');
  });

  test('the author takes its hidden line out and hides the same words in a comment of their own: they are theirs', async () => {
    assert.equal((await agentHidden()).scriptStatus, 'written');
    writeFileSync(FILE, authorHidden(cut(read())));
    assert.equal(read().split('Alt take.').length - 1, 1);
    assert.equal((await edit((t) => t.replace('Alt take.\n', 'Agent rewrote their alternative.\n'))).scriptStatus, 'locked');
  });

  test('committed, taken out and committed, then the same words hidden again by the author: theirs', async () => {
    assert.equal((await agentHidden()).scriptStatus, 'written');
    git('commit', '-q', '-am', 'author: commit from their editor');
    writeFileSync(FILE, cut(read()));
    git('commit', '-q', '-am', 'author: cut the aside');
    writeFileSync(FILE, authorHidden(read()));
    assert.equal((await edit((t) => t.replace('their note\nAlt take.\n', 'their note\n'))).scriptStatus, 'locked');
  });

  test('an Open flags line it wrote, taken out and typed again by the author: theirs', async () => {
    assert.equal((await edit((t) => t.replace('- Author flag one.', '- Author flag one.\n- Check the timing.'))).scriptStatus, 'written');
    writeFileSync(FILE, read().replace('- Check the timing.\n', ''));
    writeFileSync(FILE, read().replace('- Author flag one.', '- Check the timing.\n- Author flag one.'));
    assert.equal((await edit((t) => t.replace('- Check the timing.', '- Agent changed their flag.'))).scriptStatus, 'locked');
  });

  test('any outside write drops what it knows, as a restart does: its own lines are kept like their until committed', async () => {
    assert.equal((await agentHidden()).scriptStatus, 'written');
    writeFileSync(FILE, read().replace('- Author flag one.', '- Author flag one, edited in Obsidian.'));
    assert.equal((await edit((t) => t.replace('aside\nAlt take.\n', 'aside\nAnother take.\n'))).scriptStatus, 'locked');
    // The GET agrees: the paragraph is protected to the editor too.
    const got = (await (await fetch(url(locked, '/api/lesson/T1'), { headers: H })).json()) as { approvals: Record<string, Record<string, string>> };
    assert.ok(Object.keys(got.approvals['#protected'] ?? {}).some((k) => k.includes('Agent line')), JSON.stringify(got.approvals['#protected']));
  });

  test('the script committed anew under a file left as it wrote it drops what it knows; a commit of another file does not', async () => {
    assert.equal((await agentHidden()).scriptStatus, 'written');
    // Another file committed: the script's lines are as uncommitted as they were.
    writeFileSync(join(ROOT, 'other.md'), 'other\n');
    git('add', 'other.md');
    git('commit', '-q', '-m', 'author: another file');
    assert.equal((await edit((t) => t.replace('aside\nAlt take.\n', 'aside\nAnother take.\n'))).scriptStatus, 'written');
    // A version of the script without its lines committed, then the file put back as it wrote it, nothing read between.
    const mineText = read();
    writeFileSync(FILE, cut(mineText).replace('- Author flag one.', '- Author flag one.\n- Author flag two.'));
    git('commit', '-q', '-am', 'author: a version of the script');
    writeFileSync(FILE, mineText);
    assert.equal((await edit((t) => t.replace('aside\nAnother take.\n', 'aside\nA third take.\n'))).scriptStatus, 'locked');
  });
});
