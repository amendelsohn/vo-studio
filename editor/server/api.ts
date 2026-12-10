import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { closeSync, copyFileSync, createReadStream, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { constants, tmpdir, userInfo } from 'node:os';
import { StringDecoder } from 'node:string_decoder';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { lessonOfComp, videoComp } from '../../src/doc/comp-id';
import { migrateLibraryDoc } from '../../src/doc/migrate';
import { isCoreElement, type DocElement, type LessonDoc, type Library, type LibraryDoc, type SceneTemplateDoc } from '../../src/doc/types';
import { hasOpenTag, isTagged } from '../../src/doc/vo';
import type { Level } from '../shared/level';
import { STAGES, normalizeChain, type VoChain } from '../shared/vo-chain';
import { REVIEWED, lessonFromFileName, lineKind, parseScript, serializeScript, slug, unescapeVO, type ScriptDoc } from '../shared/script-md';
import { lessComments } from '../shared/lock';
import { approvals, becomeYours, heardUntagged, lineKey, newStrayPct, norm, protectedLines, reviewedKept, scriptRenamedFrom, spokenByLine, unseenNewVO, untaggedNewVO, voReading, type KeptLine, type Reading, type StrayPct } from './approvals';

/**
 * The agents' editor (`vo-studio editor --locked`, which sets VO_STUDIO_LOCKED=1): it refuses any save that changes or
 * removes an approved line, and does not commit. Needs the review workflow on. The author's own editor
 * (`vo-studio editor`) is unlocked.
 */
const LOCKED = process.env.VO_STUDIO_LOCKED === '1';
import { listLessons, loadLesson, readSidecar, sha, sidecarPath, syncLesson } from './lessons';
import { elementDef, plugins, projectConfig } from '../../src/plugin/registry';
import { makeElement } from '../src/doc-ops';
import { assetLibrary, exported, importers, loadProject, loadedProject, pluginExporters, projectPaths, readManifests } from './project';
import { CORE_EXPORTERS, exportInput } from './exporters';
import { serial } from './serial';
import { spaceProblem, watchTree } from './job-ends';
import { lint } from './lint';
import { rekeyLessons, undoRekey, writeRekeys } from './rekey';
import type { Rekey } from '../src/rekey';
import { compScenes, madeFrom, overview, publishChecks, recordRender, renderInputs } from './overview';
import { lessonInStep } from './storyboard';
import { chainHash, lessonTakes, markTake, processTake, readSound, recordingLevel, recordingOf, remakeTakes, soundStats, writeSound } from './vo-chain';
import { HOSTS, fromEditor } from './hosts';
import { ALIGNER, ALIGNER_UV_ENV, CONTENT, GIT_ROOT, LESSONS_DIR, LIBRARY_DIR, OUT, PKG, PROJECT, PUBLIC, NODE_TS, REPO, SCRIPTS_DIR, alignerInstalled, isScriptName, projectRel, fromRepo, inside, jsonText, listJson, newScriptDir, readJson, repoRel, writeAtomic, writeJson } from './paths';

/**
 * The editor's local API. Vite loads this through `ssrLoadModule` on every
 * request, so edits here take effect without restarting the dev server.
 *
 * The browser is the only writer of video sidecars and library docs: jobs
 * (recording, alignment, renders) return results and the client applies them,
 * so a job can never race an unsaved edit.
 */

type Handler = (req: IncomingMessage, res: ServerResponse, params: string[], body: () => Promise<Buffer>) => Promise<unknown> | unknown;

class HttpError extends Error {
  constructor(public status: number, message: string, public extra?: Record<string, unknown>) {
    super(message);
  }
}

const json = async (body: () => Promise<Buffer>) => {
  const b = await body();
  try {
    return b.length ? JSON.parse(b.toString('utf8')) : {};
  } catch (e) {
    throw new HttpError(400, `The request's body is not JSON: ${(e as Error).message}`);
  }
};

/* ------------------------------------------------------------------- jobs */

export interface Job {
  id: string;
  kind: 'align' | 'render' | 'storyboard';
  label: string;
  /** `cancelled`: stopped from the Jobs list (Cancel); what it made is deleted and nothing is recorded. */
  status: 'running' | 'done' | 'error' | 'cancelled';
  progress: number;
  log: string[];
  result?: unknown;
  error?: string;
  /** What the job wants seen even when it succeeds (an alignment that skipped words). */
  warnings?: string[];
  started: number;
  ended?: number;
}

const g = globalThis as unknown as {
  __voStudioJobs?: Map<string, Job>;
  __voStudioJobSeq?: number;
  __voStudioMine?: Map<string, Map<string, number>>;
  __voStudioMineAt?: Map<string, string>;
  __voStudioMade?: Set<string>;
  __voStudioKids?: Map<string, { child: ChildProcess; stopped?: string; tree?: { note: () => void } }>;
  __voStudioLastWrite?: Map<string, { id: string; hash: string | null; base?: string | null }>;
};
const jobs = (g.__voStudioJobs ??= new Map<string, Job>());
/** Each running job's process, for Cancel, and what the job leaves if stopped (`runJob`'s `stopped`). */
const kids = (g.__voStudioKids ??= new Map<string, { child: ChildProcess; stopped?: string; tree?: { note: () => void } }>());
/** How long a job's output is read after its process exits, for a process it started that holds the output open. */
const OUTPUT_GRACE = 200;

const runJob = (
  kind: Job['kind'],
  label: string,
  cmd: string,
  /** A function gets the job's id, for a file named after the job. */
  args: string[] | ((id: string) => string[]),
  opts: {
    cwd: string;
    onDone?: (job: Job) => unknown;
    /** After the job ends, however it ended: what it leaves behind goes. */
    onEnd?: (job: Job) => void;
    /** What a job killed part way leaves, for the error to say ("out/X.mp4 is as it was"). */
    stopped?: string;
    progress?: (line: string) => number | null;
    warning?: (line: string) => string | null;
    /**
     * The line a run prints once what it made is whole. One that exits 0 without it was stopped part way (remotion
     * exits 0 on SIGINT) and fails, saying so.
     */
    finished?: (line: string, job: Job) => boolean;
    /**
     * A tmp directory of the run's own (its TMPDIR), named from this, removed once the job ends, however it ended:
     * remotion keeps its bundle, frames and browser profile in tmp, and a render that failed left them there.
     */
    tmp?: string;
    /** Where that directory goes: the system's tmp unless given. */
    tmpIn?: string;
    /** More environment for the run. */
    env?: Record<string, string>;
  },
): Job => {
  g.__voStudioJobSeq = (g.__voStudioJobSeq ?? 0) + 1;
  const job: Job = { id: `j${g.__voStudioJobSeq}`, kind, label, status: 'running', progress: 0, log: [], started: Date.now() };
  jobs.set(job.id, job);
  // The first error line, kept after the log has scrolled past it: a failure leads with it, not with stack frames.
  let firstError: string | undefined;
  // A disk full or over its quota, said plainly ahead of the raw text, and the line that said it.
  let space: { plain: string; line: string } | undefined;
  // Seen as it goes by: the log keeps only its last lines.
  let finished = false;
  if (opts.tmp && opts.tmpIn) mkdirSync(opts.tmpIn, { recursive: true });
  const own = opts.tmp ? mkdtempSync(join(opts.tmpIn ?? tmpdir(), `${opts.tmp}-`)) : undefined;
  // tsx keeps what it compiled in <tmp>/tsx-<user>: linked into the job's own, a render doesn't compile the renderer's
  // code afresh each time (0.3 s a render). Removing the job's folder removes only the link.
  if (own)
    try {
      const tsx = `tsx-${process.geteuid?.() ?? userInfo().username}`;
      mkdirSync(join(tmpdir(), tsx), { recursive: true });
      symlinkSync(join(tmpdir(), tsx), join(own, tsx), 'junction');
    } catch {}
  const child = spawn(cmd, typeof args === 'function' ? args(job.id) : args, { cwd: opts.cwd, env: { ...process.env, VO_STUDIO_PKG: PKG, VO_STUDIO_PROJECT: PROJECT, FORCE_COLOR: '0', ...opts.env, ...(own ? { TMPDIR: own } : {}) } });
  // What it starts, noted as it runs: a browser it leaves running when it ends is killed then (watchTree).
  const tree = watchTree(child.pid);
  const onLine = (line: string) => {
    const l = line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim();
    if (!l) return;
    // "Error: …", "TypeError: …", "align: error: …"; not a line that only mentions one in passing.
    if (!firstError && /^(\w+: )?\w*(Error|error)\b/.test(l)) {
      firstError = l;
      // A run says it failed before it exits: what it has running now is what a failure can leave.
      tree.note();
    }
    if (!space) {
      const plain = spaceProblem(l);
      if (plain) space = { plain, line: l };
    }
    job.log.push(l);
    if (job.log.length > 80) job.log.shift();
    if (opts.finished?.(l, job)) finished = true;
    const p = opts.progress?.(l);
    if (p !== null && p !== undefined) job.progress = p;
    const w = opts.warning?.(l);
    if (w) (job.warnings ??= []).push(w);
  };
  // Whole lines of each stream: a read can end mid-line, or mid-character, when the loop was busy and output piled up,
  // and a render's last line ("+ <file>") read in two halves would fail a finished render.
  const lines = () => {
    const decoder = new StringDecoder('utf8');
    let carry = '';
    return {
      data: (d: Buffer) => {
        const parts = (carry + decoder.write(d)).split(/[\r\n]+/);
        carry = parts.pop() ?? '';
        parts.forEach(onLine);
      },
      flush: () => {
        const rest = carry + decoder.end();
        carry = '';
        if (rest) onLine(rest);
      },
    };
  };
  const out = lines();
  const err = lines();
  child.stdout.on('data', out.data);
  child.stderr.on('data', err.data);
  kids.set(job.id, { child, stopped: opts.stopped, tree });
  child.on('error', (e) => {
    if (job.status === 'cancelled') return;
    job.status = 'error';
    job.error = e.message;
    job.ended = Date.now();
  });
  // Over when the run exits, not when its output closes: a process it started that kept that output (uv's python, its
  // parent killed) holds it open, and the job would show running, and the sweep that stops that process wait, until
  // Cancel. What the run wrote is read for a moment more. A run that never started closes with no exit.
  let over = false;
  const end = (code: number | null, sig: NodeJS.Signals | null) => {
    if (over) return;
    over = true;
    child.stdout.destroy();
    child.stderr.destroy();
    out.flush();
    err.flush();
    kids.delete(job.id);
    // However it ended (done, failed, cancelled, killed): nothing it started outlives it.
    const left = tree.sweep();
    if (left) job.log.push(`Stopped ${left} process${left === 1 ? '' : 'es'} it left running.`);
    // Its own tmp goes after the sweep, with nothing it started left to write there.
    if (own)
      try {
        rmSync(own, { recursive: true, force: true });
      } catch (e) {
        job.log.push(`Could not remove its tmp directory ${own}: ${(e as Error).message}`);
      }
    // A script that removes its run's directory on a signal exits 128 plus its number (scripts/lib/run-dir.mjs): that
    // is the signal stopping it, as when it is killed outright.
    const signal = sig ?? (['SIGINT', 'SIGTERM', 'SIGHUP'] as const).find((n) => code === 128 + constants.signals[n]) ?? null;
    if (job.status === 'cancelled') {
      opts.onEnd?.(job);
      return;
    }
    job.ended = Date.now();
    if (code === 0 && !signal) {
      try {
        if (opts.finished && !finished) throw new Error(`Stopped before it finished${opts.stopped ? `: ${opts.stopped}` : ''}.`);
        job.result = opts.onDone?.(job);
        job.status = 'done';
        job.progress = 1;
      } catch (e) {
        job.status = 'error';
        job.error = (e as Error).message;
      }
    } else if (job.status !== 'error') {
      job.status = 'error';
      const tail = job.log.slice(-6).filter((l) => l !== firstError);
      // Killed (a SIGTERM from outside): the log's last lines only say how far it got.
      // Out of disk space: said first, then the raw text it came from.
      const raw = [firstError, ...(space && space.line !== firstError && !tail.includes(space.line) ? [space.line] : []), ...tail];
      job.error = signal
        ? `Stopped by ${signal} before it finished${opts.stopped ? `: ${opts.stopped}` : ''}.`
        : [space?.plain, ...raw].filter(Boolean).join('\n') || `exit ${code}`;
    }
    opts.onEnd?.(job);
  };
  // The grace, then an immediate: one that runs after the poll that reads what came in meanwhile, though the loop was
  // busy past the grace (a timer due then would run first, and the run's last line go unread).
  child.on('exit', (code, sig) => void setTimeout(() => setImmediate(() => end(code, sig)), OUTPUT_GRACE));
  child.on('close', end);
  return job;
};

/** How long a cancelled job has to stop on SIGTERM before it is killed. */
const CANCEL_GRACE = 3000;

/**
 * Cancel from the Jobs list: the job is cancelled at once, and its process is sent SIGTERM, which lets remotion close
 * its browser. Remotion can hang on it instead (SIGTERM closes a browser it is about to use), so one still running a
 * few seconds later is killed. What the job made goes when the process ends (its `onEnd`).
 */
const cancelJob = (id: string): Job => {
  const job = jobs.get(id);
  if (!job) throw new HttpError(404, 'the editor server no longer has that job (it restarted?)');
  if (job.kind === 'align') throw new HttpError(409, 'An alignment runs to the end: it takes seconds, and its take waits on it.');
  if (job.status !== 'running') return job;
  job.status = 'cancelled';
  job.ended = Date.now();
  const kid = kids.get(id);
  job.error = `Cancelled${kid?.stopped ? `: ${kid.stopped}` : ''}.`;
  const child = kid?.child;
  if (child) {
    // What it has running as it is stopped, however new: none of it outlives the job (runJob's sweep).
    kid.tree?.note();
    child.kill('SIGTERM');
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }, CANCEL_GRACE).unref();
  }
  return job;
};

/** A job with this label still running: a second render of the same composition would write the same file. */
const refuseIfRunning = (label: string) => {
  const j = [...jobs.values()].find((x) => x.label === label && x.status === 'running');
  if (j) throw new HttpError(409, `${label} is already running (${j.id}); wait for it to finish.`);
};

const fraction = (line: string): number | null => {
  const m = /(\d+)\s*\/\s*(\d+)/.exec(line);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return b > 0 && a <= b ? a / b : null;
};

/** How much of a render's progress bar its frames fill; encoding the video fills the rest. */
const RENDER_SHARE = 0.85;
/**
 * Remotion's progress, its output not a terminal: "Rendered 120/300, time remaining: 5s" while frames render, then
 * "Encoded 250/300" once every frame is rendered and the video is still encoding.
 */
const renderProgress = (line: string): number | null => {
  const f = fraction(line);
  if (f === null) return null;
  if (/render|frame/i.test(line)) return RENDER_SHARE * f;
  if (/encod/i.test(line)) return RENDER_SHARE + (1 - RENDER_SHARE) * f;
  return null;
};

/** The first line a render prints once it has bundled the video and library: "Rendered 0/300" as the frames start. */
const BUNDLED = /^(Rendered \d+\s*\/\s*\d+|Encoded \d+\s*\/\s*\d+)/;

/** A process still running: kill(pid, 0) sends nothing, and fails for one that isn't (EPERM is one that is). */
const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/* ---------------------------------------------------------------- library */

const LIB_KINDS = { component: 'components', layout: 'layouts', template: 'templates' } as const;
type LibKind = keyof typeof LIB_KINDS;

const loadLibrary = (): Library => {
  const read = <T extends LibraryDoc | SceneTemplateDoc>(kind: LibKind) =>
    Object.fromEntries(
      listJson(join(LIBRARY_DIR, LIB_KINDS[kind])).flatMap((f) => {
        try {
          const d = migrateLibraryDoc<T>(readJson(f));
          return [[d.id, d]];
        } catch {
          return []; // reported by `vo-studio check`
        }
      }),
    );
  return { components: read<LibraryDoc>('component'), layouts: read<LibraryDoc>('layout'), templates: read<SceneTemplateDoc>('template') };
};

const libFile = (kind: string, id: string) => {
  if (!(kind in LIB_KINDS)) throw new HttpError(400, `unknown library kind ${kind}`);
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new HttpError(400, `bad id ${id}`);
  return join(LIBRARY_DIR, LIB_KINDS[kind as LibKind], `${id}.json`);
};

/** Each library doc's file hash, by `kind:id`: what a save checks it is replacing. */
const libHashes = (): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const kind of Object.keys(LIB_KINDS) as LibKind[])
    for (const f of listJson(join(LIBRARY_DIR, LIB_KINDS[kind]))) {
      const h = fileHash(f);
      if (h) out[`${kind}:${basename(f, '.json')}`] = h;
    }
  return out;
};

/**
 * `?base=<hash>` on a library write: the file must still be the one the edit
 * started from (`none`: not there at all). No base: write regardless (the
 * conflict banner's Overwrite).
 */
const checkLibBase = (url: string | undefined, file: string, tag: string) => {
  const base = /[?&]base=([^&]+)/.exec(url ?? '')?.[1];
  if (base === undefined) return;
  const now = fileHash(file);
  if ((base === 'none' ? null : base) !== now) throw new HttpError(409, `${tag} changed on disk`, { kind: 'library', tag });
};

