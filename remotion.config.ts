// Read by `remotion render` and `remotion studio` when run from this package. A video's own render goes through
// scripts/render-video.ts instead, with the same settings.
import { Config } from '@remotion/cli/config';
import { BROWSER, CONCURRENCY } from './render-settings';
import { webpackOverride } from './scripts/lib/bundler';
import { PUBLIC } from './editor/server/paths';

Config.setConcurrency(CONCURRENCY);
Config.setPublicDir(PUBLIC);
// Remotion's own type for the override names webpack's whole configuration; ours touches `resolve` alone.
Config.overrideWebpackConfig(webpackOverride as unknown as Parameters<typeof Config.overrideWebpackConfig>[0]);
if (BROWSER) Config.setBrowserExecutable(BROWSER);
