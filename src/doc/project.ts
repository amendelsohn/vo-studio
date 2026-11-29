import config from '@vo-studio-project/vo-studio.config';
import { installProject, manifestDefs } from '../plugin/registry';

/**
 * Installs the project's configuration in the Remotion bundle, as a side effect of being imported: its plugins'
 * elements, symbols, clips and theme are registered before any document is read or drawn. `@vo-studio-project` is the
 * project's folder, aliased by the bundler.
 */
installProject(config);

declare const require: { context(dir: string, recursive: boolean, re: RegExp): { keys(): string[]; (id: string): unknown } };

// The plugins' manifests (an asset library's index), bundled from the project's public folder.
const manifests = require.context('@vo-studio-project/public', true, /manifest\.json$/);
for (const m of manifestDefs()) {
  const key = `./${m.path}`;
  if (manifests.keys().includes(key)) m.load(manifests(key));
}

export { config };
