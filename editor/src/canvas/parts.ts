import { useStore } from '../store';

/**
 * Parts inside an element, found on the stage. An element's body can stamp
 * `data-part="<path>#<key>"` on what it draws for each of its parts (the cards
 * of a row, the squares of a board); a click then picks the part under the
 * pointer as well as the element, for a plugin's stage tools (`store.part`) and
 * for an asset pick, which fills the place with that key.
 */

/** The part drawn under (x, y), in `box`'s own pixels: the topmost one. */
export const partAt = (box: HTMLElement | null, x: number, y: number): { path: string; key: string } | null => {
  if (!box) return null;
  const o = box.getBoundingClientRect();
  const nodes = [...box.querySelectorAll<HTMLElement>('[data-part]')];
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    // A part drawn transparent is there to be animated, not picked.
    if (Number(n.style.opacity || 1) < 0.05) continue;
    const r = n.getBoundingClientRect();
    if (x + o.left < r.left || x + o.left > r.right || y + o.top < r.top || y + o.top > r.bottom) continue;
    const at = (n.dataset.part as string).lastIndexOf('#');
    return { path: n.dataset.part!.slice(0, at), key: n.dataset.part!.slice(at + 1) };
  }
  return null;
};

/** After a click that selected `hit`: pick the part under it, or add it with Shift. Anything else unpicks. */
export const pickPart = (part: { path: string; key: string } | null, hit: string | null, shift: boolean) => {
  const s = useStore.getState();
  if (!part || part.path !== hit) return s.part && s.setPart(null);
  const had = s.part?.path === part.path ? s.part.keys : [];
  const keys = shift ? (had.includes(part.key) ? had.filter((c) => c !== part.key) : [...had, part.key]) : [part.key];
  s.setPart(keys.length ? { path: part.path, keys } : null);
};
