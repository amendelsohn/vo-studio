/**
 * How this package's scripts resolve imports made from a project's own files (its config, a plugin in its folder).
 *
 * `vo-studio` always means the package that is running, whatever the project has installed, so there is one copy of
 * the plugin registry. And a package the project's file imports that the project doesn't have (react, remotion: this
 * package's own dependencies) is found here instead, so a plugin file needs no install of its own.
 */
import { createRequire, registerHooks } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const here = pathToFileURL(join(PKG, 'package.json')).href;
const bare = (s) => !s.startsWith('.') && !s.startsWith('/') && !/^[a-z][a-z0-9+.-]*:/i.test(s);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'vo-studio' || specifier.startsWith('vo-studio/')) {
      const r = nextResolve(specifier, { ...context, parentURL: here });
      // A require() (a project whose files are CommonJS) resolves from the file that made it, whatever parentURL says,
      // so it finds the project's own install: resolved from here instead (that comes back through this hook, from here).
      if (r.url.startsWith(pathToFileURL(PKG + '/').href)) return r;
      return { url: pathToFileURL(createRequire(here).resolve(specifier)).href, shortCircuit: true };
    }
    try {
      return nextResolve(specifier, context);
    } catch (e) {
      if (!bare(specifier) || context.parentURL?.startsWith(pathToFileURL(PKG + '/').href)) throw e;
      return nextResolve(specifier, { ...context, parentURL: here });
    }
  },
});

/**
 * An error the package words for the person running it (a project file that failed to load: editor/server/project.ts
 * `loadFailure`) prints as its message, not a stack, which would bury the one useful line. DEBUG=1 prints the stack.
 * Any other uncaught error prints as Node would, and exits 1 as Node would.
 */
process.on('uncaughtException', (e) => {
  if (e && e.vo && !process.env.DEBUG) console.error(`vo-studio: ${e.message}`);
  else console.error(e);
  process.exit(1);
});
