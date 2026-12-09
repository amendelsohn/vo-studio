import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { CONFIG_FILE, PKG, PROJECT, PUBLIC } from '../../editor/server/paths';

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

type WebpackConfig = { resolve?: { alias?: Record<string, string>; extensions?: string[]; symlinks?: boolean; modules?: string[] } } & Record<string, unknown>;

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

/**
 * What shapes a render's bundle without being in it, for its code's hash (scripts/lib/chunks.ts `bundleCodeHash`): this
 * file, which sets webpack up, and the renderer's version.
 */
export const bundleShapers = (): string[] => [join(PKG, 'scripts/lib/bundler.ts'), createRequire(join(PKG, 'package.json')).resolve('@remotion/renderer/package.json')];
