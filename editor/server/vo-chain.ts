import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { levelOf, type Level } from '../shared/level';
import { BUILT_IN_PRESETS, DEFAULT_CHAIN, normalizeChain, type VoChain } from '../shared/vo-chain';
import { CONTENT, PUBLIC, writeAtomic, writeJson } from './paths';

/*
 * The processing every take goes through before it is kept: clean-up and tone, then loudness. Its settings are
 * content/vo-chain.json, edited in Voiceover mode's Sound dialog (shared/vo-chain.ts has what each one is). The
 * take as recorded is kept beside it (<scene>.<id>.orig.*), and so is the hash of the settings that made it
 * (<scene>.<id>.chain), so a change of settings can be run again over every take from the recordings.
 */

/** Integrated loudness a take is brought to before the chain: "under the speech" thresholds are counted from it. */
const SPEECH_LUFS = -34;
/** alimiter limits samples, not true peaks. This ceiling keeps true peaks at -1 dBTP or under, after the AAC encode too. */
const CEILING_DB = -2.6;
/** afftdn delays what it outputs by its 25 ms window (1200 samples at 48 kHz). Trimmed back off so each word stays
 *  where the alignment found it. */
const DENOISE_DELAY = 1200;

/** The ffmpeg filters for these settings, in the order they run. */
export const chainFilter = (c: VoChain): string =>
  [
    c.highpass.on && `highpass=f=${c.highpass.hz}:poles=2,highpass=f=${c.highpass.hz}:poles=2`,
    c.phase.on && 'allpass=f=120:t=q:w=0.7,allpass=f=240:t=q:w=0.7,allpass=f=480:t=q:w=0.7',
    c.denoise.on && `afftdn=nr=${c.denoise.db}:nf=-60:tn=1,atrim=start_sample=${DENOISE_DELAY},apad=pad_len=${DENOISE_DELAY}`,
    c.expander.on && `agate=threshold=${SPEECH_LUFS - c.expander.under}dB:ratio=2:range=-${c.expander.range}dB:attack=5:release=250:knee=6`,
    c.hum.on && `equalizer=f=${c.hum.hz}:t=q:w=8:g=-${c.hum.db}`,
    c.compressor.on &&
      `acompressor=threshold=${SPEECH_LUFS - c.compressor.under}dB:ratio=${c.compressor.ratio}:attack=${c.compressor.attack}:release=${c.compressor.release}:knee=6`,
    c.deesser.on && `deesser=i=${c.deesser.amount / 100}:m=0.5:f=0.5:s=o`,
    c.presence.on && `equalizer=f=${c.presence.hz}:t=q:w=0.9:g=${c.presence.db}`,
    c.air.on && `highshelf=f=10000:g=${c.air.db}`,
  ]
    .filter(Boolean)
    .join(',') || 'anull';

/* ------------------------------------------------------------- settings */

const FILE = join(CONTENT, 'vo-chain.json');
export interface SoundFile {
  chain: VoChain;
  /** Saved from the dialog, beside the built-in ones. */
  presets: { name: string; chain: VoChain }[];
}

export const readSound = (): SoundFile => {
  if (!existsSync(FILE)) return { chain: DEFAULT_CHAIN, presets: [] };
  let raw: Partial<SoundFile>;
  try {
    raw = JSON.parse(readFileSync(FILE, 'utf8'));
  } catch (e) {
    throw new Error(`content/vo-chain.json, the VO effects settings, is not valid JSON (${(e as Error).message}): fix it, or delete it for the default settings`);
  }
  return {
    chain: normalizeChain(raw.chain),
    presets: (Array.isArray(raw.presets) ? raw.presets : []).flatMap((p) => (p && typeof p.name === 'string' && p.name.trim() ? [{ name: p.name.trim(), chain: normalizeChain(p.chain) }] : [])),
  };
};

export const writeSound = (s: SoundFile) => {
  const names = new Set(BUILT_IN_PRESETS.map((p) => p.name));
  const presets = s.presets.flatMap((p) => {
    const name = String(p.name ?? '').trim();
    if (!name || names.has(name)) return [];
    names.add(name);
    return [{ name, chain: normalizeChain(p.chain) }];
  });
  writeJson(FILE, { chain: normalizeChain(s.chain), presets });
};

/** Which settings made a take. */
export const chainHash = (c: VoChain) => createHash('sha1').update(JSON.stringify(normalizeChain(c))).digest('hex').slice(0, 12);

/* ---------------------------------------------------------------- ffmpeg */

/** Its stderr. Not spawnSync: a long take keeps ffmpeg busy for seconds, and the editor's server would stall. */
const ffmpeg = (args: string[]) =>
  new Promise<string>((resolve, reject) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-nostats', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d: Buffer) => (err += d));
    p.on('error', () => reject(new Error('ffmpeg is not installed')));
    p.on('close', (code) => (code === 0 ? resolve(err) : reject(new Error(err.trim().split('\n').pop() || `ffmpeg exited ${code}`))));
  });

