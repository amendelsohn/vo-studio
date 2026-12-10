import type { LessonDoc, Library, LibraryDoc, SceneTemplateDoc } from '../../src/doc/types';
import type { AssetItem } from '../../src/plugin/types';
import type { ScriptDoc } from '../shared/script-md';
import type { LeftBehind, UnitStatus } from '../server/overview';
import type { TakeInfo } from '../server/api';
import type { RekeyLesson } from '../server/rekey';
import type { Rekey } from './rekey';
import type { VoChain } from '../shared/vo-chain';

export interface SoundPreset {
  name: string;
  chain: VoChain;
}
export interface SoundInfo {
  chain: VoChain;
  presets: SoundPreset[];
  takes: number;
  stale: number;
  locked: boolean;
}
/** A preview WAV: where it is, its loudness and true peak, and how many dB the pauses sit under the speech. */
export interface SoundClip {
  src: string;
  lufs: number;
  peak: number | null;
  pauses: number | null;
}
export interface SoundPreview {
  processed: SoundClip;
  raw: SoundClip;
  seconds: number;
  /** The take is longer than the preview. */
  cut: boolean;
}

export interface LessonMeta {
  id: string;
  title: string;
  script: string;
  /** The folder its script is in under the scripts folder: '' at its top. */
  dir: string;
  staged: boolean;
}

export type Approval = 'approved' | 'draft' | 'uncommitted' | 'changed' | 'mixed';
/**
 * Scene id -> VO paragraph, by its words (`voKey`) -> status. `#protected`: the paragraphs the locked editor keeps;
 * `#kept`: the other lines it keeps (a heading, a note), by `lineKey`.
 */
export type Approvals = Record<string, Record<string, Approval>>;

export interface LessonPayload {
  lesson: LessonDoc;
  script: ScriptDoc;
  scriptHash: string;
  /** Hash of the sidecar file on disk (null before the first save). */
  sidecarHash: string | null;
  /** Opening: the sidecar file is `lesson` as sent (re-timed to the script as it is now), so there is nothing to write. */
  sidecarInStep?: boolean;
  /** Opening: there is no sidecar file, but the video had one (git has it, or the server wrote it). */
  sidecarGone?: boolean;
  /** The server wrote something other than what was sent (the locked editor tagged new VO). */
  scriptRewritten?: boolean;
  /** `held`: sent with staging `paired` to it that clashed with the file's, so not written either. */
  scriptStatus?: 'none' | 'written' | 'unchanged' | 'conflict' | 'locked' | 'held';
  /** `held`: sent `paired` with a script that didn't go in, so not written either. */
  sidecarStatus?: 'none' | 'written' | 'conflict' | 'held';
  lockedLines?: string[];
  /** The refused edit adds, moves or removes a reviewed marker, or changes text above the last one. */
  lockedMarkers?: boolean;
  /** Refused because the file mixes CRLF and LF line endings. */
  lockedEol?: boolean;
  orphans: string[];
  approvals: Approvals;
}

export interface Job {
  id: string;
  kind: 'align' | 'render' | 'storyboard';
  label: string;
  /** `cancelled`: stopped from the Jobs list; it left nothing. */
  status: 'running' | 'done' | 'error' | 'cancelled';
  progress: number;
  log: string[];
  result?: { file?: string; url?: string; words?: string; take?: string; current?: boolean; lesson?: string; scene?: string };
  error?: string;
  /** What the job wants seen even when it succeeds (an alignment that skipped words). */
  warnings?: string[];
  started: number;
  ended?: number;
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown>) {
    super(message);
  }
}

export type { TakeInfo };
/**
 * A changed library doc a commit would take. `unused` when none of this video's scenes place it, and for every template
 * (copied into a scene, never placed) and any other file there: the dialog starts it unticked.
 */
export type CommitLibFile = { path: string; name: string; kind?: 'component' | 'layout' | 'template'; unused?: true };

/**
 * A VO line the commit makes the committer's. `draft`: its words are an AI draft's, moved or copied where git can't
 * follow it (`moved`) or with its NEW VO tag taken off (`tag`). `marker`: the reviewed marker that signs it off.
 * `scene`: the heading of the scene it is in (S2 · Results; empty for a heading cleared), and `sceneId` that scene's
 * id, since two scenes can have the same heading.
 */
export type BecomesYours = { text: string; scene?: string; sceneId?: string; draft?: 'moved' | 'tag'; marker?: string };