/**
 * Every library doc a saved video's scenes place, whether it still exists or not: a new doc must not take one of these
 * ids, or a scene still pointing at a deleted doc would quietly draw the new one.
 */
const lessonRefs = (): string[] => {
  const out = new Set<string>();
  for (const f of listJson(LESSONS_DIR)) {
    try {
      const l = readJson<LessonDoc>(f);
      for (const sc of Object.values(l.scenes ?? {})) for (const e of sc.elements ?? []) if (e.type === 'instance' && e.ref) out.add(e.ref);
    } catch {
      /* an unreadable sidecar is reported by `vo-studio check` */
    }
  }
  return [...out];
};

/** A place that uses a library doc: a scene of a video, or another library doc (a template has neither). */
/** `names`: what the scene's own instances of the doc are called, where one was given a name. */
type Use = { label: string; lesson?: string; scene?: string; names?: string[]; doc?: { kind: 'layout' | 'component'; id: string } };

/** Every scene in every saved video, and every library doc, that places `ref` (directly or nested). */
const usesOf = (ref: string): Use[] => {
  const lib = loadLibrary();
  const docs = { ...lib.layouts, ...lib.components };
  const uses = (els: { type: string; ref?: string }[], seen = new Set<string>()): boolean =>
    els.some((e) => e.type === 'instance' && e.ref && (e.ref === ref || (!seen.has(e.ref) && uses(docs[e.ref]?.elements ?? [], new Set([...seen, e.ref])))));
  const out: Use[] = [];
  for (const f of listJson(LESSONS_DIR)) {
    try {
      const l = readJson<LessonDoc>(f);
      for (const [id, sc] of Object.entries(l.scenes ?? {})) {
        if (!uses(sc.elements ?? [])) continue;
        const names = (sc.elements ?? []).flatMap((e) => (e.type === 'instance' && e.ref === ref && e.name ? [e.name] : []));
        out.push({ label: `${l.id} “${sc.title || id}”`, lesson: l.id, scene: id, ...(names.length ? { names } : {}) });
      }
    } catch {
      /* an unreadable sidecar is reported by `vo-studio check` */
    }
  }
  for (const d of Object.values(docs)) if (d.id !== ref && uses(d.elements)) out.push({ label: `${d.kind} "${d.name}"`, doc: { kind: d.kind, id: d.id } });
  for (const t of Object.values(lib.templates)) if (uses(t.elements)) out.push({ label: `template "${t.name}"` });
  return out;
};

type RekeyBody = Partial<Rekey> & { skip?: string; here?: boolean; dry?: boolean };

const and = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : (xs[0] ?? ''));

/**
 * A slot or internal cue of a library doc renamed or removed: every saved video but the one open in the editor
 * asking (`skip`: it rewrites its own copy, and the library) follows, in one request. `dry`: only say which would.
 * The locked editor rewrites only videos it made: one it didn't (the author's) refuses the whole rename, the open
 * one too when its own uses hold the name (`here`). A cue another video still times something to isn't removed.
 */
const rekeyRoute = (b: RekeyBody) => {
  if (typeof b.ref !== 'string' || (b.kind !== 'slot' && b.kind !== 'cue') || typeof b.from !== 'string' || !(b.to === null || typeof b.to === 'string'))
    throw new HttpError(400, 'a rekey names ref, kind (slot or cue), from and to');
  const r: Rekey = { ref: b.ref, kind: b.kind, from: b.from, to: b.to };
  const skip = typeof b.skip === 'string' ? b.skip : undefined;
  const found = rekeyLessons(loadLibrary(), r, skip);
  const timed = found.filter((l) => l.timed.length).map((l) => ({ id: l.id, scenes: l.timed }));
  if (timed.length) throw new HttpError(409, `@${r.from} is still timed to in ${and(timed.map((l) => l.id))}`, { kind: 'timed', lessons: timed });
  if (LOCKED) {
    const theirs = [...(b.here && skip && !made.has(skip) ? [skip] : []), ...found.filter((l) => l.changes.length && !made.has(l.id)).map((l) => l.id)];
    if (theirs.length) throw new HttpError(423, `${r.to === null ? 'Delete' : 'Rename'} it in the unlocked editor: ${and(theirs)} ${theirs.length === 1 ? 'uses' : 'use'} it`, { kind: 'owner', lessons: theirs });
  }
  const lessons = found.flatMap(({ id, scenes }) => (scenes.length ? [{ id, scenes }] : []));
  return { op: b.dry ? null : writeRekeys(found), lessons };
};

/**
 * Videos the locked editor made (`createLesson`, `runImporter`): the only ones a rename of a library slot or cue may
 * rewrite from it. In memory, like `mine`: after a restart every video is the author's.
 */
const made = (g.__voStudioMade ??= new Set<string>());

/* ---------------------------------------------------------------- videos */

const fileHash = (file: string): string | null => (existsSync(file) ? sha(readFileSync(file, 'utf8')) : null);

const lessonPayload = (id: string) => {
  scriptFor(id);
  const l = loadLesson(id);
  const side = sidecarPath(id);
  const file = existsSync(side) ? readFileSync(side, 'utf8') : null;
  // The video is sent re-timed to the script as it is now. `sidecarInStep`: the file holds exactly that, so opening it
  // has nothing to write. Not when there is no file yet, or the script changed outside the editor since it was saved.
  // `sidecarGone`: there is none, but the video had one, so opening it writes no empty one unasked.
  const sidecarGone = file === null && hadSidecar(side);
  return { ...l, sidecarHash: file === null ? null : sha(file), sidecarInStep: file === jsonText(l.lesson), sidecarGone, approvals: approvalsOf(l.scriptPath, l.script) };
};

/**
 * Whether the review workflow is on: the project asked for it (`review.approvals`) and is in a git repository, which
 * is where it reads who wrote a line. The agents' locked editor needs it.
 */
export const approvalsOn = (): boolean => !!projectConfig().review?.approvals && !!GIT_ROOT;

/**
 * A staging file that isn't there was there before: git has it (in the index, or in a commit of any branch or stash),
 * or this server wrote it (deleted since, or put away by a branch switch). A video that never had one has none of these.
 */
const hadSidecar = (side: string) => {
  if (lastWrite.has(side)) return true;
  const git = (args: string[]) => spawnSync('git', args, { cwd: REPO, encoding: 'utf8' }).stdout?.trim() ?? '';
  const rel = repoRel(side);
  return !!git(['ls-files', '--', rel]) || !!git(['log', '--all', '-1', '--format=%H', '--', rel]);
};

/**
 * Each VO paragraph's approval (`approvals`), and in the locked editor the
 * other lines it must keep (`#kept`, by `lineKey`): a heading or note someone
 * else wrote and nobody committed, and any above the last reviewed marker. The
 * editor checks a merge or split against them, and keeps a note among them
 * read-only, so it doesn't make a save that would be refused.
 */
const approvalsOf = (file: string, script: ScriptDoc, text = readFileSync(file, 'utf8')) => {
  // The review workflow is off unless the project turns it on: nothing is badged, tagged or kept.
  if (!approvalsOn()) return {};
  if (!LOCKED) return approvals(file, script, text);
  // A paragraph is the author's to the editor as it is to the save: its own hidden lines don't make it so.
  const kept = protectedLines(file, text, mineOf(file, text));
  const a = approvals(file, script, text, new Set(kept.map((k) => k.n)));
  a['#kept'] = Object.fromEntries([
    ...kept.flatMap((k) => (k.heard === null && lineKey(k.text) ? [[lineKey(k.text), 'approved' as const]] : [])),
    ...reviewedKept(text).map((k) => [k, 'approved' as const]),
  ]);
  return a;
};

const LESSON_ID = /^[A-Za-z0-9-]+$/;

/**
 * The script a video id may write: the one `listLessons` finds for it in the
 * scripts folder. Never a path taken from the request body.
 */
const scriptFor = (id: string): string => {
  if (!LESSON_ID.test(id)) throw new HttpError(400, `bad video id ${id}`);
  const metas = listLessons().filter((l) => l.id === id);
  if (!metas.length) throw new HttpError(404, `no script for video ${id} in the project's scripts folder`);
  if (metas.length === 1) return metas[0].script;
  // Two scripts with this id: the one the sidecar names, as loadLesson reads it, so a save goes where it was read.
  let named: string | undefined;
  try {
    named = (JSON.parse(readFileSync(sidecarPath(id), 'utf8')) as { script?: string }).script;
  } catch {
    // No sidecar yet, or unreadable: the first, as loadLesson then reads.
  }
  return (metas.find((m) => m.script === named) ?? metas[0]).script;
};

/**
 * `paired`: the staging only fits the script sent with it (a scene merged or split): it is written with that script or not at all.
 * `id`: this save's, and `lost`: those of the editor's saves that got no answer (the network, a server error) since its last answer.
 */
type SaveBody = { lesson?: LessonDoc; script?: ScriptDoc; baseHash?: string; baseSidecar?: string | null; force?: 'script' | 'sidecar'; paired?: boolean; id?: string; lost?: string[] };

/**
 * The save that last wrote each video file, the file it left, and the base it was sent with (before any rebase). A save
 * whose answer was lost went in all the same: while the file is as it left it, the editor's next save from that same
 * base is based on it, not a clash with its own write. One from another base has taken in a change since, so a file
 * back as the lost save left it is someone else's doing, and clashes as any would.
 */
const lastWrite = (g.__voStudioLastWrite ??= new Map<string, { id: string; hash: string | null; base?: string | null }>());
const wroteLost = (file: string, hash: string | null, base: string | null | undefined, lost: unknown) => {
  const w = lastWrite.get(file);
  return !!w && Array.isArray(lost) && lost.includes(w.id) && w.hash === hash && w.base === base;
};

/**
 * Save a video: its script and its staging, each judged on its own. A newer
 * file on disk (another editor, an agent, another tab) is a conflict for that part
 * only; the other part still saves. `force` writes one part over a newer file
 * (the conflict banner's Overwrite). Always 200: the result says what happened
 * to each part. Both parts are settled before either file is written, so a
 * save that can't be made (staging that can't be synced to the script, an
 * unclosed NEW VO tag) is an error that leaves both files as they were. Staging
 * sent `paired` with its script waits (`held`) when the script doesn't go in,
 * and the script waits when that staging is a conflict.
 */
const saveLesson = (id: string, body: SaveBody) => {
  const scriptRel = scriptFor(id);
  const scriptPath = fromRepo(scriptRel);
  if (!existsSync(scriptPath)) throw new HttpError(404, `script not found: ${scriptRel}`);
  if (body.lesson && body.lesson.id !== id) throw new HttpError(400, 'video id mismatch');
  const read = readFileSync(scriptPath, 'utf8');
  // Files still as a save of this editor's that got no answer left them: that is what this one is based on.
  const sent = { script: body.baseHash, sidecar: body.baseSidecar };
  if (wroteLost(scriptPath, sha(read), sent.script, body.lost)) body.baseHash = sha(read);
  if (body.baseSidecar !== undefined && wroteLost(sidecarPath(id), fileHash(sidecarPath(id)), sent.sidecar, body.lost)) body.baseSidecar = fileHash(sidecarPath(id));
  // The script once this save is done: what it writes, or the file as read.
  let md = read;
  let write: string | null = null;
  let scriptStatus: 'none' | 'written' | 'unchanged' | 'conflict' | 'locked' | 'held' = 'none';
  let lockedLines: string[] = [];
  let lockedMarkers = false;
  let lockedEol = false;
  let scriptRewritten = false;
  // The locked editor never overwrites a newer script: what changed on disk may be the author's.
  const force = body.force === 'script' && !LOCKED;
  if (body.script) {
    // The file keeps its line endings: each line read keeps its own, and a new scene takes the file's.
    body.script.eol = parseScript(read).eol;
    // In a file that mixes line endings, a line moved to a scene that mostly uses the other one takes that ending,
    // which git counts as a new line and a new author: the locked editor leaves such a file alone.
    const mixed = /\r\n/.test(read) && /(^|[^\r])\n/.test(read);
    // The locked editor must say which file its edit started from: a copy that doesn't may be older than the file.
    const stale = LOCKED ? body.baseHash !== sha(read) : !!body.baseHash && body.baseHash !== sha(read);
    if (stale && !force) scriptStatus = 'conflict';
    else if (LOCKED && mixed) {
      scriptStatus = 'locked';
      lockedEol = true;
    } else {
      const sentText = serializeScript(body.script);
      const next = LOCKED ? tagNewVO(sentText, read) : sentText;
      const open = LOCKED ? openTag(read, next) : undefined;
      if (open !== undefined)
        throw new HttpError(422, `Nothing saved: a VO line opens a [NEW VO tag and doesn't close it on that line (“${open.trim().slice(0, 80)}”). Close it with ] or take it out.`);
      const refusal = LOCKED && next !== read ? lockRefusal(read, next, protectedLines(scriptPath, read, mineOf(scriptPath, read))) : { lines: [], markers: false };
      // Every line with new heard words has its tag where it is seen. One the tagging couldn't place there (a `%%`
      // comment above that closes in a cue's first half) would be heard untagged, and counted as the author's. Checked
      // once the lock lets the save through, so a save that touches the author's lines is refused as that, naming them.
      const untagged = LOCKED && !refusal.lines.length && !refusal.markers ? untaggedNewVO(read, next) : undefined;
      // A line the parser reads as raw is VO to Obsidian alone: a line a paragraph goes on over, or after an HTML
      // comment, a `<!-->` the parser runs on past too (`rawShown`). The tagging doesn't reach it.
      const rawToParser = (line: string) =>
        lineKind(line) === 'raw' ||
        line.includes('-->') ||
        parseScript(next).sections.some((s) => s.kind === 'scene' && s.blocks.some((b) => b.kind === 'raw' && b.line && next.split('\n').slice(b.line - 1, b.line - 1 + (b.lines ?? 1)).includes(line)));
      const untaggedRefusal = (line: string) =>
        rawToParser(line)
          ? `Nothing saved: Obsidian would show new words as VO with no [NEW VO tag first (“${line.trim().slice(0, 80)}”): a line it reads as paragraph text (a list item from 2 right under a paragraph, a | line that starts no table, a line after a blank line less far in than the list item's text above it), or words after an HTML comment (its -->, or a <!--> or <!---> that closes itself). Start the line with the tag, or take the words out.`
          : `Nothing saved: new VO words would be heard with no [NEW VO tag outside the %% comments (“${line.trim().slice(0, 80)}”). Close the comment above that line, or take out its %%.`;
      if (untagged !== undefined) throw new HttpError(422, untaggedRefusal(untagged));
      // Nor a `%%` Obsidian reads otherwise than the editor: one nothing in its section closes (an odd one in a
      // title), which Obsidian pairs with the next one down the file, or one the editor pairs that Obsidian reads as
      // text. Nor a ``` or `<!--` nothing in its section closes, which Obsidian runs on over the headings below. Nor a
      // comment the editor reads over several lines where Obsidian may read code.
      // Obsidian would hide what the editor shows (a tag, the author's lines) or show what it hides (new words) to
      // someone reading the file there.
      const stray = LOCKED && next !== read && !refusal.lines.length && !refusal.markers ? newStrayPct(read, next) : undefined;
      // And every line with new words Obsidian shows has its tag first there (`untaggedNewVO` in Obsidian's reading):
      // below a `%%` it reads otherwise, the save's own or the author's, which shifts every pair under it or folds
      // paragraphs into a note that Obsidian shows as VO. Where the save holds such a `%%` on another line, that line
      // is the cause and the refusal names it; on the same line (a cue whose `%%` Obsidian pairs with one typed above
      // it), the missing tag says it.
      const shown = LOCKED && next !== read && !refusal.lines.length && !refusal.markers ? untaggedNewVO(read, next, 'obsidian') : undefined;
      if (stray && stray.line !== shown) throw new HttpError(422, strayRefusal(stray));
      if (shown !== undefined) throw new HttpError(422, untaggedRefusal(shown));
      if (stray) throw new HttpError(422, strayRefusal(stray));
      // Nor new words Obsidian shows untagged: the tag went where the editor hears words, and Obsidian pairs a `%%` the
      // editor reads as text (one typed before a cue or scene marker) with the next one down.
      const unseen = LOCKED && next !== read && !refusal.lines.length && !refusal.markers ? unseenNewVO(read, next) : undefined;
      if (unseen !== undefined)
        throw new HttpError(
          422,
          `Nothing saved: new VO words would show in Obsidian with no [NEW VO tag first (“${unseen.trim().slice(0, 80)}”). Obsidian pairs a %% the editor reads as text (one typed before a cue or scene marker) with the next %% below it. Write it %\\%, or take it out.`,
        );
      if (refusal.lines.length || refusal.markers) {
        scriptStatus = 'locked';
        lockedLines = refusal.lines;
        lockedMarkers = refusal.markers;
      } else if (next !== read) {
        write = md = next;
        scriptStatus = 'written';
        // The server changed what was sent (the locked editor tags new VO): the client takes the file's version.
        scriptRewritten = sentText !== next;
      } else {
        scriptStatus = 'unchanged';
        // Unchanged because the server put back what was sent without (a stripped NEW VO tag): the client shows the file.
        scriptRewritten = sentText !== next;
      }
    }
  }
  const side = sidecarPath(id);
  let sidecarStatus: 'none' | 'written' | 'conflict' | 'held' = 'none';
  const scriptIn = () => scriptStatus === 'written' || scriptStatus === 'unchanged';
  let lesson: LessonDoc | undefined = body.lesson;
  let orphans: string[] = [];
  const syncTo = (text: string) => {
    if (!lesson) return;
    lesson.script = scriptRel;
    try {
      orphans = syncLesson(lesson, parseScript(text)).orphans;
    } catch (e) {
      throw new HttpError(400, `Nothing saved: the staging can't be synced to the script (${(e as Error).message})`);
    }
  };
  if (lesson) {
    const onDisk = fileHash(side);
    // `baseSidecar: null` means the editor saw no sidecar: one written since by another tab is a conflict too. One the
    // editor read and is now gone (deleted, put away by git) is one as well: the editor asks before writing it anew.
    if (body.baseSidecar !== undefined && body.baseSidecar !== onDisk && body.force !== 'sidecar') sidecarStatus = 'conflict';
    else if (body.paired && body.script && !scriptIn()) sidecarStatus = 'held';
    else {
      syncTo(md);
      sidecarStatus = 'written';
    }
    // Staging that fits only the script sent with it clashed with the file's: written alone, that script would leave
    // the files disagreeing (a merged scene's heading gone, its staging still in its own scene). It waits too.
    if (sidecarStatus === 'conflict' && body.paired && write !== null) {
      write = null;
      md = read;
      scriptStatus = 'held';
      scriptRewritten = false;
    }
  }
  // A save that doesn't write the staging reads it back once the script is in (below). One that can't be read (half
  // written, a merge left in it) fails the save here, before the script is written, not after. The answer says nothing
  // was written (a 4xx, `unreadable`): the editor sends it again once a look at the disk finds the file readable.
  if (sidecarStatus !== 'written' && existsSync(side))
    try {
      readSidecar(side);
    } catch (e) {
      throw new HttpError(422, `Nothing saved: ${(e as Error).message}`, { kind: 'unreadable' });
    }
  if (write !== null) {
    // The file once more, just before writing over it: an edit that landed while this save was checked
    // (another editor, the unlocked one) is a conflict, not something to lose.
    const now = readFileSync(scriptPath, 'utf8');
    if (now !== read && !force) {
      scriptStatus = 'conflict';
      scriptRewritten = false;
      md = now;
      if (sidecarStatus === 'written' && body.paired) sidecarStatus = 'held';
      else if (sidecarStatus === 'written') syncTo(md);
    } else {
      writeAtomic(scriptPath, write);
      if (LOCKED) recordWrite(scriptPath, read, write);
      if (body.id) lastWrite.set(scriptPath, { id: body.id, hash: sha(write), base: sent.script });
    }
  }
  if (sidecarStatus === 'written' && lesson) {
    try {
      const text = jsonText(lesson);
      writeAtomic(side, text);
      if (body.id) lastWrite.set(side, { id: body.id, hash: sha(text), base: sent.sidecar });
    } catch (e) {
      // The two go in together or not at all: the script written above is put back (unless something wrote it since),
      // so the editor's next save starts from the file it read, not a clash with its own edit.
      try {
        if (write !== null && scriptStatus === 'written' && readFileSync(scriptPath, 'utf8') === write) {
          writeAtomic(scriptPath, read);
          if (LOCKED) recordWrite(scriptPath, write, read);
        }
      } catch (back) {
        // The staging's failure is the one to report: the script's own save goes again with the retry.
        console.error(`[editor] couldn't put the script back after the staging failed to save: ${(back as Error).message}`);
      }
      throw e;
    }
  } else {
    const l = loadLesson(id);
    lesson = l.lesson;
    orphans = l.orphans;
  }
  const script = parseScript(md);
  return { lesson, script, scriptHash: sha(md), sidecarHash: fileHash(side), orphans, approvals: approvalsOf(scriptPath, script, md), scriptStatus, sidecarStatus, lockedLines, lockedMarkers, lockedEol, scriptRewritten };
};

