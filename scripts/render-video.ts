/**
 * A video's stitched cut, rendered in chunks and joined (scripts/lib/chunks.ts says how it is cut and what each chunk's key
 * covers).
 *
 *   vo-studio render <video> [--master] [--scene <id>] [--out file.mp4] [--fresh]
 *
 * which runs this file with the composition: Ed-<Video>-Video, or Ed-<Video>-Video-master for the master. The editor's
 * Render runs it too. A scene's composition (Ed-<Video>-<scene>) renders with no chunks kept (renderScene).
 *
 * Writes out/<comp>.mp4 unless told where. Chunks are kept in out/.chunks/<comp>/, by key:
 *
 * - Parallel: BROWSERS browsers (render-settings.ts) draw chunks at once, each taking the next one to draw, longest
 *   first. A chunk longer than its share of them (an edit to one scene leaves a few to draw) is drawn in parts at
 *   once, joined into the chunk when the last is drawn.
 * - Fault tolerant: a chunk that fails renders again with a new browser, up to three tries, before the render fails.
 *   The chunks it finished are kept, so the next render starts where it stopped.
 * - Incremental: a chunk whose key is already there isn't rendered again. An edit to one scene renders that scene's
 *   chunks and the transitions on either side.
 * - Lossless join: each chunk is an h264 MPEG-TS stream and a WAV of its sound, exactly 48000/fps samples a frame,
 *   so the video joins without re-encoding and the sound without a click at a seam; the sound is encoded to AAC once,
 *   and kept by what it sounds like, so a render that changed only what the video shows copies it.
 *
 * --fresh renders every chunk again: for a file in public/ changed under the same name between two renders that the
 * comparison with the last run's missed (it compares sizes and change times).
 *
 * Like the editor's renders, it refuses a video out of step with its script or with render errors. A render from
 * here isn't recorded as current on the editor's homepage; one from the editor's Render is.
 *
 * Its output is the editor's job log: "Rendered <frames>/<total>" lines (frames kept from earlier renders count as
 * rendered), "Encoded <frames>/<total>" while the join runs, and, once the file is whole, "+ <file> <size>". Runs under
 * tsx.
 */
import { bundle } from '@remotion/bundler';
import { makeCancelSignal, openBrowser, renderMedia, selectComposition } from '@remotion/renderer';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { BROWSERS, CONCURRENCY, GL, browserOptions, openChrome } from '../render-settings';
import { lessonOfComp, sceneComp, videoComp } from '../src/doc/comp-id';
import type { DocVideoProps } from '../src/doc/DocVideo';
import { lint, lintVideos } from '../editor/server/lint';
import { listLessons, loadLesson, unreadableContent } from '../editor/server/lessons';
import { OUT, PUBLIC } from '../editor/server/paths';
import { ensureProjectDirs, loadProject } from '../editor/server/project';
import { bundleCodeHash, bundleOptions } from './lib/bundler';
import { lessonInStep } from '../editor/server/storyboard';
import { aacCoder } from '../editor/server/vo-chain';
import { ENCODE, assetStamps, changedAssets, planChunks, sha256, type Chunk } from './lib/chunks';
import { runDir } from './lib/run-dir.mjs';

/**
 * Tries a chunk gets, each after the first with a new browser and half the tabs. Chrome's "ran out of memory or disk
 * space" is its GPU process killed over a screenshot it couldn't hand back, and on a machine deep in swap it comes back
 * at 6 tabs within seconds while 3 render on. The render keeps the fewer tabs after that.
 */
const TRIES = 3;

/**
 * The fewest frames a part of a chunk is drawn in. A render with little to draw (an edit to one scene) splits a chunk
 * longer than its share of the browsers into parts they draw at once; each costs about half a second to start.
 */
const MIN_PART = 120;

type Browser = Awaited<ReturnType<typeof openBrowser>>;

const usage = (why: string): never => {
  console.error(`render-video: ${why} (usage: vo-studio render <video> [--master] [--scene <id>] [--out file.mp4] [--fresh])`);
  process.exit(2);
};