/**
 * What Commit… shows: every file it takes (`hashes`: each one's blob id, null when deleted), the VO lines that become
 * the committer's, the unused downloaded assets it leaves out and deletes, and why the repository can't take a commit
 * now (`blocked`).
 * `sound`: the Sound settings' path (content/vo-chain.json, shared by every video) when they changed, which the dialog
 * gives a tick of their own. `soundTakes`: how many of the video's takes those settings made, when they differ from
 * HEAD's: left out, a checkout of the commit shows those takes as made with other settings (0 when they don't go in).
 */
export type CommitStatus = {
  files: string[];
  hashes: Record<string, string | null>;
  library: CommitLibFile[];
  sound: string | null;
  soundTakes: number;
  unusedAssets: { file: string; name: string; bytes: number }[];
  becomeYours: BecomesYours[];
  branch: string | null;
  blocked: string | null;
};

/** A place that uses a library doc: a video's scene, or another library doc (a template has neither). */
export type LibraryUse = { label: string; lesson?: string; scene?: string; names?: string[]; doc?: { kind: 'layout' | 'component'; id: string } };

/** Every API call carries this; the server refuses requests without it (see server/api.ts `trusted`). */
export const EDITOR_HEADER = { 'X-Vo-Studio-Editor': '1' } as const;

/** fetch() for the editor API with its header. */
export const apiFetch = (url: string, init: RequestInit = {}) => fetch(url, { ...init, headers: { ...EDITOR_HEADER, ...(init.headers ?? {}) } });

/**
 * Bytes of save bodies sent with `keepalive` and not yet answered. Such a save is still delivered if the page closes
 * first (the save on pagehide, or one in flight then). Browsers allow 64 KB of these bodies in flight at once: a save
 * that doesn't fit goes without, as every save did before.
 */
let keptBytes = 0;
const KEEPALIVE_BYTES = 64 * 1024;

