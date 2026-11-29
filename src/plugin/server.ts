import type { AssetItem } from './types';

/**
 * The Node side of a plugin: what needs the file system, the network or a
 * child process. The plugin names this module in `VoStudioPlugin.server`; its
 * default export is a `ServerExtension`. Loaded by the editor's server and by
 * the command line, never by a render or the browser.
 */

/** Where the project is, for a server extension that reads or writes its files. */
export interface ProjectPaths {
  /** The project folder (where `vo-studio.config.ts` is). */
  root: string;
  /** `public/`: what videos draw from. An asset library downloads into a folder of its own here. */
  public: string;
  /** `content/`: staging and the library. */
  content: string;
  /** The scripts folder. */
  scripts: string;
  /** `out/`: renders and exports. */
  out: string;
  /** A cache folder for the plugin's own downloads and indexes (`.cache/<plugin>` in the project, git-ignored). */
  cache: string;
  /** The folder the command was run from (the project folder, for the editor), for paths in messages and arguments. */
  cwd: string;
}

export interface AssetLibrary {
  /**
   * Find entries. `query` is whatever the library's panel sent. Optional: a library whose editor panel searches an
   * index of its own (fetched through a route) needs none.
   */
  search?(query: string, opts: { limit: number; offset: number }, paths: ProjectPaths): Promise<{ items: AssetItem[]; total?: number }>;
  /**
   * Make an entry usable in a document: download its file into `public/` if it isn't there, record it in the
   * library's manifest, and return the key documents hold. `entry` is the manifest entry, handed to the plugin's
   * manifest loader in the editor so the stage can draw it at once.
   */
  ensure(id: string, paths: ProjectPaths): Promise<{ key: string; entry: unknown; created: boolean }>;
  /**
   * Its downloads follow the simple layout: `public/<dir>/manifest.json` is an array of `{ file, ext?, name }` and each
   * entry's file is `public/<dir>/<file>.<ext or png>`. Declared, a commit from the editor leaves out (and deletes) the
   * entries downloaded since the last commit that no document uses: placing one again downloads it again. One library
   * per project is pruned this way.
   */
  manifest?: { dir: string };
}

/** A request to one of a plugin's own routes, already parsed. */
export interface RouteRequest {
  method: string;
  /** The path after the route's own. */
  rest: string;
  query: URLSearchParams;
  /** The JSON body, if there was one. */
  body: unknown;
}

/** Something in, a script out: a pasted game record, a decklist, a document from another tool. */
export interface ImporterDef {
  /** `chess.pgn`. */
  id: string;
  label: string;
  /** What to paste or pick, said to the person: "A PGN, one game". */
  hint?: string;
  /** File extensions it reads, for a file picker (`.pgn`). Without any, it takes pasted text only. */
  accept?: readonly string[];
  /**
   * Make a script. Returns the Markdown of a new video's script (scenes as `##` headings, visual notes as
   * blockquotes, VO paragraphs with `%%cue:id%%` markers where something should happen), and optionally staging to
   * start each scene from, by scene id.
   */
  run(input: { text: string; fileName?: string }, paths: ProjectPaths): Promise<{ title: string; markdown: string; scenes?: Record<string, { elements: unknown[] }> }>;
}

/** What an exporter is given: one video as the editor has it, with its timings. */
export interface ExportInput {
  id: string;
  title: string;
  fps: number;
  /** The scenes the video plays, in order, each with where it starts in the stitched video. */
  scenes: {
    id: string;
    title: string;
    /** Frame the scene starts on in the video, and its length. */
    start: number;
    frames: number;
    /** The VO as spoken, cues and tags out. */
    text: string;
    /** Each spoken word with the frame (in the scene) it starts and ends on: aligned to the take, else the word clock. */
    words: { text: string; from: number; to: number }[];
    /** Cue id to frame in the scene. */
    cues: Record<string, number>;
    /** The scene's staging, as saved. */
    elements: unknown[];
    /** Path under `public/` of the take in use, if any. */
    audio?: string;
  }[];
}

/** The finished video's data out: subtitles, flashcards, a source list. */
export interface ExporterDef {
  /** `subtitles.srt`. */
  id: string;
  label: string;
  /** Write files under `outDir` and return their paths, for the editor to list. */
  run(input: ExportInput, outDir: string, paths: ProjectPaths): Promise<string[]>;
}

export interface ServerExtension {
  /** Called once when the project is loaded, before anything else of the extension. */
  init?(paths: ProjectPaths): void | Promise<void>;
  /** Asset libraries, by kind (`AssetKind.kind`). */
  assets?: Record<string, AssetLibrary>;
  /** HTTP routes of the plugin's own, served under `/api/x/<plugin name>/<key>`. The return value is sent as JSON. */
  routes?: Record<string, (req: RouteRequest, paths: ProjectPaths) => Promise<unknown>>;
  importers?: readonly ImporterDef[];
  exporters?: readonly ExporterDef[];
  /**
   * A pack of layouts, components and scene templates the plugin ships: the absolute path of a folder holding
   * `components/`, `layouts/` and `templates/` of library JSON. `vo-studio library add <plugin>` copies them into the
   * project's own library, where they are the project's to edit.
   */
  library?: string;
  /** Commands under `vo-studio <plugin name> <command>`. Return the exit code. */
  commands?: Record<string, { summary: string; run(args: string[], paths: ProjectPaths): Promise<number | void> }>;
}

export const defineServer = (ext: ServerExtension): ServerExtension => ext;