/** A process still running: kill(pid, 0) sends nothing, and fails for one that isn't (EPERM is one that is). */
const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/** A WAV's format chunk and its sound: the data chunk's bytes. */
const readWav = (file: string): { fmt: Buffer | null; data: Buffer | null } => {
  const b = readFileSync(file);
  let fmt: Buffer | null = null;
  for (let at = 12; at + 8 <= b.length; ) {
    const id = b.toString('latin1', at, at + 4);
    const size = b.readUInt32LE(at + 4);
    if (id === 'fmt ') fmt = b.subarray(at + 8, at + 8 + size);
    // A data chunk's size is all of the file after it when ffmpeg couldn't seek back to write it (0 or 0xFFFFFFFF).
    if (id === 'data') return { fmt, data: b.subarray(at + 8, size && size !== 0xffffffff ? at + 8 + size : b.length) };
    at += 8 + size + (size % 2);
  }
  return { fmt, data: null };
};

/** A WAV's length in samples a channel: what the chunk's sound covers. */
const wavSamples = (file: string): number => {
  const { fmt, data } = readWav(file);
  return fmt && data ? Math.floor(data.length / ((fmt.readUInt16LE(2) * fmt.readUInt16LE(14)) / 8)) : -1;
};

/** The sound of `files` one after another, as one WAV in `out`: they are parts of one chunk, in one format. */
const joinWavs = (files: string[], out: string) => {
  const wavs = files.map(readWav);
  const fmt = wavs[0].fmt!;
  const size = wavs.reduce((n, w) => n + w.data!.length, 0);
  const head = Buffer.alloc(28 + fmt.length);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(20 + fmt.length + size, 4);
  head.write('WAVEfmt ', 8, 'latin1');
  head.writeUInt32LE(fmt.length, 16);
  fmt.copy(head, 20);
  head.write('data', 20 + fmt.length, 'latin1');
  head.writeUInt32LE(size, 24 + fmt.length);
  writeFileSync(out, Buffer.concat([head, ...wavs.map((w) => w.data!)]));
};

/** A take's size, change time and inode: a take put in use while the render runs changes one of them. */
const takeStat = (src: string) => {
  const p = join(PUBLIC, src);
  if (!existsSync(p)) return 'none';
  const st = statSync(p);
  return `${st.size}:${st.mtimeMs}:${st.ino}`;
};

/** How the sound is encoded: part of the encoded sound's key. */
const soundArgs = () => ['-c:a', 'aac', '-b:a', '320k', ...aacCoder()];

/** ffmpeg, saying "Encoded <frame>/<total>" as its progress passes the last frame `said`. */
const ffmpeg = (args: string[], said: { frame: number }, total: number, fps: number) =>
  new Promise<void>((done, fail) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-nostats', '-loglevel', 'error', '-progress', 'pipe:1', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    p.stdout.on('data', (d: Buffer) => {
      // frame= while the video is copied, out_time_us= while the sound alone is encoded.
      for (const m of d.toString('utf8').matchAll(/^(frame|out_time_us)=(\d+)$/gm)) {
        // The last frame is said once the joined file is checked.
        const n = Math.min(total - 1, m[1] === 'frame' ? Number(m[2]) : Math.floor((Number(m[2]) / 1e6) * fps));
        if (n > said.frame) console.log(`Encoded ${(said.frame = n)}/${total}`);
      }
    });
    p.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
    p.on('error', () => fail(new Error('ffmpeg is not installed')));
    p.on('close', (code) => (code === 0 ? done() : fail(new Error(`joining the chunks failed: ${err.trim().split('\n').pop() || `ffmpeg exited ${code}`}`))));
  });

/** The key the encoded sound of `keys` is kept under: what it sounds like, not how its WAVs are laid out (a chunk drawn in parts has a header of its own). */
const soundKey = (keys: string[], dir: string) => {
  const hash = createHash('sha256').update(JSON.stringify(soundArgs()));
  for (const k of keys) {
    const { fmt, data } = readWav(join(dir, `${k}.wav`));
    hash.update(fmt ?? '').update(data ?? '');
  }
  return hash.digest('hex');
};

/**
 * The sound of `keys` encoded while they are drawn: each chunk's sound goes to one ffmpeg, in the video's order, as soon
 * as it and every chunk before it are in `dir`, so the encode keeps pace with the drawing instead of following it. Still
 * one encode, with no seam. `finish` keeps it as the encoded sound joinChunks looks for, unless an earlier render made
 * that sound already (the drawing changed only what is shown), which stops it at once. Anything else (a chunk in another
 * format, ffmpeg failing) drops it, and joinChunks encodes the sound as it always has.
 */