const call = async <T>(method: string, url: string, body?: unknown, raw?: { data: Blob; type: string }, keep = false): Promise<T> => {
  const json = !raw && body !== undefined ? JSON.stringify(body) : undefined;
  const size = !keep || raw ? Infinity : json === undefined ? 0 : json.length <= KEEPALIVE_BYTES ? new TextEncoder().encode(json).length : Infinity;
  const keepalive = keptBytes + size <= KEEPALIVE_BYTES;
  if (keepalive) keptBytes += size;
  try {
    const res = await fetch(url, {
      method,
      headers: { ...EDITOR_HEADER, ...(raw ? { 'Content-Type': raw.type } : body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: raw ? raw.data : json,
      ...(keepalive ? { keepalive: true } : {}),
    }).catch(() => {
      // No answer (the server stopped, or the connection dropped): the browser says only "Failed to fetch".
      throw new Error("the editor's server didn't answer. Is `vo-studio editor` still running? Your edits stay here, and save once it's back");
    });
    const text = await res.text();
    let data: Record<string, unknown>;
    try {
      data = text ? JSON.parse(text) : {};
    } catch (e) {
      // Not the editor's answer: the error page of a proxy in front of it. nginx refuses a body over 1 MB, a take's size.
      if (!res.ok)
        throw new ApiError(res.status, res.status === 413 ? 'A proxy in front of the editor refused the upload as too large: raise its body size limit (docs/self-hosting.md).' : `${res.status} ${res.statusText}`, {});
      throw e;
    }
    if (!res.ok) throw new ApiError(res.status, typeof data.error === 'string' ? data.error : `${res.status} ${res.statusText}`, data);
    return data as T;
  } finally {
    if (keepalive) keptBytes -= size;
  }
};

/** What `/api/project` says of the project. */
export interface ProjectInfo {
  name: string;
  plugins: { name: string; version?: string; description?: string }[];
  importers: { id: string; label: string; hint?: string; accept?: string[] }[];
  exporters: { id: string; label: string }[];
  /** Whether the review workflow (approved lines, the agents' locked editor) is on. */
  approvals: boolean;
  /** The Obsidian vault the scripts are in, when the project names one: its name, and its root as a path from the repository. */
  obsidian: { vault: string; root: string } | null;
  /** Whether this is the agents' locked editor. */
  locked: boolean;
  /** Whether the project folder is in a git repository (Commit is offered). */
  git: boolean;
}

export const api = {
  lessons: () => call<{ lessons: LessonMeta[] }>('GET', '/api/lessons'),
  createLesson: (b: { id?: string; title: string; dir: string }) => call<LessonMeta>('POST', '/api/lessons', b),
  lesson: (id: string) => call<LessonPayload>('GET', `/api/lesson/${encodeURIComponent(id)}`),
  /** `baseSidecar: null`: the editor saw no staging file, so one written since is a conflict. */
  /** `paired`: the staging only fits this script (a scene merged or split), so it is written with it or not at all. */
  /** `id`: this save's; `lost`: those of earlier saves that got no answer, which may have gone in. */
  saveLesson: (
    id: string,
    b: { lesson?: LessonDoc; script?: ScriptDoc; baseHash?: string; baseSidecar?: string | null; force?: 'script' | 'sidecar'; paired?: boolean; id?: string; lost?: string[] },
  ) =>
    call<LessonPayload>('PUT', `/api/lesson/${encodeURIComponent(id)}`, b, undefined, true),
  /** Just the file hashes (script, staging, every library doc): a cheap check for changes on disk. */
  hashes: (id: string) =>
    call<{ scriptHash: string; sidecarHash: string | null; library: Record<string, string> }>('GET', `/api/lesson/${encodeURIComponent(id)}/hashes`),
  /** The library, and each doc's file hash (`layout:id`), so a save can tell if the file changed since. */
  /** `refs`: every library doc a saved video places, deleted ones included. */
  library: () => call<Library & { hashes?: Record<string, string>; refs?: string[] }>('GET', '/api/library'),
  /** `base`: the hash the edit started from (null: a new doc). Omitted: overwrite whatever is there. */
  saveLibraryDoc: (kind: 'component' | 'layout' | 'template', doc: LibraryDoc | SceneTemplateDoc, base?: string | null) =>
    call<{ ok: true; hash: string | null }>('PUT', `/api/library/${kind}/${doc.id}${base !== undefined ? `?base=${base ?? 'none'}` : ''}`, doc, undefined, true),
  deleteLibraryDoc: (kind: 'component' | 'layout' | 'template', id: string, base?: string | null) =>
    call<{ ok: true; hash: string | null }>('DELETE', `/api/library/${kind}/${id}?force=1${base !== undefined ? `&base=${base ?? 'none'}` : ''}`, undefined, undefined, true),
  overview: () => call<{ vault: string | null; units: UnitStatus[]; left: LeftBehind[] }>('GET', '/api/overview'),
  libraryUsage: (ref: string) => call<{ uses: LibraryUse[] }>('GET', `/api/library/usage/${encodeURIComponent(ref)}`),
  /**
   * A library doc's slot or internal cue renamed or removed in every saved video but `skip` (the one open here, which
   * the editor rewrites itself); `lessons` names those it rewrote. `here`: the open video's own uses hold the name (the
   * locked editor refuses a rename that would rewrite a video it didn't make). `dry`: only say which it would. `op`
   * names the rewrite for `rekeyUndo`; null when nothing was written.
   */
  rekey: (b: Rekey & { skip?: string; here?: boolean; dry?: boolean }) => call<{ op: string | null; lessons: RekeyLesson[] }>('POST', '/api/library/rekey', b),
  /** Put back what `rekey` rewrote; `kept`: scenes edited since, which keep the new name. */
  rekeyUndo: (op: string) => call<{ lessons: RekeyLesson[]; kept: RekeyLesson[] }>('POST', '/api/library/rekey/undo', { op }),
  /** Make an asset library's entry usable: its file downloaded into `public/` on first use. `key` is what a document holds. */
  ensureAsset: (kind: string, id: string) => call<{ key: string; entry: unknown; created: boolean }>('POST', `/api/assets/${encodeURIComponent(kind)}/ensure`, { id }),
  /** Search an asset library that searches on the server. */
  searchAssets: (kind: string, q: string, limit = 60, offset = 0) =>
    call<{ items: AssetItem[]; total?: number }>('GET', `/api/assets/${encodeURIComponent(kind)}/search?q=${encodeURIComponent(q)}&limit=${limit}&offset=${offset}`),
  /** One of a plugin's own routes (`ServerExtension.routes`), by the plugin's name and the route's key. */
  plugin: <T>(name: string, route: string, body?: unknown, query = '') =>
    call<T>(body === undefined ? 'GET' : 'POST', `/api/x/${encodeURIComponent(name)}/${route}${query ? `?${query}` : ''}`, body),
  /** What the project is: its name, its plugins, and what they offer the editor (importers, exporters). */
  project: () => call<ProjectInfo>('GET', '/api/project'),
  /** Run an importer on pasted text or a file's text: a new video's script is written, and its id comes back. */
  runImporter: (id: string, input: { text: string; fileName?: string; videoId?: string; title?: string }) => call<{ lesson: string; script: string }>('POST', `/api/import/${encodeURIComponent(id)}`, input),
  /** Run an exporter on a video: the files it wrote, as paths under the project. */
  runExporter: (id: string, lesson: string) => call<{ files: string[]; urls: (string | null)[] }>('POST', `/api/export/${encodeURIComponent(id)}/${encodeURIComponent(lesson)}`, {}),
  /** A picture saved in public/images/; `src` is its path there. `created`: false when the same picture was saved before. */
  importImage: (file: File) =>
    call<{ src: string; created: boolean }>('POST', `/api/images?name=${encodeURIComponent(file.name)}`, undefined, { data: file, type: file.type || 'application/octet-stream' }),
  /** Saves a new take; the one in use stays until another is put in use. `read`: what the scene's VO read (`readKey`). */
  uploadAudio: (lesson: string, scene: string, data: Blob, read?: string) =>
    call<TakeInfo>('POST', `/api/audio/${lesson}/${scene}${read ? `?read=${encodeURIComponent(read)}` : ''}`, undefined, { data, type: data.type || 'audio/webm' }),
  takes: (lesson: string, scene: string) => call<{ takes: TakeInfo[] }>('GET', `/api/takes/${lesson}/${scene}`),
  useTake: (lesson: string, scene: string, take: string) =>
    call<{ src: string; duration: number; take: string; words?: string; read?: string }>('POST', `/api/takes/${lesson}/${scene}/${take}/use`),
  deleteTake: (lesson: string, scene: string, take: string) => call<{ ok: true }>('DELETE', `/api/takes/${lesson}/${scene}/${take}`),
  /** The VO chain's settings and saved presets, and how many of the video's takes other settings made (`stale`). */
  sound: (lesson: string) => call<SoundInfo>('GET', `/api/sound/${lesson}`),
  saveSound: (lesson: string, chain: VoChain, presets: SoundPreset[]) => call<SoundInfo>('PUT', `/api/sound/${lesson}`, { chain, presets }),
  /** The take through `chain`, and only levelled to the same loudness, for listening side by side. */
  previewSound: (lesson: string, scene: string, take: string, chain: VoChain) => call<SoundPreview>('POST', '/api/sound/preview', { lesson, scene, take, chain }),
  /** Make the video's takes other settings made again, with the saved ones. */
  applySound: (lesson: string) => call<{ made: { scene: string; id: string; inUse: boolean }[]; failed: { scene: string; id: string; error: string }[] }>('POST', `/api/sound/${lesson}/apply`),
  info: () => call<{ locked: boolean; alignerReady: boolean }>('GET', '/api/info'),
  /** `keep`: unused downloaded assets the page still holds, which the commit keeps and so lists. */
  status: (lesson: string, keep: string[] = []) =>
    call<CommitStatus>('GET', `/api/status/${encodeURIComponent(lesson)}${keep.length ? `?keep=${keep.map(encodeURIComponent).join(',')}` : ''}`),
  /**
   * `drop`: unused downloaded assets to leave out and delete, and changed library docs (paths from the repository) to
   * leave out as they are.
   * `seen`: what the dialog showed, from `status`; the server commits nothing (409) if any of it isn't so any more.
   */
  commit: (lesson: string, message: string, drop: string[], seen: { files: CommitStatus['hashes']; lines: BecomesYours[] }) =>
    call<{ sha: string; branch: string | null; files: string[]; dropped: string[]; left: string[]; warning?: string }>('POST', `/api/commit/${encodeURIComponent(lesson)}`, {
      message,
      drop,
      seen,
    }),
  /** Aligns `take`, or the take in use. */
  align: (lesson: string, scene: string, text: string, take?: string) => call<Job>('POST', `/api/align/${lesson}/${scene}`, { text, take }),
  /**
   * Refused with 409 and `checks` for the master while something a published video shouldn't carry applies (a scene
   * left out, no take); `anyway` renders it regardless.
   */
  render: (comp: string, anyway?: boolean) => call<Job>('POST', '/api/render', { comp, ...(anyway ? { anyway } : {}) }),
  storyboard: (lesson: string) => call<Job>('POST', '/api/storyboard', { lesson }),
  jobs: () => call<{ jobs: Job[] }>('GET', '/api/jobs'),
  job: (id: string) => call<Job>('GET', `/api/jobs/${encodeURIComponent(id)}`),
  /** A render or storyboard: stopped, what it made deleted, nothing recorded. */
  cancelJob: (id: string) => call<Job>('POST', `/api/jobs/${encodeURIComponent(id)}/cancel`),
};

/**
 * Poll until a job finishes. Gives up when the server no longer has the job (it
 * restarted), or after it has failed to answer for about ten seconds.
 */
export const waitForJob = async (id: string, onTick?: (j: Job) => void): Promise<Job> => {
  let misses = 0;
  for (;;) {
    try {
      const j = await api.job(id);
      misses = 0;
      onTick?.(j);
      if (j.status !== 'running') return j;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) throw e;
      // A reload of the server is a blip; a server that stays away is gone.
      if (++misses >= 15) throw e;
    }
    await new Promise((r) => setTimeout(r, 700));
  }
};
