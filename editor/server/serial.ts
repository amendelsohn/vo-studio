/**
 * One queue for everything that writes an asset library's manifest: a plugin's downloads (`serial` from
 * `vo-studio/server`) and the editor's commit, which takes unused entries out. Each runs after the one before has
 * finished, so none reads the manifest while another is between its read and its write.
 */
const KEY = Symbol.for('vo-studio.serial');
const g = globalThis as Record<symbol, Promise<unknown> | undefined>;

export const serial = <T>(fn: () => Promise<T> | T): Promise<T> => {
  const run = (g[KEY] ?? Promise.resolve()).then(fn, fn);
  g[KEY] = run.catch(() => undefined);
  return run;
};
