import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { CONFIG_FILE, CONTENT, PKG, PROJECT, PUBLIC } from '../../editor/server/paths';

/**
 * How a bundler (webpack for renders, Vite for the editor) is pointed at a
 * project: `@vo-studio-project` is the project's folder, `vo-studio` is this
 * package however the project's plugins spell the import, and React and
 * Remotion are this package's copies, so a plugin installed in the project
 * never brings a second one.
 */


/** The project's config file, or the empty one a project with none gets. */
export const configFile = () => CONFIG_FILE ?? join(PKG, 'templates', 'empty.config.ts');

/** Packages there must be one copy of: a hook called on another React, or a frame read off another Remotion, breaks. */
const SINGLE = ['react', 'react-dom', 'remotion', '@remotion/player', '@remotion/transitions', 'zustand', 'immer'];

/**
 * The `node_modules` folder this package's copy of `name` is in: its own when it was installed on its own (a checkout,
 * pnpm), a folder further up when the installer hoisted its dependencies beside it (npm).
 */
const modulesDirOf = (name: string): string | null => {
  for (let dir = PKG; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'node_modules', name))) return join(dir, 'node_modules');
    if (dirname(dir) === dir) return null;
  }
};

/** The shared packages this package has, which every importer gets this package's copy of. */
export const singlePackages = (): string[] => SINGLE.filter((n) => modulesDirOf(n) !== null);

/** Every `node_modules` folder this package's dependencies are found in, nearest first. */
export const packageModules = (): string[] => [...new Set([join(PKG, 'node_modules'), ...SINGLE.flatMap((n) => modulesDirOf(n) ?? [])])].filter((d) => existsSync(d));

/** Exact-match aliases first (`find` ends in `$` for webpack), then prefixes. */
export const aliases = (): { find: string; exact: boolean; to: string }[] => [
  { find: '@vo-studio-project/vo-studio.config', exact: true, to: configFile() },
  { find: '@vo-studio-project', exact: false, to: PROJECT },
  { find: 'vo-studio', exact: true, to: join(PKG, 'src/plugin/index.ts') },
  { find: 'vo-studio/plugin', exact: true, to: join(PKG, 'src/plugin/index.ts') },
  { find: 'vo-studio/doc', exact: true, to: join(PKG, 'src/doc/types.ts') },
  { find: 'vo-studio/editor', exact: true, to: join(PKG, 'editor/src/sdk.ts') },
  { find: 'vo-studio/server', exact: true, to: join(PKG, 'editor/server/sdk.ts') },
  { find: 'vo-studio/testing', exact: true, to: join(PKG, 'editor/src/testing.ts') },
  { find: 'vo-studio', exact: false, to: PKG },
];

type WebpackConfig = { resolve?: { alias?: Record<string, string>; extensions?: string[]; symlinks?: boolean; modules?: string[] }; plugins?: unknown[] } & Record<string, unknown>;

/**
 * Every file a bundle was built from, as webpack read them, listed beside it (for its code's hash), with the package.json
 * files a module imports: webpack reads every other one only to resolve imports.
 */
const BUILT_FROM = 'vo-studio-files.json';

type Compilation = { outputOptions: { path?: string }; fileDependencies: Iterable<string>; modules?: Iterable<{ resource?: string }> };
const listBuiltFrom = {
  apply: (compiler: { hooks: { afterEmit: { tap: (name: string, fn: (c: Compilation) => void) => void } } }) =>
    compiler.hooks.afterEmit.tap('vo-studio', (c) => {
      if (!c.outputOptions.path) return;
      const imported = [...(c.modules ?? [])].map((m) => m.resource?.split('?')[0]).filter((f) => f && basename(f) === 'package.json');
      writeFileSync(join(c.outputOptions.path, BUILT_FROM), JSON.stringify({ files: [...c.fileDependencies], imported }));
    }),
};

/**
 * Webpack's stats of a bundle, of its errors alone: Remotion's bundle() asks for them only to throw the first error, and
 * the whole of them (every module and chunk, described) was a third of a warm bundle's time.
 */
type StatsHook = { tap: (o: { name: string; stage: number }, fn: (s: Record<string, unknown>) => void) => void };
const errorsOnly = {
  apply: (compiler: { hooks: { compilation: { tap: (name: string, fn: (c: { hooks: { statsNormalize: StatsHook } }) => void) => void } } }) =>
    compiler.hooks.compilation.tap('vo-studio', (c) =>
      c.hooks.statsNormalize.tap({ name: 'vo-studio', stage: -100 }, (s) => {
        s.all ??= false;
        s.errors ??= true;
        s.errorDetails ??= true;
      }),
    ),
};

/** What webpack takes from a package.json it reads to resolve an import: not its version, scripts or dependencies. */
const RESOLVES = ['name', 'type', 'main', 'module', 'browser', 'exports', 'imports', 'sideEffects'];

/** The override every Remotion bundle of a project takes. */
export const webpackOverride = <T extends WebpackConfig>(config: T): T => ({
  ...config,
  resolve: {
    ...config.resolve,
    alias: {
      ...(config.resolve?.alias ?? {}),
      ...Object.fromEntries(aliases().map((a) => [a.exact ? `${a.find}$` : a.find, a.to])),
    },
    // This package's dependencies first, whoever imports them: a file in the project (its config, a plugin) finds them
    // without installing anything, and a plugin that has its own React or Remotion gets this one, since two break.
    modules: [...packageModules(), ...(config.resolve?.modules ?? ['node_modules'])],
  },
  plugins: [...(config.plugins ?? []), listBuiltFrom, errorsOnly],
});

