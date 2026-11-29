import React, { useId } from 'react';

/**
 * Chalk grain for text: edges roughened a pixel or so and the ink speckled
 * where the background shows through, the way a stick of chalk drags. A filter, not
 * a font, so it goes on any face and the letterforms stay whatever the face
 * draws. Legibility comes first: the speckle knocks out small dots, never whole
 * strokes, and the roughening stays under the stroke width of a 28px caption.
 *
 * The noise is seeded, so every frame draws the same grain and a still or a
 * frame-diff is stable. It is laid out in the element's own space: it moves and
 * scales with the text, as chalk on a letter would, instead of the letters
 * sliding across a fixed grain.
 *
 * Usage: `const chalk = useChalk()`, render `chalk.defs` anywhere inside the
 * component and spread `chalk.style` on the text.
 */
const ChalkDefs: React.FC<{ id: string }> = ({ id }) => (
  <svg width={0} height={0} style={{ position: 'absolute' }} aria-hidden>
    <filter id={id} x="-4%" y="-8%" width="108%" height="116%" colorInterpolationFilters="sRGB">
      {/*
        Warp: the stroke's edge wanders up to 1.5px over a ~14px stretch, as a drawn edge does. The frequency is per
        pixel, so it has to stay this low: at 0.5 it jitters every pixel and the letters turn to sand.
      */}
      <feTurbulence type="fractalNoise" baseFrequency="0.07" numOctaves={2} seed={4} result="warp" />
      <feDisplacementMap in="SourceGraphic" in2="warp" scale={3} xChannelSelector="R" yChannelSelector="G" result="rough" />
      {/*
        Grain: fine noise turned into an alpha mask that drops only its lowest points, about 7% of the ink in
        measured pixels. The mask's midpoint (R = 0.26 here) sets how much goes; its slope only sets how sharp the
        speckle's edges are. Past ~12% the 28px caption starts losing strokes.
      */}
      <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves={2} seed={9} result="grain" />
      <feColorMatrix in="grain" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  10 0 0 0 -2.6" result="mask" />
      <feComposite in="rough" in2="mask" operator="in" />
    </filter>
  </svg>
);

export const useChalk = () => {
  const id = `chalk-${useId().replace(/:/g, '')}`;
  return { defs: <ChalkDefs id={id} />, style: { filter: `url(#${id})` } as React.CSSProperties };
};
