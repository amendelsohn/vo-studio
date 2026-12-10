// Takes and their alignments as the server reads them: the homepage's Voiced column, what a take's scene read when it
// was recorded, and an alignment that finished after its page closed. And the Staged column, for staging that waits on
// a cue the VO doesn't have. On a scratch project with its own scripts, sidecar and takes.
// Run: node scripts/test.mjs editor/server/voice
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { dirname, join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { LessonDoc, SceneAudio } from '../../src/doc/types';
import { readKey } from '../shared/sync';
import { DEFAULT_CHAIN, type VoChain } from '../shared/vo-chain';
import { scratchDir } from './test-scratch';

const SCRATCH = scratchDir('voice');
const ROOT = SCRATCH.dir;
const REL = 'scripts/T1 Test Video.md';
const SIDECAR = join(ROOT, 'content/videos/T1.json');
const VO = join(ROOT, 'public/vo/T1');

const KEPT = 'Every step you take is about three.';
const MOVED = 'A step on your path can rise, turn or stall.';
const LADDER = 'Climb the first, then rest on the second.';
const script = (s1: string, s2: string) => `# T1 Test Video\n\n## S1 · Opening %%scene:opening%%\n\n${s1}\n\n## S2 · Ladder %%scene:ladder%%\n\n${s2}\n`;
/** The take of S1 as the aligner wrote it, when S1 still had both sentences. */
const WORDS = {
  engine: 'qwen',
  duration: 8,
  words: `${KEPT} ${MOVED}`.split(' ').map((w, k) => ({ word: w.replace(/[.,]/g, ''), start: 0.4 + k * 0.4, end: 0.7 + k * 0.4 })),
};

type Status = { units: { lessons: { id: string; scenes?: { id: string; voiced: string; staged: boolean; waiting?: string[]; starting?: string[]; later?: { cues: string[]; scene: string; twice?: true }[] }[] }[] }[] };
let loadLesson: (id: string) => { lesson: LessonDoc };
let overview: (lib: unknown) => Status;
let sync: () => LessonDoc;
let srv: Server;

const write = (rel: string, text: string) => {
  mkdirSync(dirname(join(ROOT, rel)), { recursive: true });
  writeFileSync(join(ROOT, rel), text);
};
const scenes = () =>
  overview({ components: {}, layouts: {}, templates: {} })
    .units.flatMap((u) => u.lessons)
    .find((l) => l.id === 'T1')!.scenes!;
const voiced = () => Object.fromEntries(scenes().map((s) => [s.id, s.voiced]));

before(async () => {
  // The server takes its project when its paths are first imported: named here, before.
  process.env.VO_STUDIO_PROJECT = ROOT;
  // An importer whose video is titled with the text it is given.
  write('vo-studio.config.ts', "export default { plugins: [{ name: 'imp', server: './imp.server.ts' }] };\n");
  // Its staging: a text with no words, and something that is no element.
  write('imp.server.ts', "export default { importers: [{ id: 'imp.title', label: 'Title', run: async ({ text }) => ({ title: text, markdown: '## S1 · One %%scene:one%%\\n\\nHello.\\n', scenes: { one: { elements: [{ id: 'x1', type: 'text', x: 100 }, { nope: 1 }] } } }) }] };\n");
  ({ loadLesson } = await import('./lessons'));
  const { handle } = await import('./api');
  srv = createServer((q, r) => void handle(q, r).then((ok: boolean) => ok || ((r.statusCode = 404), r.end())));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  ({ overview } = (await import('./overview')) as unknown as { overview: (lib: unknown) => Status });
  const { writeJson } = await import('./paths');
  // What `vo-studio sync T1` does.
  sync = () => {
    const { lesson } = loadLesson('T1');
    writeJson(SIDECAR, lesson);
    return lesson;
  };
});

after(() => {
  srv?.close();
  SCRATCH.remove();
});

beforeEach(() => {
  rmSync(join(ROOT, 'scripts'), { recursive: true, force: true });
  rmSync(join(ROOT, 'content'), { recursive: true, force: true });
  rmSync(VO, { recursive: true, force: true });
  write(REL, script(`${KEPT} ${MOVED}`, LADDER));
  mkdirSync(VO, { recursive: true });
  writeFileSync(join(VO, 'opening.m4a'), 'take');
  writeFileSync(join(VO, 'opening.words.json'), JSON.stringify(WORDS));
  const lesson = sync();
  lesson.scenes.opening.audio = { src: 'vo/T1/opening.m4a', duration: 8, take: '2026-10-10T10-52-42-718Z', words: 'vo/T1/opening.words.json' };
  writeFileSync(SIDECAR, JSON.stringify(lesson));
  sync();
});

describe("the homepage's Voiced column", () => {
  test('a take timed by its alignment is aligned', () => {
    assert.equal(JSON.parse(readFileSync(SIDECAR, 'utf8')).scenes.opening.timing.source, 'aligned');
    assert.deepEqual(voiced(), { opening: 'aligned', ladder: 'none' });
  });
  test('a take recorded for words its scene has since lost (a paragraph moved to the next scene) is stale', () => {
    const lesson = JSON.parse(readFileSync(SIDECAR, 'utf8')) as LessonDoc;
    lesson.scenes.opening.audio!.read = readKey(`${KEPT} ${MOVED}`);
    writeFileSync(SIDECAR, JSON.stringify(lesson));
    assert.deepEqual(voiced(), { opening: 'aligned', ladder: 'none' });
    write(REL, script(KEPT, `${MOVED}\n\n${LADDER}`));
    assert.deepEqual(voiced(), { opening: 'stale', ladder: 'none' });
  });
  test('a take whose alignment is not used (it still has a paragraph moved to the next scene) is a take, not aligned', () => {
    write(REL, script(KEPT, `${MOVED}\n\n${LADDER}`));
    const opening = sync().scenes.opening;
    assert.equal(opening.timing.matchRate, 1);
    assert.equal(opening.timing.source, 'recorded');
    assert.match(opening.timing.problems?.[0] ?? '', /^the take has 10 words in a row the script doesn't \("A step on your path…"\)/);
    assert.deepEqual(voiced(), { opening: 'take', ladder: 'none' });
  });
});

describe('an alignment that finished after the page that asked for it closed', () => {
  /** The sidecar as that page left it: the take in use, put there before it was aligned. */
  const unapplied = (audio: SceneAudio | null = { src: 'vo/T1/opening.m4a', duration: 8, take: '2026-10-10T10-52-46-316Z' }) => {
    const lesson = JSON.parse(readFileSync(SIDECAR, 'utf8')) as LessonDoc;
    if (audio) lesson.scenes.opening.audio = audio;
    else delete lesson.scenes.opening.audio;
    writeFileSync(SIDECAR, JSON.stringify(lesson));
  };
  test('is taken up when the video is next read: the scene is timed to it', () => {
    unapplied();
    const { opening } = loadLesson('T1').lesson.scenes;
    assert.equal(opening.audio?.words, 'vo/T1/opening.words.json');
    assert.equal(opening.timing.source, 'aligned');
  });
  test("not a words file that can't be read: the take stays timed by its length, with nothing to report", () => {
    writeFileSync(join(VO, 'opening.words.json'), '{"words": [');
    unapplied();
    const { opening } = loadLesson('T1').lesson.scenes;
    assert.equal(opening.audio?.words, undefined);
    assert.equal(opening.timing.source, 'recorded');
    assert.equal(opening.timing.problems, undefined);
  });
  test('not onto a scene with no take in use: Detach take leaves the files where they were', () => {
    unapplied(null);
    const { opening } = loadLesson('T1').lesson.scenes;
    assert.equal(opening.audio, undefined);
    assert.equal(opening.timing.source, 'clock');
  });
});

describe("the homepage's Staged column", () => {
  const CUED = 'Climb the %%cue:first%%first, then %%cue:rest%%rest on the second.';
  /** S2 staged: a pill on @rest, and one on @first whose cue the camera waits on too. */
  const stage = () => {
    const lesson = JSON.parse(readFileSync(SIDECAR, 'utf8')) as LessonDoc;
    const pill = (id: string, cue: string) => ({ id, type: 'pill', x: 960, y: 540, w: 200, h: 80, rotation: 0, scale: 1, opacity: 1, text: id, enter: { cue, preset: 'pop' } });
    lesson.scenes.ladder.elements = [pill('a', 'rest'), pill('b', 'first')] as never;
    lesson.scenes.ladder.camera = [{ id: 'cam', cue: 'first', x: 960, y: 540, zoom: 1.5 }];
    writeFileSync(SIDECAR, JSON.stringify(lesson));
  };
  test('staging timed to cues its VO has is staged', () => {
    write(REL, script(`${KEPT} ${MOVED}`, CUED));
    stage();
    assert.deepEqual(scenes().map((s) => [s.id, s.staged, s.waiting]), [['opening', false, undefined], ['ladder', true, undefined]]);
  });
  test('staging waiting on a cue its VO lost (a paragraph moved out) says which', () => {
    write(REL, script(`${KEPT} ${MOVED}`, 'Climb the first, then %%cue:rest%%rest on the second.'));
    stage();
    const ladder = () => scenes().find((s) => s.id === 'ladder');
    assert.deepEqual([ladder()?.waiting, ladder()?.starting], [['first'], ['first']]);
    // Only the camera waits on @first: it moves there, so @first is still the scene's own.
    const lesson = JSON.parse(readFileSync(SIDECAR, 'utf8')) as LessonDoc;
    lesson.scenes.ladder.elements = lesson.scenes.ladder.elements.filter((e) => e.enter?.cue !== 'first');
    writeFileSync(SIDECAR, JSON.stringify(lesson));
    assert.deepEqual([ladder()?.waiting, ladder()?.starting], [['first'], ['first']]);
    // Only a pulse: nothing comes on or moves the camera there, and no scene after places it.
    lesson.scenes.ladder.camera = [];
    lesson.scenes.ladder.elements[0].pulses = [{ cue: 'first', kind: 'pop' }];
    writeFileSync(SIDECAR, JSON.stringify(lesson));
    assert.deepEqual([ladder()?.waiting, ladder()?.starting, ladder()?.later], [['first'], undefined, undefined]);
  });
  test("staging timed to a cue the next scene's VO places says so, and which scene's Merge into previous places it", () => {
    // S1's title leaves at @rest and pulses at @first, as a split leaves what stayed.
    write(REL, script(KEPT, CUED));
    const lesson = JSON.parse(readFileSync(SIDECAR, 'utf8')) as LessonDoc;
    const title = { id: 't', type: 'pill', x: 960, y: 540, w: 200, h: 80, rotation: 0, scale: 1, opacity: 1, text: 't', exit: { cue: 'rest', preset: 'fade' }, pulses: [{ cue: 'first', kind: 'pop' }] };
    lesson.scenes.opening.elements = [title] as never;
    writeFileSync(SIDECAR, JSON.stringify(lesson));
    const opening = scenes().find((s) => s.id === 'opening');
    assert.deepEqual([opening?.waiting, opening?.starting, opening?.later], [['rest', 'first'], undefined, [{ cues: ['rest', 'first'], scene: 'S2' }]]);
  });
});

describe('what a take read, kept beside it', () => {
  const H = { 'X-Vo-Studio-Editor': '1' };
  type Res = { status: number; error?: string; id?: string; read?: string; takes?: { id: string; read?: string; current?: boolean }[] };
  const api = async (method: string, path: string, body?: Buffer): Promise<Res> => {
    const r = await fetch(`http://127.0.0.1:${(srv.address() as { port: number }).port}${path}`, {
      method,
      headers: { ...H, ...(body ? { 'Content-Type': 'audio/wav' } : {}) },
      body: body ? new Uint8Array(body) : undefined,
    });
    return { status: r.status, ...((await r.json()) as Omit<Res, 'status'>) };
  };
  /** `n` samples of silence at 8 kHz, as a WAV file. */
  const wav = (n: number) => {
    const b = Buffer.alloc(44 + n * 2);
    b.write('RIFF', 0);
    b.writeUInt32LE(36 + n * 2, 4);
    b.write('WAVEfmt ', 8);
    b.writeUInt32LE(16, 16);
    b.writeUInt16LE(1, 20);
    b.writeUInt16LE(1, 22);
    b.writeUInt32LE(8000, 24);
    b.writeUInt32LE(16000, 28);
    b.writeUInt16LE(2, 32);
    b.writeUInt16LE(16, 34);
    b.write('data', 36);
    b.writeUInt32LE(n * 2, 40);
    return b;
  };
  test('an upload keeps the key it was sent with: the take list has it, Use hands it to the scene, delete takes it away', async () => {
    const key = readKey(LADDER);
    const up = await api('POST', `/api/audio/T1/ladder?read=${key}`, wav(4000));
    assert.equal(up.status, 200, String(up.error));
    assert.equal(up.read, key);
    const plain = await api('POST', '/api/audio/T1/ladder?read=not%20a%20key', wav(8000));
    assert.equal(plain.read, undefined);
    const { takes } = await api('GET', '/api/takes/T1/ladder');
    assert.deepEqual(takes?.map((t) => t.read), [key, undefined]);
    assert.equal((await api('POST', `/api/takes/T1/ladder/${up.id}/use`)).read, key);
    assert.equal((await api('POST', `/api/takes/T1/ladder/${plain.id}/use`)).read, undefined);
    assert.equal((await api('DELETE', `/api/takes/T1/ladder/${up.id}`)).status, 200);
    assert.equal(existsSync(join(VO, 'takes', `ladder.${up.id}.read`)), false);
  });
  test('an upload is kept as it came, beside what the VO chain made of it, and goes when the take goes', async () => {
    const up = await api('POST', '/api/audio/T1/ladder', wav(4000));
    assert.equal(up.status, 200, String(up.error));
    const orig = join(VO, 'takes', `ladder.${up.id}.orig.wav`);
    assert.deepEqual(readFileSync(orig), wav(4000));
    assert.ok(existsSync(join(VO, 'takes', `ladder.${up.id}.m4a`)));
    assert.equal((await api('DELETE', `/api/takes/T1/ladder/${up.id}`)).status, 200);
    assert.equal(existsSync(orig), false);
  });
  test("a take ffprobe can't read is listed at no length, can't be put in use, and leaves the one in use as it was", async () => {
    const good = await api('POST', '/api/audio/T1/ladder', wav(4000));
    assert.equal((await api('POST', `/api/takes/T1/ladder/${good.id}/use`)).status, 200);
    const before = readFileSync(join(VO, 'ladder.m4a'));
    const id = '2026-01-01T00-00-00-000Z';
    writeFileSync(join(VO, 'takes', `ladder.${id}.m4a`), 'cut short');
    const { status, takes } = (await api('GET', '/api/takes/T1/ladder')) as { status: number; takes: { id: string; duration: number }[] };
    assert.equal(status, 200);
    assert.equal(takes.find((t) => t.id === id)?.duration, 0);
    assert.equal((await api('POST', `/api/takes/T1/ladder/${id}/use`)).status, 400);
    assert.deepEqual(readFileSync(join(VO, 'ladder.m4a')), before);
    assert.equal((await api('DELETE', `/api/takes/T1/ladder/${id}`)).status, 200);
  });
  test('a recording sent twice is two takes alike: either can be deleted, and the last of them, in use, not', async () => {
    const a = await api('POST', '/api/audio/T1/ladder', wav(4000));
    const b = await api('POST', '/api/audio/T1/ladder', wav(4000));
    assert.equal((await api('POST', `/api/takes/T1/ladder/${b.id}/use`)).status, 200);
    assert.deepEqual((await api('GET', '/api/takes/T1/ladder')).takes?.map((t) => t.current), [true, true]);
    assert.equal((await api('DELETE', `/api/takes/T1/ladder/${a.id}`)).status, 200);
    assert.equal((await api('DELETE', `/api/takes/T1/ladder/${b.id}`)).status, 409);
  });
  test('VO effects settings that are not valid JSON are named, and a recording sent leaves nothing behind', async () => {
    writeFileSync(join(ROOT, 'content/vo-chain.json'), '<<<<<<< HEAD\n');
    const r = await api('POST', '/api/audio/T1/ladder', wav(4000));
    assert.match(String(r.error), /^content\/vo-chain\.json, the VO effects settings, is not valid JSON/);
    assert.deepEqual(readdirSync(join(VO, 'takes')), []);
  });
  test("an upload ffmpeg can't read leaves nothing behind", async () => {
    const bad = await api('POST', '/api/audio/T1/ladder', Buffer.from('not audio'));
    assert.equal(bad.status, 400);
    assert.match(String(bad.error), /ffmpeg could not read the take/);
    assert.deepEqual(readdirSync(join(VO, 'takes')), []);
  });
});

describe('the sound settings', () => {
  type Info = { status: number; error?: string; chain: VoChain; presets: { name: string }[]; takes: number; stale: number; made?: unknown[] };
  const call = async <T = Info>(method: string, path: string, body?: unknown, type = 'application/json'): Promise<T & { status: number }> => {
    const r = await fetch(`http://127.0.0.1:${(srv.address() as { port: number }).port}${path}`, {
      method,
      headers: { 'X-Vo-Studio-Editor': '1', ...(body !== undefined ? { 'Content-Type': type } : {}) },
      body: body === undefined ? undefined : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
    });
    return { status: r.status, ...((await r.json()) as T) };
  };
  /** Half a second of a 220 Hz tone at 48 kHz, as a WAV file: `amp` of 32768, squared off at full scale over it, then
   *  turned down by `gain` as a system input volume would. */
  const tone = (amp = 3000, gain = 1) => {
    const n = 24000;
    const b = Buffer.alloc(44 + n * 2);
    b.write('RIFF', 0);
    b.writeUInt32LE(36 + n * 2, 4);
    b.write('WAVEfmt ', 8);
    b.writeUInt32LE(16, 16);
    b.writeUInt16LE(1, 20);
    b.writeUInt16LE(1, 22);
    b.writeUInt32LE(48000, 24);
    b.writeUInt32LE(96000, 28);
    b.writeUInt16LE(2, 32);
    b.writeUInt16LE(16, 34);
    b.write('data', 36);
    b.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(gain * Math.max(-32768, Math.min(32767, Math.round(amp * Math.sin((2 * Math.PI * 220 * i) / 48000))))), 44 + i * 2);
    return b;
  };
  test('with none saved, takes go through preset B; a saved change leaves them made with other settings until Apply', async () => {
    assert.deepEqual((await call('GET', '/api/sound/T1')).chain, DEFAULT_CHAIN);
    assert.equal((await call('POST', '/api/audio/T1/ladder', tone(), 'audio/wav')).status, 200);
    assert.deepEqual(await call('GET', '/api/sound/T1').then((r) => [r.takes, r.stale]), [1, 0]);
    const saved = await call('PUT', '/api/sound/T1', { chain: { ...DEFAULT_CHAIN, denoise: { on: false } }, presets: [] });
    assert.deepEqual(saved.chain.denoise, { on: false, db: DEFAULT_CHAIN.denoise.db });
    assert.equal(saved.stale, 1);
    assert.deepEqual(JSON.parse(readFileSync(join(ROOT, 'content/vo-chain.json'), 'utf8')).chain, saved.chain);
    const applied = await call('POST', '/api/sound/T1/apply');
    assert.equal(applied.made?.length, 1);
    assert.equal((await call('GET', '/api/sound/T1')).stale, 0);
  });
  test("a take whose recording can't be read is named, and Apply makes the rest", async () => {
    type Up = { id: string };
    const a = await call<Up>('POST', '/api/audio/T1/ladder', tone(), 'audio/wav');
    const b = await call<Up>('POST', '/api/audio/T1/ladder', tone(), 'audio/wav');
    await call('PUT', '/api/sound/T1', { chain: { ...DEFAULT_CHAIN, denoise: { on: false } }, presets: [] });
    writeFileSync(join(VO, 'takes', `ladder.${a.id}.orig.wav`), 'not audio');
    const applied = await call<{ made: { id: string }[]; failed: { id: string; error: string }[] }>('POST', '/api/sound/T1/apply');
    assert.equal(applied.status, 200, JSON.stringify(applied));
    assert.deepEqual([applied.made.map((t) => t.id), applied.failed.map((t) => t.id)], [[b.id], [a.id]]);
    assert.equal((await call('GET', '/api/sound/T1')).stale, 1);
    assert.deepEqual(readdirSync(join(VO, 'takes')).filter((f) => f.includes('.part.')), []);
  });
  test("a take in use with no takes kept (a clone's) joins them as made by the settings saved, and Apply won't treat it twice", async () => {
    const up = await call<{ id: string }>('POST', '/api/audio/T1/ladder', tone(), 'audio/wav');
    assert.equal((await call('POST', `/api/takes/T1/ladder/${up.id}/use`)).status, 200);
    const inUse = readFileSync(join(VO, 'ladder.m4a'));
    rmSync(join(VO, 'takes'), { recursive: true });
    assert.equal((await call<{ takes: unknown[] }>('GET', '/api/takes/T1/ladder')).takes.length, 1);
    assert.equal((await call('GET', '/api/sound/T1')).stale, 0);
    await call('PUT', '/api/sound/T1', { chain: { ...DEFAULT_CHAIN, denoise: { on: false } }, presets: [] });
    const applied = await call<{ made: unknown[]; failed: { scene: string; error: string }[] }>('POST', '/api/sound/T1/apply');
    assert.deepEqual(applied.made, []);
    assert.deepEqual(applied.failed.map((t) => t.scene), ['ladder']);
    assert.match(applied.failed[0].error, /original recording isn't in this copy of the project/);
    assert.ok(readFileSync(join(VO, 'ladder.m4a')).equals(inUse), 'the take in use was treated again');
  });
  test("what is saved is brought into range, and a saved preset can't take a built-in one's name", async () => {
    const r = await call('PUT', '/api/sound/T1', {
      chain: { ...DEFAULT_CHAIN, compressor: { ...DEFAULT_CHAIN.compressor, ratio: 99, attack: 'fast' } },
      presets: [{ name: 'Untreated room (B)', chain: {} }, { name: ' Mine ', chain: {} }],
    });
    assert.equal(r.chain.compressor.ratio, 10);
    assert.equal(r.chain.compressor.attack, DEFAULT_CHAIN.compressor.attack);
    assert.deepEqual(r.presets.map((p) => p.name), ['Mine']);
  });
  test("a take's level is measured on the recording as it came, before the chain levels it, listed with the take, and goes with it", async () => {
    type Up = { id: string; level?: { peak: number; clips: number } };
    const up = await call<Up>('POST', '/api/audio/T1/ladder', tone(), 'audio/wav');
    assert.equal(up.status, 200);
    assert.ok(Math.abs((up.level?.peak ?? 0) - 3000 / 32768) < 0.001, `peak ${up.level?.peak}`);
    assert.equal(up.level?.clips, 0);
    const hot = await call<Up>('POST', '/api/audio/T1/ladder', tone(40000), 'audio/wav');
    assert.ok((hot.level?.peak ?? 0) > 0.999, `peak ${hot.level?.peak}`);
    // Clipped on every crest, a few milliseconds apart: one long clip.
    assert.equal(hot.level?.clips, 1);
    // Clipped, then turned down 5 dB after: the crests are cut flat under full scale.
    const down = await call<Up>('POST', '/api/audio/T1/ladder', tone(40000, 10 ** (-5 / 20)), 'audio/wav');
    assert.ok(Math.abs((down.level?.peak ?? 0) - 10 ** (-5 / 20)) < 0.001, `peak ${down.level?.peak}`);
    assert.equal(down.level?.clips, 1);
    const { takes } = await call<{ takes: Up[] }>('GET', '/api/takes/T1/ladder');
    assert.deepEqual(
      takes.filter((t) => t.id === up.id || t.id === hot.id).map((t) => t.level?.clips),
      [0, 1],
    );
    assert.equal((await call('DELETE', `/api/takes/T1/ladder/${hot.id}`)).status, 200);
    assert.equal(existsSync(join(VO, 'takes', `ladder.${hot.id}.level.json`)), false);
  });
  test('a preview is the take through the settings beside the recording levelled, as files the page can play', async () => {
    const up = await call<{ id: string }>('POST', '/api/audio/T1/ladder', tone(), 'audio/wav');
    const p = await call<{ processed: { src: string; lufs: number }; raw: { src: string; lufs: number } }>('POST', '/api/sound/preview', { lesson: 'T1', scene: 'ladder', take: up.id, chain: DEFAULT_CHAIN });
    assert.equal(p.status, 200);
    for (const c of [p.processed, p.raw]) {
      assert.match(c.src, /^\/out\/vo-preview\/[0-9a-f]{16}\.wav$/);
      // The player has no editor header: these come from the file server, not the API.
      const r = await fetch(`http://127.0.0.1:${(srv.address() as { port: number }).port}${c.src}`);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('content-type'), 'audio/wav');
    }
    assert.ok(Math.abs(p.processed.lufs - p.raw.lufs) < 0.5, `${p.processed.lufs} against ${p.raw.lufs}`);
    // Asked for again and again at once, as the dialog does while the settings move: each answer comes, none a 500.
    const again = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => call('POST', '/api/sound/preview', { lesson: 'T1', scene: 'ladder', take: up.id, chain: { ...DEFAULT_CHAIN, loudness: { lufs: -15 - (n % 2) } } })));
    assert.deepEqual(again.map((a) => a.status), [200, 200, 200, 200, 200, 200]);
    assert.equal((await call('POST', '/api/sound/preview', { lesson: 'T1', scene: 'ladder', take: '2026-01-01T00-00-00-000Z', chain: DEFAULT_CHAIN })).status, 404);
  });
});

