import { cpus } from 'node:os';

/**
 * Browser tabs drawing frames at once, for `remotion render` (remotion.config.ts) and the chunked render
 * (scripts/render-video.ts): half the cores, and never more than 6. More tabs than that has cost renders a tab to
 * "Chrome ran out of memory" on long videos. `VO_STUDIO_CONCURRENCY` sets it by hand.
 */
export const CONCURRENCY = Math.max(1, Number(process.env.VO_STUDIO_CONCURRENCY) || Math.min(6, Math.floor(cpus().length / 2)));

/**
 * Browsers drawing a video's chunks at once, each with CONCURRENCY tabs (scripts/render-video.ts). A browser hands back
 * only so many frames a second however many tabs it has (about 85 at 1080p on a 24-thread machine: two drew 126, three
 * 136), so a machine with the cores runs two. Each is about 1 GB. `VO_STUDIO_BROWSERS` sets it by hand.
 */
export const BROWSERS = Math.max(1, Number(process.env.VO_STUDIO_BROWSERS) || Math.min(2, Math.floor(cpus().length / 12)));

/**
 * The browser frames are drawn in. Unset, Remotion uses its own headless Chrome, downloading it the first time.
 * `VO_STUDIO_BROWSER` names one already on the machine (a `chrome-headless-shell` binary), for a machine that can't
 * download it.
 */
export const BROWSER: string | undefined = process.env.VO_STUDIO_BROWSER || undefined;
