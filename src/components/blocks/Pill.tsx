import React from 'react';
import { useCurrentFrame, useVideoConfig } from 'remotion';
import { springAt, vanish } from '../../lib/motion';
import { SymbolArt } from './InlineIcon';
import { theme } from '../../lib/theme';
import { richText } from '../../doc/render/tones';
import { Icon, type IconName } from './Icon';

/**
 * A capsule that states a verdict or names a thing: a short label on a backing plate, stamped on the frame.
 *
 * One component for every pill, so they share one background alpha, border, padding, size and spring. Three things
 * it gets right that a hand-written copy tends to get wrong:
 *
 * 1. CENTRING. `x`/`y` are the pill's CENTRE on BOTH axes. Anchoring `y` as a top edge puts two pills of different
 *    sizes in one slot on different midlines.
 *
 * 2. THE CAP-INK TRIM. `text-box-trim` on an explicit span child (`PillText`
 *    below) cuts the line box down to the cap ink, so the pill's height is
 *    padding plus letters. Set on a flex container the property silently does
 *    nothing, because the text becomes an anonymous flex item it never reaches.
 *    Measured in the render browser (Chromium 149): a 40px line box is 48.0px
 *    and trims to 28.7px of cap ink. `padY` therefore measures from CAP INK,
 *    not from the line box, which is why it reads higher than you would
 *    expect.
 *
 *    What the trim does NOT do under Inter is move the ink. Inter's cap ink sits at
 *    the middle of its line box (ascent 0.969em, descent 0.242em, cap height
 *    0.727em), so trimmed and untrimmed caps centre on the same line. The trim
 *    is kept for the height contract above and for a face whose metrics are
 *    lopsided.
 *
 * 3. MATH GLYPHS AND TRACKING, handled so no caller has to. See `PillText`.
 */

/** The pill's intent, not its pixels. Reach for `tone` before `color`. */
export type PillTone = 'accent' | 'good' | 'warn' | 'bad' | 'dim';

/**
 * The two shapes a pill takes.
 *
 * `stamp`: the verdict capsule. It lands on a beat, states its point and holds the frame. The default.
 *
 * `chip`: the small label that names a thing, usually with a symbol before the word. Not a smaller stamp: it sits
 * beside other elements rather than landing as a beat, so it doesn't pop, it carries a lighter border, and it rides
 * at label scale.
 *
 * Anything that is neither of these is probably a third shape worth naming
 * here, not a pile of prop overrides at the call site.
 */
export type PillVariant = 'stamp' | 'chip';

const VARIANT: Record<PillVariant, Partial<PillProps>> = {
  stamp: {},
  // `symbolSize` is 6px OVER the text size on purpose, and is the chip's own
  // number rather than `size + 6`. The default pairing (`symbolSize = size`)
  // reads correct for a stamp, where the text is the object; a chip's symbol IS
  // the object and the word is the gloss, so it carries the extra height.
  chip: { size: 24, symbolSize: 30, gap: 12, padX: 22, padY: 11, border: 2, letterSpacing: 2, uppercase: true, pop: 1 },
};

/**
 * Padding is DERIVED from `size`, not a fixed pixel count: a pill padded in absolute pixels grows while its text
 * doesn't, and a small one reads as an over-padded lozenge. The proportion is the design.
 *
 * `padY` is measured from cap ink (the trim above). An untrimmed pill's padding converts via `padY + 0.241×size`;
 * applying that to one already trimmed counts the trim twice. 0.525 lands on 19.9px at size 38.
 *
 * A caller that passes `padX`/`padY` still wins: the `chip` variant does, since
 * its lighter proportions are deliberate.
 */
const PAD_X = 1.08;
const PAD_Y = 0.525;

/** Read at draw time, so a project's theme applies. */
const TONE: Record<PillTone, () => string> = {
  accent: () => theme.accent, // the neutral "here is the fact" stamp
  good: () => theme.good, // this one is worth taking
  warn: () => theme.warn, // it works, and you are paying for it
  bad: () => theme.bad, // this one is a mistake
  dim: () => theme.textDim, // present but not the argument
};

/**
 * Math glyphs need NO lift in Inter: they already centre on the digit line.
 *
 * Operators sit on the font's math axis, which in many faces is below the cap midline, so the obvious fix is to lift
 * them. Measured on a render, that is wrong for Inter: with a `-0.125em` lift the `=` in "1 = 3" centred 5.3px above
 * the digit, and without it within 0.3px. What a pill aligns to is the DIGIT line (it reads "= 3" or "+1"), and Inter
 * places `+ = × < >` level with its figures, not below them.
 *
 * The split-and-wrap below is kept (it wraps each operator in a `top: 0em` span, a no-op) so the hook is here for a
 * face whose glyphs do need nudging. `-` and `·` are not in the set: they are punctuation and separators.
 *
 * `position: relative` + `top` rather than a transform: it moves the glyph
 * without taking it out of inline layout.
 */