/**
 * Lines the locked editor wrote into each script, by `lineKey`, counted (added
 * less removed): how its own uncommitted notes and Open flags lines are told
 * from the author's, which it must keep. VO it writes carries the NEW VO tag
 * instead. In memory only: after a restart its own uncommitted lines are kept
 * like the author's until they are committed.
 */
const mine = (g.__voStudioMine ??= new Map<string, Map<string, number>>());
/** Each script as the locked editor last wrote it, after the script as HEAD had it then (`atHead`). */
const mineAt = (g.__voStudioMineAt ??= new Map<string, string>());
/** The script's blob in HEAD, '' for none: with the file, it says which of the file's lines are uncommitted. */
const atHead = (file: string) => git(['rev-parse', '-q', '--verify', `HEAD:${repoRel(file)}`]).stdout?.trim() ?? '';
/**
 * `mine` for a file read as `text`. It holds only while the file is as the
 * locked editor last wrote it, and HEAD has the script as it had it then: once
 * anyone else has written the file (another editor, the unlocked one), a line it
 * counts may be gone and the same words typed anew by the author, and once the
 * script's history moves, a line it counts may be committed or uncommitted
 * anew. Then it is dropped, as a restart drops it, and the editor's own
 * uncommitted lines are kept like the author's until they are committed.
 */
const mineOf = (file: string, text: string) => {
  if (mineAt.get(file) === `${atHead(file)}\n${text}`) return mine.get(file);
  mine.delete(file);
  return undefined;
};
const recordWrite = (file: string, before: string, after: string) => {
  const count = (t: string) => {
    const m = new Map<string, number>();
    for (const l of t.split('\n')) if (lineKey(l)) m.set(lineKey(l), (m.get(lineKey(l)) ?? 0) + 1);
    return m;
  };
  const was = count(before);
  const now = count(after);
  const m = mineOf(file, before) ?? new Map<string, number>();
  mineAt.set(file, `${atHead(file)}\n${after}`);
  for (const k of new Set([...was.keys(), ...now.keys()])) {
    const v = (m.get(k) ?? 0) + (now.get(k) ?? 0) - (was.get(k) ?? 0);
    if (v > 0) m.set(k, v);
    else m.delete(k);
  }
  mine.set(file, m);
};

/**
 * What the locked editor refuses: any change to a line it must keep
 * (`protectedLines`, from the file as this save read it) other than adding,
 * moving or taking out its cue markers (staging, not words) and taking whole
 * `%%…%%` comments out of it, and touching the reviewed markers or anything
 * above the last one (adding or moving a marker would approve text; only the
 * author signs off). A kept line that was spoken must still be heard as
 * it was: not moved out of VO (into Open flags, a list or a fence) and not
 * hidden in a comment. One that wasn't spoken need only stay, by its words, and
 * stay unspoken. Both hold in each reading (`Reading`): the editor's, which the
 * word clock times, and Obsidian's, which the author may read the script in.
 */
const lockRefusal = (before: string, next: string, kept: KeptLine[]): { lines: string[]; markers: boolean } => {
  const now = next.split('\n');
  const add = (m: Map<string, number[]>, k: string, n: number) => m.set(k, [...(m.get(k) ?? []), n]);
  const byKey = new Map<string, number[]>();
  now.forEach((l, i) => add(byKey, lineKey(l), i + 1));
  const lostIn = (reading: Reading, heardOf: (k: KeptLine) => string | null): Set<KeptLine> => {
    const heard = spokenByLine(next, reading);
    const spoken = new Map<string, number[]>();
    for (const [n, h] of heard) if (norm(h)) add(spoken, h, n);
    const taken = new Set<number>();
    const keeps = (k: KeptLine, as: (l: string) => boolean) => {
      const h = heardOf(k);
      const n = (h !== null ? spoken.get(h) : byKey.get(lineKey(k.text)))?.find((m) => !taken.has(m) && (h !== null || !norm(heard.get(m) ?? '')) && as(now[m - 1]));
      if (n) taken.add(n);
      return !!n;
    };
    // Lines kept exactly go first, so one left as it was never stands in for another that changed.
    return new Set(kept.filter((k) => !keeps(k, (l) => l === k.text)).filter((k) => !keeps(k, (l) => heardOf(k) === null || lessComments(k.text, l))));
  };
  const editor = lostIn('editor', (k) => k.heard);
  const obsidian = lostIn('obsidian', (k) => k.shown);
  const lost = kept.filter((k) => editor.has(k) || obsidian.has(k)).map((k) => norm(k.text));
  // Above the last marker, compared as the parser reads it: `>note` and `> note` are the same note.
  const reviewedPart = (t: string) => {
    const lines = t.split('\n');
    let last = -1;
    lines.forEach((l, i) => REVIEWED.test(l.trim()) && (last = i));
    return lines.slice(0, last + 1).map(lineKey).filter(Boolean).join('\n');
  };
  return { lines: lost, markers: reviewedPart(before) !== reviewedPart(next) };
};

/** A spoken line new in `next` with a `[NEW VO` it never closes: what such a tag would tag is unclear, so it is refused. */
const openTag = (before: string, next: string): string | undefined => {
  const had = new Set(before.split('\n'));
  const lines = next.split('\n');
  for (const n of spokenByLine(next).keys()) if (!had.has(lines[n - 1]) && hasOpenTag(lines[n - 1])) return lines[n - 1];
};

/** Why a save holding a new `%%`, ``` or `<!--` Obsidian reads otherwise than the editor (`newStrayPct`) is refused, naming its line and where it is. */
const strayRefusal = (p: StrayPct): string => {
  const quote = (l: string) => `“${l.trim().slice(0, 80)}”`;
  const said = p.context ? `${quote(p.line)}, above ${quote(p.context)}` : quote(p.line);
  const title = p.place === 'its scene' ? 'scene title' : 'heading';
  const same = p.place === 'its scene' ? 'the same scene' : p.place;
  if (p.kind === 'fence')
    return `Nothing saved: a line opens a code fence (\`\`\`) that nothing after it in ${p.place} closes (${said}). Obsidian would run the code block on past the end of ${p.place}, up to the next fence or the end of the file, and show everything between as code. Close it in ${same}, or take it out.`;
  if (p.kind === 'code')
    return `Nothing saved: a \`\`\` four or more spaces in (${said}) starts a code block to the editor, which hides the lines down to the next \`\`\` as code, but not to Obsidian, which shows them as text: new words there would show with no [NEW VO tag. Take the spaces out of both \`\`\` lines, or take them out.`;
  if (p.kind === 'html')
    return `Nothing saved: a line opens an HTML comment (<!--) that nothing after it in ${p.place} closes (${said}). Obsidian would hide everything past the end of ${p.place}, up to the next --> or the end of the file. Close it with --> in ${same}, or take it out.`;
  if (p.title)
    return `Nothing saved: a ${title} holds a %% that nothing on its line closes (${said}). Obsidian would pair it with the next %% below and hide everything between. Close it in the ${title}, or take it out.`;
  if (p.kind === 'span')
    return `Nothing saved: a %% comment runs from one line to another where Obsidian may read code (${said}): a backtick its line doesn't close, $$, a > line, a list item, a heading, an HTML line or a line four or more spaces in, in the paragraph either %% sits in, or a fence, $$ or HTML block between. Obsidian may read part of it as code or HTML (inline code over a line break, a code block in a note or a list item, an indented code block, an HTML block) and pair its %% otherwise, showing words the editor hides. Close it on the line it opens, or keep those out of the lines around it.`;
  if (p.kind === 'text')
    return `Nothing saved: a line holds a %% that the editor and Obsidian would pair differently (${said}), so each would hide words the other shows. Obsidian shows a %% in inline code or after a backslash as it is, may do the same in inline HTML, an autolink or $$ math, and starts no code block or comment at a \`\`\` or <!-- four or more spaces in. Take that %% out, or write it another way.`;
  return `Nothing saved: a line holds a %% that nothing after it in ${p.place} closes (${said}). Obsidian would pair it with a %% further down the file and hide everything between. Close it in ${same}, or take it out.`;
};

/**
 * In the locked (agent) editor, every spoken line that wasn't in the file
 * before is new and not the author's: it gets the `[NEW VO: not
 * approved]` tag, so committing it can never pass it off as the author's. Works on
 * the text as written (escaped lines and all) and as the parser reads it, so a
 * line typed into a block of another kind that reads back as VO is tagged too.
 */
const newVoTag = () => projectConfig().review?.tag ?? '[NEW VO: not approved]';
/** A cue or scene marker as text, whatever the `%%`s around it pair with, its closing `%%` escaped or not. */
const MARKER_TEXT = /%%(?:cue|scene):[^%\n]*%\\?%/g;
/** Where position `p` of a line as the parser reads it (`text`, its escapes undone) is in the line as written (`raw`). */
const rawAt = (raw: string, text: string, p: number): number => {
  let i = 0;
  for (let k = 0; k < p; k++, i++) while (i < raw.length && raw[i] !== text[k]) i++;
  return i;
};
const tagNewVO = (next: string, before: string): string => {
  // New to the spoken VO, not to the file: a line parked in Open flags and moved into a scene is new VO. A line
  // heard before only under the tag is new too: taking the tag off doesn't make it the author's.
  const had = heardUntagged(before);
  const lines = next.split('\n');
  // Each line as it is heard (`voReading`, scene by scene, as `sceneVO` reads it): a line opening, inside or closing
  // a `%%` comment is compared without the comment.
  for (const [n, r] of voReading(next)) {
    const l = lines[n - 1];
    // Tagged is the tag first in the line's words: one inside a comment or later in the line doesn't count.
    if (!norm(r.heard) || isTagged(l) || had.has(r.heard)) continue;
    // A comment a line above opened closes in this line, and its words are heard after that. The tag goes there, on
    // a line of its own with those words: first in the line, and outside the comment as the scene is heard. At the
    // line's start it would be inside the comment. Not when that `%%` starts a cue or scene marker's text (an unpaired
    // `%%` above pairs it with the marker's first half): the marker stays whole, the tag goes first, inside the
    // comment, and `untaggedNewVO` refuses the save.
    const close = r.close >= 0 ? rawAt(l, r.text, r.close) : -1;
    if (close >= 0 && ![...l.matchAll(MARKER_TEXT)].some((m) => m.index < close && m.index + m[0].length > close)) {
      const cr = l.endsWith('\r') ? '\r' : '';
      lines[n - 1] = `${l.slice(0, close)}${cr}\n${newVoTag()} ${l.slice(close).trimStart()}`;
      continue;
    }
    // The tag goes first; a backslash escape the line needed at its start no longer does.
    const u = unescapeVO(l);
    const ind = /^\s*/.exec(u)?.[0] ?? '';
    lines[n - 1] = `${ind}${newVoTag()} ${u.slice(ind.length)}`;
  }
  return lines.join('\n');
};

/**
 * The id for a new video's title when it is given none and the title opens with a number or a word that starts with
 * one ("5 Mistakes…", "3D Printing", "3-Day Weekend"): that word is the title's, not an id, so the whole title as a
 * slug is the id. A code that opens with a letter, or digits with only dashes and dots in them ("E12 Intro", "2024-03
 * Recap"), is the id it reads as.
 */
const numberLedId = (title: string) => (/^(\d+|\d[\w.-]*[A-Za-z][\w.-]*)\s+\S/.test(title) ? slug(title) : '');

/** The id of a new video, given or made from its title (`numberLedId`), refused unless it can name its files. */
const newVideoCode = (id: string | undefined, title: string) => {
  const code = (id ?? '').trim() || numberLedId(title);
  if (code && !/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(code)) throw new HttpError(400, 'an id is letters, digits and dashes (E12, 2024-03)');
  if (code && !/\d/.test(code)) throw new HttpError(400, 'an id needs a digit in it (E12), so it can be told from the first word of a title; leave it empty to use the title');
  return code;
};

/**
 * A new video's script file name: named for the id and the title, with the project's suffix if it has one, so that it
 * reads back as both. `n` above 1 goes after the title, for an import whose title a video has. Refused unless the
 * project lists it as a script, and it makes an id.
 */
const newScriptName = (code: string, title: string, n = 1) => {
  const name = `${code ? `${code} ` : ''}${title}${n > 1 ? ` ${n}` : ''}${projectConfig().scriptSuffix ?? ''}.md`;
  if (!isScriptName(name)) throw new HttpError(400, `"${name}" would not be listed as a script: the project's scriptPattern doesn't take it. Set scriptSuffix in vo-studio.config.ts to match.`);
  const meta = lessonFromFileName(name);
  if (!LESSON_ID.test(meta.id)) throw new HttpError(400, 'the title makes no id of letters, digits and dashes: give an id');
  return { name, meta };
};

/** The video that has `id` already, whatever the case: on macOS and Windows, E12 and e12 would share a sidecar and a folder of takes. */
const videoWithId = (id: string) => listLessons().find((l) => l.id.toLowerCase() === id.toLowerCase());

