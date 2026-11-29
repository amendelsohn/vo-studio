import { cancelRender, continueRender, delayRender, staticFile } from 'remotion';
import { onInstall, registeredFonts } from '../plugin/registry';

/**
 * The default face, pinned.
 *
 * A font stack that names faces the render machine doesn't have is a lottery:
 * the browser falls through to whatever is installed, and a render made on
 * another machine comes out in another typeface. So the default face ships with
 * the package and is registered as a real font face, and a render is held open
 * (`delayRender`) until it is in: a frame either has the face or the render
 * fails loudly.
 *
 * The file is Google's Inter 4.001 with the optical-size axis pinned at 14
 * (provenance and licence in `assets/fonts/README.md`). Pinned rather than
 * shipped with `opsz`, because Chrome's automatic optical sizing would draw
 * anything over 14px in the Display cut, and a canvas `ctx.font`
 * (`doc/render/measure.ts`) would not always agree with the DOM about which cut
 * it got.
 *
 * It is registered as four faces (400, 700, 800, 900), so any other weight
 * matches the nearest of the four. One variable face spanning 100 to 900 would
 * draw a true 600, and text measured at 700 would wrap differently.
 *
 * A project that sets its own `theme.font` loads that face through `fonts` in
 * its config or a plugin (`FontDef`): the same rule applies, a face is either
 * registered here or it is not drawn.
 */
export const interFamily = 'Inter';
/** Resolved by the bundler (Vite, webpack) to the file it serves; a plain file URL under Node, where nothing loads it. */
const INTER_URL = new URL('../../assets/fonts/Inter-opsz14-wght.ttf', import.meta.url).href;
const INTER_WEIGHTS = ['400', '700', '800', '900'];

// Fetched once; each weight is a face over the same bytes. Off a page (tsx scripts) there is nothing to load.
const inter: Promise<void> =
  typeof FontFace === 'undefined' || typeof document === 'undefined'
    ? Promise.resolve()
    : (() => {
        const hold = delayRender('Loading Inter', { timeoutInMilliseconds: 60_000 });
        return fetch(INTER_URL)
          .then((res) => {
            if (!res.ok) throw new Error(`Inter: ${res.status} ${res.statusText} for ${INTER_URL}`);
            return res.arrayBuffer();
          })
          .then((data) => Promise.all(INTER_WEIGHTS.map((weight) => new FontFace(interFamily, data, { weight, style: 'normal' }).load())))
          .then((faces) => {
            // `add` is FontFaceSet's setlike half, which TS types in DOM.Iterable; this tsconfig's lib leaves that out.
            const set = document.fonts as unknown as Set<FontFace>;
            for (const face of faces) set.add(face);
            continueRender(hold);
          })
          .catch((err: unknown) => cancelRender(err));
      })();
export const interLoaded = (): Promise<void> => inter;

/**
 * The handwritten face: Shantell Sans, for text set in the handwritten style.
 * Its 1, l and I are three different shapes and its 0 is narrower than its O,
 * which matters for anything with numbers in it.
 *
 * It ships with the package like Inter (the `latin` subset Google serves, one
 * variable file for every weight; see `assets/fonts/README.md`), so a render
 * never waits on the network. Loaded on first use, not at import: most renders
 * never draw it. Text in the handwritten style calls `chalkLoaded()`, which
 * registers the faces and holds the frame until they are in.
 *
 * Three weights, the ones text elements set: 400, the 700 default, and 800.
 */
export const handFamily = 'Shantell Sans';
/** @deprecated The old name of `handFamily`. */
export const chalkFamily = handFamily;
const HAND_URL = new URL('../../assets/fonts/ShantellSans-latin.woff2', import.meta.url).href;
const HAND_WEIGHTS = ['400', '700', '800'];
/** The characters the subset holds, as Google declares them: anything else falls through to the next face in the stack. */
const HAND_RANGE =
  'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
let chalk: Promise<unknown> | null = null;
export const chalkLoaded = (): Promise<unknown> =>
  (chalk ??=
    typeof FontFace === 'undefined' || typeof document === 'undefined'
      ? Promise.resolve()
      : (() => {
          const hold = delayRender(`Loading ${handFamily}`, { timeoutInMilliseconds: 60_000 });
          return fetch(HAND_URL)
            .then((res) => {
              if (!res.ok) throw new Error(`${handFamily}: ${res.status} ${res.statusText} for ${HAND_URL}`);
              return res.arrayBuffer();
            })
            .then((data) => Promise.all(HAND_WEIGHTS.map((weight) => new FontFace(handFamily, data, { weight, style: 'normal', unicodeRange: HAND_RANGE }).load())))
            .then((faces) => {
              const set = document.fonts as unknown as Set<FontFace>;
              for (const face of faces) set.add(face);
              continueRender(hold);
            })
            .catch((err: unknown) => cancelRender(err));
        })());

/* ------------------------------------------------------- registered fonts */

const loaded = new Map<string, Promise<void>>();

/** A font's file: a URL as given, anything else a path under `public/`. */
const fontUrl = (src: string) => (/^(https?:|data:|blob:|file:|\/)/.test(src) ? src : staticFile(src));

/**
 * Load the faces the project and its plugins registered (`FontDef`), holding a
 * render until each is in, as Inter is held. Each file loads once. Runs on
 * every install, so a face added to the config while the editor is open loads
 * without a restart.
 */
const loadRegistered = () => {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') return;
  for (const f of registeredFonts()) {
    for (const weight of f.weights ?? ['400', '700']) {
      const key = `${f.family}|${f.src}|${weight}|${f.style ?? 'normal'}`;
      if (loaded.has(key)) continue;
      const hold = delayRender(`Loading ${f.family} ${weight}`, { timeoutInMilliseconds: 60_000 });
      const p = new FontFace(f.family, `url(${JSON.stringify(fontUrl(f.src))})`, { weight, style: f.style ?? 'normal' })
        .load()
        .then((face) => {
          (document.fonts as unknown as Set<FontFace>).add(face);
          continueRender(hold);
        })
        .catch((err: unknown) => cancelRender(err));
      loaded.set(key, p);
    }
  }
};

onInstall(loadRegistered);

/** Every registered face, loaded: text is measured again once they are in. */
export const fontsLoaded = (): Promise<void> => Promise.all([inter, ...loaded.values()]).then(() => undefined);
