import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { installProject, manifestDefs, plugins, projectConfig } from '../../src/plugin/registry';
import type { ProjectPaths, ServerExtension } from '../../src/plugin/server';
import type { ProjectConfig, ThemeTokens } from '../../src/plugin/types';
import { CORE_EXPORTERS } from './exporters';
import { CONFIG_FILE, CONTENT, OUT, PROJECT, PUBLIC, SCRIPTS_DIR, configurePaths } from './paths';

/**
 * The project under Node: its config read and installed, its plugins' server
 * halves loaded. The editor's server and every command go through
 * `loadProject()` before they touch a document, since reading one runs the
 * plugins' migrations and checking one asks their element definitions.
 */

export interface LoadedProject {
  config: ProjectConfig;
  /** Each plugin's server extension, by the plugin's name. */
  server: Map<string, ServerExtension>;
}

type Importer = (file: string) => Promise<Record<string, unknown>>;

/** How a module is imported. Under tsx a plain `import()` reads TypeScript; the editor's dev server hands in Vite's loader. */
let importer: Importer = (file) => import(/* @vite-ignore */ pathToFileURL(file).href);

/** Use `fn` to import the project's modules (the editor's server passes Vite's SSR loader, so edits reload). */
export const setImporter = (fn: Importer) => {
  importer = fn;
};

/** A module specifier a plugin gave (`my-plugin/server`, `./plugins/x/server.ts`), as a file: resolved from the project. */
export const resolveFromProject = (spec: string): string => {
  if (spec.startsWith('.') || spec.startsWith('/')) return resolve(PROJECT, spec);
  const req = createRequire(join(PROJECT, 'package.json'));
  try {
    return req.resolve(spec);
  } catch {
    // An ESM-only package: its `exports` have no `require` condition. import.meta.resolve knows them.
    return new URL(import.meta.resolve(spec, pathToFileURL(join(PROJECT, 'package.json')).href)).pathname;
  }
};

export const projectPaths = (plugin: string): ProjectPaths => ({
  root: PROJECT,
  public: PUBLIC,
  content: CONTENT,
  scripts: SCRIPTS_DIR,
  out: OUT,
  cache: join(PROJECT, '.cache', plugin),
  cwd: process.env.VO_STUDIO_CWD || PROJECT,
});

/**
 * Read the manifests the plugins keep (an asset library's index) from disk. Run on load, and again whenever one may
 * have changed: after a download, and after a commit that dropped entries.
 */
export const readManifests = () => {
  for (const m of manifestDefs()) {
    const file = join(PUBLIC, m.path);
    try {
      m.reset?.();
      if (existsSync(file)) m.load(JSON.parse(readFileSync(file, 'utf8')));
    } catch (e) {
      console.error(`vo-studio: public/${m.path} could not be read (${(e as Error).message}); its assets are unknown until it can`);
    }
  }
};

let loaded: Promise<LoadedProject> | null = null;
let now: LoadedProject | null = null;

/** The project if it has finished loading, for code that can't wait (it runs inside a request, after `loadProject`). */
export const loadedProject = (): LoadedProject | null => now;

/**
 * A project file that failed to load (the config, a plugin's server half), worded for the person who wrote it: the
 * file, and the first line of what went wrong, where esbuild's error has the line and column. `vo` marks it for
 * bin/hooks.mjs, which prints such an error without its stack (DEBUG=1 prints it).
 */
export const loadFailure = (what: string, e: unknown): Error & { vo: true } => {
  const err = e as Error & { errors?: { text: string; location?: { file: string; line: number; column: number } | null }[] };
  const first = err?.errors?.[0];
  const at = first?.location ? `${relative(PROJECT, resolve(PROJECT, first.location.file))}:${first.location.line}:${first.location.column}: ` : '';
  // Under tsx, esbuild's error is its message alone: "Transform failed with 1 error:" and then the line that says where.
  const lines = String(err?.message ?? e).split('\n').filter((l) => l.trim() && !/^Transform failed with \d+ errors?:$/.test(l));
  const why = (first ? `${at}${first.text}` : (lines[0] ?? String(e))).split(`${PROJECT}/`).join('./');
  return Object.assign(new Error(`${what} could not be loaded: ${why}`, { cause: e }), { vo: true as const });
};

/** The settings a config can hold, and those under `review` and `theme`: the types keep these lists whole. */
const SETTINGS: Record<keyof ProjectConfig, true> = { name: true, plugins: true, scripts: true, scriptPattern: true, theme: true, fonts: true, frame: true, wpm: true, scriptSuffix: true, background: true, outro: true, review: true, language: true, obsidianVault: true };
const REVIEW: Record<keyof NonNullable<ProjectConfig['review']>, true> = { approvals: true, approvedLines: true, tag: true };
const THEME: Record<keyof ThemeTokens, true> = { bgTop: true, bgBottom: true, text: true, textDim: true, ink: true, accent: true, good: true, warn: true, bad: true, plateRgb: true, font: true, fontHand: true };

/** Edits from `a` to `b`, up to 3: a misspelling is one or two (one in a short name, or `fps` would be `wpm`). */
const edits = (a: string, b: string) => {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) row = row.reduce<number[]>((next, _, j) => [...next, j ? Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) : i], []);
  return row[b.length];
};

/**
 * What the config has that no setting is, one line each: nothing reads a misspelt setting, and nothing else would say
 * so. With them, review settings whose values do nothing.
 */