const createLesson = (body: { id?: string; title: string; dir?: unknown }) => {
  const title = body.title?.trim();
  if (!title) throw new HttpError(400, 'a title is required');
  if (/[\\/\x00-\x1f]|\.\./.test(title)) throw new HttpError(400, 'a title cannot contain slashes, ".." or control characters');
  const { name, meta } = newScriptName(newVideoCode(body.id, title), title);
  const taken = videoWithId(meta.id);
  if (taken) throw new HttpError(409, `a video with the id ${taken.id} exists: give this one another id or title`);
  const where = newScriptDir(SCRIPTS_DIR, body.dir);
  if ('why' in where) throw new HttpError(400, where.why);
  const file = join(where.dir, name);
  if (existsSync(file)) throw new HttpError(409, 'a script with that name already exists there; pick another id or title');
  const md = [
    `# ${meta.title}`,
    '',
    // The file ends at the heading's newline: a blank line after it would stay there, above the next scene added.
    '## S1 · Opening %%scene:opening%%',
    '',
  ].join('\n');
  writeAtomic(file, md);
  // The locked editor wrote every line of it: its own until committed, like any line it writes.
  if (LOCKED) recordWrite(file, '', md);
  if (LOCKED) made.add(meta.id);
  return { id: meta.id, title: meta.title, script: repoRel(file), dir: relative(SCRIPTS_DIR, where.dir), staged: false };
};

/* ------------------------------------------------------------------ audio */

const voDir = (lesson: string) => {
  if (!/^[A-Za-z0-9_-]+$/.test(lesson)) throw new HttpError(400, 'bad video id');
  return join(PUBLIC, 'vo', lesson);
};

const probeDuration = (file: string): number => {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' });
  if (r.error) throw new HttpError(500, 'ffprobe is not installed (it comes with ffmpeg)');
  const d = Number((r.stdout ?? '').trim());
  if (!Number.isFinite(d) || d <= 0) throw new HttpError(400, 'that file has no readable audio');
  return d;
};

/*
 * Every recording of a scene is a take, kept in public/vo/<video>/takes/ (gitignored) as
 * <scene>.<recorded at>.m4a. The take in use is copied to <scene>.m4a: renders read that file
 * and Commit… commits it. A take's alignment is kept beside it, so going back to a take that
 * was aligned before doesn't align it again. The .m4a is what the VO chain (vo-chain.ts) made of
 * the recording; the recording itself is kept too, as <scene>.<recorded at>.orig.<ext>, so
 * `vo-studio vo <video>` can run a changed chain over it again.
 */

export interface TakeInfo {
  /** When it was recorded, as in its file name: 2026-10-09T08-15-30-123Z. */
  id: string;
  /** Path under `public/`. */
  src: string;
  duration: number;
  aligned: boolean;
  /** It is what <scene>.m4a holds now. */
  current: boolean;
  /** What the scene's VO read when it was recorded or uploaded (`readKey`), kept beside it. None from before that was kept. */
  read?: string;
  /** How loud the recording came in, before the VO chain: measured as it is saved, so none from before that was. */
  level?: Level;
}

const TAKE_ID = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/;
const sceneOk = (scene: string) => {
  if (!/^[A-Za-z0-9_-]+$/.test(scene)) throw new HttpError(400, 'bad scene id');
};
const takeId = (at: Date) => at.toISOString().replace(/[:.]/g, '-');
/** What a take can be recorded or uploaded as. It is kept as it came, as <scene>.<id>.orig.<ext>, beside what the VO chain made of it. */
const ORIG = ['wav', 'mp3', 'ogg', 'm4a', 'webm'] as const;
const takePath = (lesson: string, scene: string, id: string, ext: 'm4a' | 'words.json' | 'read' | 'chain' | 'level.json' | `orig.${(typeof ORIG)[number]}`) => {
  if (!TAKE_ID.test(id)) throw new HttpError(400, 'bad take id');
  return join(voDir(lesson), 'takes', `${scene}.${id}.${ext}`);
};
const inUse = (lesson: string, scene: string, ext: 'm4a' | 'words.json') => join(voDir(lesson), `${scene}.${ext}`);
const rel = (file: string) => file.slice(PUBLIC.length + 1);

const durations = new Map<string, { key: string; d: number }>();
const durationOf = (file: string) => {
  const st = statSync(file);
  const key = `${st.size}:${st.mtimeMs}`;
  const hit = durations.get(file);
  if (hit?.key === key) return hit.d;
  const d = probeDuration(file);
  durations.set(file, { key, d });
  return d;
};

/** A take's `readKey`, if one was kept with it. */
const readOf = (lesson: string, scene: string, id: string): string | undefined => {
  const f = takePath(lesson, scene, id, 'read');
  return existsSync(f) ? readFileSync(f, 'utf8').trim() || undefined : undefined;
};
const READ_KEY = /^\d+-[0-9a-z]{1,12}$/;

/** A take's recording level, if one was measured as it was saved. */
const levelFile = (lesson: string, scene: string, id: string): Level | undefined => {
  try {
    const l = JSON.parse(readFileSync(takePath(lesson, scene, id, 'level.json'), 'utf8')) as Level;
    return typeof l.peak === 'number' && typeof l.clips === 'number' ? { peak: l.peak, clips: l.clips } : undefined;
  } catch {
    return undefined;
  }
};

const sameFile = (a: string, b: string) => existsSync(a) && existsSync(b) && statSync(a).size === statSync(b).size && readFileSync(a).equals(readFileSync(b));

const listTakes = (lesson: string, scene: string): { takes: TakeInfo[] } => {
  sceneOk(scene);
  const dir = join(voDir(lesson), 'takes');
  const ids = () =>
    (existsSync(dir) ? readdirSync(dir) : [])
      .map((f) => (f.startsWith(`${scene}.`) && f.endsWith('.m4a') ? f.slice(scene.length + 1, -4) : ''))
      .filter((id) => TAKE_ID.test(id))
      .sort();
  let all = ids();
  const cur = inUse(lesson, scene, 'm4a');
  // A take in use from before takes were kept (or copied in by hand) joins the list, with its alignment.
  if (existsSync(cur) && !all.some((id) => sameFile(takePath(lesson, scene, id, 'm4a'), cur))) {
    const id = takeId(statSync(cur).mtime);
    writeAtomic(takePath(lesson, scene, id, 'm4a'), readFileSync(cur));
    if (existsSync(inUse(lesson, scene, 'words.json'))) writeAtomic(takePath(lesson, scene, id, 'words.json'), readFileSync(inUse(lesson, scene, 'words.json')));
    // Made, most likely, with the settings saved beside it: a clone has the take in use and content/vo-chain.json, not
    // takes/. Marked so, it isn't listed as made with other settings, and Apply won't treat the voice a second time.
    try {
      markTake(lesson, scene, id, readSound().chain);
    } catch {}
    all = ids();
  }
  return {
    takes: all.map((id) => {
      const file = takePath(lesson, scene, id, 'm4a');
      const read = readOf(lesson, scene, id);
      const level = levelFile(lesson, scene, id);
      // One ffprobe can't read (a file cut short, copied in by hand) is listed at no length, so it can still be deleted.
      let duration = 0;
      try {
        duration = durationOf(file);
      } catch {}
      return {
        id,
        src: rel(file),
        duration,
        aligned: existsSync(takePath(lesson, scene, id, 'words.json')),
        current: sameFile(file, cur),
        ...(read ? { read } : {}),
        ...(level ? { level } : {}),
      };
    }),
  };
};

/**
 * A new take. It doesn't replace the one in use: the editor puts it in use when the scene has none, or when asked.
 * `read`: what the scene's VO read as it was recorded, kept beside it so the scene can tell when its VO changes.
 */
const saveAudio = async (lesson: string, scene: string, data: Buffer, type: string, read?: string): Promise<TakeInfo> => {
  sceneOk(scene);
  if (!data.length) throw new HttpError(400, 'empty recording');
  const ext = type.includes('wav') ? 'wav' : type.includes('mpeg') ? 'mp3' : type.includes('ogg') ? 'ogg' : type.includes('mp4') || type.includes('m4a') ? 'm4a' : 'webm';
  const id = takeId(new Date());
  const out = takePath(lesson, scene, id, 'm4a');
  const orig = takePath(lesson, scene, id, `orig.${ext}`);
  mkdirSync(dirname(out), { recursive: true });
  const part = join(dirname(out), `.${scene}.${id}.part.m4a`);
  const { chain } = readSound();
  writeFileSync(orig, data);
  try {
    try {
      await processTake(orig, part, chain);
    } catch (e) {
      const why = (e as Error).message;
      throw why === 'ffmpeg is not installed' ? new HttpError(500, why) : new HttpError(400, `ffmpeg could not read the take: ${why}`);
    }
    probeDuration(part);
    if (read && READ_KEY.test(read)) writeAtomic(takePath(lesson, scene, id, 'read'), read + '\n');
    // Measured on the recording, not the take: the chain levels every take to one loudness and limits its peaks.
    writeAtomic(takePath(lesson, scene, id, 'level.json'), JSON.stringify(await recordingLevel(orig)) + '\n');
    writeAtomic(out, readFileSync(part));
    markTake(lesson, scene, id, chain);
  } catch (e) {
    rmSync(orig, { force: true });
    rmSync(takePath(lesson, scene, id, 'read'), { force: true });
    rmSync(takePath(lesson, scene, id, 'level.json'), { force: true });
    throw e;
  } finally {
    rmSync(part, { force: true });
  }
  const kept = readOf(lesson, scene, id);
  const level = levelFile(lesson, scene, id);
  return { id, src: rel(out), duration: durationOf(out), aligned: false, current: false, ...(kept ? { read: kept } : {}), ...(level ? { level } : {}) };
};

/** Put a take in use: its audio, and its alignment if it has one, become the scene's. */
const useTake = (lesson: string, scene: string, id: string) => {
  sceneOk(scene);
  const file = takePath(lesson, scene, id, 'm4a');
  if (!existsSync(file)) throw new HttpError(404, 'that take is gone');
  // Read before anything is written: a take ffprobe can't read leaves the one in use as it was.
  const duration = durationOf(file);
  writeAtomic(inUse(lesson, scene, 'm4a'), readFileSync(file));
  // An alignment that can't be read comes along as none: the scene is timed by the take's length until it is aligned again.
  const words = takePath(lesson, scene, id, 'words.json');
  let aligned = existsSync(words);
  try {
    if (aligned) JSON.parse(readFileSync(words, 'utf8'));
  } catch {
    aligned = false;
  }
  if (aligned) writeAtomic(inUse(lesson, scene, 'words.json'), readFileSync(words));
  else rmSync(inUse(lesson, scene, 'words.json'), { force: true });
  return { src: rel(inUse(lesson, scene, 'm4a')), duration, take: id, words: aligned ? rel(inUse(lesson, scene, 'words.json')) : undefined, read: readOf(lesson, scene, id) };
};

const deleteTake = (lesson: string, scene: string, id: string) => {
  // A recording is the author's, kept nowhere else (takes/ is gitignored): the agents' editor leaves them alone.
  if (LOCKED) throw new HttpError(423, "This editor is locked (the agents' editor): takes are the author's to delete.");
  sceneOk(scene);
  const file = takePath(lesson, scene, id, 'm4a');
  // One of two takes alike to the byte (a recording sent twice) can go: the other still holds what the scene plays.
  if (sameFile(file, inUse(lesson, scene, 'm4a')) && listTakes(lesson, scene).takes.filter((t) => t.current).length < 2)
    throw new HttpError(409, 'that take is in use: put another in use first');
  rmSync(file, { force: true });
  rmSync(takePath(lesson, scene, id, 'words.json'), { force: true });
  rmSync(takePath(lesson, scene, id, 'read'), { force: true });
  rmSync(takePath(lesson, scene, id, 'chain'), { force: true });
  rmSync(takePath(lesson, scene, id, 'level.json'), { force: true });
  for (const ext of ORIG) rmSync(takePath(lesson, scene, id, `orig.${ext}`), { force: true });
  return { ok: true };
};

/* ------------------------------------------------------------------ sound */

/** The VO chain's settings, and how many of the video's takes other settings made. */
const soundInfo = (lesson: string) => {
  voDir(lesson);
  const takes = lessonTakes(lesson);
  return { ...readSound(), takes: takes.length, stale: takes.filter((t) => !t.current).length, locked: LOCKED };
};

const PREVIEWS = join(OUT, 'vo-preview');
/** A preview plays this much of a take from its start: enough to judge, quick to make again on every change. */
const PREVIEW_SECONDS = 60;

/**
 * A take through these settings, and the same take only levelled to the same loudness (so the louder one doesn't
 * win the comparison), as WAVs under out/vo-preview/ for the dialog's player. Made once per take and settings.
 */
/**
 * Previews being made, by file: one asked for again before it's done (the levelled recording is the same for every
 * setting but loudness, and the dialog asks as the settings change) waits for it, rather than writing the same file.
 */
const makingPreview = new Map<string, Promise<void>>();
const previewSound = async (b: { lesson?: string; scene?: string; take?: string; chain?: unknown }) => {
  const lesson = String(b.lesson ?? '');
  const scene = String(b.scene ?? '');
  const id = String(b.take ?? '');
  voDir(lesson);
  sceneOk(scene);
  if (!existsSync(takePath(lesson, scene, id, 'm4a'))) throw new HttpError(404, 'that take is gone');
  const chain = normalizeChain(b.chain);
  const src = recordingOf(lesson, scene, id);
  const level = normalizeChain({ ...Object.fromEntries(STAGES.map((st) => [st.key, { on: false }])), loudness: chain.loudness });
  mkdirSync(PREVIEWS, { recursive: true });
  const make = async (c: VoChain) => {
    const file = join(PREVIEWS, `${sha(`${src}:${statSync(src).mtimeMs}:${JSON.stringify(c)}`).slice(0, 16)}.wav`);
    if (!existsSync(file)) {
      let made = makingPreview.get(file);
      if (!made) {
        const part = `${file}.part.wav`;
        made = processTake(src, part, c, PREVIEW_SECONDS)
          .then(() => renameSync(part, file))
          .finally(() => makingPreview.delete(file));
        makingPreview.set(file, made);
      }
      await made;
    }
    return { src: `/out/vo-preview/${basename(file)}`, ...(await soundStats(file)) };
  };
  const [processed, raw] = await Promise.all([make(chain), make(level)]);
  // The newest few are kept: going back to settings heard a moment ago costs nothing.
  const old = readdirSync(PREVIEWS)
    .filter((f) => f.endsWith('.wav') && !f.endsWith('.part.wav'))
    .map((f) => ({ f, t: statSync(join(PREVIEWS, f)).mtimeMs }))
    .sort((x, y) => y.t - x.t)
    .slice(40);
  for (const { f } of old) rmSync(join(PREVIEWS, f), { force: true });
  return { processed, raw, seconds: PREVIEW_SECONDS, cut: durationOf(takePath(lesson, scene, id, 'm4a')) > PREVIEW_SECONDS };
};

/** One Apply at a time: two would make the same takes at once. */
let applying: Promise<unknown> | null = null;
const applySound = async (lesson: string) => {
  if (LOCKED) throw new HttpError(423, "This editor is locked (the agents' editor): the sound settings are the author's to change.");
  voDir(lesson);
  if (applying) throw new HttpError(409, 'already making takes again: wait for it to finish');
  const run = remakeTakes(lesson);
  applying = run;
  try {
    return await run;
  } finally {
    applying = null;
  }
};

/**
 * Align a take (the take in use when `take` is omitted). The take file is aligned, not <scene>.m4a, so
 * putting another take in use meanwhile can't mix them up; the result reaches the scene only if the
 * take is still in use when it finishes.
 */
const startAlign = (lesson: string, scene: string, text: string, take?: string) => {
  if (!alignerInstalled()) throw new HttpError(503, 'The aligner is not installed: run `npx vo-studio aligner install` once (about 7.5 GB). Timing stays on the take length until then.');
  sceneOk(scene);
  // No take named (a scene timed before takes were kept): the take that matches the file in use, so its alignment is kept too.
  // The same when the take named is gone (takes/ was cleaned, or a fresh clone: takes are gitignored) but the scene's file
  // is there: it is that take, listed again under a new id. The result says which id, so the editor can follow.
  if (!take || !existsSync(takePath(lesson, scene, take, 'm4a'))) take = listTakes(lesson, scene).takes.find((t) => t.current)?.id ?? take;
  const audio = take ? takePath(lesson, scene, take, 'm4a') : inUse(lesson, scene, 'm4a');
  if (!existsSync(audio)) throw new HttpError(404, take ? 'that take is gone' : 'record or upload this scene first');
  const txt = join(tmpdir(), `vo-studio-align-${lesson}-${scene}-${Date.now()}.txt`);
  writeFileSync(txt, text);
  const out = take ? takePath(lesson, scene, take, 'words.json') : inUse(lesson, scene, 'words.json');
  return runJob('align', `Align ${lesson} / ${scene}`, 'uv', ['run', '--frozen', '--project', ALIGNER, 'python', join(ALIGNER, 'align.py'), '--audio', audio, '--text', txt, '--out', out, ...(projectConfig().language ? ['--language', projectConfig().language as string] : [])], {
    cwd: REPO,
    // The environment `vo-studio aligner install` made. After an update that changed the aligner's lockfile, uv brings it
    // up to date before this run.
    env: ALIGNER_UV_ENV,
    // Words the aligner couldn't find in the take (left out of the file), and the like.
    warning: (l) => /^align: warning: (.+)$/.exec(l)?.[1] ?? null,
    onDone: () => {
      rmSync(txt, { force: true });
      const current = !take || sameFile(audio, inUse(lesson, scene, 'm4a'));
      if (take && current) writeAtomic(inUse(lesson, scene, 'words.json'), readFileSync(out));
      return { words: rel(inUse(lesson, scene, 'words.json')), take, current, lesson, scene };
    },
  });
};