const streamSound = (keys: string[], dir: string, out: string) => {
  let p: ReturnType<typeof spawn> | null = null;
  let fmt: Buffer | null = null;
  let exited: Promise<number | null> = Promise.resolve(null);
  let dead = false;
  let next = 0;
  let pump = Promise.resolve();
  const drop = () => {
    dead = true;
    p?.kill('SIGKILL');
  };
  const feed = async () => {
    try {
      while (!dead && next < keys.length && existsSync(join(dir, `${keys[next]}.wav`))) {
        const w = readWav(join(dir, `${keys[next]}.wav`));
        // 16-bit PCM in one format throughout, as Remotion writes it: what raw s16le input reads.
        if (!w.fmt || !w.data || w.fmt.readUInt16LE(0) !== 1 || w.fmt.readUInt16LE(14) !== 16 || (fmt && !w.fmt.equals(fmt))) return drop();
        if (!p) {
          fmt = w.fmt;
          const args = ['-f', 's16le', '-ar', String(fmt.readUInt32LE(4)), '-ac', String(fmt.readUInt16LE(2)), '-i', 'pipe:0', ...soundArgs(), '-y', out];
          const child = spawn('ffmpeg', ['-hide_banner', '-nostats', '-loglevel', 'error', ...args], { stdio: ['pipe', 'ignore', 'ignore'] });
          p = child;
          // A render stopped part way closes ffmpeg's input, which it would take as the end and write out: it goes too.
          process.on('exit', () => {
            child.kill('SIGKILL');
            rmSync(out, { force: true });
          });
          child.on('error', drop);
          child.stdin!.on('error', drop);
          exited = new Promise((done) => child.on('close', done));
        }
        if (!p.stdin!.write(w.data)) await Promise.race([once(p.stdin!, 'drain').catch(() => {}), exited]);
        next++;
      }
    } catch {
      drop();
    }
  };
  return {
    /** Hand ffmpeg what is now in `dir` from where it got to. */
    feed: () => void (pump = pump.then(feed)),
    /** Keep what it made as the sound under `key`, unless a render has: then it is stopped where it got to. */
    finish: async (key: string) => {
      const target = join(dir, `${key}.m4a`);
      if (existsSync(target)) drop();
      await pump;
      if (dead || !p || next < keys.length) return drop();
      p.stdin!.end();
      if ((await exited) === 0 && !dead) renameSync(out, target);
    },
    drop,
  };
};

/**
 * The video and sound files of `keys` in `dir`, joined into `out`: the video copied, the sound encoded to AAC once. The
 * encoded sound is kept beside them under the key of what it sounds like, so a render whose sound didn't change (an edit
 * to what a scene shows) copies it. Says that key. `part` is where a file is written until it is whole.
 */
