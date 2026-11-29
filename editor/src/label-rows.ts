/**
 * The row each label goes on, for labels drawn from `x` (left to right or not) `w` wide: the first row whose last label
 * ends `gap` or more before it, so two cues close together don't print over each other. Past `rows` rows, the one that
 * ends soonest.
 */
export const labelRows = (labels: { x: number; w: number }[], gap: number, rows: number): number[] => {
  const ends: number[] = [];
  const out: number[] = new Array(labels.length);
  const order = labels.map((_, i) => i).sort((a, b) => labels[a].x - labels[b].x);
  for (const i of order) {
    const { x, w } = labels[i];
    let r = ends.findIndex((e) => x >= e + gap);
    if (r < 0) r = ends.length < rows ? ends.length : ends.indexOf(Math.min(...ends));
    ends[r] = x + w;
    out[i] = r;
  }
  return out;
};

/**
 * Each label's row, which side of its tick it draws on, and its room: how wide it can draw there before the next label
 * on its row starts, less `gap` (Infinity when nothing follows it there).
 *
 * Without `flip`, every label draws to the right from `x` and takes the first row it fits on (labelRows). With `flip`, a
 * label may instead draw to the left, ending `flip` before `x` (the same distance from its tick on the other side), so a
 * tight cluster pairs up: the first of two cues close together reads leftwards and the second rightwards on one row,
 * and @fundamental @life @zero @wins a second apart fit two rows whole instead of being cut to "@f…". A label also
 * flips rather than run past `max`, the strip's right end, or be cut. A busy stretch can still fill every row; then a
 * label lands on the row that frees up soonest and the right-drawn label before it is cut short rather than printed
 * over.
 */
export const labelRoom = (
  labels: { x: number; w: number }[],
  gap: number,
  rows: number,
  { flip, max = Infinity }: { flip?: number; max?: number } = {},
): { row: number[]; room: number[]; left: boolean[] } => {
  const n = labels.length;
  const row: number[] = new Array(n);
  const left: boolean[] = new Array(n).fill(false);
  const room: number[] = new Array(n).fill(Infinity);
  const order = labels.map((_, i) => i).sort((a, b) => labels[a].x - labels[b].x);
  // Per row: where its last label ends, which label that is, and whether it drew leftwards. A row nobody has used yet
  // ends just before 0, so a label flipped onto it can't start off the strip.
  const ends: number[] = [];
  const last: number[] = [];
  const startOf = (i: number) => (left[i] ? labels[i].x - (flip ?? 0) - labels[i].w : labels[i].x);
  const free = (r: number) => (r < ends.length ? ends[r] : -gap);
  const rowsTo = () => Math.min(rows, ends.length + 1);
  const firstRow = (ok: (r: number) => boolean) => {
    for (let r = 0; r < rowsTo(); r++) if (ok(r)) return r;
    return -1;
  };
  const put = (i: number, r: number, l: boolean) => {
    row[i] = r;
    left[i] = l;
    const before = last[r];
    if (before !== undefined && !left[before]) room[before] = Math.max(0, startOf(i) - labels[before].x - gap);
    ends[r] = l ? labels[i].x - (flip ?? 0) : labels[i].x + labels[i].w;
    last[r] = i;
  };
  order.forEach((i, k) => {
    const { x, w } = labels[i];
    const rightOk = (r: number) => x >= free(r) + gap;
    const leftOk = (r: number) => flip !== undefined && x - flip - w >= free(r) + gap;
    const next = order[k + 1];
    const crowded = next !== undefined && labels[next].x < x + w + gap;
    // 1. Beside a label that drew leftwards: the pair it was flipped for.
    let r = firstRow((r) => r < ends.length && left[last[r]] && rightOk(r));
    if (r >= 0) return put(i, r, false);
    // 2. Crowded by the next, or running off the end: leftwards, where there is room.
    if (crowded || x + w > max) {
      r = firstRow(leftOk);
      if (r >= 0) return put(i, r, true);
    }
    // 3. Rightwards on the first row it fits, then leftwards on any, then the row that frees up soonest.
    r = firstRow(rightOk);
    if (r >= 0) return put(i, r, false);
    r = firstRow(leftOk);
    if (r >= 0) return put(i, r, true);
    put(i, ends.indexOf(Math.min(...ends)), false);
  });
  return { row, room, left };
};

/**
 * `text` cut to fit `room` by `measure`, ending in an ellipsis, or '' when not even its first character and the ellipsis
 * fit: the tick still marks the cue, and its name is a hover or the cue list away.
 */
export const fitLabel = (text: string, room: number, measure: (s: string) => number): string => {
  if (measure(text) <= room) return text;
  for (let n = text.length - 1; n >= 2; n--) {
    const cut = `${text.slice(0, n)}…`;
    if (measure(cut) <= room) return cut;
  }
  return '';
};
