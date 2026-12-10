// What the storyboard is made from: the video and its script, found as the editor finds them, in a scratch project
// with its own scripts and sidecar; and each still's words, read as the timing reads them.
// Run: node scripts/test.mjs editor/server/storyboard.test
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { SceneDoc } from '../../src/doc/types';
import { voTokens } from '../../src/doc/vo';
import * as md from '../shared/script-md';
import type { ScriptDoc, SceneSection } from '../shared/script-md';
import { newLesson, readKey, syncLesson } from '../shared/sync';
import type { Beat } from './storyboard';
import { scratchDir } from './test-scratch';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '../..');
const SCRATCH = scratchDir('storyboard');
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

type Loaded = { lesson: { script: string; title: string; order: string[] }; scriptPath: string; warnings: string[] };
let storyboardLesson: (id: string) => Loaded;
let warningsHtml: (warnings: string[]) => string;
let sync: () => void;
let synced = '';
let beatsOf: (sec: SceneSection, scene: SceneDoc, settle: number) => Beat[];
let shown: (s: string) => string;
let madeAt: (d: Date) => string;
let noWords: (beats: Beat[], i?: number) => string;
let captions: (beats: Beat[], fps: number) => string[];
let noteHtml: (note: string) => string;
let STILL_WIDTH: number;
let STILL_COLUMN: number;
let stillHtml: (id: string, jpeg: string, width: number, height: number, caption: string, name: string) => string;
let stillsCss: (width: number) => string;
let stillsJs: string;
let findScripts: (dir?: string) => string[];
/** The flags that run one of the package's scripts as TypeScript (`NODE_TS`). */
let nodeTs: string[] = [];

/** A script's scenes as a sync times them. `tweak` sets what the sync reads (a lead, a cue's offset), then it syncs again, as an edit in the editor does. */
const syncTo = (script: ScriptDoc, tweak?: (scenes: Record<string, SceneDoc>) => void): Record<string, SceneDoc> => {
  const lesson = newLesson({ id: 'X', title: 'x', script: 'x.md' });
  // The pace the frames below were worked out at: 140 words a minute, whatever a new video's is.
  lesson.wpm = 140;
  syncLesson(lesson, script, () => undefined);
  if (tweak) {
    tweak(lesson.scenes);
    syncLesson(lesson, script, () => undefined);
  }
  return lesson.scenes;
};

const write = (rel: string, text: string) => {
  mkdirSync(dirname(join(ROOT, rel)), { recursive: true });
  writeFileSync(join(ROOT, rel), text);
};
const edit = (fn: (t: string) => string) => write(REL, fn(readFileSync(join(ROOT, REL), 'utf8')));
const refusal = (id = 'T1') => {
  try {
    storyboardLesson(id);
  } catch (e) {
    return (e as Error).message;
  }
  assert.fail('not refused');
};

before(async () => {
  mkdirSync(dirname(SIDECAR), { recursive: true });
  // The server takes its project when its paths are first imported: named here, before.
  process.env.VO_STUDIO_PROJECT = ROOT;
  ({ storyboardLesson, warningsHtml, beatsOf, shown, madeAt, noWords, captions, noteHtml, STILL_WIDTH, STILL_COLUMN, stillHtml, stillsCss, stillsJs } = await import('./storyboard'));
  const { loadLesson, sidecarPath } = await import('./lessons');
  const paths = await import('./paths');
  ({ findScripts, NODE_TS: nodeTs } = paths);
  // What `vo-studio sync T1` does.
  sync = () => paths.writeJson(sidecarPath('T1'), loadLesson('T1').lesson);
  write(REL, SCRIPT);
  sync();
  synced = readFileSync(SIDECAR, 'utf8');
});

after(() => SCRATCH.remove());

beforeEach(() => {
  rmSync(SCRIPTS, { recursive: true, force: true });
  write(REL, SCRIPT);
  writeFileSync(SIDECAR, synced);
});

describe('the script, found as the editor finds it', () => {
  test('in step: the script the sidecar names', () => {
    const l = storyboardLesson('T1');
    assert.equal(l.lesson.script, REL);
    assert.deepEqual(l.lesson.order, ['opening', 'ladder']);
  });

  test('moved and renamed outside the editor: found where it is now, with its new title', () => {
    const moved = 'scripts/S1/Drafts/T1 Every Step Counts.md';
    mkdirSync(dirname(join(ROOT, moved)), { recursive: true });
    renameSync(join(ROOT, REL), join(ROOT, moved));
    const l = storyboardLesson('T1');
    assert.equal(l.scriptPath, join(ROOT, moved));
    assert.equal(l.lesson.script, moved);
    assert.equal(l.lesson.title, 'Every Step Counts');
    assert.equal(readFileSync(SIDECAR, 'utf8'), synced, 'the sidecar is not written');
  });

  test('a script named for its title alone: its title is its first heading, as that changes', async () => {
    const { loadLesson, readSidecar, sidecarPath } = await import('./lessons');
    const { writeJson } = await import('./paths');
    const { whyOutOfStep } = await import('./storyboard');
    const body = '\n\n## S1 · Opening %%scene:opening%%\n\nHi there.\n';
    try {
      write('scripts/welcome.md', `# Welcome${body}`);
      writeJson(sidecarPath('welcome'), loadLesson('welcome').lesson);
      write('scripts/welcome.md', `# Welcome to VO Studio${body}`);
      assert.equal(loadLesson('welcome').lesson.title, 'Welcome to VO Studio');
      assert.equal(storyboardLesson('welcome').lesson.title, 'Welcome to VO Studio');
      // What check prints for it: the title, not a layout no render draws.
      assert.deepEqual(whyOutOfStep(readSidecar(sidecarPath('welcome')), loadLesson('welcome').lesson), ['the title is "Welcome to VO Studio" now; the staging has "Welcome"']);
    } finally {
      rmSync(sidecarPath('welcome'), { force: true });
    }
  });

  test('two scripts claim the video: the one the sidecar names, not the one that sorts first', () => {
    write('scripts/S0/T1 Old Draft.md', `${SCRIPT}\n## S3 · Draft only %%scene:draft-only%%\n\nDraft words.\n`);
    assert.equal(storyboardLesson('T1').lesson.script, REL);
  });

  test('no sidecar: says to open it in the editor, or sync it', () => {
    rmSync(SIDECAR);
    assert.equal(refusal(), 'T1 has no staging yet (content/videos/T1.json): open it in the editor once, or run `vo-studio sync T1`.');
  });

  test('no script is that video: says so, and lists the videos there are', () => {
    assert.equal(refusal('NOPE'), 'No video NOPE: no script in scripts has that id. Videos: T1.');
    const r = storyboard('NOPE');
    assert.equal(r.code, 1);
    assert.equal(r.err, 'No video NOPE: no script in scripts has that id. Videos: T1.');
  });
});