/* ---------------------------------------------------------------- renders */

/** `anyway`: the master renders though `publishChecks` found something (the editor asked first). */
const startRender = (body: { comp: string; anyway?: boolean }) => {
  if (!/^[A-Za-z0-9-]+$/.test(body.comp ?? '')) throw new HttpError(400, 'bad composition id');
  const label = `Render ${body.comp}`;
  refuseIfRunning(label);
  // A video is linted first: a missing library doc or asset would render as nothing.
  const lessonId = lessonOfComp(body.comp, listLessons().map((l) => l.id));
  let warnings: string[] = [];
  // Scene titles as the render starts, for its warnings (a scene added since goes by its id).
  let titles: Record<string, string> = {};
  if (lessonId) {
    // A render draws the sidecar as it is on disk: out of step with the script, it would lack what the script added.
    const { loaded, off } = lessonInStep(lessonId);
    titles = Object.fromEntries(Object.entries(loaded.lesson.scenes).map(([id, sc]) => [id, sc.title || id]));
    if (off.length)
      throw new HttpError(
        422,
        [
          `Not rendering ${body.comp}: its staging (content/videos/${lessonId}.json) is out of step with ${loaded.lesson.script}, so it would not show the script as it is:`,
          ...off.map((l) => `  ${l}`),
          `Open the video in the editor, or run \`vo-studio sync ${lessonId}\`, then render again.`,
        ].join('\n'),
        { off },
      );
    // What this render draws: one scene's render isn't held up, or warned, by another scene.
    const r = lint(loaded.lesson, compScenes(loaded.lesson, body.comp));
    if (r.errors.length) throw new HttpError(422, `Not rendering ${body.comp}: ${r.errors.join('; ')}`, { errors: r.errors });
    warnings = r.warnings;
    // The publish render: what a published video shouldn't carry, the lint's warnings with it (Jobs would show them only
    // once it was made), for the editor's one "Render anyway?".
    const checks = body.comp === videoComp(lessonId, true) && !body.anyway ? [...publishChecks(loaded.lesson, loaded.script), ...warnings] : [];
    if (checks.length) throw new HttpError(409, `${body.comp} is the publish render, and it would go out with: ${checks.join(' ')}`, { checks });
  }
  mkdirSync(OUT, { recursive: true });
  const file = `out/${body.comp}.mp4`;
  // Made under a name of its own and renamed over the last render only once it is whole, so a render stopped part
  // way leaves that one as it was. Remotion stopped by SIGINT (Ctrl+C in the editor's terminal reaches it too) exits 0,
  // having written nothing or, during the final mux (which writes straight to the part), a part cut short. Its last
  // line, "+ <file> <size>", comes only once the file is whole, so a part counts as done only after that line. A
  // duration check (ffprobe) would cost a process per render and need the composition's length, which the server has
  // only for a video's. A remotion that words the line otherwise fails every render, rather than pass one cut short.
  // The part carries this server's pid: two editors (the author's and an agent's) share out/, each knowing only its own
  // jobs, and number them alike.
  const part = (id: string) => `out/.${body.comp}.${process.pid}-${id}.mp4`;
  // Parts left by a render stopped mid-way: this server's (a running render of this composition was refused above), or
  // one whose server is gone. Another editor's still running is its render, under way.
  for (const f of readdirSync(OUT)) {
    const pid = Number(new RegExp(`^\\.${body.comp}\\.(\\d+)-j\\d+\\.mp4$`).exec(f)?.[1]);
    if (pid && (pid === process.pid || !running(pid))) rmSync(join(OUT, f), { force: true });
  }
  // What the render is made from, as it starts: the homepage compares it later to call the render out of date. Remotion
  // reads the video and library when it bundles, a few seconds in, so they are hashed again once it has (the first
  // line past bundling, BUNDLED) and when it ends (`onDone`). A save before the bundle and undone after leaves start
  // and end alike, with the save in the video. Never told it bundled (remotion worded otherwise), the end stands in.
  const inputs = renderInputs(body.comp, loadLibrary());
  let bundled: string | null | undefined;
  const stopped = existsSync(join(PROJECT, file)) ? `${file} is as it was` : `there was no earlier render, so there is no ${file}`;
  // scripts/render-video.ts: a video's video in chunks it keeps between renders, a scene's composition in one go (in parts
  // at once on several browsers, joined).
  const job = runJob('render', label, process.execPath, (id: string) => [...NODE_TS, join(PKG, 'scripts/render-video.ts'), body.comp, join(PROJECT, part(id))], {
    cwd: PKG,
    // On the disk, not in /tmp: Remotion starts Chrome with --disable-dev-shm-usage, which keeps the frames it hands back
    // in tmp, and a /tmp with a quota (this machine's is RAM, with one) near it failed renders as "Chrome ran out of memory".
    tmp: 'vo-studio-render',
    tmpIn: join(OUT, '.tmp'),
    stopped,
    progress: (l) => {
      if (bundled === undefined && BUNDLED.test(l)) {
        // Read as remotion prints, outside the request: a video that can't be read now counts as changed, not a crash.
        try {
          bundled = renderInputs(body.comp, loadLibrary());
        } catch {
          bundled = null;
        }
      }
      return renderProgress(l);
    },
    finished: (l, j) => /^[+○]\s/.test(l) && l.includes(part(j.id).slice('out/'.length)),
    onDone: (j) => {
      const made = join(PROJECT, part(j.id));
      if (!existsSync(made) || !statSync(made).size) throw new Error(`Stopped before it finished: ${stopped}.`);
      renameSync(made, join(PROJECT, file));
      // Its log names the file where it is now.
      j.log = j.log.map((l) => l.replace(made, join(PROJECT, file)));
      // A save while it ran may be in the video or not: what it changed is recorded as made from neither, so it reads
      // out of date. In a video render, only the scenes it changed (madeFrom).
      const end = renderInputs(body.comp, loadLibrary());
      const { inputs: from, edited } = madeFrom([inputs, bundled === undefined ? end : bundled, end]);
      recordRender(body.comp, from);
      if (edited)
        (j.warnings ??= []).push(
          `Edited while it rendered, so it may not show the edit and is not counted as current${edited.length ? ` for ${edited.length > 1 ? 'scenes' : 'scene'} ${and(edited.map((x) => `“${titles[x] ?? x}”`))}` : ''}: render again.`,
        );
      return { file, url: `/${file}` };
    },
    onEnd: (j) => rmSync(join(PROJECT, part(j.id)), { force: true }),
  });
  // The lint's warnings (an empty slot, say) go with the job, where the Jobs list shows them; the log scrolls them away.
  if (warnings.length) job.warnings = [...warnings];
  return job;
};

const startStoryboard = (body: { lesson: string }) => {
  if (!/^[A-Za-z0-9-]+$/.test(body.lesson ?? '')) throw new HttpError(400, 'bad video id');
  refuseIfRunning(`Storyboard ${body.lesson}`);
  return runJob('storyboard', `Storyboard ${body.lesson}`, process.execPath, [...NODE_TS, join(PKG, 'scripts/storyboard.mjs'), body.lesson], {
    cwd: PKG,
    // The render lint's warnings, as a render's job has them: Jobs lists them, and the page has them at the top. A number
    // in one is not progress.
    progress: (l) => (l.startsWith('storyboard: warning: ') ? null : fraction(l)),
    warning: (l) => /^storyboard: warning: (.+)$/.exec(l)?.[1] ?? null,
    onDone: () => ({ file: `out/storyboard/${body.lesson}.html`, url: `/out/storyboard/${body.lesson}.html` }),
  });
};

/* ----------------------------------------------------------------- images */

const IMAGES = join(PUBLIC, 'images');
const MAX_IMAGE_MB = 25;