let coder: string[] | undefined;
/**
 * How this ffmpeg is told to encode AAC. Before ffmpeg 9 its default coder is the two-loop one, and its fast coder takes
 * a take in a quarter of the time and a render's sound in two thirds, nearer the source; from 9 the default (nmr) is
 * quicker than either, and is kept. Asked once: the answer is part of a render's encoded-sound key.
 */
export const aacCoder = () => (coder ??= /\bnmr\b/.test(spawnSync('ffmpeg', ['-hide_banner', '-h', 'encoder=aac'], { encoding: 'utf8' }).stdout ?? '') ? [] : ['-aac_coder', 'fast']);

/** Integrated loudness in LUFS. Silence, or a take too short to measure, reads -70. */
export const loudness = async (file: string): Promise<number> => {
  const m = [...(await ffmpeg(['-i', file, '-af', 'ebur128=framelog=verbose', '-f', 'null', '-'])).matchAll(/Integrated loudness:\s+I:\s+(-?[\d.]+|-inf) LUFS/g)].pop();
  const v = Number(m?.[1]);
  return Number.isFinite(v) ? v : -70;
};

/** Below this there is no speech to level: the take is processed and kept at the level it came in at. */
const SILENT = -60;

/**
 * `src` (anything ffmpeg reads) through the chain, levelled to its loudness under the ceiling, to `out`: mono
 * 48 kHz AAC, or 16-bit WAV for a `.wav` out. Every word stays where it was in `src`, to within the filters' few
 * milliseconds of phase. `seconds`: only that much from the start (a preview). Throws with ffmpeg's last line
 * when it can't read `src`.
 */