const MATH_LIFT = '0em';
const MATH_GLYPHS = ['=', '≠', '×', '<', '>', '+', '−'];
const MATH_SPLIT = /([=≠×<>+−])/;

const liftMathGlyphs = (text: string): React.ReactNode =>
  text.split(MATH_SPLIT).map((seg, i) =>
    MATH_GLYPHS.includes(seg) ? (
      <span key={i} style={{ position: 'relative', top: MATH_LIFT }}>
        {seg}
      </span>
    ) : (
      seg
    ),
  );

/**
 * A text run inside a pill, with the whole centring contract attached:
 * cap-ink trim, math-glyph lift, and the letter-spacing compensation.
 *
 * `letter-spacing` appends a trailing space INSIDE the run's box, after the
 * last glyph, pushing the ink left of the pill's centre (measured: ink centred
 * at x=958.5 against a pill centre of 960). A negative right margin of the full
 * tracking takes that space back out of the layout, so the run lays out as
 * wide as its letters and every arrangement centres: text alone, symbol then
 * text, text then label.
 *
 * Padding the leading edge instead is only right for a run that sits alone in
 * the box, and even there it has to be the full tracking, since a pad of `p`
 * widens the box too and moves the ink only `p/2`. After a symbol a leading pad
 * only widens the gap, and before a label it pushes the ink right. Measured at
 * tracking 40 in the render browser: the negative margin lands all three shapes
 * within 2px of centre, where a full leading pad was off by 22px beside a symbol
 * and 21px before a label.
 *
 * Exported because a pill with composite content (`children`) still needs its
 * text runs trimmed, and the trim is exactly the thing callers forget.
 */
export const PillText: React.FC<{
  children: string;
  size: number;
  color: string;
  letterSpacing?: number;
  uppercase?: boolean;
  weight?: number;
  /** Lift math glyphs onto the cap midline. On by default; see `MATH_GLYPHS`. */
  liftMath?: boolean;
  /** Read the run as the text markup (`*3*`, `{good:+1}`, `{attack}`), as a doc's pill does. */
  markup?: boolean;
  /** With `markup`: the opacity of the words after a `{@cue}` mark, as a text element draws them (`richText`). */
  reveal?: (cue: string) => number;
}> = ({ children, size, color, letterSpacing = 0, uppercase = false, weight = 800, liftMath = true, markup = false, reveal }) => (
  <span
    style={{
      fontFamily: theme.fontUi,
      fontSize: size,
      fontWeight: weight,
      color,
      whiteSpace: 'nowrap',
      // The contract. `lineHeight: 1` stays as the degradation path if
      // `text-box-trim` is ever unsupported; it keeps the box close to the ink.
      lineHeight: 1,
      textBoxTrim: 'trim-both',
      textBoxEdge: 'cap alphabetic',
      ...(letterSpacing ? { letterSpacing, marginRight: -letterSpacing } : null),
      ...(uppercase ? { textTransform: 'uppercase' as const } : null),
    }}
  >
    {markup ? richText(children, liftMath ? liftMathGlyphs : undefined, reveal) : liftMath ? liftMathGlyphs(children) : children}
  </span>
);

export interface PillProps {
  /** The pill's CENTRE. Both axes. Not a top edge. */
  x: number;
  y: number;

  /** The label. Use this, or `children` for composite content. */
  text?: string;
  /** Read `text` as the text markup: `*3*` gold, `{good:+1}` a tone, `{attack}` an icon in the line. */
  markup?: boolean;
  /**
   * With `markup`: the opacity of the words after each `{@cue}` mark, which keep their place in the pill. Without it
   * the marks are dropped and all the words show.
   */
  reveal?: (cue: string) => number;
  /** Trailing dim caption, e.g. the unit after a value ("MIN"). */
  label?: string;
  /** A symbol a plugin registered, drawn before the text. */
  symbol?: string;
  /** A line icon (check, cross, pause...) before the text, in the pill's own colour. */
  icon?: IconName;
  /** Composite content. Wrap any text runs in `PillText` or lose the trim. */
  children?: React.ReactNode;

