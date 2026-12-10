import { ensureBrowser, openBrowser, type ChromiumOptions, type OnBrowserDownload } from '@remotion/renderer';
import { existsSync } from 'node:fs';
import { cpus } from 'node:os';
import { resolve } from 'node:path';

/**
 * Browser tabs drawing frames at once, for every render, storyboard and specimen sheet: half the cores, and never more
 * than 6. More tabs than that has cost renders a tab to "Chrome ran out of memory" on long videos.
 * `VO_STUDIO_CONCURRENCY` sets it by hand.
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
const BROWSER: string | undefined = process.env.VO_STUDIO_BROWSER ? resolve(process.env.VO_STUDIO_CWD ?? process.cwd(), process.env.VO_STUDIO_BROWSER) : undefined;

/**
 * How the browser draws (Chrome's --use-gl). Unset, Chrome's default, which draws the same pixels on every machine.
 * `VO_STUDIO_GL=angle` draws on the GPU: on a 24-thread machine, a 20,000-frame video rendered in 133 s instead of 182 s.
 * Its pixels differ a little from the default's (58.6 dB PSNR on average), so chunks and stills drawn with it are kept
 * apart from the default's. Whether it works, and how much faster, depends on the machine's GPU and its driver.
 */
export const GL: string | undefined = process.env.VO_STUDIO_GL || undefined;
const GLS = ['swangle', 'angle', 'egl', 'swiftshader', 'vulkan', 'angle-egl'];
if (GL && !GLS.includes(GL)) throw Object.assign(new Error(`VO_STUDIO_GL=${GL} is not one of ${GLS.join(', ')}`), { vo: true });
if (BROWSER && !existsSync(BROWSER)) throw Object.assign(new Error(`VO_STUDIO_BROWSER=${process.env.VO_STUDIO_BROWSER}: no such file (it names a chrome-headless-shell binary; unset, the render downloads one)`), { vo: true });

/** The first render after installing downloads the browser: said plainly, where Remotion's own words point at its API. */
const onBrowserDownload: OnBrowserDownload = () => {
  console.log('Downloading the browser that renders draw in. This happens once.');
  let said = 0;
  return {
    version: null,
    onProgress: ({ downloadedBytes, totalSizeInBytes, percent }) => {
      if (downloadedBytes < said + 25e6 && percent !== 1) return;
      said = downloadedBytes;
      console.log(`  ${Math.round(downloadedBytes / 1e6)} of ${Math.round(totalSizeInBytes / 1e6)} MB`);
    },
  };
};

/**
 * How every render, storyboard and specimen sheet opens its browser. Passed to each render call too: Remotion opens
 * a browser of its own, with the call's options, to replace one that crashed.
 */
export const browserOptions = () => ({ browserExecutable: BROWSER ?? null, chromiumOptions: GL ? { gl: GL as ChromiumOptions['gl'] } : {}, onBrowserDownload });

let ensured: Promise<unknown> | null = null;
/** A browser to draw in, downloaded first if this machine has none yet (`openBrowser` alone says so in Remotion's words). */
export const openChrome = async () => {
  await (ensured ??= ensureBrowser({ browserExecutable: BROWSER ?? null, onBrowserDownload }));
  return openBrowser('chrome', browserOptions());
};