/**
 * The options every `bundle()` of a project takes: this package's entry, the project's public folder, linked into the
 * bundle rather than copied (the takes alone are hundreds of MB, in a tmp that may be RAM).
 */
export const bundleOptions = () => ({
  entryPoint: join(PKG, 'src', 'index.ts'),
  publicDir: PUBLIC,
  symlinkPublicDir: true,
  webpackOverride: webpackOverride as unknown as (c: object) => never,
});

/** A script esbuild reads, by its loader. */
const CODE = /\.(?:[mc]?[jt]s|[jt]sx)$/;

/**
 * A script without its comments and spacing, as esbuild (Remotion's bundler's, which tsx shares) prints it: what it
 * does, not how it is laid out. Its bytes when esbuild can't be had or can't read it.
 */
const asRuns = (f: string): string | Buffer => {
  const src = readFileSync(f);
  try {
    const esbuild = createRequire(createRequire(join(PKG, 'package.json')).resolve('@remotion/bundler'))('esbuild') as { transformSync(code: string, o: { loader: string; minifyWhitespace: boolean }): { code: string } };
    const ext = /\.([^.]+)$/.exec(f)![1];
    return esbuild.transformSync(src.toString('utf8'), { loader: ext === 'tsx' || ext === 'jsx' ? ext : /ts$/.test(ext) ? 'ts' : 'js', minifyWhitespace: true }).code;
  } catch {
    return src;
  }
};

/**
 * The code a render draws with, hashed: every file webpack read to build the bundle in `bundleDir` (the renderer, the
 * packages it takes in, the project's config and plugins and whatever they import: JSON, images, fonts, modules loaded
 * later, a manifest.json in public/ found by require.context), this file, which sets webpack up, the tsconfig.json its
 * loader reads, and the renderer's version. Not the project's content/ (a chunk's key has what it draws), nor the rest
 * of public/ (compared with the last run's). A file no render draws with (a script, a plugin's server
 * half, a test, the docs) changes nothing; nor does a new version of this package, or a script or dependency added to
 * the project, since a package.json read to resolve imports counts only by the fields that resolve them, nor a comment
 * or a blank line in the project's config or plugins, which count by what they do (`asRuns`). Each is named
 * from the package or the project, a package's own from its node_modules folder, never by where they are on the disk,
 * so the same code in another folder keeps the chunks.
 * Without the list, or with one that misses the entry point, the bundle itself: it holds the content too, so then
 * every save renders every chunk again, which is slow but never wrong.
 */
export const bundleCodeHash = (bundleDir: string): string => {
  const h = createHash('sha256');
  const whole = () => h.update(readFileSync(join(bundleDir, 'bundle.js'))).digest('hex');
  const list = join(bundleDir, BUILT_FROM);
  if (!existsSync(list)) return whole();
  const inside = (root: string, f: string) => {
    const rel = relative(root, f);
    return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : null;
  };
  // Webpack lists files where they really are, so a project named through a link is compared where it really is.
  const [content, project, pkg] = [CONTENT, PROJECT, PKG].map((d) => (existsSync(d) ? realpathSync(d) : d));
  // This file; the tsconfig.json Remotion's loader reads beside the entry point's package.json (jsx and the like), which
  // webpack doesn't list; and the renderer's version.
  const shapers = [join(pkg, 'scripts/lib/bundler.ts'), join(pkg, 'tsconfig.json'), createRequire(join(pkg, 'package.json')).resolve('@remotion/renderer/package.json')];
  const { files: listed = [], imported = [] } = JSON.parse(readFileSync(list, 'utf8')) as { files?: string[]; imported?: string[] };
  const read = listed.filter((f) => !inside(content, f));
  const files = [...new Set([...read, ...shapers])].filter((f) => existsSync(f) && statSync(f).isFile());
  if (!files.includes(join(pkg, 'src', 'index.ts'))) return whole();
  // A package.json read to resolve imports, by what resolves them: a new version, script or dependency draws nothing new.
  // The project's own code (its config, its plugins), as it runs: a comment or a blank line in it draws nothing new.
  const resolvesBy = (f: string) => {
    if (CODE.test(f) && inside(project, f) && !inside(pkg, f) && !f.includes(`${sep}node_modules${sep}`)) return asRuns(f);
    if (basename(f) !== 'package.json' || shapers.includes(f) || imported.includes(f)) return readFileSync(f);
    try {
      const pkg = JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>;
      return JSON.stringify(RESOLVES.map((k) => pkg[k] ?? null));
    } catch {
      return readFileSync(f);
    }
  };
  const name = (f: string) => {
    const nm = f.lastIndexOf(`${sep}node_modules${sep}`);
    if (nm >= 0) return f.slice(nm + 1);
    const own = inside(project, f);
    if (own) return `project/${own}`;
    const ours = inside(pkg, f);
    return ours ? `vo-studio/${ours}` : f;
  };
  // Two copies of a package share names: those go in the order of where they are, not the order webpack read them.
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const named = files.map((f) => [name(f), f] as const).sort(([a, f], [b, g]) => order(a, b) || order(f, g));
  for (const [n, f] of named) h.update(n).update('\0').update(resolvesBy(f)).update('\0');
  return h.digest('hex');
};
