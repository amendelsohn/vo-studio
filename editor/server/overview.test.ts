// The homepage: the videos grouped by the folder their script is in, and the Rendered column with its master and
// preview chips, from renders' recorded inputs: a scene is judged by its picture in the master, its own render counting
// only where the master doesn't play it. Renders are faked: an mp4 in out/ and the inputs the server records when one
// finishes. On a scratch project with its own scripts and sidecar. Run: node scripts/test.mjs editor/server/overview
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';
import type { LessonDoc, Library } from '../../src/doc/types';
import { installProject } from '../../src/plugin/registry';
import { scratchDir } from './test-scratch';

// The project the server reads is the one VO_STUDIO_PROJECT names when its paths are first imported: set here, before.
const SCRATCH = scratchDir('overview');
const ROOT = SCRATCH.dir;
process.env.VO_STUDIO_PROJECT = ROOT;
const { overview, renderInputs, recordRender, madeFrom, publishChecks } = await import('./overview');
const { loadLesson } = await import('./lessons');
const { writeJson } = await import('./paths');

const OUT = join(ROOT, 'out');
const REL = 'scripts/T1 Test Video.md';
const SIDECAR = join(ROOT, 'content/videos/T1.json');
const LIB: Library = { components: {}, layouts: {}, templates: {} };
const MASTER = 'Ed-T1-Video-master';
const PREVIEW = 'Ed-T1-Video';
const SCRIPT = [
  '# T1 Test Video',
  '## S1 · Opening %%scene:opening%%\n\nSmall steps add up fast.',
  '## S2 · Ladder %%scene:ladder%%\n\nClimb the first, then rest on the second.',
  '## S3 · Recap %%scene:recap%%\n\nSo to recap.',
].join('\n\n');
const pill = (id: string) => ({ id, type: 'pill', x: 960, y: 540, w: 300, h: 80, rotation: 0, scale: 1, opacity: 1, text: 'CLIMB', tone: 'accent', size: 40 });

type Status = { id: string; title: string; dir?: string; scenes?: { id: string; rendered: string }[]; video?: { preview: string; final: string } };

const write = (rel: string, body = '# x\n\n## S1 · A %%scene:a%%\n\nWords.\n') => {
  mkdirSync(dirname(join(ROOT, rel)), { recursive: true });
  writeFileSync(join(ROOT, rel), body);
};
/** As the server leaves a render that finished: the mp4, and what it was made from. */
const render = (comp: string) => {
  writeFileSync(join(OUT, `${comp}.mp4`), 'mp4');
  recordRender(comp, renderInputs(comp, LIB));
};
/** The sidecar on disk, after `f`, as an edit in the editor saves it. */
const edit = (f: (l: LessonDoc) => void) => {
  const l = JSON.parse(readFileSync(SIDECAR, 'utf8')) as LessonDoc;
  f(l);
  writeJson(SIDECAR, l);
};
const status = () => (overview(LIB).units.flatMap((u) => u.lessons) as Status[]).find((l) => l.id === 'T1')!;
const rendered = () => Object.fromEntries(status().scenes!.map((s) => [s.id, s.rendered]));
const movePill = (id: string) => edit((l) => void (l.scenes[id].elements[0].x += 40));

after(() => SCRATCH.remove());

