import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { aliases, configFile, singlePackages } from '../scripts/lib/bundler';
import type { ProjectConfig } from '../src/plugin/types';
import { PKG, PROJECT, PUBLIC } from './server/paths';
import { resolveFromProject } from './server/project';

/**
 * The editor: this package's page and local API, pointed at a project (the
 * folder `vo-studio editor` was run in, or `VO_STUDIO_PROJECT`).
 */

/**
 * The editor's local API and file server. `server/api.ts` is loaded through
 * Vite's SSR loader on each request, so it picks up edits without a restart,
 * and the project's config and its plugins' server halves load the same way.
 * The project's `public/` is served by the API (Range requests for audio), not
 * by Vite: Vite would reload the page every time a download or a recording
 * landed there.
 */
const api = (): Plugin => ({
  name: 'vo-studio-editor-api',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      try {
        const project = await server.ssrLoadModule(resolve(__dirname, 'server/project.ts'));
        project.setImporter((file: string) => server.ssrLoadModule(file));
        const mod = await server.ssrLoadModule(resolve(__dirname, 'server/api.ts'));
        if (await mod.handle(req, res)) return;
      } catch (e) {
        server.config.logger.error(String((e as Error).stack ?? e));
        if (req.url?.startsWith('/api/')) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: (e as Error).message }));
          return;
        }
      }
      next();
    });
    // The config file changed: the page reloads with it, and the server reads it again on the next request.
    server.watcher.add(configFile());
    server.watcher.on('change', async (file) => {
      if (file !== configFile()) return;
      // Vite drops its own copy of the file in a listener of its own, which may run after this one: drop it here too,
      // or the first read after a change is the old config.
      for (const m of server.moduleGraph.getModulesByFile(file) ?? []) server.moduleGraph.invalidateModule(m);
      const project = await server.ssrLoadModule(resolve(__dirname, 'server/project.ts'));
      await project.reloadProject().catch((e: Error) => server.config.logger.error(`vo-studio.config: ${e.message}`));
      server.ws.send({ type: 'full-reload' });
    });
  },
});

/**
 * The project's config, read here to learn where each plugin's editor half is. This file runs under tsx (`vo-studio
 * editor` starts it so), which is what lets it import a TypeScript config and the plugins it names.
 */
const projectConfig = (await import(pathToFileURL(configFile()).href)).default as ProjectConfig;
const specs = (projectConfig.plugins ?? []).flatMap((p) => (p.editor ? [p.editor] : []));

/** A bare specifier's package: `my-plugin/editor` is `my-plugin`, `@me/plugin/editor` is `@me/plugin`. */
const packageOf = (spec: string): string | null => (spec.startsWith('.') || spec.startsWith('/') ? null : spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/'));

/** Packages the project's plugins come from: source, not to be pre-bundled or loaded outside Vite. */
const pluginPackages = (): string[] => [...new Set([...specs, ...(projectConfig.plugins ?? []).flatMap((p) => (p.server ? [p.server] : []))].flatMap((s) => packageOf(s) ?? []))];

/**
 * `virtual:vo-studio-project`: the project's config and its plugins' editor halves, for the page. Each plugin names its
 * editor half by a module specifier (`VoStudioPlugin.editor`), resolved here from the project's folder.
 */
const projectModule = (): Plugin => {
  const ID = 'virtual:vo-studio-project';
  return {
    name: 'vo-studio-project',
    resolveId: (id) => (id === ID ? `\0${ID}` : null),
    load(id) {
      if (id !== `\0${ID}`) return null;
      return [
        `import config from ${JSON.stringify(configFile())};`,
        ...specs.map((s, i) => `import e${i} from ${JSON.stringify(resolveFromProject(s))};`),
        `export default config;`,
        `export const editorExtensions = [${specs.map((_, i) => `e${i}`).join(', ')}];`,
      ].join('\n');
    },
  };
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const toAlias = (a: { find: string; exact: boolean; to: string }) => ({ find: a.exact ? new RegExp(`^${esc(a.find)}$`) : new RegExp(`^${esc(a.find)}(?=/)`), replacement: a.to });

/**
 * In the page, React, Remotion and the store are this package's copies whoever imports them (a plugin installed in the
 * project would otherwise bring its own, and a hook called on a second React breaks).
 */
const sharedPackages = (): Plugin => {
  const own = singlePackages().map((find) => ({ find }));
  return {
    name: 'vo-studio-shared-packages',
    enforce: 'pre',
    async resolveId(id, importer, opts) {
      if (opts?.ssr || !importer || importer.startsWith(PKG + '/') ) return null;
      const hit = own.find((a) => id === a.find || id.startsWith(`${a.find}/`));
      // Resolved as if this package's own code had imported it.
      return hit ? this.resolve(id, join(PKG, 'editor/src/main.tsx'), { ...opts, skipSelf: true }) : null;
    },
  };
};

const LOCKED = process.env.VO_STUDIO_LOCKED === '1';

export default defineConfig({
  root: __dirname,
  publicDir: false,
  // The project's own cache, so two projects never share pre-bundled dependencies.
  cacheDir: join(PROJECT, 'node_modules', '.vo-studio-vite'),
  plugins: [react(), projectModule(), sharedPackages(), api()],
  resolve: {
    alias: aliases().map(toAlias),
    dedupe: ['react', 'react-dom', 'remotion', 'zustand', 'immer'],
  },
  server: {
    // The editor is 5180; the locked one agents run (VO_STUDIO_LOCKED=1) is 5181, so the two never meet.
    port: Number(process.env.VO_STUDIO_PORT) || (LOCKED ? 5181 : 5180),
    strictPort: true,
    // No cross-origin access at all: the API is for this page only (server/api.ts `trusted`).
    cors: false,
    fs: { allow: [PKG, PROJECT] },
    watch: {
      ignored: ['**/content/**', `${PUBLIC}/**`, '**/out/**', '**/.cache/**', '**/node_modules/**'],
    },
  },
  // On the server side the shared packages stay ordinary imports (Node finds them, bin/hooks.mjs helping a project's
  // own files), and the plugins' packages go through Vite, since they are TypeScript.
  ssr: { noExternal: ['vo-studio', ...pluginPackages()], external: singlePackages() },
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-dom/client', 'remotion', '@remotion/player', '@remotion/transitions', 'zustand', 'immer'],
    exclude: ['vo-studio', ...pluginPackages()],
  },
});
