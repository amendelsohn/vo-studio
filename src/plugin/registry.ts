import type { AssetKind, BackgroundDef, CheckDef, ClipDef, VoStudioPlugin, ElementDef, FontDef, ProjectConfig, SymbolDef, ThemeTokens } from './types';

/**
 * What the project's plugins registered, for the code that draws and edits.
 *
 * One registry per process, kept on `globalThis`: a plugin imports the core by
 * package name and the core imports itself by path, and under some loaders
 * those are two copies of this module. Both must see the same plugins.
 */

interface Registry {
  config: ProjectConfig;
  plugins: VoStudioPlugin[];
  elements: Map<string, ElementDef>;
  assets: Map<string, AssetKind>;
  symbols: Map<string, SymbolDef>;
  tones: Map<string, string>;
  backgrounds: Map<string, BackgroundDef>;
  clips: Map<string, ClipDef>;
  checks: CheckDef[];
  fonts: FontDef[];
  theme: Partial<ThemeTokens>;
  /** Bumped on every install, for caches keyed on what is registered. */
  version: number;
  /** Run after each install: the theme applies itself, the text markup rebuilds its patterns. */
  listeners: Set<() => void>;
}

const KEY = Symbol.for('vo-studio.registry');

const fresh = (): Registry => ({
  config: {},
  plugins: [],
  elements: new Map(),
  assets: new Map(),
  symbols: new Map(),
  tones: new Map(),
  backgrounds: new Map(),
  clips: new Map(),
  checks: [],
  fonts: [],
  theme: {},
  version: 0,
  listeners: new Set(),
});

const reg = (): Registry => ((globalThis as Record<symbol, unknown>)[KEY] ??= fresh()) as Registry;

/** A plugin's name: lower-case letters, digits and hyphens, starting with a letter. It prefixes what the plugin registers. */
const NAME = /^[a-z][a-z0-9-]*$/;
/** An element type a plugin registers: namespaced, so it can never be one of the core's. */
const TYPE = /^[a-z][a-z0-9-]*\.[A-Za-z0-9][A-Za-z0-9._-]*$/;

const claim = <T>(map: Map<string, T>, key: string, value: T, what: string, plugin: string) => {
  if (map.has(key)) throw new Error(`vo-studio: plugin "${plugin}" registers ${what} "${key}", which is already registered`);
  map.set(key, value);
};

/**
 * Install a project's configuration: its plugins, then its own theme and fonts over theirs. Replaces whatever was
 * installed before, so calling it again with the same config is harmless (the editor's hot reload does).
 */
export const installProject = (config: ProjectConfig): void => {
  const r = reg();
  const listeners = r.listeners;
  const next = fresh();
  next.listeners = listeners;
  next.version = r.version + 1;
  next.config = config;
  for (const p of config.plugins ?? []) {
    if (!NAME.test(p.name)) throw new Error(`vo-studio: plugin name "${p.name}" must be lower-case letters, digits and hyphens`);
    if (next.plugins.some((x) => x.name === p.name)) throw new Error(`vo-studio: plugin "${p.name}" is listed twice`);
    next.plugins.push(p);
    for (const e of p.elements ?? []) {
      // A type of its own, named apart from the core's: `chess.board`. A bare name could be, or become, a core type.
      if (!TYPE.test(e.type)) throw new Error(`vo-studio: plugin "${p.name}" registers the element type "${e.type}": a plugin's type is two names with a dot between ("${p.name}.${e.type.replace(/[^a-z0-9-]/gi, '') || 'thing'}")`);
      claim(next.elements, e.type, e as ElementDef, 'element type', p.name);
    }
    for (const a of p.assets ?? []) claim(next.assets, a.kind, a, 'asset kind', p.name);
    for (const [k, s] of Object.entries(p.symbols ?? {})) claim(next.symbols, k, s, 'symbol', p.name);
    for (const [k, c] of Object.entries(p.tones ?? {})) claim(next.tones, k, c, 'tone', p.name);
    for (const b of p.backgrounds ?? []) claim(next.backgrounds, b.kind, b, 'background', p.name);
    for (const c of p.clips ?? []) claim(next.clips, c.id, c, 'clip', p.name);
    next.checks.push(...(p.checks ?? []));
    next.fonts.push(...(p.fonts ?? []));
    Object.assign(next.theme, p.theme);
  }
  next.fonts.push(...(config.fonts ?? []));
  Object.assign(next.theme, config.theme);
  (globalThis as Record<symbol, unknown>)[KEY] = next;
  for (const fn of listeners) fn();
};

/** Run `fn` now and after every install. Returns a way to stop. */
export const onInstall = (fn: () => void): (() => void) => {
  reg().listeners.add(fn);
  fn();
  return () => void reg().listeners.delete(fn);
};

export const projectConfig = (): ProjectConfig => reg().config;
export const plugins = (): readonly VoStudioPlugin[] => reg().plugins;
export const registryVersion = (): number => reg().version;

/** A plugin's element definition, or undefined for a core type or one no plugin has. */
export const elementDef = (type: string): ElementDef | undefined => reg().elements.get(type);
export const elementDefs = (): ElementDef[] => [...reg().elements.values()];

export const assetKind = (kind: string): AssetKind | undefined => reg().assets.get(kind);
export const assetKinds = (): AssetKind[] => [...reg().assets.values()];

export const symbolDef = (name: string): SymbolDef | undefined => reg().symbols.get(name);
export const symbolNames = (): string[] => [...reg().symbols.keys()];

export const pluginTones = (): ReadonlyMap<string, string> => reg().tones;

export const backgroundDef = (kind: string): BackgroundDef | undefined => reg().backgrounds.get(kind);
export const backgroundDefs = (): BackgroundDef[] => [...reg().backgrounds.values()];

export const clipDef = (id: string): ClipDef | undefined => reg().clips.get(id);
export const clipDefs = (): ClipDef[] => [...reg().clips.values()];

export const checkDefs = (): readonly CheckDef[] => reg().checks;
export const registeredFonts = (): readonly FontDef[] => reg().fonts;
export const themeOverrides = (): Partial<ThemeTokens> => reg().theme;

/** What a plugin's migration gave back, refused unless it is an object: one that forgets to return would empty every doc. */
const migrated = (plugin: string, what: 'element' | 'param', out: unknown): Record<string, unknown> => {
  if (out && typeof out === 'object' && !Array.isArray(out)) return out as Record<string, unknown>;
  throw new Error(`plugin ${plugin}: migrate.${what} returned ${out === undefined ? 'nothing' : JSON.stringify(out)}, not the ${what === 'element' ? 'element' : 'parameter'} (a migration returns what it was given, changed or not)`);
};

/** A saved element as the plugins' migrations leave it (a renamed type, say). Runs each plugin's in the order listed. */
export const migrateElementRaw = (raw: Record<string, unknown>): Record<string, unknown> => {
  let out = raw;
  for (const p of reg().plugins) if (p.migrate?.element) out = migrated(p.name, 'element', p.migrate.element(out));
  return out;
};

/** A library doc's saved parameter as the plugins' migrations leave it. */
export const migrateParamRaw = (raw: Record<string, unknown>): Record<string, unknown> => {
  let out = raw;
  for (const p of reg().plugins) if (p.migrate?.param) out = migrated(p.name, 'param', p.migrate.param(out));
  return out;
};

/** Every manifest the plugins read, with the plugin's loader. */
export const manifestDefs = (): { path: string; load(json: unknown): void; reset?(): void }[] => reg().plugins.flatMap((p) => [...(p.manifests ?? [])]);