  /**
   * Drive style A: frames. Springs in at `at`, fades out at `until`.
   * Use when the caller has the beat's frame numbers.
   */
  at?: number;
  until?: number;
  /**
   * Drive style B: a precomputed 0..1 opacity. Use when the caller already
   * derived one (an `appear()` ramp, a beat's master fade). Both styles are
   * legitimate and both are in use; `o` wins if both are passed.
   */
  o?: number;

  /** Which of the pill's two shapes this is. See `PillVariant`. */
  variant?: PillVariant;

  tone?: PillTone;
  /** Escape hatch: a literal colour, overriding `tone`. Prefer `tone`. */
  color?: string;

  /** Font size of `text`. */
  size?: number;
  /** Font size of `label`. */
  labelSize?: number;
  /** Symbol height. Defaults to the text size, which pairs them optically. */
  symbolSize?: number;
  /** Gap between symbol, text and label. */
  gap?: number;

  /** Horizontal padding. Defaults to `PAD_X × size`: see `PAD_X`. */
  padX?: number;
  /**
   * Vertical padding, measured from CAP INK (see the header note), so it reads
   * higher than you'd expect. Defaults to `PAD_Y × size`.
   */
  padY?: number;
  border?: number;
  /** Backing-plate alpha. */
  alpha?: number;
  letterSpacing?: number;
  uppercase?: boolean;

  /** Static scale, applied on top of the pop. */
  scale?: number;
  /** Knock the whole pill back: the "this one is not the argument" state. */
  faded?: boolean;

  /** Scale at the start of the pop. 1 disables the pop entirely. */
  pop?: number;
  /** Spring damping for the `at` drive. */
  damping?: number;
  /** Spring duration for the `at` drive. */
  duration?: number;
  /** Fade-out length for `until`. */
  fadeOut?: number;
}

/**
 * Applies the variant's shape UNDER whatever the caller passed, so an explicit
 * prop still wins. JSX spread only carries keys a caller actually wrote, which
 * is what makes "variant sets the shape, props tune it" fall out for free.
 */
export const Pill: React.FC<PillProps> = ({ variant = 'stamp', ...props }) => (
  <PillBody {...VARIANT[variant]} {...props} />
);

const PillBody: React.FC<PillProps> = (props: PillProps) => {
  const {
  x,
  y,
  text,
  markup,
  reveal,
  label,
  symbol,
  icon,
  children,
  at,
  until,
  o,
  tone = 'accent',
  color,
  size = 40,
  labelSize = 30,
  symbolSize,
  gap = 12,
  // Derived from `size`: see PAD_X / PAD_Y. Can't be a destructuring default,
  // since it depends on another prop.
  padX,
  padY,
  border = 3,
  alpha = 0.88,
  letterSpacing = 0,
  uppercase = false,
  scale = 1,
  faded = false,
  pop = 0.85,
  damping = 12,
  duration = 20,
  fadeOut = 12,
} = props;
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const hue = color ?? TONE[tone]();
  const px = padX ?? PAD_X * size;
  const py = padY ?? PAD_Y * size;

  // One drive, two ways in. `drive` runs the pop; `opacity` is what lands on
  // screen: they differ because a frame-driven pill pops on the spring but
  // fades on `until`, and the pop must not run backwards during the fade.
  let drive: number;
  let opacity: number;
  if (o !== undefined) {
    drive = o;
    opacity = o;
  } else if (at !== undefined) {
    const t = springAt(frame, fps, at, duration, { damping, mass: 1 });
    const out = until === undefined ? 1 : vanish(frame, until, fadeOut);
    drive = t;
    opacity = t * out;
  } else {
    drive = 1;
    opacity = 1;
  }
  if (opacity <= 0.001) return null;

  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        transform: `translate(-50%, -50%) scale(${scale * (pop + (1 - pop) * drive)})`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap,
        background: theme.plate(alpha),
        border: `${border}px solid ${hue}`,
        borderRadius: 999,
        padding: `${py}px ${px}px`,
        whiteSpace: 'nowrap',
        opacity: opacity * (faded ? 0.45 : 1),
      }}
    >
      {symbol && <SymbolArt name={symbol} size={symbolSize ?? size} style={{ borderRadius: 3 }} />}
      {icon && <Icon name={icon} color={hue} size={symbolSize ?? size * 1.15} inline />}
      {text !== undefined && (
        <PillText size={size} color={hue} letterSpacing={letterSpacing} uppercase={uppercase} markup={markup} reveal={reveal}>
          {text}
        </PillText>
      )}
      {children}
      {label !== undefined && (
        <PillText size={labelSize} color={theme.textDim} letterSpacing={4} uppercase>
          {label}
        </PillText>
      )}
    </div>
  );
};