describe('a new video', () => {
  test("can't take an id that differs from another's only in case: on macOS and Windows they would share files", async () => {
    const r = await fetch(`http://127.0.0.1:${(srv.address() as { port: number }).port}/api/lessons`, {
      method: 'POST',
      headers: { 'X-Vo-Studio-Editor': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 't1', title: 'Another' }),
    });
    assert.equal(r.status, 409);
    assert.match(((await r.json()) as { error: string }).error, /a video with the id T1 exists/);
  });
  test('a title that opens with a number keeps it, and its id is the title, not the number; one that opens with a code is that id', async () => {
    const made: string[] = [];
    try {
      for (const [typed, id, title] of [['5 Mistakes New Investors Make'], ['5 Ways to Save'], ['3D Printing Basics'], ['3-Day Weekend'], ['E12 Intro', 'E12', 'Intro'], ['2024-03 Recap', '2024-03', 'Recap']]) {
        const r = await fetch(`http://127.0.0.1:${(srv.address() as { port: number }).port}/api/lessons`, {
          method: 'POST',
          headers: { 'X-Vo-Studio-Editor': '1', 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: typed }),
        });
        const body = (await r.json()) as { id: string; title: string; script: string; error?: string };
        assert.equal(r.status, 200, body.error ?? '');
        made.push(body.script);
        if (id) assert.equal(body.id, id);
        assert.equal(body.title, title ?? typed);
        assert.match(readFileSync(join(ROOT, body.script), 'utf8'), new RegExp(`^# ${title ?? typed}\n`));
        assert.equal(loadLesson(body.id).lesson.title, title ?? typed);
      }
    } finally {
      for (const f of made) rmSync(join(ROOT, f), { force: true });
    }
  });
  test("an import is held to a new video's checks: an id another has in another case, an id no file can hold", async () => {
    const imp = async (body: object) => {
      const r = await fetch(`http://127.0.0.1:${(srv.address() as { port: number }).port}/api/import/imp.title`, {
        method: 'POST',
        headers: { 'X-Vo-Studio-Editor': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: r.status, ...((await r.json()) as { lesson?: string; script?: string; error?: string }) };
    };
    const t1 = await imp({ text: 'Another', videoId: 't1' });
    assert.equal(t1.status, 409, t1.error ?? '');
    assert.match(t1.error!, /a video with the id T1 exists/);
    assert.equal((await imp({ text: 'Another', videoId: 'a b' })).status, 400);
    const ok = await imp({ text: 'Rates: a primer?' });
    try {
      assert.equal(ok.status, 200, ok.error ?? '');
      assert.equal(ok.script, 'scripts/Rates- a primer-.md');
      // An element is filled in from a fresh one of its type, keeping what the importer gave; what is no element is left out.
      const [el, ...rest] = loadLesson(ok.lesson!).lesson.scenes.one.elements as unknown as Record<string, unknown>[];
      assert.deepEqual([el.id, el.type, el.x, el.y, el.text, rest.length], ['x1', 'text', 100, 540, 'Text', 0]);
    } finally {
      if (ok.script) rmSync(join(ROOT, ok.script), { force: true });
    }
  });
});