beforeEach(() => {
  installProject({});
  for (const d of ['scripts', 'content', 'out']) rmSync(join(ROOT, d), { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  write(REL, SCRIPT);
  const { lesson } = loadLesson('T1');
  for (const id of lesson.order) lesson.scenes[id].elements = [pill(`p-${id}`) as never];
  writeJson(SIDECAR, lesson);
});

describe('the videos, by the folder each script is in', () => {
  test('the scripts at the top first, then each folder as a series, folders and videos in number order; a video says its folder', () => {
    write('scripts/Series 10/E2 Second.md');
    write('scripts/Series 10/E10 Tenth.md');
    write('scripts/Series 2/Deep/E1 First.md');
    write('scripts/Series 2/welcome.md', '# A Proper Title\n\n## S1 · A %%scene:a%%\n\nWords.\n');
    // Never listed: an archive, and a README.
    write('scripts/_old/E9 Gone.md');
    write('scripts/README.md');
    const units = overview(LIB).units as { id: string; name: string; lessons: Status[] }[];
    assert.deepEqual(
      units.map((u) => [u.id, u.name, u.lessons.map((l) => `${l.id} ${l.title}`)]),
      [
        ['videos', 'Videos', ['T1 Test Video']],
        ['Series 2', 'Series 2', ['welcome A Proper Title']],
        ['Series 2/Deep', 'Series 2/Deep', ['E1 First']],
        ['Series 10', 'Series 10', ['E2 Second', 'E10 Tenth']],
      ],
    );
    assert.deepEqual(
      units.flatMap((u) => u.lessons.map((l) => l.dir)),
      ['', 'Series 2', 'Series 2/Deep', 'Series 10', 'Series 10'],
    );
    // A video with a script and no staging yet: its scenes are listed, nothing staged or rendered.
    const fresh = units[3].lessons[0] as unknown as { scenes: { staged: boolean; written: boolean; rendered: string }[] };
    assert.deepEqual(fresh.scenes.map((s) => [s.written, s.staged, s.rendered]), [[true, false, 'none']]);
  });

  test('the Obsidian vault is named only when the project says it has one', () => {
    assert.equal(overview(LIB).vault, null);
    installProject({ obsidianVault: 'Notes' });
    assert.equal(overview(LIB).vault, 'Notes');
    installProject({ obsidianVault: { name: 'Notes', root: 'scripts' } });
    assert.equal(overview(LIB).vault, 'Notes');
  });
});

describe('staging left behind', () => {
  test("a sidecar no script claims is named, with the script it was made for and whether its takes are there; a claimed one isn't", () => {
    assert.deepEqual(overview(LIB).left, []);
    // The script renamed to a name that gives another id: T1's staging and takes stay under T1.
    rmSync(join(ROOT, REL));
    write('scripts/How Yields Work.md', SCRIPT);
    mkdirSync(join(ROOT, 'public/vo/T1'), { recursive: true });
    assert.deepEqual(overview(LIB).left, [{ id: 'T1', script: REL, takes: true }]);
    rmSync(join(ROOT, 'public/vo'), { recursive: true, force: true });
    assert.deepEqual(overview(LIB).left, [{ id: 'T1', script: REL, takes: false }]);
  });
});

describe("the homepage's Rendered column", () => {
  test('a scene the master shows as it is stays rendered when another scene changes; the master is out of date', () => {
    render(MASTER);
    assert.deepEqual(rendered(), { opening: 'current', ladder: 'current', recap: 'current' });
    assert.deepEqual(status().video, { preview: 'none', final: 'current' });
    movePill('ladder');
    assert.deepEqual(rendered(), { opening: 'current', ladder: 'stale', recap: 'current' });
    assert.deepEqual(status().video, { preview: 'none', final: 'stale' });
    render(MASTER);
    assert.deepEqual(rendered(), { opening: 'current', ladder: 'current', recap: 'current' });
  });

  test('the preview counts for no scene: only the master does', () => {
    render(PREVIEW);
    assert.deepEqual(status().video, { preview: 'current', final: 'none' });
    assert.deepEqual(rendered(), { opening: 'none', ladder: 'none', recap: 'none' });
    render(MASTER);
    movePill('ladder');
    render(PREVIEW);
    assert.deepEqual(status().video, { preview: 'current', final: 'stale' });
    assert.deepEqual(rendered(), { opening: 'current', ladder: 'stale', recap: 'current' });
  });

  test("a scene's own render counts where the master doesn't play it, not over the master's picture of it", () => {
    render('Ed-T1-recap');
    assert.deepEqual(rendered(), { opening: 'none', ladder: 'none', recap: 'current' });
    // Left out of the master: its own render still says.
    edit((l) => void (l.video.exclude = ['recap']));
    render(MASTER);
    assert.deepEqual(rendered(), { opening: 'current', ladder: 'current', recap: 'current' });
    movePill('recap');
    assert.deepEqual(rendered(), { opening: 'current', ladder: 'current', recap: 'stale' });
    // Back in the video: the master (now out of date) never had it, so its own render still says.
    edit((l) => void (l.video.exclude = []));
    assert.equal(status().video!.final, 'stale');
    assert.deepEqual(rendered(), { opening: 'current', ladder: 'current', recap: 'stale' });
    // In the master, the master's picture of it is what counts, a newer render of its own or not.
    render(MASTER);
    movePill('ladder');
    render('Ed-T1-ladder');
    assert.deepEqual(rendered(), { opening: 'current', ladder: 'stale', recap: 'current' });
  });

  test('a heading retitled or renumbered leaves every render current: no render draws it', () => {
    render(MASTER);
    render(PREVIEW);
    const ladder = renderInputs('Ed-T1-ladder', LIB);
    // Changed outside the editor, and the sidecar saved after it, as the editor saves it.
    writeFileSync(join(ROOT, REL), SCRIPT.replace('S2 · Ladder', 'S2 · The long ladder').replace('S3 · Recap', 'S4 · Recap'));
    writeJson(SIDECAR, loadLesson('T1').lesson);
    assert.equal((JSON.parse(readFileSync(SIDECAR, 'utf8')) as LessonDoc).scenes.ladder.title, 'S2 · The long ladder');
    assert.deepEqual(rendered(), { opening: 'current', ladder: 'current', recap: 'current' });
    assert.deepEqual(status().video, { preview: 'current', final: 'current' });
    assert.equal(renderInputs('Ed-T1-ladder', LIB), ladder);
  });

  test("a master from before scenes' hashes were recorded: current while the whole master is, else out of date", () => {
    render(MASTER);
    const file = join(OUT, `${MASTER}.mp4.inputs`);
    writeFileSync(file, `${readFileSync(file, 'utf8').split('\n')[0]}\n`);
    assert.deepEqual(rendered(), { opening: 'current', ladder: 'current', recap: 'current' });
    movePill('ladder');
    assert.deepEqual(rendered(), { opening: 'stale', ladder: 'stale', recap: 'stale' });
    assert.equal(status().video!.final, 'stale');
    // From before any inputs were recorded.
    rmSync(file);
    assert.deepEqual(rendered(), { opening: 'stale', ladder: 'stale', recap: 'stale' });
    assert.equal(status().video!.final, 'stale');
  });

  test("a composition is its own video's: T1's master is not read for a video whose id only starts with T1", () => {
    write('scripts/T1-L2 Other.md', SCRIPT.replace('T1 Test Video', 'T1-L2 Other'));
    writeJson(join(ROOT, 'content/videos/T1-L2.json'), loadLesson('T1-L2').lesson);
    render('Ed-T1-L2-Video-master');
    const other = (overview(LIB).units.flatMap((u) => u.lessons) as Status[]).find((l) => l.id === 'T1-L2')!;
    assert.deepEqual(other.video, { preview: 'none', final: 'current' });
    assert.deepEqual(status().video, { preview: 'none', final: 'none' });
    assert.equal(renderInputs('Ed-Nope-Video', LIB), null);
  });
});

describe('what a render is recorded as made from', () => {
  test('inputs that held from start to end are recorded as they are', () => {
    assert.deepEqual(madeFrom(['h\na 1\nb 2', 'h\na 1\nb 2', 'h\na 1\nb 2']), { inputs: 'h\na 1\nb 2', edited: null });
  });
  test('a scene edited while it rendered gets a hash that never matches, and is named; the scenes nobody touched keep theirs', () => {
    const r = madeFrom(['h\na 1\nb 2', 'h2\na 1\nb 3', 'h2\na 1\nb 3']);
    assert.deepEqual(r.edited, ['b']);
    assert.deepEqual(r.inputs?.split('\n'), ['edited-while-it-rendered', 'a 1', 'b edited-while-it-rendered']);
  });
});

describe('what the master would carry that a published video should not', () => {
  test('a line per kind naming the scenes: left out, nothing staged, no take; and the outro off in a project whose videos end on one', () => {
    edit((l) => {
      l.video.exclude = ['recap'];
      l.scenes.ladder.elements = [];
    });
    const { lesson, script } = loadLesson('T1');
    assert.deepEqual(publishChecks(lesson, script), ['Left out of the video: S3 · Recap.', 'Nothing staged: S2 · Ladder.', 'No take: S1 · Opening, S2 · Ladder.']);
    installProject({ outro: 'test.outro' });
    assert.equal(publishChecks(lesson, script)[0], "The outro is off: this project's videos end on test.outro.");
    lesson.video.outro = 'test.outro';
    assert.ok(!publishChecks(lesson, script).some((c) => c.startsWith('The outro')));
  });
});
