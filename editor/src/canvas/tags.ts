/** A selection tag's height on the stage (10px type, 1px padding) and a pixel between two stacked. */
export const TAG_PITCH = 15;

let measurer: CanvasRenderingContext2D | null | undefined;
/** A tag's width as drawn: its words in the tag's type (`.selbox .tag`), and its padding. */
export const tagWidth = (text: string): number => {
  if (measurer === undefined) {
    try {
      measurer = document.createElement('canvas').getContext('2d');
      if (measurer) measurer.font = '10px Inter, system-ui, sans-serif';
    } catch {
      measurer = null;
    }
  }
  return Math.ceil((measurer ? measurer.measureText(text).width : text.length * 6) + 10);
};

/**
 * A tag to place: the top-left corner of its element's box on the overlay, and its width as drawn. `h`: the box's height,
 * given to let the tag flip under the box (see tagSpots); `avoid`: the rotate handle's centre, which it keeps clear of;
 * `crowded`: other content close over the box's top (CROWD_GAP), which the tag over it would cover.
 */
export type TagAt = { x: number; y: number; w: number; h?: number; avoid?: { x: number; y: number }; crowded?: boolean };

/** How close over a box's top other content crowds it: past the rotate handle's reach, and what hangs off an element (the badges on a plugin's card, say). */
export const CROWD_GAP = 32;

/**
 * Whether other content (`others`, boxes on the overlay) ends within CROWD_GAP of the top of `box`, across the tag's `w`
 * from the box's left, so a tag over the box would cover it.
 */
export const crowdedOver = (box: { x: number; y: number }, w: number, others: readonly { x: number; y: number; w: number; h: number }[]): boolean =>
  // Its foot near the top: a backdrop the box sits on (its foot far under) doesn't count.
  others.some((o) => o.x < box.x + w && o.x + o.w > box.x && o.y < box.y && Math.abs(o.y + o.h - box.y) < CROWD_GAP);

/** Half a resize or rotate handle (10px, its border, and a pixel), as far as a tag keeps clear of its centre. */
const HANDLE_R = 7;

/**
 * Where each selected element's tag sits on the stage, as [left, top]: over its box's top-left corner, kept on the stage
 * as the overlay's CSS keeps it (`tagspot`), and stacked under (or over, at the stage's foot) a tag placed before it that
 * it would cover, so two boxes that share a corner both read. Tags are placed in selection order.
 *
 * A tag given its box's height goes under the box instead (`below`) where over it would run off the stage's top, and so
 * onto the element's own content, onto the rotate handle, or onto other content close over the box (`crowded`): when
 * there is room under it.
 */
export const tagSpots = (tags: readonly TagAt[], stage: { w: number; h: number }): { left: number; top: number; below?: true }[] => {
  const placed: { l: number; t: number; w: number }[] = [];
  const hits = (l: number, t: number, w: number) => placed.filter((p) => p.l < l + w && l < p.l + p.w && p.t < t + TAG_PITCH && t < p.t + TAG_PITCH);
  const lowest = Math.max(0, stage.h - TAG_PITCH);
  /** From `t0`, stepped past each tag it would cover, under them (`dir` 1) or over them (-1), until clear. */
  const step = (l: number, t0: number, w: number, dir: 1 | -1) => {
    let t = t0;
    for (let n = 0; n <= placed.length; n++) {
      const hit = hits(l, t, w).map((p) => p.t);
      if (!hit.length) return t;
      t = dir > 0 ? Math.max(...hit) + TAG_PITCH : Math.min(...hit) - TAG_PITCH;
    }
    return t;
  };
  return tags.map(({ x, y, w, h, avoid, crowded }) => {
    const l = Math.max(0, Math.min(x + 0.5, stage.w - w));
    const above = y - 16.5;
    const under = h === undefined ? Infinity : y + h + 1.5;
    const onHandle = (t: number) => !!avoid && avoid.x + HANDLE_R > l && avoid.x - HANDLE_R < l + w && avoid.y + HANDLE_R > t && avoid.y - HANDLE_R < t + TAG_PITCH;
    const flip = (above < 0 || onHandle(above) || !!crowded) && under <= lowest;
    const t0 = flip ? under : Math.min(lowest, Math.max(0, above));
    const down = step(l, t0, w, 1);
    const up = down > lowest ? step(l, t0, w, -1) : down;
    // Neither fits on the stage (more tags than rows): it stays at its corner.
    const t = down <= lowest ? down : up >= 0 ? up : t0;
    placed.push({ l, t, w });
    return flip ? { left: l, top: t, below: true } : { left: l, top: t };
  });
};
