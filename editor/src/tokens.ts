/**
 * A colour token's value (styles.css) for a canvas, which can't take `var()`. Read on each draw, so the
 * canvas follows the stylesheet. Outside a browser (the tests), the fallback.
 */
export const token = (name: string, fallback: string): string => {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  } catch {
    return fallback;
  }
};

let probe: HTMLElement | null = null;

/** `color(srgb r g b / a)`, as a computed colour-mix() comes back, as the rgb() any canvas takes. */
export const plainColor = (c: string): string => {
  const m = /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)$/.exec(c.trim());
  if (!m) return c;
  const [r, g, b] = m.slice(1, 4).map((v) => Math.round(Math.min(1, Math.max(0, Number(v))) * 255));
  return m[4] === undefined ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${Number(m[4])})`;
};

/**
 * A colour token resolved to a plain colour, for a token that is a mix of others (--cue-edge, --wave-take): the
 * browser works the mix out on an unseen element, so the canvas draws what the stylesheet says and the two can't drift.
 */
export const colorToken = (name: string, fallback: string): string => {
  try {
    if (!probe || !probe.isConnected) {
      probe = document.createElement('i');
      probe.setAttribute('aria-hidden', 'true');
      probe.style.display = 'none';
      document.documentElement.appendChild(probe);
    }
    probe.style.color = '';
    probe.style.color = `var(${name})`;
    return plainColor(getComputedStyle(probe).color) || fallback;
  } catch {
    return fallback;
  }
};