export const processTake = async (src: string, out: string, chain: VoChain = readSound().chain, seconds?: number) => {
  const c = normalizeChain(chain);
  const dir = mkdtempSync(join(tmpdir(), 'vo-studio-vo-chain-'));
  const at = (name: string) => join(dir, name);
  try {
    await ffmpeg(['-v', 'error', '-i', src, ...(seconds ? ['-t', String(seconds)] : []), '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_f32le', at('in.wav')]);
    const before = await loudness(at('in.wav'));
    const pre = before > SILENT ? SPEECH_LUFS - before : 0;
    await ffmpeg(['-v', 'error', '-i', at('in.wav'), '-af', `volume=${pre.toFixed(2)}dB,${chainFilter(c)}`, '-c:a', 'pcm_f32le', at('chain.wav')]);
    let last = at('chain.wav');
    const mid = await loudness(last);
    if (mid > SILENT) {
      // The limiter takes some of every dB put in front of it (about half, on a typical take), so the gain is
      // found by trying it: how much each dB brings is read off the last two tries.
      const target = c.loudness.lufs;
      let gain = target - mid;
      let prev: { gain: number; got: number } | undefined;
      for (let pass = 0; pass < 4; pass++) {
        last = at(`level${pass}.wav`);
        await ffmpeg(['-v', 'error', '-i', at('chain.wav'), '-af', `volume=${gain.toFixed(2)}dB,alimiter=limit=${CEILING_DB}dB:attack=4:release=80:asc=1:level=disabled:latency=1`, '-c:a', 'pcm_f32le', last]);
        const got = await loudness(last);
        if (Math.abs(target - got) < 0.1) break;
        const perDb = prev && gain !== prev.gain ? Math.min(1, Math.max(0.2, (got - prev.got) / (gain - prev.gain))) : 1;
        prev = { gain, got };
        gain += (target - got) / perDb;
      }
    }
    await ffmpeg(['-v', 'error', '-i', last, ...(out.endsWith('.wav') ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '160k', ...aacCoder()]), out]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** A file's samples as 32-bit floats, decoded with `args` (a channel count, a rate) or as it is. */
const samples = (file: string, args: string[] = []) =>
  new Promise<Float32Array>((resolve, reject) => {
    const p = spawn('ffmpeg', ['-v', 'error', '-i', file, '-vn', ...args, '-f', 'f32le', '-'], { stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    p.stdout.on('data', (d: Buffer) => chunks.push(d));
    p.on('error', reject);
    p.on('close', () => {
      const raw = Buffer.concat(chunks);
      resolve(new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4)));
    });
  });

/** How many channels a file's sound has. */
const channelsOf = (file: string) =>
  new Promise<number>((resolve, reject) => {
    const p = spawn('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'csv=p=0', file], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let out = '';
    p.stdout.on('data', (d: Buffer) => (out += d));
    p.on('error', reject);
    p.on('close', () => resolve(Math.max(1, parseInt(out, 10) || 1)));
  });

/** How loud a recording came in: every channel at its own rate, so no mixdown or resampling moves a peak or rounds off a flat top. */
export const recordingLevel = async (file: string): Promise<Level> => levelOf(await samples(file), await channelsOf(file));

/** What the Sound dialog shows of a take: its loudness, its true peak, and how far the pauses sit under the speech. */
export const soundStats = async (file: string) => {
  const err = await ffmpeg(['-i', file, '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-']);
  const lufs = Number(/Integrated loudness:\s+I:\s+(-?[\d.]+) LUFS/.exec(err)?.[1] ?? -70);
  const peak = Number(/True peak:\s+Peak:\s+(-?[\d.]+|-inf) dBFS/.exec(err)?.[1] ?? -Infinity);
  // 20 ms levels: the speech is the middle one, the pauses the quietest twentieth.
  const x = await samples(file, ['-ac', '1', '-ar', '48000']);
  const levels: number[] = [];
  for (let i = 0; i + 960 <= x.length; i += 960) {
    let s = 0;
    for (let j = i; j < i + 960; j++) s += x[j] * x[j];
    levels.push(10 * Math.log10(Math.max(s / 960, 1e-12)));
  }
  levels.sort((a, b) => a - b);
  const pct = (p: number) => levels[Math.min(levels.length - 1, Math.floor((p / 100) * levels.length))] ?? -120;
  return { lufs, peak: Number.isFinite(peak) ? peak : null, pauses: levels.length ? Math.round((pct(50) - pct(5)) * 10) / 10 : null };
};

/* ----------------------------------------------------------------- takes */

const TAKE = /^([A-Za-z0-9_-]+)\.(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z)\.m4a$/;
const sameFile = (a: string, b: string) => existsSync(a) && existsSync(b) && statSync(a).size === statSync(b).size && readFileSync(a).equals(readFileSync(b));
const takesDir = (lesson: string) => join(PUBLIC, 'vo', lesson, 'takes');

/** Every take of a video, and whether the settings now in content/vo-chain.json made it. */
export const lessonTakes = (lesson: string) => {
  const dir = takesDir(lesson);
  const hash = chainHash(readSound().chain);
  const files = existsSync(dir) ? readdirSync(dir).sort() : [];
  return files.flatMap((f) => {
    const m = TAKE.exec(f);
    if (!m) return [];
    const made = join(dir, `${m[1]}.${m[2]}.chain`);
    return [{ scene: m[1], id: m[2], orig: files.find((g) => g.startsWith(`${m[1]}.${m[2]}.orig.`)), current: existsSync(made) && readFileSync(made, 'utf8').trim() === hash }];
  });
};

/** The recording a take was made from, kept as it came. A take from before recordings were kept has its .m4a made one. */
export const recordingOf = (lesson: string, scene: string, id: string): string => {
  const t = lessonTakes(lesson).find((x) => x.scene === scene && x.id === id);
  if (!t) throw new Error(`no take ${scene} ${id} in ${lesson}`);
  const dir = takesDir(lesson);
  if (t.orig) return join(dir, t.orig);
  // Settings made it, and its recording isn't here (it joined the takes from the one in use, as in a clone): made again
  // from the take, the voice would be treated twice.
  if (existsSync(join(dir, `${scene}.${id}.chain`)))
    throw new Error("its original recording isn't in this copy of the project (takes/ stays out of git), and the take has been through the settings already: record it again here to hear or apply other settings");
  const orig = join(dir, `${scene}.${id}.orig.m4a`);
  copyFileSync(join(dir, `${scene}.${id}.m4a`), orig);
  return orig;
};

/** Note beside a take which settings made it. */
export const markTake = (lesson: string, scene: string, id: string, chain: VoChain) => writeFileSync(join(takesDir(lesson), `${scene}.${id}.chain`), chainHash(chain) + '\n');

/**
 * Make a video's takes again from their recordings, with the settings now in content/vo-chain.json: those other
 * settings made (`all`: every one). A take in use (<scene>.m4a) is made again with it. Alignments stay valid: the
 * chain keeps every word where it was.
 */
export const remakeTakes = async (lesson: string, all = false) => {
  const { chain } = readSound();
  const dir = takesDir(lesson);
  const made: { scene: string; id: string; inUse: boolean }[] = [];
  // A take that can't be made again (its recording gone or unreadable) is named, and the rest are made: else every
  // Apply stopped at it, before the takes after it.
  const failed: { scene: string; id: string; error: string }[] = [];
  for (const t of lessonTakes(lesson)) {
    if (t.current && !all) continue;
    const take = join(dir, `${t.scene}.${t.id}.m4a`);
    const cur = join(PUBLIC, 'vo', lesson, `${t.scene}.m4a`);
    const part = join(dir, `.${t.scene}.${t.id}.part.m4a`);
    try {
      await processTake(recordingOf(lesson, t.scene, t.id), part, chain);
    } catch (e) {
      rmSync(part, { force: true });
      failed.push({ scene: t.scene, id: t.id, error: (e as Error).message });
      continue;
    }
    // Asked only now: another take may have been put in use while this one was made, or this one.
    const inUse = sameFile(take, cur);
    renameSync(part, take);
    markTake(lesson, t.scene, t.id, chain);
    if (inUse) writeAtomic(cur, readFileSync(take));
    made.push({ scene: t.scene, id: t.id, inUse });
  }
  return { made, failed };
};
