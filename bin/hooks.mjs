/**
 * How this package's scripts resolve imports made from a project's own files (its config, a plugin in its folder).
 *
 * `vo-studio` always means the package that is running, whatever the project has installed, so there is one copy of
 * the plugin registry. And a package the project's file imports that the project doesn't have (react, remotion: this
 * package's own dependencies) is found here instead, so a plugin file needs no install of its own.
 */
import { registerHooks } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const here = pathToFileURL(join(PKG, 'package.json')).href;
const bare = (s) => !s.startsWith('.') && !s.startsWith('/') && !/^[a-z][a-z0-9+.-]*:/i.test(s);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'vo-studio' || specifier.startsWith('vo-studio/')) return nextResolve(specifier, { ...context, parentURL: here });
    try {
      return nextResolve(specifier, context);
    } catch (e) {
      if (!bare(specifier) || context.parentURL?.startsWith(pathToFileURL(PKG).href)) throw e;
      return nextResolve(specifier, { ...context, parentURL: here });
    }
  },
});
