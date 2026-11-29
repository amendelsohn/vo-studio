import { cpus } from 'node:os';

/**
 * Browser tabs drawing frames at once, for `remotion render` (remotion.config.ts) and the chunked render
 * (scripts/render-video.ts): half the cores, and never more than 6. More tabs than that has cost renders a tab to
 * "Chrome ran out of memory" on long videos. `VO_STUDIO_CONCURRENCY` sets it by hand.
 */
export const CONCURRENCY = Math.max(1, Number(process.env.VO_STUDIO_CONCURRENCY) || Math.min(6, Math.floor(cpus().length / 2)));

/**
 * The browser frames are drawn in. Unset, Remotion uses its own headless Chrome, downloading it the first time.
 * `VO_STUDIO_BROWSER` names one already on the machine (a `chrome-headless-shell` binary), for a machine that can't
 * download it.
 */
export const BROWSER: string | undefined = process.env.VO_STUDIO_BROWSER || undefined;