const joinChunks = async (keys: string[], dir: string, run: string, out: string, fps: number, total: number, part: (key: string, ext: string) => string, key = soundKey(keys, dir)) => {
  const said = { frame: 0 };
  const sound = join(dir, `${key}.m4a`);
  if (!existsSync(sound)) {
    const list = join(run, 'sound.txt');
    // A quote in a path (a project in "The team's videos") ends the quoted name: it's written as '\''.
    writeFileSync(list, keys.map((k) => `file '${join(dir, `${k}.wav`).replaceAll("'", "'\\''")}'`).join('\n') + '\n');
    const encoding = part(key, 'm4a');
    await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, ...soundArgs(), '-y', encoding], said, total, fps);
    renameSync(encoding, sound);
  }
  const ts = `concat:${keys.map((k) => join(dir, `${k}.ts`)).join('|')}`;
  await ffmpeg(['-i', ts, '-i', sound, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-r', String(fps), '-movflags', '+faststart', '-y', out], said, total, fps);
  return key;
};

/**
 * Frames and sound in a finished file: the frames as its header counts them (an mp4's lists every frame it holds), else
 * by counting its packets, which reads the whole file (no decode).
 */
const probe = (file: string, count = false): { frames: number; sound: number } => {
  const n = count ? 'nb_read_packets' : 'nb_frames';
  const r = spawnSync('ffprobe', ['-v', 'error', ...(count ? ['-count_packets'] : []), '-show_entries', `stream=codec_type,${n},duration`, '-of', 'json', file], { encoding: 'utf8' });
  const streams: ({ codec_type: string; duration?: string } & Record<string, string | undefined>)[] = JSON.parse(r.stdout || '{}').streams ?? [];
  const frames = Number(streams.find((s) => s.codec_type === 'video')?.[n] ?? NaN);
  if (!count && !(frames > 0)) return probe(file, true);
  return { frames: Number.isNaN(frames) ? -1 : frames, sound: Number(streams.find((s) => s.codec_type === 'audio')?.duration ?? -1) };
};

/**
 * A run's directory on the disk, made its TMPDIR, so Chrome's and Remotion's tmp files go there and with it: Remotion
 * starts Chrome with --disable-dev-shm-usage, which keeps the frames it hands back in tmp, and a /tmp with a quota (this
 * machine's is RAM, with one) near it failed renders as "Chrome ran out of memory". The editor's Render sets TMPDIR to
 * a directory of the job's in out/.tmp already.
 */
const diskRun = (name: string) => {
  const disk = join(OUT, '.tmp');
  if (!resolve(tmpdir()).startsWith(`${disk}/`)) {
    mkdirSync(disk, { recursive: true });
    process.env.TMPDIR = disk;
  }
  const run = runDir(name);
  process.env.TMPDIR = run.dir;
  return run;
};

/**
 * A scene's own composition, drawn into `out`, keeping no chunks (a scene is rendered to look at, once), and with none
 * of a video's checks, so it draws the staging as saved. It prints as a video's render does. On several browsers it is
 * drawn in parts at once, one a browser, joined as a video's chunks are; on one, or without ffmpeg to join them, straight
 * to the file.
 */
const renderScene = async (comp: string, out: string) => {
  console.log('Bundling…');
  const run = diskRun('render-scene');
  const serveUrl = await bundle({ ...bundleOptions(), outDir: join(run.dir, 'bundle') });
  const chrome = await openChrome();
  const others: Browser[] = [];
  try {
    const composition = await selectComposition({ serveUrl, id: comp, inputProps: {}, puppeteerInstance: chrome });
    const total = composition.durationInFrames;
    let said = 0;
    let encoded = 0;
    mkdirSync(dirname(out), { recursive: true });
    const joinable = Number.isInteger(ENCODE.sampleRate / composition.fps) && ['ffmpeg', 'ffprobe'].every((t) => !spawnSync(t, ['-version'], { stdio: 'ignore' }).error);
    const parts = joinable ? Math.max(1, Math.min(BROWSERS, Math.floor(total / MIN_PART))) : 1;
    if (parts > 1) {
      others.push(...(await Promise.all(Array.from({ length: parts - 1 }, () => openChrome()))));
      const drawn = Array.from({ length: parts }, () => 0);
      const { cancelSignal, cancel } = makeCancelSignal();
      const file = (i: number, ext: string) => join(run.dir, `${i}.${ext}`);
      await Promise.all(
        [chrome, ...others].map(async (b, i) => {
          const [from, to] = [Math.round((i * total) / parts), Math.round(((i + 1) * total) / parts)];
          try {
            await renderMedia({
              ...browserOptions(),
              composition,
              serveUrl,
              codec: ENCODE.codec,
              frameRange: [from, to - 1],
              outputLocation: file(i, 'ts'),
              separateAudioTo: file(i, 'wav'),
              enforceAudioTrack: true,
              sampleRate: ENCODE.sampleRate,
              concurrency: CONCURRENCY,
              puppeteerInstance: b,
              logLevel: 'warn',
              cancelSignal,
              onProgress: ({ renderedFrames }) => {
                drawn[i] = renderedFrames;
                if (Date.now() - said < 250) return;
                said = Date.now();
                console.log(`Rendered ${drawn.reduce((a, n) => a + n, 0)}/${total}`);
              },
            });
            const samples = wavSamples(file(i, 'wav'));
            const want = ((to - from) * ENCODE.sampleRate) / composition.fps;
            if (samples !== want) throw new Error(`Part ${i + 1} of ${parts}'s sound is ${samples} samples, not ${want}: it would put the sound after it out of step.`);
          } catch (e) {
            cancel();
            throw e;
          }
        }),
      );
      console.log(`Rendered ${total}/${total}`);
      const keys = drawn.map((_, i) => String(i));
      await joinChunks(keys, run.dir, run.dir, out, composition.fps, total, (k, ext) => join(run.dir, `${k}.part.${ext}`));
      const got = probe(out);
      if (got.frames !== total || Math.abs(got.sound - total / composition.fps) > 0.05) {
        rmSync(out, { force: true });
        throw new Error(`The joined scene has ${got.frames} frames and ${got.sound}s of sound, not ${total} frames and ${(total / composition.fps).toFixed(3)}s.`);
      }
    } else
      await renderMedia({
        ...browserOptions(),
        composition,
        serveUrl,
        codec: 'h264',
        outputLocation: out,
        puppeteerInstance: chrome,
        concurrency: CONCURRENCY,
        onProgress: ({ renderedFrames, encodedFrames }) => {
          if (Date.now() - said < 250) return;
          said = Date.now();
          console.log(`Rendered ${renderedFrames}/${total}`);
          // Remotion encodes while it draws, but the editor's progress bar reads "Encoded" as past the drawing.
          if (renderedFrames === total && encodedFrames > encoded) console.log(`Encoded ${(encoded = encodedFrames)}/${total}`);
        },
      });
    if (encoded < total) console.log(`Encoded ${total}/${total}`);
    console.log(`+ ${out} ${(statSync(out).size / 1e6).toFixed(1)} MB`);
  } finally {
    await Promise.all([chrome, ...others].map((b) => b.close({ silent: true }).catch(() => {})));
    run.remove();
  }
};

const main = async () => {
  const pos = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
  for (const f of flags) if (f !== '--fresh') usage(`unknown flag ${f}`);
  const fresh = flags.includes('--fresh');
  if (pos.length < 1 || pos.length > 2) usage(pos.length ? `one composition and where to write it, not ${pos.join(', ')}` : 'which composition?');
  const comp = pos[0];
  // The project's plugins, before any document is read or checked.
  await loadProject();
  ensureProjectDirs();
  const lessonId = lessonOfComp(comp, listLessons().map((l) => l.id));
  const video = !!lessonId && (comp === videoComp(lessonId) || comp === videoComp(lessonId, true));
  const scene = !video && lessonId ? Object.keys(loadLesson(lessonId).lesson.scenes).find((id) => sceneComp(lessonId, id) === comp) : undefined;
  if (!video && !scene) usage(`${comp} is not a video's composition (Ed-<Video>-Video or Ed-<Video>-Video-master) or a scene's (Ed-<Video>-<scene>)`);
  // Two videos registering one composition id refuse every render, this one's too: said, not Remotion's riddle.
  const clash = lintVideos();
  if (clash.length) throw new Error(`Not rendering ${comp}: ${clash.join('; ')}`);
  // Where it is written: as given (from the folder the command was run in), else out/ in the project.
  const outFile = pos[1] ? resolve(pos[1]) : join(OUT, `${comp}.mp4`);
  const unreadable = unreadableContent();
  if (unreadable.length) throw new Error(unreadable.join('\n'));
  if (scene) return renderScene(comp, outFile);
  // Before anything is drawn: without ffmpeg the chunks render and then can't be joined (a scene is drawn whole then).
  // Asked while the staging is checked, and waited for before anything is touched.
  const ffmpegThere = new Promise<boolean>((done) => spawn('ffmpeg', ['-version'], { stdio: 'ignore' }).on('error', () => done(false)).on('exit', () => done(true)));

  // As the editor's renders refuse them: staging out of step with the script lacks what the script added, and an asset
  // or library doc that isn't there draws nothing.
  const { loaded, off } = lessonInStep(lessonId!);
  if (off.length) throw new Error(`${lessonId}: its staging is out of step with ${loaded.lesson.script}:\n${off.map((l) => `  ${l}`).join('\n')}\nRun \`vo-studio sync ${lessonId}\` or open it in the editor, then render again.`);
  const { errors } = lint(loaded.lesson);
  if (errors.length) throw new Error(`Not rendering ${comp}: ${errors.join('; ')}`);
  if (!(await ffmpegThere)) throw new Error('ffmpeg is not on the PATH: a render needs it to join its chunks (docs/quick-start.md).');

  const dir = join(OUT, '.chunks', comp);
  mkdirSync(dir, { recursive: true });
  // One render of a composition at a time, across editors: the other's chunks would be pruned from under it.
  const lock = join(dir, '.lock');
  for (;;) {
    try {
      const fd = openSync(lock, 'wx');
      writeSync(fd, String(process.pid));
      closeSync(fd);
      break;
    } catch {
      let held: string;
      try {
        held = readFileSync(lock, 'utf8');
      } catch {
        continue;
      }
      const pid = Number(held);
      // Empty: another render is between making it and writing its pid, unless it died there.
      const taking = !held && Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? 0) < 10_000;
      if (taking || (pid && running(pid))) throw new Error(`Another render of ${comp} is running${pid ? ` (pid ${pid})` : ''}: wait for it to finish.`);
      rmSync(lock, { force: true });
    }
  }
  // A chunk part way is written beside the chunks under this pid, and goes however the render ends.
  const partial = (key: string, ext: string) => join(dir, `.${key}.${process.pid}.${ext}`);
  process.on('exit', () => {
    for (const f of readdirSync(dir)) if (f.includes(`.${process.pid}.`)) rmSync(join(dir, f), { force: true });
    if (existsSync(lock) && readFileSync(lock, 'utf8') === String(process.pid)) rmSync(lock, { force: true });
  });
  for (const f of readdirSync(dir)) {
    const pid = Number(/^\.([0-9a-f]{64}|sound)\.(\d+)\.(\d+\.)?(ts|wav|m4a)$/.exec(f)?.[2]);
    if (pid && !running(pid)) rmSync(join(dir, f), { force: true });
  }

  // A file in public/ besides the takes changed or gone since the last render: any chunk may have drawn it.
  const stampsFile = join(dir, 'assets.json');
  const stamps = assetStamps(PUBLIC);
  const before: Record<string, string> = existsSync(stampsFile) ? JSON.parse(readFileSync(stampsFile, 'utf8')) : {};
  const changed = changedAssets(before, stamps);
  if (fresh || changed.length) {
    if (!fresh) console.log(`public/${changed[0]}${changed.length > 1 ? ` and ${changed.length - 1} more` : ''} changed since the last render, so every chunk renders again.`);
    for (const f of readdirSync(dir)) if (/^[0-9a-f]{64}\.(ts|wav|m4a)$/.test(f)) rmSync(join(dir, f), { force: true });
  }
  writeFileSync(stampsFile, JSON.stringify(stamps));

  console.log('Bundling…');
  const run = diskRun('render-video');
  let browser: Browser | null = null;
  // Opened while the code is bundled. A failure to open is said where it is waited for.
  const opening = openChrome();
  opening.catch(() => {});
  let opened = false;
  try {
    const serveUrl = await bundle({ ...bundleOptions(), outDir: join(run.dir, 'bundle') });
    opened = true;
    browser = await opening;
    const composition = await selectComposition({ serveUrl, id: comp, inputProps: {}, puppeteerInstance: browser });
    // Keyed by the video and library as the bundle has them: what the chunks draw, whatever is saved meanwhile.
    const { lesson, library } = composition.props as DocVideoProps;
    const srcs = [...new Set(Object.values(lesson.scenes).flatMap((s) => (s.audio ? [s.audio.src] : [])))];
    const takes = Object.fromEntries(srcs.map((src) => [src, existsSync(join(PUBLIC, src)) ? sha256(readFileSync(join(PUBLIC, src))) : null]));
    const takeStats = Object.fromEntries(srcs.map((src) => [src, takeStat(src)]));
    const code = bundleCodeHash(join(run.dir, 'bundle'));
    const { total, chunks } = planChunks({ lesson, library, width: composition.width, height: composition.height, code, gl: GL, takes });
    if (total !== composition.durationInFrames) throw new Error(`The plan is ${total} frames and ${comp} is ${composition.durationInFrames}: render-video.ts and the composition disagree on its length.`);
    const perFrame = ENCODE.sampleRate / lesson.fps;
    const have = (c: Chunk) => existsSync(join(dir, `${c.key}.ts`)) && existsSync(join(dir, `${c.key}.wav`));
    const todo = chunks.filter((c) => !have(c));
    const len = (cs: Chunk[]) => cs.reduce((n, c) => n + c.to - c.from, 0);
    let done = total - len(todo);
    // The code's hash as the last render had it: a change in it keys every chunk anew, which is said, not left a puzzle.
    const codeFile = join(dir, 'code');
    const lastCode = existsSync(codeFile) ? readFileSync(codeFile, 'utf8') : null;
    if (lastCode !== null && lastCode !== code && !fresh && !changed.length && todo.length === chunks.length)
      console.log('The code the video draws with changed since the last render (the config, a plugin or what they import), so every chunk renders again.');
    writeFileSync(codeFile, code);
    console.log(
      `${chunks.length} chunks: ${chunks.length - todo.length} kept from earlier renders (${done} frames), ${todo.length} to render (${total - done} frames).`,
    );
    console.log(`Rendered ${done}/${total}`);
    // The sound, encoded as the chunks come in: kept ones at once, up to the first one to draw.
    const streamed = todo.length ? streamSound(chunks.map((c) => c.key), dir, partial('sound', 'm4a')) : null;
    streamed?.feed();
    // Each chunk to draw once, however many times the video shows its frames (the same frames of the same clips). One
    // longer than its share of the browsers is drawn in parts at once, so a few chunks to draw keep them all busy. With
    // several, the longest go first, so no browser is left with a long one at the end; with one, in the video's order.
    const unique = [...new Map(todo.map((c) => [c.key, c])).values()];
    const share = Math.ceil(len(unique) / BROWSERS);
    const queue = unique
      .flatMap((c) => {
        const n = c.to - c.from;
        const parts = Math.max(1, Math.min(Math.ceil(n / share), Math.floor(n / MIN_PART)));
        return Array.from({ length: parts }, (_, i) => ({ c, part: i, parts, from: c.from + Math.round((i * n) / parts), to: c.from + Math.round(((i + 1) * n) / parts) }));
      })
      .sort((a, b) => (BROWSERS > 1 ? b.to - b.from - (a.to - a.from) : 0));
    const left = new Map(unique.map((c) => [c.key, queue.filter((p) => p.c === c).length]));
    const shown = new Map<string, number>();
    for (const c of todo) shown.set(c.key, (shown.get(c.key) ?? 0) + 1);
    // Frames drawn of the chunk each browser is on.
    const drawing = new Map<number, number>();
    let said = 0;
    const say = (now = false) => {
      if (!now && Date.now() - said < 250) return;
      said = Date.now();
      console.log(`Rendered ${done + [...drawing.values()].reduce((a, b) => a + b, 0)}/${total}`);
    };
    // The first chunk to fail for good stops the others: a render that fails leaves the chunks it finished.
    const { cancelSignal, cancel } = makeCancelSignal();
    let failure: Error | null = null;
    const draw = async (w: number, mine: Browser) => {
      let tabs = CONCURRENCY;
      try {
        for (let next: (typeof queue)[number] | undefined; !failure && (next = queue.shift()); ) {
          const { c, part, parts, from, to } = next;
          const name = `Chunk ${todo.indexOf(c) + 1} of ${todo.length} (${c.label}${parts > 1 ? `, part ${part + 1} of ${parts}` : ''})`;
          const ts = partial(c.key, parts > 1 ? `${part}.ts` : 'ts');
          const wav = partial(c.key, parts > 1 ? `${part}.wav` : 'wav');
          for (let attempt = 1; ; attempt++) {
            try {
              await renderMedia({
                ...browserOptions(),
                composition,
                serveUrl,
                codec: ENCODE.codec,
                frameRange: [from, to - 1],
                outputLocation: ts,
                separateAudioTo: wav,
                enforceAudioTrack: true,
                sampleRate: ENCODE.sampleRate,
                concurrency: tabs,
                puppeteerInstance: mine,
                overwrite: true,
                logLevel: 'warn',
                cancelSignal,
                onProgress: ({ renderedFrames }) => {
                  drawing.set(w, Math.min(renderedFrames, to - from) * shown.get(c.key)!);
                  say();
                },
              });
              const samples = wavSamples(wav);
              if (Number.isInteger(perFrame) && samples !== (to - from) * perFrame)
                throw new Error(`its sound is ${samples} samples, not ${(to - from) * perFrame}: it would put the sound after it out of step`);
              const moved = c.scenes.map((id) => lesson.scenes[id]?.audio?.src).filter((src): src is string => !!src && takeStat(src) !== takeStats[src]);
              if (moved.length) throw Object.assign(new Error(`public/${moved[0]} changed while it rendered: render again`), { final: true });
              break;
            } catch (e) {
              rmSync(ts, { force: true });
              rmSync(wav, { force: true });
              drawing.delete(w);
              // Stopped because another chunk failed.
              if (failure) return;
              const why = (e as Error).message.split('\n')[0].replace(/\.+$/, '');
              if (attempt >= TRIES || (e as { final?: boolean }).final) throw new Error(`${name} failed ${attempt === 1 ? 'once' : `${attempt} times`}: ${why}`);
              tabs = Math.max(1, Math.floor(tabs / 2));
              console.log(`${name} failed: ${why}. Trying it again with a new browser and ${tabs} ${tabs === 1 ? 'tab' : 'tabs'} (try ${attempt + 1} of ${TRIES}).`);
              await mine.close({ silent: true }).catch(() => {});
              mine = await openChrome();
            }
          }
          drawing.delete(w);
          done += (to - from) * shown.get(c.key)!;
          // The chunk, once its last part is drawn: its parts' video one after another (as the join puts chunks), and
          // their sound under one header.
          left.set(c.key, left.get(c.key)! - 1);
          if (parts > 1 && left.get(c.key) === 0) {
            const each = (ext: string) => Array.from({ length: parts }, (_, i) => partial(c.key, `${i}.${ext}`));
            writeFileSync(partial(c.key, 'ts'), Buffer.concat(each('ts').map((f) => readFileSync(f))));
            joinWavs(each('wav'), partial(c.key, 'wav'));
            for (const f of [...each('ts'), ...each('wav')]) rmSync(f, { force: true });
          }
          if (left.get(c.key) === 0) {
            renameSync(partial(c.key, 'wav'), join(dir, `${c.key}.wav`));
            renameSync(partial(c.key, 'ts'), join(dir, `${c.key}.ts`));
            streamed?.feed();
          }
          say(true);
        }
      } catch (e) {
        if (!failure) failure = e as Error;
        cancel();
      } finally {
        await mine.close({ silent: true }).catch(() => {});
      }
    };
    // Several browsers when the machine has the cores: one hands back only so many frames a second, however many tabs it has.
    const others = await Promise.all(Array.from({ length: Math.min(BROWSERS, queue.length) - 1 }, () => openChrome()));
    const first = browser;
    browser = null;
    await Promise.all([first, ...others].map((b, w) => draw(w, b)));
    if (failure) {
      streamed?.drop();
      throw failure;
    }

    const after = assetStamps(PUBLIC);
    const moved = changedAssets(stamps, after);
    if (moved.length) {
      streamed?.drop();
      for (const c of todo) for (const ext of ['ts', 'wav']) rmSync(join(dir, `${c.key}.${ext}`), { force: true });
      throw new Error(`public/${moved[0]} changed while it rendered, so the chunks rendered this time may show it either way: render again.`);
    }

    mkdirSync(dirname(outFile), { recursive: true });
    const heard = soundKey(chunks.map((c) => c.key), dir);
    await streamed?.finish(heard);
    const sound = await joinChunks(chunks.map((c) => c.key), dir, run.dir, outFile, lesson.fps, total, partial, heard);
    const got = probe(outFile);
    if (got.frames !== total || Math.abs(got.sound - total / lesson.fps) > 0.05) {
      rmSync(outFile, { force: true });
      rmSync(join(dir, `${sound}.m4a`), { force: true });
      throw new Error(`The joined video has ${got.frames} frames and ${got.sound}s of sound, not ${total} frames and ${(total / lesson.fps).toFixed(3)}s.`);
    }
    console.log(`Encoded ${total}/${total}`);
    // Chunks and sound this render didn't use are an earlier version of the video: gone, so out/.chunks stays one video's size.
    const used = new Set([...chunks.map((c) => c.key), sound]);
    for (const f of readdirSync(dir)) {
      const key = /^([0-9a-f]{64})\.(ts|wav|m4a)$/.exec(f)?.[1];
      if (key && !used.has(key)) rmSync(join(dir, f), { force: true });
    }
    console.log(`+ ${outFile} ${(statSync(outFile).size / 1e6).toFixed(1)} MB`);
  } finally {
    if (!opened) browser = await opening.catch(() => null);
    if (browser) await browser.close({ silent: true }).catch(() => {});
    run.remove();
  }
};

main().catch((e: Error) => {
  console.error(`Error: ${e.message}`);
  process.exit(1);
});