describe('a sidecar out of step with the script', () => {
  test('a new scene and a new cue: refused, naming both and the fix, and nothing written', () => {
    edit((t) => t.replace('is about three.', 'is about %%cue:three%%three.').replace('## Open flags', '## S3 · Recap %%scene:recap%%\n\nNow you know.\n\n## Open flags'));
    const why = refusal();
    assert.match(why, /^T1: its staging is out of step with scripts\/S1\/T1 Test Video\.md/);
    assert.match(why, /scene opening: @three in the script, not in its staging/);
    assert.match(why, /scene recap: in the script, not in its staging/);
    assert.match(why, /Run `vo-studio sync T1` or open it in the editor/);
    assert.equal(readFileSync(SIDECAR, 'utf8'), synced);
  });

  test('VO reworded with no new cue: refused, since its cues land elsewhere', () => {
    edit((t) => t.replace('Climb the first, then', 'Climb the first rung up, and then'));
    assert.match(refusal(), /scene ladder: changed in the script since its staging was synced/);
  });

  test('a heading retitled: in step, since no render draws a heading; another change is refused naming only its scene', () => {
    edit((t) => t.replace('## S1 · Opening %%scene:opening%%', '## S1 · Every step counts %%scene:opening%%'));
    assert.ok(storyboardLesson('T1'));
    edit((t) => t.replace('Climb the first, then', 'Climb the first rung up, and then'));
    const why = refusal();
    assert.match(why, /scene ladder: changed in the script since its staging was synced/);
    assert.doesNotMatch(why, /scene opening/);
  });

  test("a scene with a take reworded word for word, its cues on the same words: in step, the take's warning aside", async () => {
    const side = JSON.parse(synced);
    side.scenes.ladder.audio = { src: 'vo/T1/ladder.m4a', duration: 6, take: 't1', read: readKey('Climb the first, then rest on the second.') };
    writeFileSync(SIDECAR, JSON.stringify(side));
    // The take in use is there, or the storyboard refuses it as a render does.
    mkdirSync(join(ROOT, 'public/vo/T1'), { recursive: true });
    writeFileSync(join(ROOT, 'public/vo/T1/ladder.m4a'), '');
    sync();
    edit((t) => t.replace('Climb the first, then', 'Climb the third, then'));
    // The sync says the take is stale and nothing else: the frames are the take's, word for word.
    const l = storyboardLesson('T1') as unknown as { lesson: { scenes: Record<string, SceneDoc> } };
    assert.match(l.lesson.scenes.ladder.timing.problems?.[0] ?? '', /^the script changed since this take was recorded/);
  });

  test('a scene taken out of the script', () => {
    edit((t) => t.replace(/## S2 · Ladder[\s\S]*?(?=## Open flags)/, ''));
    assert.match(refusal(), /scene ladder: in the staging, no longer in the script/);
  });

  test('after `vo-studio sync`, it goes through', () => {
    edit((t) => t.replace('is about three.', 'is about %%cue:three%%three.'));
    refusal();
    sync();
    assert.ok(storyboardLesson('T1'));
  });
});

/** `vo-studio storyboard`, typed in the scratch project. Each run here stops before it bundles anything. */
const storyboard = (...args: string[]) => {
  const env = { ...process.env };
  delete env.VO_STUDIO_PROJECT;
  const r = spawnSync(process.execPath, [join(PKG, 'bin/vo-studio.mjs'), 'storyboard', ...args], { cwd: ROOT, encoding: 'utf8', env });
  return { code: r.status, err: r.stderr.trim() };
};

describe('the command line', () => {
  test("a flag it can't use: one line saying which, and exit 2, before the video is read", () => {
    for (const [args, why] of [
      [['T1', '--width', '0'], /^storyboard: --width is each still's width in pixels, a whole number from 64 to 3840, not "0" \(usage: /],
      [['T1', '--settle', 'abc'], /^storyboard: --settle is how many frames into a scene its opening still is, a whole number of 0 or more, not "abc" \(usage: /],
      [['T1', '--widht', '300'], /^storyboard: unknown flag --widht \(usage: /],
      [['T1', '--constructor', '5'], /^storyboard: unknown flag --constructor \(usage: /],
      [['T1', '--width'], /^storyboard: --width needs a value \(usage: /],
      [['--width=300'], /^storyboard: which video\? \(usage: /],
      [['T1', 'T2'], /^storyboard: one video at a time, not T1, T2 \(usage: /],
    ] as const) {
      const r = storyboard(...args);
      assert.equal(r.code, 2, `${args.join(' ')}: ${r.err}`);
      assert.match(r.err, why);
      assert.equal(r.err.split('\n').length, 1, r.err);
    }
  });

  test('the stills are 960 pixels wide unless --width says otherwise, and the usage line says so', () => {
    assert.equal(STILL_WIDTH, 960);
    assert.match(storyboard('T1', '--width', '0').err, /\(usage: vo-studio storyboard <video> \[--settle 24\] \[--width 960\]\)$/);
  });

  test("the docs give the stills' width as the code has it: on the command's line and in its table of flags", () => {
    const cli = readFileSync(join(PKG, 'docs/cli.md'), 'utf8');
    assert.ok(cli.includes(`vo-studio storyboard <video> [--settle 24] [--width ${STILL_WIDTH}]`));
    const row = cli.split('\n').find((l) => l.startsWith('| `--width n` | Width of each still')) ?? '';
    assert.ok(row.includes(`Default ${STILL_WIDTH}.`), row);
    // A still narrower than its column gets a column its own width; the column is half the default still.
    assert.equal(STILL_COLUMN, STILL_WIDTH / 2);
  });

  test('a sidecar that is not JSON: the file named, and exit 1', () => {
    writeFileSync(SIDECAR, '{ broken');
    const r = storyboard('T1');
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /^content\/videos\/T1\.json: not valid JSON \(/);
  });
});

describe('render errors', () => {
  test('a picture whose file is missing and a library doc that does not exist: refused, naming both, as a render refuses them', () => {
    const side = JSON.parse(synced);
    const at = { x: 960, y: 540, w: 440, h: 614, rotation: 0, scale: 1, opacity: 1 };
    side.scenes.opening.elements = [
      { id: 'c', type: 'image', src: 'images/no-such-picture.png', ...at },
      { id: 'i', type: 'instance', ref: 'ly-no-such-layout', args: {}, ...at },
    ];
    writeFileSync(SIDECAR, JSON.stringify(side, null, 2) + '\n');
    // Both on the first line, which Video mode flashes when the job fails.
    const [first, fix] = refusal().split('\n');
    assert.match(first, /^Not making the storyboard of T1: /);
    assert.match(first, /T1\/opening: image no-such-picture shows public\/images\/no-such-picture\.png, which is missing/);
    assert.match(first, /T1\/opening: i uses library doc "ly-no-such-layout", which doesn't exist/);
    assert.equal(fix, 'Fix them in the editor (`vo-studio check T1` lists them too), then make the storyboard again.');
  });

  test("the render lint's warnings come with the video, for the top of the page and the editor's job", () => {
    assert.deepEqual(storyboardLesson('T1').warnings, []);
    assert.equal(warningsHtml([]), '');
    const side = JSON.parse(synced);
    const at = { x: 960, y: 540, w: 400, h: 80, rotation: 0, scale: 1, opacity: 1 };
    // Left at the scene's last cue, held past its end: cut off at the seam.
    const end = side.scenes.ladder.timing.end - side.scenes.ladder.timing.frames.l2;
    side.scenes.ladder.elements = [{ id: 'gone', type: 'text', text: '<late>', name: '<late>', ...at, exit: { cue: 'l2', preset: 'fade', delay: end } }];
    writeFileSync(SIDECAR, JSON.stringify(side, null, 2) + '\n');
    const { warnings } = storyboardLesson('T1');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /^T1\/ladder: .* is still playing when the scene ends: exit at @l2 by 18 frames$/);
    const html = warningsHtml(warnings);
    assert.match(html, /^<div class="warn"><strong>A warning from the render lint, as a render of the video would give them:<\/strong><ul><li>/);
    assert.ok(html.includes('&lt;late&gt;') && !html.includes('<late>'), 'escaped');
  });
});

/** One scene's beats from its body, timed as a sync times it; each as `cue: words`. */
const scene = (body: string, tweak?: (sc: SceneDoc) => void) => {
  const sec = md.scenesOf(md.parseScript(`## S1 · A %%scene:a%%\n\n${body}\n`))[0];
  return { sec, sc: syncTo(md.parseScript(`## S1 · A %%scene:a%%\n\n${body}\n`), tweak && ((s) => tweak(s.a))).a };
};
const beats = (body: string, tweak?: (sc: SceneDoc) => void) => {
  const { sec, sc } = scene(body, tweak);
  return beatsOf(sec, sc, 24);
};
/** Each caption's note as the page draws it, or null where it shows none. */
const notesShown = (got: string[]) => got.map((c) => c.match(/<div class="note">([\s\S]*?)<\/div>/)?.[1] ?? null);
const read = (body: string) => beats(body).map((b) => `${b.cue ?? 'start'}: ${b.words.join(' ')}`);

/** The stills' words, in order, are the timing's, and each cue's still starts on the word the cue was timed to. */
const asTimed = (sec: SceneSection, sc: SceneDoc, label: string) => {
  const got = beatsOf(sec, sc, 24);
  const { toks, cues } = voTokens(md.sceneVO(sec));
  assert.deepEqual(got.flatMap((b) => b.words), toks, label);
  let before = 0;
  for (const b of got) {
    if (b.cue) assert.equal(before, cues.find((c) => c.id === b.cue)?.tok, `${label} @${b.cue}`);
    if (b.cue) assert.equal(b.at, sc.timing.frames[b.cue], `${label} @${b.cue}`);
    before += b.words.length;
  }
};

describe("each still's words, as the timing reads them", () => {
  test('VO commented out across paragraphs (Obsidian) is not shown, and the cue after it still has its still', () => {
    assert.deepEqual(read('Kept %%cue:k%%words.\n\n%%Cut line one.\n\nCut line two.%% Back %%cue:b%%again.'), ['start: Kept', 'k: words. Back', 'b: again.']);
  });

  test('a cue inside the NEW VO tag: the tag is not VO, the cue lands on the first word after it', () => {
    assert.deepEqual(read('[NEW VO%%cue:a%%: not approved] Words here.'), ['a: Words here.']);
  });

  test('an unclosed [NEW VO hides nothing on the lines after it', () => {
    assert.deepEqual(read('[NEW VO draft\nLine two [sic] %%cue:x%%words.'), ['start: [NEW VO draft Line two [sic]', 'x: words.']);
  });

  test('a cue written twice: one still, timed to the first', () => {
    assert.deepEqual(read('%%cue:a%%One two %%cue:a%%three.'), ['a: One two three.']);
  });

  test('edge cases read the same as the timing reads them', () => {
    for (const body of [
      'One %%%cue:x%%two %%cue:y%%%three.',
      'Here is %%cue:r%%what we cov%%x%%ered.',
      '%%note %%cue:x%% more%% Words %%cue:z%%here.',
      'Words.\n\n%%A comment never closed.\n\nMore %%cue:m%%words.',
      '[NEW VO: not approved] Tagged %%cue:t%%line.\n%%[NEW VO: not approved]%% Not %%cue:u%%tagged.',
      '> A note between.\n\nFirst %%cue:a%%para.\n\n> Another.\n\n%%x\n\n> inside?\n\nstill%% Second %%cue:b%%para.',
    ])
      asTimed(scene(body).sec, scene(body).sc, body);
  });

  test("the starter project's scripts: every scene's stills read as its timing, with every note", () => {
    const shipped = findScripts(join(PKG, 'templates/starter/scripts'));
    assert.ok(shipped.length > 0);
    for (const f of shipped) {
      const doc = md.parseScript(readFileSync(f, 'utf8'));
      const scenes = syncTo(doc);
      for (const sec of md.scenesOf(doc)) {
        asTimed(sec, scenes[sec.id], `${f} ${sec.id}`);
        // No note lost: each of the scene's notes up on a still, in script order.
        const notes = sec.blocks.filter((b) => b.kind === 'note').map((b) => shown(b.text)).filter(Boolean);
        const up = beatsOf(sec, scenes[sec.id], 24).flatMap((b) => b.notes);
        assert.deepEqual(up.filter((n, j) => !j || n !== up[j - 1]), notes.filter((n, j) => !j || n !== notes[j - 1]), `${f} ${sec.id}`);
      }
    }
  });
});

describe("each cue's still", () => {
  test('is where its moves end, as Stage parks on it: a 30-frame camera push landed, an entrance done, a cue with no moves on its frame', () => {
    const { sec, sc } = scene('Every step %%cue:push%%has a fixed price, and %%cue:pill%%a pill pops %%cue:still%%here at the end of it all.');
    const f = sc.timing.frames;
    sc.camera = [{ id: 'k', cue: 'push', x: 960, y: 540, zoom: 1.6, dur: 30 }];
    sc.elements = [{ id: 'p', type: 'pill', x: 960, y: 540, w: 300, h: 80, rotation: 0, scale: 1, opacity: 1, text: 'PRICE', enter: { cue: 'pill', preset: 'pop' } } as never];
    assert.ok(f.pill - f.push > 30 && f.still - f.pill > 18, JSON.stringify(f));
    const got = Object.fromEntries(beatsOf(sec, sc, 24).map((b) => [b.cue ?? 'start', b.frame]));
    assert.deepEqual(got, { start: 24, push: f.push + 30, pill: f.pill + 18, still: f.still });
  });
});

describe('one still per moment: the opening still', () => {
  /** Each still as `cue@frame`, with its notes (a line each) and words. */
  const stills = (body: string, tweak?: (sc: SceneDoc) => void) => {
    const { sec, sc } = scene(body, tweak);
    return { sc, got: beatsOf(sec, sc, 24).map((b) => ({ at: `${b.cue ?? 'start'}@${b.frame}`, note: b.notes.join('\n'), words: b.words.join(' ') })) };
  };

  test('a cue on the first word: no opening still, and the note and the VO are on the cue\'s', () => {
    const { got } = stills('> **Title slide.** Voice check.\n\n%%cue:hello%%This is a short check of the voice tools.');
    assert.deepEqual(got, [{ at: 'hello@0', note: '**Title slide.** Voice check.', words: 'This is a short check of the voice tools.' }]);
  });

  test("a seam's lead before the first word, with a cue on it: no opening still after the cue, nor one of the silence before it", () => {
    const { sc, got } = stills('> Recap.\n\n%%cue:recap%%So a trade turns one coin into three.', (s) => void (s.lead = 20));
    assert.equal(sc.timing.frames.recap, 20);
    assert.deepEqual(got, [{ at: 'recap@20', note: 'Recap.', words: 'So a trade turns one coin into three.' }]);
  });

  test("a cue on the first word that a lag or a long lead holds back: the scene's opening is on screen a while, and has its still", () => {
    const body = '> Open.\n\n%%cue:a%%Words here and some more words to say before the end.';
    // A lag: the words said before the cue lands are said over the opening, and its note with them.
    const lag = stills(body, (s) => void (s.cues.a = { offset: 90 }));
    assert.equal(lag.sc.timing.frames.a, 90);
    assert.deepEqual(lag.got, [
      { at: 'start@24', note: 'Open.', words: 'Words here and some more words to' },
      { at: 'a@90', note: 'Open.', words: 'say before the end.' },
    ]);
    // A seam's lead: nothing is said before the first word, so the opening has no VO, and the note is on the cue's.
    const lead = stills(body, (s) => void (s.lead = 90));
    assert.deepEqual(lead.got, [
      { at: 'start@24', note: '', words: '' },
      { at: 'a@90', note: 'Open.', words: 'Words here and some more words to say before the end.' },
    ]);
    assert.match(captions(beats(body, (s) => void (s.lead = 90)), 30)[0], /no VO before the next cue/);
    // With nothing said before it, the cue just past the opening still's frame keeps it, and one on it does not;
    // with words said before it, the opening has its still however soon the cue comes.
    assert.deepEqual(stills(body, (s) => void (s.lead = 25)).got.map((b) => b.at), ['start@24', 'a@25']);
    assert.deepEqual(stills(body, (s) => void (s.lead = 24)).got.map((b) => b.at), ['a@24']);
    assert.deepEqual(stills(body, (s) => void (s.cues.a = { offset: 24 })).got.map((b) => b.at), ['start@23', 'a@24']);
    assert.deepEqual(stills(body, (s) => void (s.cues.a = { offset: 5 })).got.map((b) => [b.at, b.words]), [
      ['start@4', 'Words'],
      ['a@5', 'here and some more words to say before the end.'],
    ]);
  });

  test('VO before a cue that lands inside the first 24 frames: the opening still is the frame before the cue, never after it', () => {
    const { sc, got } = stills('> Open.\n\nOne %%cue:two%%two three four.');
    const at = sc.timing.frames.two;
    assert.ok(at > 0 && at <= 24, `@two at ${at}`);
    assert.deepEqual(got[0], { at: `start@${at - 1}`, note: 'Open.', words: 'One' });
    assert.equal(got[1].at, `two@${at}`);
  });

  test('VO before a cue a lead or offset puts on the first frame: one still, with every word', () => {
    const { sc, got } = stills('> Open.\n\nOne two %%cue:b%%three four.', (s) => void (s.cues.b = { offset: -60 }));
    assert.equal(sc.timing.frames.b, 0);
    assert.deepEqual(got, [{ at: 'b@0', note: 'Open.', words: 'One two three four.' }]);
  });

  test('two notes above a cue on the first word: both go on its still, in order, and the next cue does not show the second again', () => {
    const { got } = stills('> **Wide.** The table.\n\n> Then the chart.\n\n%%cue:a%%Words here.');
    assert.deepEqual(got, [{ at: 'a@0', note: '**Wide.** The table.\nThen the chart.', words: 'Words here.' }]);
    assert.deepEqual(notesShown(captions(beats('> **Wide.** The table.\n\n> Then the chart.\n\n%%cue:a%%Words here %%cue:b%%and more.'), 30)), [
      '<strong>Wide.</strong> The table.<br>Then the chart.',
      null,
    ]);
  });

  test('no cues: the opening still alone, 24 frames in', () => {
    assert.deepEqual(stills('> Held.\n\nJust some words to read here.').got, [{ at: 'start@24', note: 'Held.', words: 'Just some words to read here.' }]);
    // A scene shorter than that: its last frame.
    const short = stills('> Held.\n\nWord.', (s) => void (s.tail = 0));
    assert.ok(short.sc.timing.end <= 24);
    assert.deepEqual(short.got.map((b) => b.at), [`start@${short.sc.timing.end - 1}`]);
  });
});

describe('one still per moment: cues on one word, and lags and leads', () => {
  test('two cues on one word: one still, naming both, with the note once', () => {
    const got = beats('> **Front face.** Rotate.\n\nThe %%cue:t1%%%%cue:t2%%answer takes four seconds %%cue:t3%%here.');
    assert.deepEqual(
      got.map((b) => [b.cue, b.also, b.words.join(' ')]),
      [
        [null, [], 'The'],
        ['t2', ['t1'], 'answer takes four seconds'],
        ['t3', [], 'here.'],
      ],
    );
    const frames = got.map((b) => b.frame);
    assert.equal(new Set(frames).size, frames.length, frames.join(', '));
    const caps = captions(got, 30);
    assert.match(caps[1], /^<div class="cue">@t1, @t2 · f\d+ /);
    assert.deepEqual(notesShown(caps), ['<strong>Front face.</strong> Rotate.', null, null]);
  });

  test('on the first word too: the opening and both cues are one still', () => {
    const got = beats('> **Front face.** Rotate.\n\n%%cue:t1%%%%cue:t2%%Answering takes four seconds here.');
    assert.deepEqual(
      got.map((b) => [b.cue, b.also, b.frame, b.notes]),
      [['t2', ['t1'], 0, ['**Front face.** Rotate.']]],
    );
  });

  test('a cue ending a paragraph, with the next one on the same frame: one still, showing only the note new to it', () => {
    const got = beats('> Old.\n\nIntro %%cue:a%%words %%cue:end%%\n\n> New.\n\n%%cue:b%%Then more.');
    assert.equal(got.find((b) => b.cue === 'end'), undefined);
    assert.deepEqual(
      got.map((b) => [b.cue, b.also, b.notes]),
      [
        [null, [], ['Old.']],
        ['a', [], ['Old.']],
        ['b', ['end'], ['New.']],
      ],
    );
    assert.deepEqual(notesShown(captions(got, 30)), ['Old.', null, 'New.']);
  });

  test('three on one word: one still naming all three', () => {
    const got = beats('The %%cue:t1%%%%cue:t2%%%%cue:t3%%answer here %%cue:t4%%now.');
    assert.deepEqual(got.map((b) => [b.cue, b.also, b.words.join(' ')]), [
      [null, [], 'The'],
      ['t3', ['t1', 't2'], 'answer here'],
      ['t4', [], 'now.'],
    ]);
    assert.match(captions(got, 30)[1], /^<div class="cue">@t1, @t2, @t3 · f\d+ /);
  });

  test('the middle of three given a lag: the other two are one still, with the words said before it lands, then its own', () => {
    const body = 'The %%cue:t1%%%%cue:t2%%%%cue:t3%%answer here and more and more words %%cue:t4%%now and more words.';
    const got = beats(body, (s) => void (s.cues.t2 = { offset: 30 }));
    assert.deepEqual(got.map((b) => [b.cue, b.also, b.words.join(' ')]), [
      [null, [], 'The'],
      ['t3', ['t1'], 'answer here and'],
      ['t2', [], 'more and more words'],
      ['t4', [], 'now and more words.'],
    ]);
    const frames = got.map((b) => b.frame);
    assert.deepEqual(frames, [...new Set(frames)].sort((a, b) => a - b));
  });

  test("the first of two given a lag: the second's still first, with the paragraph's note and the words said under it", () => {
    const body = 'Intro words here now.\n\n> **Front face.** Rotate it.\n\n%%cue:answer%%%%cue:answering%%Answering with Rising Tide takes four seconds.';
    const got = beats(body, (s) => void (s.cues.answer = { offset: 40 }));
    assert.deepEqual(got.map((b) => [b.cue, b.words.join(' ')]), [
      [null, 'Intro words here now.'],
      ['answering', 'Answering with Rising Tide'],
      ['answer', 'takes four seconds.'],
    ]);
    const frames = got.map((b) => b.frame);
    assert.deepEqual(frames, [...new Set(frames)].sort((a, b) => a - b));
    assert.deepEqual(notesShown(captions(got, 30)), [null, '<strong>Front face.</strong> Rotate it.', null]);
  });

  test('three on one word at a lead, on time and at a lag: in time order, each with the words said while it is up', () => {
    const body = 'Alpha beta gamma delta %%cue:t1%%%%cue:t2%%%%cue:t3%%epsilon zeta eta theta iota.';
    const got = beats(body, (s) => {
      s.cues.t1 = { offset: -20 };
      s.cues.t3 = { offset: 30 };
    });
    assert.deepEqual(got.map((b) => [`${b.cue ?? 'start'}@${b.frame}`, b.words.join(' ')]), [
      ['start@24', 'Alpha beta gamma'],
      ['t1@31', 'delta'],
      ['t2@51', 'epsilon zeta eta'],
      ['t3@81', 'theta iota.'],
    ]);
  });

  test("a lagged cue at a paragraph's end: the next paragraph's note and first words are on the still they are said under", () => {
    const got = beats('> N0\n\nIntro %%cue:a%%words one two three %%cue:end%%\n\n> New.\n\n%%cue:b%%Then more words here and there.', (s) => void (s.cues.end = { offset: 60 }));
    assert.deepEqual(got.map((b) => [b.cue, b.words.join(' ')]), [
      [null, 'Intro'],
      ['a', 'words one two three'],
      ['b', 'Then more words here and'],
      ['end', 'there.'],
    ]);
    assert.deepEqual(notesShown(captions(got, 30)), ['N0', null, 'New.', null]);
  });

  test("a lag past the next word's cue: the stills in time order, the words still in order", () => {
    const got = beats('%%cue:a%%One two three %%cue:b%%four five six seven eight.', (s) => void (s.cues.a = { offset: 60 }));
    assert.deepEqual(got.map((b) => [`${b.cue ?? 'start'}@${b.frame}`, b.words.join(' ')]), [
      ['start@24', 'One two three'],
      ['b@39', 'four five'],
      ['a@60', 'six seven eight.'],
    ]);
  });

  test("a camera push on the first of them: one still, the push landed; a second cue later than that, a still of its own", () => {
    const { sec, sc } = scene('Words %%cue:push%%%%cue:b%%then more.');
    sc.camera = [{ id: 'k', cue: 'push', x: 960, y: 540, zoom: 1.6, dur: 30 }];
    const at = sc.timing.frames.push;
    assert.deepEqual(
      beatsOf(sec, sc, 24).map((b) => [b.cue, b.also, b.frame]),
      [
        [null, [], at - 1],
        ['b', ['push'], at + 30],
      ],
    );
    // The words said before b lands are under the push.
    sc.cues.b = { offset: 40 };
    sc.timing.frames.b = at + 40;
    assert.deepEqual(
      beatsOf(sec, sc, 24).map((b) => [b.cue, b.also, b.frame, b.words.length]),
      [
        [null, [], at - 1, 1],
        ['push', [], at + 30, 2],
        ['b', [], at + 40, 0],
      ],
    );
  });
});

describe('visual notes and headings', () => {
  test("a note's comments are hidden, as Obsidian hides them; a note under the last paragraph goes with it", () => {
    const got = beats('> **Open.** Title %%todo: bigger%% slide.\n\nIntro words.\n\n%%cue:a%%Then more.\n\n> **Close.** Fade %%x%%out.');
    assert.deepEqual(
      got.map((b) => [b.cue, b.notes]),
      [
        [null, ['**Open.** Title slide.']],
        ['a', ['**Close.** Fade out.']],
      ],
    );
  });

  test('a note under a last paragraph that has cues in it: after the note above, on its first still, and not undone on the next', () => {
    const one = beats('> **Open.** Title.\n\nIntro %%cue:a%%words.\n\n> **Close.** Fade.');
    assert.deepEqual(notesShown(captions(one, 30)), ['<strong>Open.</strong> Title.<br><strong>Close.</strong> Fade.', null]);
    const two = beats('> **Open.** Title.\n\nIntro words.\n\n%%cue:a%%Then %%cue:b%%more.\n\n> **Close.** Fade.');
    assert.deepEqual(notesShown(captions(two, 30)), ['<strong>Open.</strong> Title.', '<strong>Close.</strong> Fade.', null]);
  });

  test('a note that is only a comment is no note', () => {
    assert.deepEqual(
      beats('> **Open.** Title.\n\nIntro %%cue:a%%words.\n\n> %%a hidden aside%%').map((b) => b.notes),
      [['**Open.** Title.'], ['**Open.** Title.']],
    );
  });

  test('no cues: every note is on the one still, in order, those between paragraphs too', () => {
    const got = beats('> N1\n\nPara one.\n\n> N2\n\nPara two.\n\n> N3');
    assert.deepEqual(got.map((b) => b.notes), [['N1', 'N2', 'N3']]);
    assert.deepEqual(notesShown(captions(got, 30)), ['N1<br>N2<br>N3']);
  });

  test("a note above a paragraph goes on the still its first word is under, and one under the last paragraph after it", () => {
    // The last paragraph starts on @a's still: N2 there, then N3, and @b has nothing new.
    const got = beats('> N1\n\nIntro %%cue:a%%words.\n\n> N2\n\nMore %%cue:b%%here.\n\n> N3');
    assert.deepEqual(got.map((b) => [b.cue, b.notes]), [
      [null, ['N1']],
      ['a', ['N2', 'N3']],
      ['b', ['N3']],
    ]);
    assert.deepEqual(notesShown(captions(got, 30)), ['N1', 'N2<br>N3', null]);
    // Paragraphs with no cue of their own: their notes on the still they play under.
    assert.deepEqual(notesShown(captions(beats('Intro %%cue:a%%words.\n\n> N2\n\nMiddle para.\n\n> N3\n\nLast %%cue:b%%para.'), 30)), [null, 'N2<br>N3', null]);
    // Two above a cue mid-scene.
    assert.deepEqual(notesShown(captions(beats('> N1\n\n%%cue:a%%Intro words.\n\n> N2\n\n> N3\n\n%%cue:b%%Next para.'), 30)), ['N1', 'N2<br>N3']);
    // Above and below a one-paragraph scene, and above a paragraph whose first word has two cues.
    assert.deepEqual(notesShown(captions(beats('> Above\n\nOne %%cue:a%%two %%cue:b%%three.\n\n> Below'), 30)), ['Above<br>Below', null, null]);
    assert.deepEqual(notesShown(captions(beats('> N1\n\nIntro words.\n\n> N2\n\n%%cue:a%%%%cue:b%%More words.\n\n> Under'), 30)), ['N1', 'N2<br>Under']);
  });

  test('two notes under the last paragraph, and one followed by a paragraph that is only a comment: all kept', () => {
    assert.deepEqual(notesShown(captions(beats('> N1\n\nIntro %%cue:a%%words.\n\n> U1\n\n> U2'), 30)), ['N1<br>U1<br>U2', null]);
    assert.deepEqual(notesShown(captions(beats('> N1\n\nIntro %%cue:a%%words.\n\n> Under\n\n%%cut line%%'), 30)), ['N1<br>Under', null]);
  });

  test("a paragraph that is only a cue, given a lag past the next paragraph's words: its note stays before that paragraph's, on the still they are said under", () => {
    const got = beats('> N1\n\nOne two three.\n\n> N2\n\n%%cue:a%%\n\n> N3\n\nFour five six seven.', (s) => void (s.cues.a = { offset: 300 }));
    assert.deepEqual(got.map((b) => [b.cue, b.words.length, b.notes]), [
      [null, 7, ['N1', 'N2', 'N3']],
      ['a', 0, ['N3']],
    ]);
    assert.deepEqual(notesShown(captions(got, 30)), ['N1<br>N2<br>N3', null]);
  });

  test("each note is drawn on its own: a mark in one doesn't pair with one in the next", () => {
    assert.deepEqual(notesShown(captions(beats('> Stamp 3*2.\n\n> Then 4*1.\n\n%%cue:a%%Words.'), 30)), ['Stamp 3*2.<br>Then 4*1.']);
  });

  test('made-up scenes with lags and leads: every word under the still up when it is said, in order; every cue once; stills in time order; every note in script order', () => {
    // A small LCG, so the scenes are the same each run.
    let seed = 60;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
    for (let i = 0; i < 400; i++) {
      let cue = 0;
      const blocks = Array.from({ length: 1 + rnd(5) }, (_, b) => {
        const k = rnd(10);
        if (k < 3) return `> Note ${i}.${b} **bold** \`c*d\``;
        if (k === 3) return '> %%only a comment%%';
        if (k === 4) return '%%a cut line%%';
        // A word with no cue, one, or two on it; now and then a cue after the last word, or a paragraph of cues alone.
        if (k === 5) return `%%cue:c${cue++}%%`;
        const toks = Array.from({ length: 1 + rnd(6) }, (_, w) => {
          const c = rnd(6);
          return `${c === 0 ? `%%cue:c${cue++}%%` : c === 1 ? `%%cue:c${cue++}%%%%cue:c${cue++}%%` : ''}w${b}_${w}`;
        });
        return toks.join(' ') + (rnd(5) ? '' : ` %%cue:c${cue++}%%`);
      });
      // A lag or a lead on some cues, and a seam's lead on some scenes.
      const offsets = Array.from({ length: cue }, () => [0, 0, 0, 10 + rnd(60), -(5 + rnd(40))][rnd(5)]);
      const lead = rnd(4) ? 0 : rnd(60);
      const body = blocks.join('\n\n');
      const why = `${body} ${JSON.stringify({ offsets, lead })}`;
      const { sec, sc } = scene(body, (s) => {
        offsets.forEach((o, c) => o && (s.cues[`c${c}`] = { offset: o }));
        s.lead = lead;
      });
      const got = beatsOf(sec, sc, 24);
      const { toks, cues } = voTokens(md.sceneVO(sec));
      assert.deepEqual(got.flatMap((b) => b.words), toks, why);
      assert.deepEqual(got.flatMap((b) => (b.cue ? [...b.also, b.cue] : [])).sort(), cues.map((c) => c.id).sort(), why);
      const frames = got.map((b) => b.frame);
      assert.deepEqual(frames, [...new Set(frames)].sort((a, b) => a - b), why);
      // Each still's words are the ones said from its cue until the next still's, so a still that says it has no VO has none.
      const said = sc.timing.wordFrames!;
      let g = 0;
      got.forEach((b, j) => {
        const from = b.cue ? b.at : 0;
        const until = got[j + 1]?.at ?? Infinity;
        for (const _ of b.words) assert.ok(said[g] >= from && said[g++] < until, `${why}: word ${g - 1} under ${b.cue}`);
        if (!b.words.length) assert.ok(!said.some((f) => f >= from && f < until), `${why}: ${b.cue} says no VO`);
      });
      const notes = blocks.filter((b) => b.startsWith('> Note')).map((b) => b.slice(2));
      assert.deepEqual(got.flatMap((b) => b.notes).filter((n, j, a) => !j || n !== a[j - 1]), notes, why);
    }
  });

  test("a heading's comments are hidden", () => {
    assert.equal(shown('S2 · Spend %%retitle?%% and Pay'), 'S2 · Spend and Pay');
  });
});

describe("the page's own words", () => {
  test('a scene with no VO says so under its still, not "no VO before the next cue"', () => {
    assert.equal(noWords(beats('> **Open.** The title slide, held.')), '(this scene has no VO)');
    // A seam's lead: the opening is up before anything is said.
    const lead = beats('%%cue:a%%Words then more.', (s) => void (s.lead = 40));
    assert.equal(lead[0].words.length, 0);
    assert.equal(noWords(lead, 0), '(no VO before the next cue)');
  });

  test('cues a lag puts after the last word: no VO under them, said under the still before', () => {
    const got = beats('One two %%cue:a%%three four %%cue:b%%five.\n\n> Under.', (s) => {
      s.cues.a = { offset: 500 };
      s.cues.b = { offset: 500 };
    });
    assert.deepEqual(got.map((b) => [b.cue, b.also, b.words.join(' ')]), [
      [null, [], 'One two three four five.'],
      ['b', ['a'], ''],
    ]);
    assert.match(captions(got, 30)[1], /no VO after it/);
  });

  test('a cue after the scene\'s last word says no VO comes after it, not "before the next cue"', () => {
    const got = beats('%%cue:a%%First words here %%cue:z%%');
    assert.deepEqual(got.map((b) => [b.cue, b.words.length]), [['a', 3], ['z', 0]]);
    assert.match(captions(got, 30)[1], /<div class="vo"><span class="dim">\(no VO after it\)<\/span><\/div>$/);
  });

  test('every word of the VO is under its still, however long', () => {
    const long = Array.from({ length: 60 }, (_, i) => `w${i}`).join(' ');
    const got = captions(beats(`${long}.`), 30);
    assert.equal(got.length, 1);
    assert.match(got[0], new RegExp(`<div class="vo">${long}\\.</div>`));
    assert.doesNotMatch(got[0], /…/);
  });

  test("a note's bold and code are drawn, not shown as marks, and its HTML is text", () => {
    assert.equal(noteHtml('**Bold face.** Stamp `STEP = 3` <here>'), '<strong>Bold face.</strong> Stamp <code>STEP = 3</code> &lt;here&gt;');
    assert.equal(noteHtml('**Wide.** The table.\nThen the chart.'), '<strong>Wide.</strong> The table.<br>Then the chart.');
    // As Obsidian draws them: three marks are bold and italic, two underscores bold.
    assert.equal(noteHtml('Then ***both*** here'), 'Then <strong><em>both</em></strong> here');
    assert.equal(noteHtml('Then __under__ here'), 'Then <strong>under</strong> here');
  });

  test('a note shows on the first still it is under, not again on the next', () => {
    const got = captions(beats('> **Open.** Title.\n\nIntro %%cue:a%%words.'), 30);
    assert.deepEqual(
      got.map((c) => c.match(/<div class="note">(.*?)<\/div>/)?.[1] ?? null),
      ['<strong>Open.</strong> Title.', null],
    );
    assert.match(got[1], /^<div class="cue">@a · f\d+ \(0:\d\d\.\d\)<\/div>\n<div class="vo">words\.<\/div>$/);
  });

  test('a still sits in a column 480 wide, and a click opens it full size and another puts it back, with no script', () => {
    const fig = stillHtml('still-3', 'QUJD', 960, 540, '<div class="vo">Words.</div>', 'S1 · Opening, @hold');
    // The checkbox comes just before the label it is toggled by, which holds the image: the CSS reads `:checked + label`.
    // The label keeps the still's shape while the image is open, so the page under it doesn't move.
    assert.match(fig, /<input type="checkbox" id="still-3" class="zoom"[^>]*>\s*<label for="still-3" style="aspect-ratio: 960 \/ 540"[^>]*><img src="data:image\/jpeg;base64,QUJD" width="960" height="540" alt=""><\/label>/);
    assert.match(fig, /<figcaption>\s*<div class="vo">Words\.<\/div>\s*<\/figcaption>/);
    assert.doesNotMatch(fig, /<script|onclick/);
    const css = stillsCss(960);
    assert.match(css, /grid-template-columns: repeat\(auto-fill, minmax\(480px, 1fr\)\)/);
    assert.match(css, /\.zoom:checked \+ label::before \{[^}]*position: fixed;[^}]*inset: 0;/);
    assert.match(css, /\.zoom:checked \+ label img \{[^}]*position: fixed;[^}]*width: auto;[^}]*max-width: calc\(100% - 32px\);[^}]*max-height: calc\(100% - 32px\);/);
    // A still asked for narrower than the column gets a column its own width, as before.
    assert.match(stillsCss(320), /minmax\(320px, 1fr\)/);
  });

  test('each still\'s checkbox is named for its scene and cue, in words that read right open and shut, its words as text', () => {
    assert.match(stillHtml('still-3', 'QUJD', 960, 540, '', 'S1 · Opening, @hold'), /<input type="checkbox" id="still-3" class="zoom" aria-label="Full size: S1 · Opening, @hold">/);
    assert.match(stillHtml('still-4', 'QUJD', 960, 540, '', 'S2 · "Spend" <first>, scene start'), /aria-label="Full size: S2 · &quot;Spend&quot; &lt;first&gt;, scene start"/);
  });

  test('with script on: opening a still closes any other, Escape closes the one open and goes back to it, and Enter opens and shuts the one focused as Space does', () => {
    type Box = { checked: boolean; focused: boolean; classList: { contains: (c: string) => boolean }; focus: () => void; click: () => void };
    // A click on a checkbox turns it over and says it changed, as the browser's does.
    const boxes: Box[] = [0, 1, 2].map((): Box => ({ checked: false, focused: false, classList: { contains: (c) => c === 'zoom' }, focus() { this.focused = true; }, click() { this.checked = !this.checked; on.change({ target: this }); } }));
    const on: Record<string, (e: unknown) => void> = {};
    const document = { addEventListener: (k: string, f: (e: unknown) => void) => (on[k] = f), querySelectorAll: (q: string) => (q === '.zoom:checked' ? boxes.filter((b) => b.checked) : []) };
    new Function('document', stillsJs)(document);
    const open = (i: number) => ((boxes[i].checked = true), on.change({ target: boxes[i] }));
    open(0);
    open(2);
    assert.deepEqual(boxes.map((b) => b.checked), [false, false, true]);
    on.keydown({ key: 'Enter' });
    assert.deepEqual(boxes.map((b) => b.checked), [false, false, true]);
    on.keydown({ key: 'Escape' });
    assert.deepEqual(boxes.map((b) => [b.checked, b.focused]), [[false, false], [false, false], [false, true]]);
    // Something else changing (no still) leaves the stills alone.
    open(1);
    on.change({ target: { checked: true, classList: { contains: () => false } } });
    assert.deepEqual(boxes.map((b) => b.checked), [false, true, false]);
    // Enter on a still's checkbox opens it, closing the other, and Enter again shuts it; its own Enter goes no further.
    let kept = 0;
    const enter = (target: unknown) => on.keydown({ key: 'Enter', target, preventDefault: () => kept++ });
    enter(boxes[0]);
    assert.deepEqual(boxes.map((b) => b.checked), [true, false, false]);
    enter(boxes[0]);
    assert.deepEqual([boxes.map((b) => b.checked), kept], [[false, false, false], 2]);
    // Enter anywhere else is the page's.
    enter({ classList: { contains: () => false } });
    assert.deepEqual([boxes.map((b) => b.checked), kept], [[false, false, false], 2]);
    // Held down (the key repeating), or with Ctrl, Alt or Meta, it is not a press of the still's: the still stays as it is.
    for (const mod of [{ repeat: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) on.keydown({ key: 'Enter', target: boxes[1], preventDefault: () => kept++, ...mod });
    assert.deepEqual([boxes.map((b) => b.checked), kept], [[false, false, false], 2]);
  });

  test('when it was made: the clock time here, with its offset from UTC', () => {
    const was = process.env.TZ;
    try {
      const at = new Date('2026-10-11T21:05:00Z');
      process.env.TZ = 'America/Los_Angeles';
      assert.equal(madeAt(at), '2026-10-11 14:05 UTC-07:00');
      process.env.TZ = 'Asia/Kolkata';
      assert.equal(madeAt(at), '2026-10-12 02:35 UTC+05:30');
      process.env.TZ = 'UTC';
      assert.equal(madeAt(at), '2026-10-11 21:05 UTC+00:00');
    } finally {
      if (was === undefined) delete process.env.TZ;
      else process.env.TZ = was;
    }
  });
});

/**
 * The render scripts with Remotion stubbed by a loader hook. bundle() puts a file where it was asked to put the bundle,
 * or, asked nowhere, in a directory of its own (Remotion's is in tmp, the stub's in the scratch project), and prints
 * where. getCompositions() and selectComposition() find nothing, or throw with STUB=throw. With STUB=hang the bundle never finishes.
 */
describe("the render scripts' bundle", () => {
  const STUBS = join(ROOT, '.stub-remotion');
  before(() => {
    mkdirSync(STUBS, { recursive: true });
    writeFileSync(
      join(STUBS, 'remotion.mjs'),
      `import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
export const bundle = async ({ outDir }) => {
  const dir = outDir ?? mkdtempSync(join(${JSON.stringify(STUBS)}, 'bundle-'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'bundle.js'), '');
  console.log(outDir ? 'stub bundle: ' + dir : 'stub bundle, no outDir: ' + dir);
  if (process.env.STUB === 'hang') await new Promise(() => setInterval(() => {}, 1000));
  return dir;
};
export const getCompositions = async () => {
  if (process.env.STUB === 'throw') throw new Error('stub: no compositions');
  return [];
};
export const selectComposition = async ({ id }) => {
  if (process.env.STUB === 'throw') throw new Error('stub: no compositions');
  throw new Error('Error: Could not find composition with ID ' + id + '. Available compositions: ');
};
export const openBrowser = async () => ({ close: async () => {} });
export const ensureBrowser = async () => ({ type: 'local-puppeteer-browser', path: '' });
export const renderStill = async () => {};
export const renderFrames = async () => {};
`,
    );
    writeFileSync(
      join(STUBS, 'hooks.mjs'),
      `export const resolve = (spec, ctx, next) =>
  spec === '@remotion/bundler' || spec === '@remotion/renderer' ? { url: new URL('./remotion.mjs', import.meta.url).href, shortCircuit: true } : next(spec, ctx);
`,
    );
    writeFileSync(join(STUBS, 'register.mjs'), `import { register } from 'node:module';\nregister('./hooks.mjs', import.meta.url);\n`);
  });

  /** A run of `script` on the scratch project, as the command line runs it; with STUB=hang, sent SIGTERM (Cancel in Jobs) once its bundle is there. */
  const run = (script: string, args: readonly string[], mode: 'none' | 'throw' | 'hang') =>
    new Promise<{ code: number | null; out: string; there: boolean }>((done) => {
      const argv = [...nodeTs, '--import', pathToFileURL(join(STUBS, 'register.mjs')).href, join(PKG, `scripts/${script}.mjs`), ...args];
      const child = spawn(process.execPath, argv, { cwd: PKG, env: { ...process.env, VO_STUDIO_PKG: PKG, VO_STUDIO_PROJECT: ROOT, STUB: mode } });
      let out = '';
      let there = false;
      const read = (d: Buffer) => {
        out += d.toString('utf8');
        const dir = /^stub bundle: (.*)$/m.exec(out)?.[1];
        if (mode === 'hang' && dir && !there) {
          there = existsSync(join(dir, 'bundle.js'));
          child.kill('SIGTERM');
        }
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      child.on('close', (code) => done({ code, out, there }));
    });

  for (const [script, args] of [
    ['storyboard', ['T1']],
    ['specimens', []],
  ] as const) {
    test(`${script}.mjs bundles into a directory of its run's in tmp, gone after a run that finishes, one that fails, and one stopped while it bundles`, async () => {
      for (const [mode, exit] of [
        ['none', 0],
        ['throw', 1],
        ['hang', 143],
      ] as const) {
        const r = await run(script, args, mode);
        assert.equal(r.code, exit, `STUB=${mode}: ${r.out}`);
        const dir = /^stub bundle: (.*)$/m.exec(r.out)?.[1];
        assert.ok(dir, `STUB=${mode}, given no outDir: ${r.out}`);
        assert.ok(dir.startsWith(join(tmpdir(), `${script}-run-`)), `STUB=${mode}: ${dir}`);
        if (mode === 'hang') assert.ok(r.there, 'the bundle was there while it ran');
        assert.ok(!existsSync(dirname(dir)), `STUB=${mode}: ${dirname(dir)} was left`);
      }
    });
  }
});

/**
 * The storyboard with Remotion stubbed: each scene of the sidecar on disk is a composition, and renderFrames hands back
 * a still naming its composition and frame, noting each in CALLS.
 */
describe("the storyboard's stills, kept between runs", () => {
  const STUBS = join(ROOT, '.stub-stills');
  const CALLS = join(STUBS, 'calls');
  const KEPT = join(ROOT, 'out/.storyboard/T1');
  before(() => {
    mkdirSync(STUBS, { recursive: true });
    writeFileSync(
      join(STUBS, 'remotion.mjs'),
      `import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
export const bundle = async ({ outDir }) => (mkdirSync(outDir, { recursive: true }), writeFileSync(join(outDir, 'bundle.js'), ''), outDir);
export const openBrowser = async () => ({ close: async () => {} });
export const ensureBrowser = async () => ({ type: 'local-puppeteer-browser', path: '' });
export const selectComposition = async ({ id }) => {
  const lesson = JSON.parse(readFileSync(${JSON.stringify(SIDECAR)}, 'utf8'));
  const scene = id.slice('Ed-T1-'.length);
  if (!lesson.scenes[scene]) throw new Error('Error: Could not find composition with ID ' + id);
  const library = { components: {}, layouts: {}, templates: {} };
  return { id, width: 1920, height: 1080, fps: lesson.fps, durationInFrames: lesson.scenes[scene].timing.end, props: { scene: lesson.scenes[scene], library } };
};
export const renderFrames = async ({ composition, frames, onFrameBuffer }) => {
  for (const f of frames) {
    appendFileSync(${JSON.stringify(CALLS)}, composition.id + ' ' + f + '\\n');
    onFrameBuffer(Buffer.from(composition.id + ' ' + f), f);
  }
};
`,
    );
    writeFileSync(
      join(STUBS, 'hooks.mjs'),
      `export const resolve = (spec, ctx, next) =>
  spec === '@remotion/bundler' || spec === '@remotion/renderer' ? { url: new URL('./remotion.mjs', import.meta.url).href, shortCircuit: true } : next(spec, ctx);
`,
    );
    writeFileSync(join(STUBS, 'register.mjs'), `import { register } from 'node:module';\nregister('./hooks.mjs', import.meta.url);\n`);
  });
  beforeEach(() => rmSync(join(ROOT, 'out'), { recursive: true, force: true }));

  /** A run of the storyboard on T1: the stills it drew, and the page. */
  const run = () => {
    rmSync(CALLS, { force: true });
    const argv = [...nodeTs, '--import', pathToFileURL(join(STUBS, 'register.mjs')).href, join(PKG, 'scripts/storyboard.mjs'), 'T1'];
    const r = spawnSync(process.execPath, argv, { cwd: PKG, encoding: 'utf8', env: { ...process.env, VO_STUDIO_PKG: PKG, VO_STUDIO_PROJECT: ROOT } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const drawn = existsSync(CALLS) ? readFileSync(CALLS, 'utf8').trim().split('\n') : [];
    const page = readFileSync(join(ROOT, 'out/storyboard/T1.html'), 'utf8').replace(/Generated [^<]* from/, 'Generated from');
    return { drawn, page, out: r.stdout };
  };
  const kept = () => readdirSync(KEPT).filter((f) => f.endsWith('.jpg')).sort();

  test('a second run draws nothing and makes the same page; an edit to one scene draws that scene alone', () => {
    const first = run();
    assert.ok(first.drawn.some((d) => d.startsWith('Ed-T1-opening ')) && first.drawn.some((d) => d.startsWith('Ed-T1-ladder ')), first.drawn.join('; '));
    assert.equal(kept().length, first.drawn.length);
    const again = run();
    assert.deepEqual(again.drawn, []);
    assert.equal(again.page, first.page);
    assert.match(again.out, new RegExp(`\\(${first.drawn.length} stills, ${first.drawn.length} kept from earlier runs\\)`));
    const lesson = JSON.parse(readFileSync(SIDECAR, 'utf8'));
    lesson.scenes.ladder.background = { kind: 'solid', color: '#123456' };
    writeFileSync(SIDECAR, JSON.stringify(lesson));
    const edited = run();
    assert.deepEqual(edited.drawn, first.drawn.filter((d) => d.startsWith('Ed-T1-ladder ')));
    // The ladder's earlier stills are gone: the folder holds this storyboard's.
    assert.equal(kept().length, first.drawn.length);
  });

  test('a file in public/ changed since draws every still again; one added draws none', () => {
    mkdirSync(join(ROOT, 'public/images'), { recursive: true });
    writeFileSync(join(ROOT, 'public/images/a.png'), 'PNG');
    const first = run();
    writeFileSync(join(ROOT, 'public/images/b.png'), 'PNG');
    assert.deepEqual(run().drawn, []);
    writeFileSync(join(ROOT, 'public/images/a.png'), 'PNG, longer');
    const changed = run();
    assert.deepEqual(changed.drawn, first.drawn);
    assert.match(changed.out, /^public\/images\/a\.png changed since the last storyboard, so every still is drawn again\.$/m);
    rmSync(join(ROOT, 'public/images'), { recursive: true });
  });
});

/**
 * The specimen sheet with Remotion stubbed: each doc of LIB (a JSON file the test edits) is a composition, and
 * renderStill writes a still naming its composition, noting each in CALLS.
 */
describe("the specimens' stills, kept between runs", () => {
  const STUBS = join(ROOT, '.stub-specimens');
  const CALLS = join(STUBS, 'calls');
  const LIB = join(STUBS, 'library.json');
  const library = (chip: string) => ({
    components: { 'cp-chip': { id: 'cp-chip', kind: 'component', name: 'Chip', elements: [{ type: 'text', text: chip }] } },
    layouts: { 'ly-row': { id: 'ly-row', kind: 'layout', name: 'Row', elements: [{ type: 'instance', component: 'cp-chip' }] }, 'ly-plain': { id: 'ly-plain', kind: 'layout', name: 'Plain', elements: [] } },
    templates: {},
  });
  before(() => {
    mkdirSync(STUBS, { recursive: true });
    writeFileSync(
      join(STUBS, 'remotion.mjs'),
      `import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
export const bundle = async ({ outDir }) => (mkdirSync(outDir, { recursive: true }), writeFileSync(join(outDir, 'bundle.js'), ''), outDir);
export const openBrowser = async () => ({ close: async () => {} });
export const ensureBrowser = async () => ({ type: 'local-puppeteer-browser', path: '' });
export const getCompositions = async () => {
  const library = JSON.parse(readFileSync(${JSON.stringify(LIB)}, 'utf8'));
  const docs = [...Object.values(library.components), ...Object.values(library.layouts)];
  return docs.map((doc) => ({ id: 'Lib-' + doc.id, width: 1920, height: 1080, fps: 30, durationInFrames: 30, props: { doc, library } }));
};
export const renderStill = async ({ composition, output }) => {
  appendFileSync(${JSON.stringify(CALLS)}, composition.id + '\\n');
  writeFileSync(output, composition.id);
};
`,
    );
    writeFileSync(
      join(STUBS, 'hooks.mjs'),
      `export const resolve = (spec, ctx, next) =>
  spec === '@remotion/bundler' || spec === '@remotion/renderer' ? { url: new URL('./remotion.mjs', import.meta.url).href, shortCircuit: true } : next(spec, ctx);
`,
    );
    writeFileSync(join(STUBS, 'register.mjs'), `import { register } from 'node:module';\nregister('./hooks.mjs', import.meta.url);\n`);
  });
  beforeEach(() => rmSync(join(ROOT, 'out'), { recursive: true, force: true }));

  /** A run of the specimens on LIB: the docs it drew (each drawn twice, full size and as a thumbnail). */
  const run = (chip: string, args: string[] = []) => {
    writeFileSync(LIB, JSON.stringify(library(chip)));
    rmSync(CALLS, { force: true });
    const argv = [...nodeTs, '--import', pathToFileURL(join(STUBS, 'register.mjs')).href, join(PKG, 'scripts/specimens.mjs'), ...args];
    const r = spawnSync(process.execPath, argv, { cwd: PKG, encoding: 'utf8', env: { ...process.env, VO_STUDIO_PKG: PKG, VO_STUDIO_PROJECT: ROOT } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const drawn = existsSync(CALLS) ? [...new Set(readFileSync(CALLS, 'utf8').trim().split('\n'))].sort() : [];
    return { drawn, out: r.stdout };
  };

  test('a second run draws nothing; an edit to one doc draws it and the docs that draw it; --only keeps the rest', () => {
    assert.deepEqual(run('Attack').drawn, ['Lib-cp-chip', 'Lib-ly-plain', 'Lib-ly-row']);
    const again = run('Attack');
    assert.deepEqual(again.drawn, []);
    assert.match(again.out, /\(3 docs, 3 kept from earlier runs\)/);
    for (const id of ['cp-chip', 'ly-plain', 'ly-row']) assert.equal(readFileSync(join(ROOT, `out/specimens/${id}.png`), 'utf8'), `Lib-${id}`);
    assert.deepEqual(run('Hit').drawn, ['Lib-cp-chip', 'Lib-ly-row']);
    // The earlier chip's stills are gone: the folder holds this library's.
    assert.equal(readdirSync(join(ROOT, 'out/.specimens')).filter((f) => /\.(png|jpeg)$/.test(f)).length, 6);
    assert.deepEqual(run('Block', ['--only', 'ly-plain']).drawn, []);
    assert.deepEqual(run('Hit').drawn, []);
  });
});
