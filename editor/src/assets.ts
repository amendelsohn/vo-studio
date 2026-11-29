import { api } from './api';
import { assetClient } from './extensions';

/**
 * Asset libraries, from the browser: an entry of a library (by the library's own id) becomes a key a document can
 * hold once its file is in the project. The plugin's server half does the download; its editor half is told of the
 * new entry so the stage can draw it at once.
 */

const pending = new Map<string, Promise<string>>();
/** The key each library id resolved to, by `kind id`. */
const keyOf = new Map<string, string>();

/** The document key for entry `id` of asset kind `asset`, downloading its file first if this is the first time it is used. */
export const ensureAssetKey = (asset: string, id: string): Promise<string> => {
  const at = `${asset} ${id}`;
  let p = pending.get(at);
  if (!p) {
    p = api.ensureAsset(asset, id).then(({ key, entry }) => {
      assetClient(asset)?.added?.(entry);
      keyOf.set(at, key);
      return key;
    });
    pending.set(at, p);
    p.catch(() => pending.delete(at));
  }
  return p;
};

/** Assets a commit dropped as unused (their files deleted): placing one again downloads it again. */
export const forgetAssets = (asset: string, keys: string[]) => {
  assetClient(asset)?.forget?.(keys);
  for (const [at, key] of keyOf)
    if (at.startsWith(`${asset} `) && keys.includes(key)) {
      pending.delete(at);
      keyOf.delete(at);
    }
};