/** A picture's kind by its first bytes, not by what its name or the browser says it is. */
const imageKind = (b: Buffer): 'png' | 'jpg' | 'webp' | 'svg' | null => {
  if (b.length >= 8 && b.readUInt32BE(0) === 0x89504e47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  const head = b.toString('utf8', 0, 4096);
  return !head.includes('\0') && /<svg[\s>]/i.test(head) ? 'svg' : null;
};

/**
 * A picture dropped on the stage, saved in public/images/ under its own name as a slug (`Team Logo.PNG` is
 * `team-logo.png`), with `-2` on the end when another picture has that name. The same picture dropped again is the
 * file it was saved as the first time.
 */
const saveImage = (data: Buffer, name: string): { src: string; created: boolean } => {
  if (!data.length) throw new HttpError(400, 'the file is empty');
  if (data.length > MAX_IMAGE_MB * 1048576) throw new HttpError(413, `over ${MAX_IMAGE_MB} MB`);
  const kind = imageKind(data);
  if (!kind) throw new HttpError(415, 'not a PNG, JPEG, WebP or SVG picture');
  mkdirSync(IMAGES, { recursive: true });
  const same = readdirSync(IMAGES).find((f) => {
    const st = statSync(join(IMAGES, f), { throwIfNoEntry: false });
    return st?.isFile() && st.size === data.length && !/\.tmp-\d+$/.test(f) && readFileSync(join(IMAGES, f)).equals(data);
  });
  if (same) return { src: `images/${same}`, created: false };
  const stem =
    name
      .replace(/\.[^.]*$/, '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 60)
      .replace(/^-+|-+$/g, '') || 'image';
  let file = `${stem}.${kind}`;
  for (let n = 2; existsSync(join(IMAGES, file)); n++) file = `${stem}-${n}.${kind}`;
  writeAtomic(join(IMAGES, file), data);
  return { src: `images/${file}`, created: true };
};

/* ---------------------------------------------------------------- commits */

/**
 * The longest a git command of Commit… may run. A commit hook or a GPG passphrase prompt that waits on nothing would
 * otherwise hold the commit for good, and the asset downloads queued behind it.
 */
const GIT_WAIT = Number(process.env.VO_STUDIO_COMMIT_TIMEOUT_MS) || 120_000;

const stopped = (what: string) =>
  `${what} was still running after ${Math.round(GIT_WAIT / 1000)} s and was stopped (a commit hook or a GPG passphrase prompt waiting, most likely).`;

/** A git command of the commit and status routes, in the repository, stopped after `GIT_WAIT`. `index`: an index of its own. */
const git = (args: string[], o: { index?: string; input?: string | Buffer } = {}) => {
  const env = o.index ? { ...process.env, GIT_INDEX_FILE: o.index } : process.env;
  const r = spawnSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 << 20, input: o.input, env, timeout: GIT_WAIT, killSignal: 'SIGKILL' });
  if ((r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') throw new HttpError(500, stopped(`git ${args[0]}`));
  return r;
};

/**
 * `git commit` of the index `index`, in a process group of its own: the server goes on answering while hooks run, and a
 * hook still running when time is up is stopped with it. `started`: the group's id, once it has one. Git's auto
 * maintenance is off for it: run with this index, a gc would count only what it holds, and could prune a blob only the
 * repository's index stages (`autoMaintenance` runs it afterwards). `sha`: the commit's, from git's own summary line;
 * `signal`: the one that ended git, if one did.
 */
const gitCommit = (msg: string, index: string, started: (pgid: number) => void) =>
  new Promise<{ ok: boolean; out: string; sha?: string; timedOut: boolean; signal: NodeJS.Signals | null }>((done) => {
    const args = ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', 'commit', '-m', msg];
    const p = spawn('git', args, { cwd: REPO, env: { ...process.env, GIT_INDEX_FILE: index }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    if (p.pid) started(p.pid);
    let out = '';
    let err = '';
    let timedOut = false;
    p.stdout?.on('data', (d) => (out += d));
    p.stderr?.on('data', (d) => (err += d));
    const group = (sig: NodeJS.Signals) => {
      try {
        process.kill(-(p.pid as number), sig);
      } catch {
        p.kill(sig);
      }
    };
    // Asked to stop first, so git takes its own lock files away; killed if it hasn't a second later.
    const timer = setTimeout(() => ((timedOut = true), group('SIGTERM'), setTimeout(() => group('SIGKILL'), 1000).unref()), GIT_WAIT);
    let over = false;
    const finish = (code: number | null, signal: NodeJS.Signals | null = null) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      p.stdout?.destroy();
      p.stderr?.destroy();
      // `[main 1a2b3c4] content(E12): ...`; a branch's name has no spaces in it.
      const sha = /^\[.* ([0-9a-f]{4,40})\] /.exec(out.split('\n')[0])?.[1];
      done({ ok: code === 0 && !timedOut, out: (err || out).trim(), sha, timedOut, signal });
    };
    p.on('error', (e) => ((err ||= e.message), finish(null)));
    // Over when git exits, not when its output closes: a hook may leave a job running that holds that open. What git
    // wrote is read for a moment more.
    p.on('exit', (code, signal) => {
      const t = setTimeout(() => finish(code, signal), 200);
      p.once('close', () => (clearTimeout(t), finish(code, signal)));
    });
  });

const nul = (s: string) => s.split('\0').filter(Boolean);
/** Up to four names, or three and how many more: what a refusal names. */
const few = (names: string[]) => and(names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names);
/** Each repository path by its shortest tail that no other of `paths` ends with: notes.md, or a/notes.md and b/notes.md. */
const tails = (paths: string[]) =>
  paths.map((p) => {
    const parts = p.split('/');
    for (let k = 1; k < parts.length; k++) {
      const tail = parts.slice(-k).join('/');
      if (!paths.some((q) => q !== p && (q === tail || q.endsWith(`/${tail}`)))) return tail;
    }
    return p;
  });
/** Pathspecs that match these paths and nothing else: a script's name is taken as it is, brackets and all. */
const literal = (paths: string[]) => paths.map((p) => `:(literal)${p}`);

/** Where git keeps each of `names` (the index, MERGE_HEAD) for this checkout, a worktree's own included. */
const gitPaths = (...names: string[]): string[] =>
  git(['rev-parse', ...names.flatMap((n) => ['--git-path', n])])
    .stdout.split('\n')
    .slice(0, names.length)
    .map((p) => resolve(REPO, p));

/**
 * Why the repository can't take a commit now, or null. Mid-merge it would record a merge of these files alone,
 * a conflicted script marked resolved with its markers in it; mid-rebase, cherry-pick or revert it would land inside
 * that work; on a detached HEAD it would be on no branch.
 */
const commitBlocked = (): string | null => {
  if (!GIT_ROOT) return 'this project is not in a git repository. Run git init in it to commit from here.';
  const [merge, rebase, apply, pick, revert] = gitPaths('MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD').map((p) => existsSync(p));
  const busy = (what: string) => `a ${what} is under way in the repository. Finish it, or stop it with git ${what} --abort, then commit.`;
  if (merge) return busy('merge');
  if (rebase || apply) return busy('rebase');
  if (pick) return busy('cherry-pick');
  if (revert) return busy('revert');
  // Each conflicted file is listed once per side it has ("<mode> <blob> <stage>\t<path>").
  const conflicted = [...new Set(nul(git(['ls-files', '-u', '-z']).stdout).map((l) => l.slice(l.indexOf('\t') + 1)))];
  if (conflicted.length) return `${few(tails(conflicted))} ${conflicted.length === 1 ? 'is' : 'are'} in conflict. Resolve ${conflicted.length === 1 ? 'it' : 'them'}, then commit.`;
  if (git(['symbolic-ref', '-q', 'HEAD']).status !== 0) return 'no branch is checked out (a detached HEAD), so the commit would be on no branch. Check one out, then commit.';
  return null;
};

const branchName = () => git(['symbolic-ref', '-q', '--short', 'HEAD']).stdout.trim() || null;

/** The Sound settings: the VO chain and its presets (server/vo-chain.ts), shared by every video. */
const SOUND = join(CONTENT, 'vo-chain.json');

/**
 * What the editor writes for a video: its script, staging, takes, the library, a plugin's downloaded assets, pictures
 * and the Sound settings. A script renamed and not committed brings the HEAD path it had, so the commit records the rename and blame
 * follows it.
 */
const lessonPaths = (id: string) => {
  const script = scriptFor(id);
  return [
    script,
    ...scriptRenamedFrom(script),
    repoRel(join(LESSONS_DIR, `${id}.json`)),
    repoRel(join(LIBRARY_DIR)),
    repoRel(join(PUBLIC, 'vo', id)),
    // Everything else under public/ (pictures, clips, sounds, an asset library's downloads): shared by the videos,
    // so whichever is committed takes what is new. The other videos' takes are theirs.
    ...(existsSync(PUBLIC) ? readdirSync(PUBLIC) : []).filter((n) => n !== 'vo').map((n) => repoRel(join(PUBLIC, n))),
    repoRel(SOUND),
  ];
};

/**
 * `git status` of these paths, one entry per file, paths unquoted (a script's name may have a space or a dash in it). A staged
 * rename is its two paths, a deletion and a new file.
 */
const gitStatus = (paths: string[]) =>
  nul(git(['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', ...paths]).stdout).map((p) => ({ code: p.slice(0, 2), path: p.slice(3) }));

/**
 * Files under `paths` whose working copy isn't what HEAD has (deleted ones too), and new ones git doesn't ignore: what
 * a commit of the working copies changes. A change another session only staged, its working copy as HEAD has it, is
 * not one.
 */
const changedVsHead = (paths: string[]): string[] => {
  const tracked = git(['diff', '--name-only', '--no-renames', '--no-ext-diff', '--no-color', '-z', 'HEAD', '--', ...literal(paths)]).stdout;
  const fresh = git(['ls-files', '--others', '--exclude-standard', '-z', '--', ...literal(paths)]).stdout;
  return [...new Set([...nul(tracked), ...nul(fresh)])].sort();
};

/**
 * The asset library whose downloads a commit prunes: the first a plugin's server half declares with a simple manifest
 * (`AssetLibrary.manifest`). `ASSET_DIR` is its folder under public/, or a folder that never exists when there is none.
 */
const prunedDir = (): string | null => {
  for (const ext of loadedProject()?.server.values() ?? []) for (const lib of Object.values(ext.assets ?? {})) if (lib.manifest) return lib.manifest.dir;
  return null;
};
const prunedAssetsDir = () => join(PUBLIC, prunedDir() ?? '.no-asset-library');
type ManifestEntry = { file: string; ext?: string; name: string };
const artOf = (e: ManifestEntry) => `${e.file}.${e.ext ?? 'png'}`;

/**
 * Every video's staging, every library doc and the project's own code (its config, plugins and coded clips kept in
 * it), as one text to look for an asset's key or a file's name in.
 */
const usedText = () => {
  const skip = new Set([CONTENT, PUBLIC, OUT, join(PROJECT, 'node_modules')]);
  const walk = (dir: string, ext: RegExp): string[] =>
    existsSync(dir)
      ? readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
          const p = join(dir, d.name);
          if (d.isDirectory()) return d.name.startsWith('.') || skip.has(p) ? [] : walk(p, ext);
          return ext.test(d.name) ? [p] : [];
        })
      : [];
  return [...walk(CONTENT, /\.json$/), ...walk(PROJECT, /\.[cm]?[jt]sx?$/)].map((f) => readFileSync(f, 'utf8')).join('\n');
};
/** Whether the text names `name` as a whole string, in any of the three quotes. */
const names = (text: string, name: string) => ['"', "'", '`'].some((q) => text.includes(`${q}${name}${q}`));

/**
 * Assets downloaded here that nothing uses: one placed and taken off again. Its file is untracked and no video or
 * library doc names it, so a commit leaves it out (and drops it, since placing it again downloads it again).
 */
const unusedAssets = (): (ManifestEntry & { bytes: number })[] => {
  const ASSET_DIR = prunedAssetsDir();
  if (!prunedDir() || !existsSync(join(ASSET_DIR, 'manifest.json'))) return [];
  const loose = new Set(gitStatus([repoRel(ASSET_DIR)]).filter((x) => x.code === '??').map((x) => basename(x.path)));
  if (!loose.size) return [];
  const used = usedText();
  const manifest = readJson<ManifestEntry[]>(join(ASSET_DIR, 'manifest.json'));
  return manifest
    .filter((e) => loose.has(artOf(e)) && !names(used, e.file))
    .map((e) => ({ ...e, bytes: statSync(join(ASSET_DIR, artOf(e))).size }));
};

/**
 * Pictures dropped on the stage and taken off again: untracked, and named by no video, library doc or coded scene. A
 * commit leaves them out and leaves them where they are: unlike a downloaded asset, nothing could fetch one again.
 */
const unusedImages = (): string[] => {
  const loose = gitStatus([repoRel(IMAGES)]).filter((x) => x.code === '??').map((x) => x.path);
  if (!loose.length) return [];
  const used = usedText();
  const pub = repoRel(PUBLIC);
  return loose.filter((p) => {
    const src = p.slice(pub.length + 1);
    return !names(used, src);
  });
};

/**
 * The library is shared, so a video's commit can sweep in docs another video changed. A changed doc this video's
 * saved scenes don't place (directly or inside another doc) is `unused`, so the dialog starts it unticked. So is a
 * template, which is copied into a scene rather than placed, so nothing says whose it is, and any other file there.
 */
type LibFile = { path: string; name: string; kind?: LibKind; unused?: true };
const libraryFiles = (id: string, files: string[]): LibFile[] => {
  const lib = loadLibrary();
  const docs: Record<string, LibraryDoc> = { ...lib.layouts, ...lib.components };
  const used = new Set<string>();
  const visit = (els: { type: string; ref?: string }[]) => {
    for (const e of els) if (e.type === 'instance' && e.ref && !used.has(e.ref)) (used.add(e.ref), visit(docs[e.ref]?.elements ?? []));
  };
  try {
    for (const sc of Object.values(readJson<LessonDoc>(sidecarPath(id)).scenes ?? {})) visit(sc.elements ?? []);
  } catch {
    /* no sidecar yet: it places nothing */
  }
  const dirs = Object.entries(LIB_KINDS).map(([kind, dir]) => [kind as LibKind, `${repoRel(join(LIBRARY_DIR, dir))}/`] as const);
  return files.flatMap((path): LibFile[] => {
    if (!path.startsWith(`${repoRel(LIBRARY_DIR)}/`)) return [];
    const [kind] = dirs.find(([, d]) => path.startsWith(d)) ?? [];
    const doc = basename(path, '.json');
    if (!kind) return [{ path, name: basename(path), unused: true }];
    const name = (kind === 'template' ? lib.templates[doc] : docs[doc])?.name ?? doc;
    return [{ path, name, kind, ...(kind === 'template' || !used.has(doc) ? { unused: true as const } : {}) }];
  });
};

/** The Sound settings' repository path when a commit takes them (they changed), for the dialog's row of their own; else null. */
const soundFile = (files: string[]): string | null => (files.includes(repoRel(SOUND)) ? repoRel(SOUND) : null);

/**
 * How many of the video's takes the Sound settings on disk made, when those differ from HEAD's: a checkout of a commit
 * that leaves them out shows those takes as made with other settings (a take records its settings' hash beside it).
 */
const soundTakes = (id: string): number => {
  try {
    const head = git(['show', `HEAD:${repoRel(SOUND)}`]);
    // No settings at HEAD reads as the built-in ones, as readSound does.
    const was = chainHash(normalizeChain(head.status === 0 ? (JSON.parse(head.stdout) as { chain?: unknown }).chain : undefined));
    if (chainHash(readSound().chain) === was) return 0;
    return lessonTakes(id).filter((t) => t.current).length;
  } catch {
    return 0;
  }
};

/** A file every video shares, which the dialog lets the committer leave out: a library doc, or the Sound settings. */
const shared = (path: string) => path === repoRel(SOUND) || path.startsWith(`${repoRel(LIBRARY_DIR)}/`);

/**
 * What of a commit's `drop` it leaves out, kept as they are: each file every video shares (`shared`, by repository path as
 * the dialog listed it; the old name of a doc renamed is a deletion) that the dialog listed (`shown`) or that has
 * changed now (`now`, from the same read the commit checks). Read once, after the files are: one unticked can't go in by
 * changing back between two reads, and one saved back to what HEAD has since the dialog is no change to refuse.
 */
const leftOut = (drop: string[], shown: Iterable<string>, now: string[]): string[] => {
  const listed = new Set([...shown, ...now]);
  return [...new Set(drop)].filter((p) => shared(p) && listed.has(p));
};

/**
 * Every file a commit of the video takes, deletions included, less the unused downloaded assets (`unused`) it drops and the
 * pictures nothing uses (`loose`) it leaves where they are.
 */
const changedFiles = (id: string, unused: ManifestEntry[] = unusedAssets(), loose = unusedImages()): string[] => {
  const files = changedVsHead(lessonPaths(id)).filter((f) => !loose.includes(f));
  if (!unused.length) return files;
  const ASSET_DIR = prunedAssetsDir();
  const skip = new Set(unused.map((c) => repoRel(join(ASSET_DIR, artOf(c)))));
  // The manifest's only change may be those assets' entries.
  const manifest = repoRel(join(ASSET_DIR, 'manifest.json'));
  const head = git(['show', `HEAD:${manifest}`]);
  const gone = new Set(unused.map((c) => c.file));
  const left = readJson<ManifestEntry[]>(fromRepo(manifest)).filter((e) => !gone.has(e.file));
  if (head.status === 0 && JSON.stringify(JSON.parse(head.stdout)) === JSON.stringify(left)) skip.add(manifest);
  return files.filter((f) => !skip.has(f));
};

/**
 * Each file's blob id, as `git add` would store it, or null for one deleted: what the dialog showed, which the commit
 * holds the files to. The script's is of `script.text`, the text its VO lines were read from. A symlink's is of the
 * path it holds, as git keeps one (`hash-object` of the file itself would follow it).
 */
const blobIds = (files: string[], script: { path: string; text: string | null }): Record<string, string | null> => {
  const out: Record<string, string | null> = Object.fromEntries(files.map((f) => [f, null]));
  const on = files.filter((f) => f !== script.path && lstatSync(fromRepo(f), { throwIfNoEntry: false }));
  const links = on.filter((f) => lstatSync(fromRepo(f)).isSymbolicLink());
  const plain = on.filter((f) => !links.includes(f));
  const ids = plain.length ? git(['hash-object', '--stdin-paths'], { input: `${plain.join('\n')}\n` }).stdout.split('\n') : [];
  plain.forEach((f, i) => (out[f] = ids[i] || null));
  for (const f of links) out[f] = git(['hash-object', '--stdin'], { input: readlinkSync(fromRepo(f), { encoding: 'buffer' }) }).stdout.trim() || null;
  if (script.text !== null && files.includes(script.path)) out[script.path] = git(['hash-object', '--stdin', `--path=${script.path}`], { input: script.text }).stdout.trim() || null;
  return out;
};

/**
 * What Commit… shows, and then takes only if it is still so: the files (`changedFiles`), each one's blob id, and the
 * VO lines that become the committer's, read from the same script text as its blob id.
 */
const commitState = (id: string, unused: ManifestEntry[], loose: string[]) => {
  const files = changedFiles(id, unused, loose);
  const path = scriptFor(id);
  const text = files.includes(path) && existsSync(fromRepo(path)) ? readFileSync(fromRepo(path), 'utf8') : null;
  return { files, hashes: blobIds(files, { path, text }), becomeYours: LOCKED || text === null || !approvalsOn() ? [] : becomeYours(fromRepo(path), text) };
};

/** What the dialog showed, as the client sends it back: each file's blob id, and the VO lines that become the committer's. */
const seenOf = (b: unknown) => {
  const s = (b ?? {}) as { files?: unknown; lines?: unknown };
  if (!s.files || typeof s.files !== 'object' || Array.isArray(s.files) || !Array.isArray(s.lines))
    throw new HttpError(400, "the commit doesn't say what the dialog showed (a page from before an update?): reload the page and commit again");
  const files = new Map(Object.entries(s.files as Record<string, unknown>).map(([f, h]) => [f, typeof h === 'string' ? h : null]));
  return { files, lines: JSON.stringify(s.lines) };
};

/** The refusal when what the dialog showed isn't so any more: nothing is committed (`committed: false` says so), and the dialog is shown again. */
const changedSince = (paths: string[], lines = false) => `changed since you looked: ${few([...tails(paths), ...(lines ? ['the VO lines that become yours'] : [])])}; look again`;

// A commit cut short.

/**
 * A commit in flight, written beside the index once it holds index.lock and removed once it is over, so one cut short
 * (the editor stopped, killed or crashed while a hook ran) can be put right: by this server's signal and exit handlers,
 * or else by the next server to start or commit. `lock`: the index.lock it took; `ino`, `nextIno`: the inodes of what
 * it put there (the lock, then the new index), so no other index.lock is ever deleted. `headBefore`: HEAD once it held
 * the lock. `paths`, `tree`: what it commits, and the tree that makes, once it is about to. `pgid`, `spawned`: the git
 * commit's process group, and when it started. `manifest`: the asset manifest as it was and as this wrote it; `art`: the
 * asset files it drops.
 */
interface Journal {
  pid: number;
  at: number;
  index: string;
  lock: string;
  ino: string;
  nextIno?: string;
  temps: string[];
  headBefore: string;
  paths?: string[];
  tree?: string;
  pgid?: number;
  spawned?: number;
  manifest?: { path: string; before: string; after: string };
  art?: string[];
}

const inoOf = (f: string) => statSync(f, { bigint: true, throwIfNoEntry: false })?.ino.toString() ?? null;

/** index.lock, taken as git takes it: the lock file's inode, or null when another git holds it. */
const lockIndex = (lock: string): string | null => {
  try {
    const fd = openSync(lock, 'wx');
    try {
      return fstatSync(fd, { bigint: true }).ino.toString();
    } finally {
      closeSync(fd);
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return null;
    throw e;
  }
};

/** Waits without letting go of the thread: a signal handler's cleanup has to be over before the process goes. */
const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** What `ps` says of process `pid`: when it started (to the second), whether it has exited, its name. Null: none. */
const proc = (pid: number) => {
  const r = spawnSync('ps', ['-o', 'etime=,stat=,comm=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000 });
  const m = /^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s+(\S+)\s+(.+)$/m.exec(r.stdout ?? '');
  if (!m) return null;
  const [d, h, min, s] = m.slice(1, 5).map((x) => Number(x ?? 0));
  return { started: Date.now() - (((d * 24 + h) * 60 + min) * 60 + s) * 1000, exited: m[5].startsWith('Z'), name: basename(m[6].trim()) };
};

/** Whether the server that wrote `j` is still running: a process of its pid, started before it wrote the journal. */
const writerAlive = (j: Journal) => {
  if (!running(j.pid)) return false;
  const p = proc(j.pid);
  return !p || (!p.exited && p.started <= j.at + 2000);
};

/**
 * Stops the commit's git and its hooks, so nothing lands after this: asked first, so git takes its own lock files
 * away, then killed. Only while that git runs: the group's leader, named git, started when the journal says.
 */
const stopCommit = (j: Journal) => {
  const p = j.pgid && j.spawned ? proc(j.pgid) : null;
  if (!p || p.exited || p.name !== 'git' || Math.abs(p.started - (j.spawned as number)) > 3000) return;
  const group = (sig: NodeJS.Signals) => {
    try {
      process.kill(-(j.pgid as number), sig);
    } catch {
      /* gone */
    }
  };
  group('SIGTERM');
  for (let i = 0; i < 20; i++) {
    sleepSync(50);
    const q = proc(j.pgid as number);
    if (!q || q.exited) break;
  }
  group('SIGKILL');
  sleepSync(50);
};

/**
 * The repository's index with `paths` as HEAD has them and all else as it was: built beside it (`next`), from a copy that
 * keeps the index's mtime, then put in place through `lock`, the index.lock of inode `ino` the caller holds, which this
 * lets go. A lock not of that inode (this one deleted, and another git's taken since) is never written over: that
 * throws. `made`: the new index's inode, before it goes in. A copy with a fresh mtime would pass as newer than a file
 * changed in the second the index was last written, and git would then take that file's change for none.
 */
const swapIndex = (index: string, lock: string, ino: string, next: string, paths: string[], made: (ino: string) => void = () => {}) => {
  const held = () => {
    if (inoOf(lock) !== ino) throw new Error(`another git took ${basename(lock)} meanwhile`);
  };
  held();
  if (!existsSync(index) || !paths.length) return rmSync(lock, { force: true });
  copyFileSync(index, next);
  const st = statSync(index);
  utimesSync(next, st.atime, new Date(Math.floor(st.mtimeMs)));
  const reset = git(['reset', '-q', '--', ...literal(paths)], { index: next });
  if (reset.status !== 0) throw new Error((reset.stderr || reset.stdout).trim());
  held();
  made(inoOf(next) as string);
  renameSync(next, lock);
  renameSync(lock, index);
};

/** Of `paths`, those the repository's index has as `rev` does: nothing staged for them since. */
const stagedAsIn = (rev: string, paths: string[]) => {
  const r = git(['diff-index', '--cached', '--name-only', '--no-renames', '-z', rev, '--', ...literal(paths)]);
  if (r.status !== 0) return [];
  const moved = new Set(nul(r.stdout));
  return paths.filter((p) => !moved.has(p));
};

/**
 * The commit `j` made, if it went in: one since `headBefore`, on it, of the tree its index made. Not "HEAD moved":
 * another session's commit moves HEAD too (and makes git refuse this one), and so does a reset.
 */
const landed = (j: Journal): string | null => {
  if (!j.tree) return null;
  const r = git(['log', '--no-show-signature', '--format=%H %T %P', j.headBefore ? `${j.headBefore}..HEAD` : 'HEAD']);
  if (r.status !== 0) return null;
  const hit = r.stdout.split('\n').map((l) => l.trim().split(' ')).find(([h, t, ...ps]) => h && t === j.tree && ps.join(' ') === j.headBefore);
  return hit?.[0] ?? null;
};

/** The asset manifest as it was before the commit, unless something has written it since (an agent's download, say). */
const restoreManifest = (j: Journal) => {
  const m = j.manifest;
  if (m && existsSync(m.path) && readFileSync(m.path, 'utf8') === m.after) {
    writeAtomic(m.path, m.before);
    readManifests();
  }
};

/**
 * Once the commit `j` went in, the repository's index takes its files as HEAD has them (`swapIndex`): through the lock it
 * took, if that is still there; if that was deleted and let go meanwhile, through one taken afresh, and only for the
 * files nothing was staged for since. False: another git holds the lock now, so this waits for a later try. `save`:
 * writes the journal, so a lock this takes and the index it makes are known as this commit's.
 */
const catchUpIndex = (j: Journal, next: string, save: () => void): boolean => {
  const paths = j.paths ?? [];
  const made = (n: string) => ((j.nextIno = n), save());
  const ino = inoOf(j.lock);
  if (ino !== null && (ino === j.ino || ino === j.nextIno)) {
    swapIndex(j.index, j.lock, ino, next, paths, made);
    return true;
  }
  const fresh = lockIndex(j.lock);
  if (fresh === null) return false;
  try {
    j.ino = fresh;
    save();
    swapIndex(j.index, j.lock, fresh, next, stagedAsIn(j.headBefore, paths), made);
  } catch (e) {
    if ([j.ino, j.nextIno].includes(inoOf(j.lock) ?? '')) rmSync(j.lock, { force: true });
    throw e;
  }
  return true;
};

/**
 * Puts right what a commit cut short left. Its git is stopped first. If its commit went in, the repository's index catches
 * up (`catchUpIndex`) and the art it drops goes; if not, its lock goes and the asset manifest is as it was. Its
 * temporary indexes go. False: another git holds the lock, so the index can't be put right yet and the journal stays
 * for the next try. `save`: writes the journal.
 */
const settle = (j: Journal, save: () => void = () => {}): boolean => {
  stopCommit(j);
  const next = `${j.index}.vo-studio-next-${process.pid}`;
  if (!j.temps.includes(next)) (j.temps.push(next, `${next}.lock`), save());
  let done = true;
  if (j.paths && landed(j)) {
    done = catchUpIndex(j, next, save);
    for (const a of j.art ?? []) rmSync(a, { force: true });
  } else {
    const ino = inoOf(j.lock);
    if (ino !== null && (ino === j.ino || ino === j.nextIno)) rmSync(j.lock, { force: true });
    restoreManifest(j);
  }
  for (const t of j.temps) rmSync(t, { force: true });
  return done;
};

/**
 * This server's commit in flight, for its signal and exit handlers: `cut` once they have settled it. `term`: the
 * SIGTERM listeners the server had of its own when the commit started.
 */
type Flight = { file: string; j: Journal; term: number; cut: boolean };
let inFlight: Flight | null = null;
const STOPS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

/** The commit in flight, settled now: synchronously, as nothing runs after an exit handler. */
const cutShort = () => {
  const f = inFlight;
  if (!f) return;
  watch(false);
  inFlight = null;
  f.cut = true;
  try {
    if (settle(f.j, () => writeAtomic(f.file, JSON.stringify(f.j)))) rmSync(f.file, { force: true });
  } catch {
    /* the next server to start puts it right */
  }
};
const onStop = (sig: NodeJS.Signals) => {
  const others = sig === 'SIGTERM' ? (inFlight?.term ?? 0) : 0;
  cutShort();
  // Then the signal goes on as it would have without this. Ctrl+C and a hang-up are raised again: their other listener
  // (signal-exit, in Vite's bundle) acts only when it is the only one, so it left them to this. A SIGTERM is left to
  // the server's own listener (Vite's shuts it down its way), or with none does what it does by default.
  if (!others) process.kill(process.pid, sig);
};
const onExit = () => cutShort();
const watch = (on: boolean) => {
  for (const s of STOPS) on ? process.on(s, onStop) : process.off(s, onStop);
  on ? process.on('exit', onExit) : process.off('exit', onExit);
};

/**
 * Settles each commit cut short whose server is gone (see `Journal`): when this module loads (under Vite, on the first
 * request after the editor starts), and before each commit. One that can't be finished yet keeps its journal for
 * the next try.
 */
const recoverCommits = () => {
  const r = git(['rev-parse', '--git-path', 'index']);
  if (r.status !== 0) return;
  const index = resolve(REPO, r.stdout.trim());
  const stem = `${basename(index)}.vo-studio-journal-`;
  for (const name of readdirSync(dirname(index))) {
    const file = join(dirname(index), name);
    if (!name.startsWith(stem) || file === inFlight?.file) continue;
    if (!name.endsWith('.json')) {
      // `writeAtomic`'s temporary file, left by a server that went while it wrote it.
      if (!running(Number(name.split('-').pop()))) rmSync(file, { force: true });
      continue;
    }
    try {
      const j = JSON.parse(readFileSync(file, 'utf8')) as Journal;
      if (!writerAlive(j) && settle(j, () => writeAtomic(file, JSON.stringify(j)))) rmSync(file, { force: true });
    } catch {
      /* the next try */
    }
  }
};

/**
 * Git's auto maintenance, as `git commit` runs it (in the background, unless the repository says not to), but with the
 * repository's own index in place: a gc counts what that index stages as in use.
 */
const autoMaintenance = () => {
  const conf = (k: string) => git(['config', '--type=bool', '--get', k]).stdout.trim();
  if (conf('maintenance.auto') === 'false') return;
  const detach = conf('maintenance.autoDetach') || conf('gc.autoDetach') || 'true';
  spawnSync('git', ['maintenance', 'run', '--auto', '--quiet', detach === 'true' ? '--detach' : '--no-detach'], { cwd: REPO, stdio: 'ignore', timeout: GIT_WAIT, killSignal: 'SIGKILL' });
};

/**
 * Commit the video's files as whoever is editing, with no AI trailer: these edits were
 * made by hand in the editor, and git authorship is how the review workflow tells the author's
 * lines from an agent's. Only the files the dialog listed are committed, and
 * only as it showed them (`seen`). A refusal or failure says whether the commit went in (`committed`): false when
 * nothing was committed, true when it was and something after it failed, and not said when that isn't known (the
 * editor was stopped meanwhile). One that went in keeps its warnings (`warning`), the command to fix the index in one.
 */
const commitLesson = async (id: string, message: string, drop: string[], seen: unknown) => {
  // Not known until the commit says: false before git commit could have run, true once it has gone in.
  const went: Went = { committed: null, warnings: [] };
  try {
    return await commitNow(id, message, drop, seen, went);
  } catch (e) {
    if (went.committed !== null && e instanceof Error)
      (e as HttpError).extra = { ...(e as HttpError).extra, committed: went.committed, ...(went.warnings.length ? { warning: went.warnings.join(' ') } : {}) };
    throw e;
  }
};

/** What a commit says of itself as it goes, for a failure to report: whether it went in, and its warnings since. */
type Went = { committed: boolean | null; warnings: string[] };

const commitNow = async (id: string, message: string, drop: string[], seen: unknown, went: Went) => {
  went.committed = false;
  if (LOCKED) throw new HttpError(423, "This editor is locked (the agents' editor) and does not commit. Commit from the unlocked editor or the terminal.");
  const msg = String(message ?? '').trim();
  if (!msg) throw new HttpError(400, 'a commit message is required');
  if (/co-authored-by:/i.test(msg)) throw new HttpError(400, 'an editor commit carries no Co-Authored-By trailer');
  const shown = seenOf(seen);
  // In the asset downloads' queue, so none reads a manifest before this takes entries out and writes it after.
  const done = await serial(async () => {
    recoverCommits();
    // The repository's index is locked as git locks it from here until the commit is over: no other git writes it, or moves
    // HEAD by a commit, between this last look at the files and the commit. Another git's lock is waited on a second.
    const [index] = gitPaths('index');
    const lock = `${index}.lock`;
    let ino = lockIndex(lock);
    for (let i = 0; !ino && i < 10; i++) {
      await new Promise((r) => setTimeout(r, 100));
      ino = lockIndex(lock);
    }
    if (!ino) throw new HttpError(500, `git's index is locked (${repoRel(lock)}): another git command is running, or one stopped part way and left the lock. When no git command is running, delete that file and commit again.`);
    const work = `${index}.vo-studio-commit-${process.pid}`;
    const next = `${index}.vo-studio-next-${process.pid}`;
    const file = `${index}.vo-studio-journal-${process.pid}.json`;
    const headBefore = git(['rev-parse', '-q', '--verify', 'HEAD']).stdout.trim();
    const j: Journal = { pid: process.pid, at: Date.now(), index, lock, ino, temps: [work, `${work}.lock`, next, `${next}.lock`], headBefore };
    const note = () => writeAtomic(file, JSON.stringify(j));
    try {
      note();
    } catch (e) {
      rmSync(lock, { force: true });
      throw e;
    }
    const flight: Flight = { file, j, term: process.listenerCount('SIGTERM'), cut: false };
    inFlight = flight;
    watch(true);
    let held = true;
    let committed = false;
    try {
      const blocked = commitBlocked();
      if (blocked) throw new HttpError(409, `Can't commit: ${blocked}`);
      // Only assets the page agrees are unused (its undo history and clipboard may still hold one) and the server too.
      const unused = unusedAssets().filter((c) => drop.includes(c.file));
      // Read again: whatever was written since the dialog (by an agent, another editor, the locked editor) would otherwise go
      // in as the committer's.
      const now = commitState(id, unused, unusedImages());
      // What was unticked (a library doc another video changed, say, or the Sound settings) stays out and stays as
      // it is, uncommitted.
      const leave = leftOut(drop, shown.files.keys(), now.files);
      const differ = [...new Set([...now.files, ...shown.files.keys()])].filter(
        (f) => !leave.includes(f) && (!now.files.includes(f) || !shown.files.has(f) || shown.files.get(f) !== now.hashes[f]),
      );
      const lines = shown.lines !== JSON.stringify(now.becomeYours);
      if (differ.length || lines) throw new HttpError(409, changedSince(differ, lines));
      const paths = now.files.filter((f) => !leave.includes(f));
      if (!paths.length) throw new HttpError(409, 'nothing to commit for this video');

      const ASSET_DIR = prunedAssetsDir();
      const manifest = join(ASSET_DIR, 'manifest.json');
      const gone = new Set(unused.map((c) => c.file));
      if (gone.size) {
        const before = readFileSync(manifest, 'utf8');
        j.manifest = { path: manifest, before, after: jsonText(readJson<ManifestEntry[]>(manifest).filter((e) => !gone.has(e.file))) };
        j.art = unused.map((c) => join(ASSET_DIR, artOf(c)));
        note();
        writeAtomic(manifest, j.manifest.after);
        readManifests();
      }
      const fail = (what: string, r: { stdout?: string; stderr?: string }) => new HttpError(500, `${what} failed: ${(r.stderr || r.stdout || '').trim()}`);
      // Built in an index of its own, HEAD plus exactly these files: whatever else is staged (another session's work)
      // stays out of the commit, and a commit that fails leaves the repository's index as it was.
      rmSync(work, { force: true });
      const tree = git(['read-tree', 'HEAD'], { index: work });
      if (tree.status !== 0) throw fail('git read-tree', tree);
      const add = git(['add', '-A', '--', ...literal(paths)], { index: work });
      if (add.status !== 0) throw fail('git add', add);
      // As added, so a file written after the check above is caught too. The manifest was changed here, after it.
      const took = new Map(nul(git(['ls-files', '-s', '-z', '--', ...literal(paths)], { index: work }).stdout).map((l) => [l.slice(l.indexOf('\t') + 1), l.split(' ')[1]]));
      const late = paths.filter((f) => !(gone.size && f === repoRel(manifest)) && (took.get(f) ?? null) !== shown.files.get(f));
      if (late.length) throw new HttpError(409, changedSince(late));
      if (git(['diff', '--cached', '--quiet', 'HEAD'], { index: work }).status === 0) throw new HttpError(409, 'nothing to commit for this video: its files are as the last commit has them');
      const made = git(['write-tree'], { index: work });
      if (made.status !== 0) throw fail('git write-tree', made);
      j.paths = paths;
      j.tree = made.stdout.trim();
      note();
      const c = await gitCommit(msg, work, (pgid) => ((j.pgid = pgid), (j.spawned = Date.now()), note()));
      // Stopped meanwhile (Ctrl+C): the exit handler settled it all, and this server is going.
      if (flight.cut) throw new HttpError(503, 'the editor was stopped during the commit');
      // Whether the commit went in: git's say when it finished, else whether the commit is there (`landed`), never
      // where HEAD is (another session's commit meanwhile moves HEAD too, and makes git refuse this one). A git stopped
      // after the commit went in, in a post-commit hook (by the time limit, or killed from a terminal), exits as failed.
      if (!c.ok && !landed(j))
        throw new HttpError(500, c.timedOut ? stopped('git commit') : `git commit failed: ${c.out || `it was ended by ${c.signal ?? 'an error'}`}`);
      committed = true;
      went.committed = true;
      // The repository's index takes these files as HEAD now has them and keeps whatever else is staged. Left as it was, the
      // next commit from the terminal would put the files back.
      const ended = c.timedOut ? stopped('git commit') : `git commit ended ${c.signal ? `by ${c.signal}` : 'with an error'}${c.out ? ` (${c.out})` : ''}.`;
      const warnings = went.warnings;
      if (!c.ok) warnings.push(`${ended} The commit had gone in before that.`);
      try {
        const caught = catchUpIndex(j, next, note);
        held = false;
        if (!caught) throw new Error(`another git holds ${basename(lock)}`);
      } catch (e) {
        warnings.push(`git's index still has the committed files as they were (${(e as Error).message}), so the next commit from the terminal would put them back. Run git reset -q -- ${paths.map((p) => `'${p}'`).join(' ')} first.`);
      }
      for (const x of unused) rmSync(join(ASSET_DIR, artOf(x)), { force: true });
      const sha = c.sha ?? git(['rev-parse', '--short', landed(j) ?? 'HEAD']).stdout.trim();
      return { sha, branch: branchName(), files: paths, dropped: unused.map((x) => x.file), left: leave, ...(warnings.length ? { warning: warnings.join(' ') } : {}) };
    } catch (e) {
      // A failed commit leaves the asset files as they were, unless something else wrote the manifest meanwhile.
      if (!committed && !flight.cut) restoreManifest(j);
      went.committed = flight.cut ? null : committed;
      throw e;
    } finally {
      if (!flight.cut) {
        watch(false);
        inFlight = null;
        for (const t of j.temps) rmSync(t, { force: true });
        if (held && [j.ino, j.nextIno].includes(inoOf(lock) ?? '')) rmSync(lock, { force: true });
        rmSync(file, { force: true });
      }
    }
  });
  try {
    autoMaintenance();
  } catch {
    /* the commit is in: maintenance waits for the next one */
  }
  return done;
};

// A commit this editor had in flight when it was last stopped hard (killed, crashed) is put right as this module loads:
// under Vite, on the first request after the editor starts.
if (!LOCKED) {
  try {
    recoverCommits();
  } catch {
    /* and again before the next commit */
  }
}

/* ---------------------------------------------------------------- plugins */

/** The project's Obsidian vault, for the page's links: its name, and its root as a path from the repository. */
const obsidianOf = (v: string | { name: string; root?: string } | undefined) =>
  v ? { vault: typeof v === 'string' ? v : v.name, root: repoRel(resolve(PROJECT, typeof v === 'string' ? '.' : (v.root ?? '.'))) } : null;

/** What the editor page is told of the project: its name, its plugins, and what they offer. */
const projectInfo = async () => {
  const { config } = await loadProject();
  return {
    name: config.name ?? basename(PROJECT),
    plugins: plugins().map((p) => ({ name: p.name, version: p.version, description: p.description })),
    importers: (await importers()).map(({ imp }) => ({ id: imp.id, label: imp.label, hint: imp.hint, accept: imp.accept ? [...imp.accept] : undefined })),
    exporters: [...CORE_EXPORTERS, ...(await pluginExporters()).map((x) => x.exp)].map((e) => ({ id: e.id, label: e.label })),
    approvals: approvalsOn(),
    obsidian: obsidianOf(config.obsidianVault),
    git: !!GIT_ROOT,
    locked: LOCKED,
  };
};

const libraryOf = async (kind: string) => {
  const found = await assetLibrary(kind);
  if (!found) throw new HttpError(404, `no plugin in this project has an asset library of kind "${kind}"`);
  return found;
};

/** One of a plugin's own routes: `/api/x/<plugin>/<key>[/<rest>]`. */
const pluginRoute = async (req: IncomingMessage, name: string, key: string, rest: string, body: () => Promise<Buffer>) => {
  const ext = (await loadProject()).server.get(name);
  const fn = ext?.routes?.[key];
  if (!fn) throw new HttpError(404, `plugin "${name}" has no route "${key}"`);
  const raw = req.method === 'GET' || req.method === 'HEAD' ? '' : (await body()).toString('utf8');
  let parsed: unknown;
  try {
    parsed = raw ? JSON.parse(raw) : undefined;
  } catch {
    throw new HttpError(400, 'the request body is not JSON');
  }
  return fn({ method: req.method ?? 'GET', rest, query: new URL(req.url ?? '/', 'http://x').searchParams, body: parsed }, projectPaths(name));
};

/**
 * An element an importer gave, filled in from a fresh one of its type: one without a field its type needs (a text with
 * no words) breaks check and every render. One with no type isn't an element, and is left out; one of a type no plugin
 * here makes is kept as given, for check to name.
 */
const imported = (e: unknown): DocElement[] => {
  if (!e || typeof e !== 'object' || typeof (e as { type?: unknown }).type !== 'string') return [];
  const el = e as DocElement;
  return isCoreElement(el) || elementDef(el.type) ? [makeElement(el.type, el.x, el.y, el)] : [el];
};

/** Run an importer: its script is written as a new video's, with any staging it gave to start each scene from. */
const runImporter = async (id: string, b: { text?: string; fileName?: string; videoId?: string; title?: string }) => {
  const found = (await importers()).find((x) => x.imp.id === id);
  if (!found) throw new HttpError(404, `no importer "${id}"`);
  const got = await found.imp.run({ text: String(b.text ?? ''), fileName: b.fileName }, projectPaths(found.plugin));
  if (typeof got?.markdown !== 'string') throw new HttpError(500, `plugin ${found.plugin}: importer ${id} returned no markdown, which is the script it makes`);
  // An importer's title can be anything a file name can't hold.
  const title = ((b.title ?? '').trim() || String(got.title ?? '').trim() || 'Imported').replace(/[\\/:*?"<>|\x00-\x1f]/g, '-');
  const dir = SCRIPTS_DIR;
  mkdirSync(dir, { recursive: true });
  const code = newVideoCode(b.videoId, title);
  let next = newScriptName(code, title);
  for (let n = 2; videoWithId(next.meta.id); n++) {
    const was = next.meta.id;
    next = newScriptName(code, title, n);
    // A code is the id whatever follows it, as is a long title's slug: a number after it would name the same video.
    if (next.meta.id === was) throw new HttpError(409, `a video with the id ${videoWithId(was)?.id} exists: give this one another id or title`);
  }
  const file = join(dir, next.name);
  const text = got.markdown.endsWith('\n') ? got.markdown : `${got.markdown}\n`;
  // As a new video's: the locked editor wrote every line, its VO new until approved, and the video is one it made.
  const md = LOCKED ? tagNewVO(text, '') : text;
  writeAtomic(file, md);
  const lesson = next.meta.id;
  if (LOCKED) recordWrite(file, '', md);
  if (LOCKED) made.add(lesson);
  // Staging the importer gave: laid on the scenes the script's headings made, by scene id.
  if (got.scenes && Object.keys(got.scenes).length) {
    const loaded = loadLesson(lesson);
    for (const [sid, sc] of Object.entries(got.scenes)) if (loaded.lesson.scenes[sid]) loaded.lesson.scenes[sid].elements = (sc.elements ?? []).flatMap(imported);
    writeJson(sidecarPath(lesson), loaded.lesson);
  }
  return { lesson, script: repoRel(file) };
};

/**
 * Run an exporter on a video as saved: the files it wrote, as paths from the project folder, and where the editor
 * serves each one written under out/ (null for one an exporter put elsewhere), so the page can link to it.
 */
const runExporter = async (id: string, lesson: string) => {
  const exp = [...CORE_EXPORTERS.map((e) => ({ plugin: 'core', exp: e })), ...(await pluginExporters())].find((x) => x.exp.id === id);
  if (!exp) throw new HttpError(404, `no exporter "${id}"`);
  // Before a folder is made for it: the id is part of a path.
  if (!LESSON_ID.test(lesson)) throw new HttpError(400, `bad video id ${lesson}`);
  const outDir = join(OUT, 'export', lesson);
  mkdirSync(outDir, { recursive: true });
  const files = exported(exp.plugin, id, await exp.exp.run(exportInput(lesson), outDir, projectPaths(exp.plugin)));
  const url = (f: string) => {
    const rel = relative(OUT, resolve(outDir, f));
    return rel && !rel.startsWith('..') && !isAbsolute(rel) ? `/out/${rel.split(sep).map(encodeURIComponent).join('/')}` : null;
  };
  return { files: files.map(projectRel), urls: files.map(url) };
};

/* ---------------------------------------------------------------- routing */

const routes: [string, RegExp, Handler][] = [
  ['GET', /^\/api\/lessons$/, () => ({ lessons: listLessons() })],
  ['POST', /^\/api\/lessons$/, async (_q, _s, _p, body) => createLesson(await json(body))],
  ['GET', /^\/api\/lesson\/([^/]+)$/, (_q, _s, [id]) => lessonPayload(decodeURIComponent(id))],
  [
    'GET',
    /^\/api\/lesson\/([^/]+)\/hashes$/,
    (_q, _s, [id]) => {
      const lid = decodeURIComponent(id);
      return { scriptHash: sha(readFileSync(fromRepo(scriptFor(lid)), 'utf8')), sidecarHash: fileHash(sidecarPath(lid)), library: libHashes() };
    },
  ],
  ['PUT', /^\/api\/lesson\/([^/]+)$/, async (_q, _s, [id], body) => saveLesson(decodeURIComponent(id), await json(body))],
  ['GET', /^\/api\/library$/, () => ({ ...loadLibrary(), hashes: libHashes(), refs: lessonRefs() })],
  ['GET', /^\/api\/overview$/, () => overview(loadLibrary())],
  [
    'PUT',
    /^\/api\/library\/([a-z]+)\/([^/]+)$/,
    async (req, _s, [kind, id], body) => {
      const doc = await json(body);
      if (doc.id !== id) throw new HttpError(400, 'doc id mismatch');
      const f = libFile(kind, id);
      checkLibBase(req.url, f, `${kind}:${id}`);
      writeJson(f, doc);
      return { ok: true, hash: fileHash(f) };
    },
  ],
  [
    'DELETE',
    /^\/api\/library\/([a-z]+)\/([^/]+)$/,
    (req, _s, [kind, id]) => {
      const f = libFile(kind, id);
      checkLibBase(req.url, f, `${kind}:${id}`);
      // A doc that scenes still use is deleted only when the request says it knows (the editor asks first).
      const uses = kind === 'template' ? [] : usesOf(id);
      // As a rename of its slots is: the locked editor leaves no video of the author's placing a doc that isn't there.
      const theirs = LOCKED ? [...new Set(uses.flatMap((u) => (u.lesson && !made.has(u.lesson) ? [u.lesson] : [])))] : [];
      if (theirs.length) throw new HttpError(423, `Delete it in the unlocked editor: ${and(theirs)} ${theirs.length === 1 ? 'uses' : 'use'} it`, { kind: 'owner', lessons: theirs });
      if (uses.length && !/[?&]force=1\b/.test(req.url ?? '')) throw new HttpError(409, `still used in ${uses.map((u) => u.label).join(', ')}`, { kind: 'in-use', uses: uses.map((u) => u.label) });
      if (existsSync(f)) unlinkSync(f);
      return { ok: true, hash: null };
    },
  ],
  ['GET', /^\/api\/library\/usage\/([^/]+)$/, (_q, _s, [ref]) => ({ uses: usesOf(ref) })],
  ['POST', /^\/api\/library\/rekey$/, async (_q, _s, _p, body) => rekeyRoute(await json(body))],
  [
    'POST',
    /^\/api\/library\/rekey\/undo$/,
    async (_q, _s, _p, body) => {
      const r = undoRekey(String((await json(body)).op ?? ''));
      if (!r) throw new HttpError(404, 'the server has no record of that rename (it restarted since), so the other videos keep the new name');
      return r;
    },
  ],
  [
    'POST',
    /^\/api\/images$/,
    async (req, _s, _p, body) => saveImage(await body(), new URL(req.url ?? '/', 'http://x').searchParams.get('name') ?? ''),
  ],
  ['GET', /^\/api\/project$/, () => projectInfo()],
  [
    'POST',
    /^\/api\/assets\/([^/]+)\/ensure$/,
    async (_q, _s, [kind], body) => {
      const { lib, name } = await libraryOf(decodeURIComponent(kind));
      const made = await lib.ensure(String((await json(body)).id ?? ''), projectPaths(name));
      // The server's own copy of the manifest, for the render check.
      readManifests();
      return made;
    },
  ],
  [
    'GET',
    /^\/api\/assets\/([^/]+)\/search$/,
    async (req, _s, [kind]) => {
      const { lib, name } = await libraryOf(decodeURIComponent(kind));
      if (!lib.search) throw new HttpError(404, 'this asset library searches in its own panel');
      const q = new URL(req.url ?? '/', 'http://x').searchParams;
      return lib.search(q.get('q') ?? '', { limit: Math.min(200, Number(q.get('limit')) || 60), offset: Number(q.get('offset')) || 0 }, projectPaths(name));
    },
  ],
  ['GET', /^\/api\/x\/([^/]+)\/([^/]+)(?:\/(.*))?$/, (req, _s, [name, key, rest], body) => pluginRoute(req, decodeURIComponent(name), decodeURIComponent(key), rest ?? '', body)],
  ['POST', /^\/api\/x\/([^/]+)\/([^/]+)(?:\/(.*))?$/, (req, _s, [name, key, rest], body) => pluginRoute(req, decodeURIComponent(name), decodeURIComponent(key), rest ?? '', body)],
  ['POST', /^\/api\/import\/([^/]+)$/, async (_q, _s, [id], body) => runImporter(decodeURIComponent(id), await json(body))],
  ['POST', /^\/api\/export\/([^/]+)\/([^/]+)$/, (_q, _s, [id, lesson]) => runExporter(decodeURIComponent(id), decodeURIComponent(lesson))],
  [
    'POST',
    /^\/api\/audio\/([^/]+)\/([^/]+)$/,
    async (req, _s, [lesson, scene], body) =>
      saveAudio(lesson, scene, await body(), String(req.headers['content-type'] ?? ''), /[?&]read=([^&]+)/.exec(req.url ?? '')?.[1]),
  ],
  ['GET', /^\/api\/sound\/([^/]+)$/, (_q, _s, [lesson]) => soundInfo(lesson)],
  [
    'PUT',
    /^\/api\/sound\/([^/]+)$/,
    async (_q, _s, [lesson], body) => {
      if (LOCKED) throw new HttpError(423, "This editor is locked (the agents' editor): the sound settings are the author's to change.");
      const b = await json(body);
      writeSound({ chain: b.chain, presets: Array.isArray(b.presets) ? b.presets : [] });
      return soundInfo(lesson);
    },
  ],
  ['POST', /^\/api\/sound\/preview$/, async (_q, _s, _p, body) => previewSound(await json(body))],
  ['POST', /^\/api\/sound\/([^/]+)\/apply$/, (_q, _s, [lesson]) => applySound(lesson)],
  ['GET', /^\/api\/info$/, () => ({ locked: LOCKED, alignerReady: alignerInstalled() })],
  [
    'GET',
    /^\/api\/status\/([^/]+)$/,
    (req, _s, [id]) => {
      // A downloaded asset the page still holds (its undo history, the clipboard) is kept, so it is listed with what goes in.
      const keep = (new URL(req.url ?? '/', 'http://x').searchParams.get('keep') ?? '').split(',');
      const unused = LOCKED ? [] : unusedAssets().filter((c) => !keep.includes(c.file));
      const st = commitState(id, unused, unusedImages());
      return {
        ...st,
        library: libraryFiles(id, st.files),
        sound: soundFile(st.files),
        soundTakes: soundFile(st.files) ? soundTakes(id) : 0,
        unusedAssets: unused.map((c) => ({ file: c.file, name: c.name, bytes: c.bytes })),
        branch: branchName(),
        blocked: LOCKED ? null : commitBlocked(),
      };
    },
  ],
  [
    'POST',
    /^\/api\/commit\/([^/]+)$/,
    async (_q, _s, [id], body) => {
      const b = await json(body);
      return commitLesson(id, b.message, Array.isArray(b.drop) ? b.drop.map(String) : [], b.seen);
    },
  ],
  ['POST', /^\/api\/align\/([^/]+)\/([^/]+)$/, async (_q, _s, [lesson, scene], body) => {
    const b = await json(body);
    return startAlign(lesson, scene, b.text ?? '', b.take || undefined);
  }],
  ['GET', /^\/api\/takes\/([^/]+)\/([^/]+)$/, (_q, _s, [lesson, scene]) => listTakes(lesson, scene)],
  ['POST', /^\/api\/takes\/([^/]+)\/([^/]+)\/([^/]+)\/use$/, (_q, _s, [lesson, scene, id]) => useTake(lesson, scene, id)],
  ['DELETE', /^\/api\/takes\/([^/]+)\/([^/]+)\/([^/]+)$/, (_q, _s, [lesson, scene, id]) => deleteTake(lesson, scene, id)],
  ['POST', /^\/api\/render$/, async (_q, _s, _p, body) => startRender(await json(body))],
  ['POST', /^\/api\/storyboard$/, async (_q, _s, _p, body) => startStoryboard(await json(body))],
  ['GET', /^\/api\/jobs$/, () => ({ jobs: [...jobs.values()].sort((a, b) => b.started - a.started).slice(0, 30) })],
  [
    'GET',
    /^\/api\/jobs\/([^/]+)$/,
    (_q, _s, [id]) => {
      const j = jobs.get(decodeURIComponent(id));
      if (!j) throw new HttpError(404, 'the editor server no longer has that job (it restarted?)');
      return j;
    },
  ],
  ['POST', /^\/api\/jobs\/([^/]+)\/cancel$/, (_q, _s, [id]) => cancelJob(decodeURIComponent(id))],
];

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.html': 'text/html; charset=utf-8',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
};

/** `public/` at the site root (what `staticFile()` asks for) and `out/` under /out, with Range support for media. */
const serveStatic = (req: IncomingMessage, res: ServerResponse, url: string): boolean => {
  let path: string;
  try {
    path = decodeURIComponent(url.split('?')[0]);
  } catch {
    return false;
  }
  const file = path.startsWith('/out/') ? inside(OUT, path.slice(5)) : inside(PUBLIC, path.slice(1));
  if (!file || !existsSync(file) || !statSync(file).isFile()) return false;
  const size = statSync(file).size;
  const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  res.setHeader('Content-Type', type);
  // A picture dropped on the stage can be an SVG: opened on its own, it runs no script at the editor's address.
  if (type === 'image/svg+xml') res.setHeader('Content-Security-Policy', "script-src 'none'");
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'no-cache');
  if (range) {
    // As RFC 9110 has it: a suffix longer than the file is all of it, and an end past the file is its last byte.
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${size}`);
      res.end();
      return true;
    }
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    res.setHeader('Content-Length', String(end - start + 1));
    createReadStream(file, { start, end }).pipe(res);
    return true;
  }
  res.setHeader('Content-Length', String(size));
  createReadStream(file).pipe(res);
  return true;
};

/**
 * The API writes into the project, so only the editor page may call it. A request
 * must carry `X-Vo-Studio-Editor` (a cross-site page can't add a custom header
 * without a CORS preflight, which this server never grants), name a host the
 * editor answers to (no DNS rebinding), and, if it names an Origin, come from
 * one of those too (hosts.ts).
 */
const trusted = (req: IncomingMessage): boolean =>
  // Over https the server speaks HTTP/2, where the Host comes as `:authority`.
  fromEditor(HOSTS, { host: req.headers.host ?? (req.headers[':authority'] as string | undefined), origin: req.headers.origin, port: req.socket.localPort ?? 0 }) &&
  req.headers['x-vo-studio-editor'] === '1';

export const handle = async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
  const url = req.url ?? '/';
  // The project's plugins are installed before anything reads a document: reading one runs their migrations.
  await loadProject();
  if (url.startsWith('/api/') && !trusted(req)) {
    res.statusCode = 403;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'The editor API only answers the editor page (X-Vo-Studio-Editor header, a host the editor answers to).' }));
    return true;
  }
  if (!url.startsWith('/api/')) return req.method === 'GET' || req.method === 'HEAD' ? serveStatic(req, res, url) : false;
  const path = url.split('?')[0];
  const route = routes.find(([m, re]) => m === req.method && re.test(path));
  if (!route) {
    res.statusCode = 404;
    res.end(JSON.stringify({ error: `no route ${req.method} ${path}` }));
    return true;
  }
  const params = (route[1].exec(path) ?? []).slice(1);
  const body = () =>
    new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  try {
    const out = await route[2](req, res, params, body);
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(out ?? {}));
    }
  } catch (e) {
    const err = e as HttpError;
    // A malformed escape in the request's path is the request's fault, not the server's.
    res.statusCode = err.status ?? (e instanceof URIError ? 400 : 500);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: err.message, ...(err.extra ?? {}) }));
  }
  return true;
};