describe('an export', () => {
  test('says where the editor serves each file it wrote, so the page can link to it', async () => {
    const r = await fetch(`http://127.0.0.1:${(srv.address() as { port: number }).port}/api/export/subtitles.srt/T1`, {
      method: 'POST',
      headers: { 'X-Vo-Studio-Editor': '1', 'Content-Type': 'application/json' },
      body: '{}',
    });
    const body = (await r.json()) as { files: string[]; urls: (string | null)[]; error?: string };
    assert.equal(r.status, 200, JSON.stringify(body));
    assert.deepEqual(body, { files: ['out/export/T1/T1.srt'], urls: ['/out/export/T1/T1.srt'] });
  });
});

describe('a file served from public/', () => {
  test('a Range past either end is cut to the file, as RFC 9110 has it; one that starts past it is refused', async () => {
    mkdirSync(join(ROOT, 'public'), { recursive: true });
    writeFileSync(join(ROOT, 'public/range.bin'), '0123456789');
    try {
      const get = async (range: string) => {
        const r = await fetch(`http://127.0.0.1:${(srv.address() as { port: number }).port}/range.bin`, { headers: { Range: range }, signal: AbortSignal.timeout(3000) });
        return [r.status, r.headers.get('content-range'), await r.text()];
      };
      assert.deepEqual(await get('bytes=-99'), [206, 'bytes 0-9/10', '0123456789']);
      assert.deepEqual(await get('bytes=4-99'), [206, 'bytes 4-9/10', '456789']);
      assert.deepEqual(await get('bytes=-3'), [206, 'bytes 7-9/10', '789']);
      assert.deepEqual(await get('bytes=10-'), [416, 'bytes */10', '']);
    } finally {
      rmSync(join(ROOT, 'public/range.bin'), { force: true });
    }
  });
});