export const unknownSettings = (config: ProjectConfig): string[] => {
  const out: string[] = [];
  const look = (o: unknown, known: object, at: string) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return;
    for (const k of Object.keys(o)) {
      if (Object.hasOwn(known, k)) continue;
      const like = Object.keys(known).find((x) => x.toLowerCase() === k.toLowerCase()) ?? Object.keys(known).find((x) => edits(x.toLowerCase(), k.toLowerCase()) <= (k.length > 4 ? 2 : 1));
      out.push(`${at}${k} is not a setting, so nothing reads it${like ? `: did you mean ${at}${like}?` : ' (docs/configuration.md lists them)'}`);
    }
  };
  look(config, SETTINGS, '');
  look(config.review, REVIEW, 'review.');
  look(config.theme, THEME, 'theme.');
  const { tag, approvedLines } = config.review ?? {};
  if (typeof tag === 'string' && !/^\[NEW VO[^\]\n]*\]$/.test(tag)) out.push(`review.tag ${JSON.stringify(tag)} does not open with [NEW VO and close with ], so the lines it tags are not read as drafts, and the tag is spoken`);
  if (typeof approvedLines === 'string') {
    const file = join(PROJECT, approvedLines);
    if (!existsSync(file)) out.push(`review.approvedLines: ${approvedLines} is missing, so it approves no lines`);
    else if (!statSync(file).isFile()) out.push(`review.approvedLines: ${approvedLines} is not a file, so it approves no lines`);
    else if (!readFileSync(file, 'utf8').split(/\r?\n/).some((l) => /^-{3,}\s*$/.test(l))) out.push(`review.approvedLines: ${approvedLines} has no --- rule, and only the lines after the first one are read`);
  }
  return out;
};

const load = async (): Promise<LoadedProject> => {
  const configName = CONFIG_FILE ? relative(PROJECT, CONFIG_FILE) : '';
  let config: ProjectConfig;
  try {
    const mod = CONFIG_FILE ? await importer(CONFIG_FILE) : { default: {} };
    config = ((mod.default ?? mod) as ProjectConfig) ?? {};
    installProject(config);
  } catch (e) {
    throw loadFailure(configName || 'The project config', e);
  }
  for (const w of unknownSettings(config)) console.warn(`vo-studio: ${configName}: ${w}`);
  configurePaths(config as { scripts?: string; scriptPattern?: string });
  readManifests();
  const server = new Map<string, ServerExtension>();
  const offered = new Map<string, string>(CORE_EXPORTERS.map((x) => [`exporter ${x.id}`, 'core']));
  for (const p of plugins()) {
    if (!p.server) continue;
    let m: Record<string, unknown>;
    try {
      m = await importer(resolveFromProject(p.server));
    } catch (e) {
      throw loadFailure(`The server half of plugin ${p.name} (${p.server})`, e);
    }
    const ext = (m.default ?? m) as ServerExtension;
    // An importer or exporter is run by its id, so a second with one would never run: its button would run the first.
    for (const [kind, list] of [['importer', ext.importers], ['exporter', ext.exporters]] as const)
      for (const x of list ?? []) {
        const by = offered.get(`${kind} ${x.id}`);
        if (by) throw loadFailure(`The server half of plugin ${p.name}`, new Error(`its ${kind} id ${x.id} is ${by === 'core' ? 'a core exporter’s' : `plugin ${by}’s too`}: give it another`));
        offered.set(`${kind} ${x.id}`, p.name);
      }
    server.set(p.name, ext);
    try {
      await ext.init?.(projectPaths(p.name));
    } catch (e) {
      throw loadFailure(`The server half of plugin ${p.name} (its init)`, e);
    }
  }
  return (now = { config, server });
};

/** The project, loaded once. A second call waits for the first. */
export const loadProject = (): Promise<LoadedProject> => (loaded ??= load());

/** Load it again: the config file changed while the editor was open. */
export const reloadProject = (): Promise<LoadedProject> => (loaded = load());

/** The folders a project keeps its documents in, made if missing: a bundle fails on a folder that isn't there. */
export const ensureProjectDirs = () => {
  for (const d of [join(CONTENT, 'videos'), join(CONTENT, 'library', 'components'), join(CONTENT, 'library', 'layouts'), join(CONTENT, 'library', 'templates'), PUBLIC, SCRIPTS_DIR]) mkdirSync(d, { recursive: true });
};

/** The asset library of a kind, from whichever plugin's server half has it. */
export const assetLibrary = async (kind: string) => {
  const { server } = await loadProject();
  for (const [name, ext] of server) if (ext.assets?.[kind]) return { name, lib: ext.assets[kind] };
  return undefined;
};

/** Every importer and exporter the plugins offer, with the plugin that has it. */
export const importers = async () => [...(await loadProject()).server].flatMap(([name, ext]) => (ext.importers ?? []).map((imp) => ({ plugin: name, imp })));
/** What an exporter returned, refused unless it is the list of files it wrote: a page or a command would fail on anything else. */
export const exported = (plugin: string, id: string, files: unknown): string[] => {
  if (Array.isArray(files) && files.every((f) => typeof f === 'string')) return files;
  let shown;
  try {
    shown = files === undefined ? 'nothing' : JSON.stringify(files)?.slice(0, 80);
  } catch {
    shown = `a ${typeof files}`;
  }
  throw Object.assign(new Error(`plugin ${plugin}: exporter ${id} returned ${shown}, not the list of files it wrote`), { vo: true });
};

export const pluginExporters = async () => [...(await loadProject()).server].flatMap(([name, ext]) => (ext.exporters ?? []).map((exp) => ({ plugin: name, exp })));

export { projectConfig };
