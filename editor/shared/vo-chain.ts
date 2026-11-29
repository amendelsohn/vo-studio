/**
 * The VO chain's settings: what the Sound dialog in Voiceover mode edits, and what the server builds the chain's
 * ffmpeg filters from (server/vo-chain.ts). They are kept in content/vo-chain.json with any presets saved from the
 * dialog. Levels are given against the speech: every take is brought to one loudness before the chain, so
 * "18 dB under the speech" means the same whatever the mic gain was.
 */

export interface VoChain {
  highpass: { on: boolean; hz: number };
  phase: { on: boolean };
  denoise: { on: boolean; db: number };
  expander: { on: boolean; under: number; range: number };
  hum: { on: boolean; hz: number; db: number };
  compressor: { on: boolean; under: number; ratio: number; attack: number; release: number };
  deesser: { on: boolean; amount: number };
  presence: { on: boolean; hz: number; db: number };
  air: { on: boolean; db: number };
  loudness: { lufs: number };
}
export type StageKey = Exclude<keyof VoChain, 'loudness'>;

export interface Control {
  key: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
}
export interface Stage {
  key: StageKey;
  label: string;
  /** What it does, for its tooltip. */
  title: string;
  controls: Control[];
}

/** In the order the chain runs them. */
export const STAGES: Stage[] = [
  {
    key: 'highpass',
    label: 'High-pass',
    title: 'Cuts rumble and plosive thumps below the corner, at 24 dB per octave.',
    controls: [{ key: 'hz', label: 'Corner', unit: 'Hz', min: 40, max: 200, step: 5 }],
  },
  {
    key: 'phase',
    label: 'Phase rotation',
    title: "Evens out the voice's lopsided peaks, about 3 dB of them, without changing its tone. The limiter has less to do.",
    controls: [],
  },
  {
    key: 'denoise',
    label: 'Denoise',
    title: 'Takes the steady room noise down. Too much sounds watery or metallic.',
    controls: [{ key: 'db', label: 'Reduction', unit: 'dB', min: 1, max: 40, step: 1 }],
  },
  {
    key: 'expander',
    label: 'Expander',
    title: "Turns the pauses down further. Gentler than a gate, so the ends of words aren't cut.",
    controls: [
      { key: 'under', label: 'Below', unit: 'dB under speech', min: 6, max: 36, step: 1 },
      { key: 'range', label: 'At most', unit: 'dB down', min: 1, max: 30, step: 1 },
    ],
  },
  {
    key: 'hum',
    label: 'Hum notch',
    title: 'A narrow cut for a steady buzz: mains hum, usually at 50 or 60 Hz, or twice that.',
    controls: [
      { key: 'hz', label: 'At', unit: 'Hz', min: 40, max: 400, step: 1 },
      { key: 'db', label: 'Depth', unit: 'dB', min: 1, max: 24, step: 1 },
    ],
  },
  {
    key: 'compressor',
    label: 'Compressor',
    title: 'Evens out loud and soft words. Below 0 dB under speech, it acts only on the loudest syllables.',
    controls: [
      { key: 'under', label: 'Threshold', unit: 'dB under speech', min: -6, max: 24, step: 0.5 },
      { key: 'ratio', label: 'Ratio', unit: ': 1', min: 1, max: 10, step: 0.1 },
      { key: 'attack', label: 'Attack', unit: 'ms', min: 1, max: 50, step: 1 },
      { key: 'release', label: 'Release', unit: 'ms', min: 20, max: 600, step: 10 },
    ],
  },
  {
    key: 'deesser',
    label: 'De-esser',
    title: 'Softens harsh S and SH sounds.',
    controls: [{ key: 'amount', label: 'Amount', unit: '%', min: 5, max: 100, step: 5 }],
  },
  {
    key: 'presence',
    label: 'Presence',
    title: 'A broad lift or cut where the voice is clearest.',
    controls: [
      { key: 'hz', label: 'At', unit: 'Hz', min: 1500, max: 6000, step: 100 },
      { key: 'db', label: 'Gain', unit: 'dB', min: -6, max: 6, step: 0.5 },
    ],
  },
  {
    key: 'air',
    label: 'Air',
    title: 'A shelf from 10 kHz up. On a mic with little up there, this mostly lifts hiss.',
    controls: [{ key: 'db', label: 'Gain', unit: 'dB', min: -6, max: 6, step: 0.5 }],
  },
];

export const LOUDNESS: Control = { key: 'lufs', label: 'Loudness', unit: 'LUFS', min: -24, max: -12, step: 0.5 };

/** The default chain: tuned on a USB mic in an untreated room. */
const B: VoChain = {
  highpass: { on: true, hz: 80 },
  phase: { on: true },
  denoise: { on: true, db: 20 },
  expander: { on: true, under: 18, range: 14 },
  hum: { on: true, hz: 120, db: 6 },
  compressor: { on: true, under: 2, ratio: 3, attack: 12, release: 160 },
  deesser: { on: true, amount: 40 },
  presence: { on: true, hz: 3500, db: 1.5 },
  air: { on: false, db: 1.5 },
  loudness: { lufs: -14 },
};
const off = (c: VoChain): VoChain =>
  Object.fromEntries(Object.entries(c).map(([k, v]) => [k, k === 'loudness' ? v : { ...v, on: false }])) as unknown as VoChain;

export const DEFAULT_CHAIN = B;

/** Starting points. Presets saved from the dialog are kept in content/vo-chain.json beside these. */
export const BUILT_IN_PRESETS: { name: string; chain: VoChain }[] = [
  { name: 'Untreated room (B)', chain: B },
  // Option A of the same A/B: lighter denoise and no expander.
  { name: 'Gentle (A)', chain: { ...B, denoise: { on: true, db: 10 }, expander: { ...B.expander, on: false } } },
  {
    name: 'Light touch',
    chain: { ...off(B), highpass: B.highpass, phase: B.phase, denoise: { on: true, db: 6 }, compressor: { on: true, under: 0, ratio: 2, attack: 15, release: 200 }, deesser: { on: true, amount: 25 } },
  },
  { name: 'Level only', chain: off(B) },
];

const clamp = (n: unknown, c: Control, fallback: number) => {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : fallback;
  // Fixed to the step's decimals: 3 steps of 0.1 is 0.30000000000000004.
  const stepped = Number((Math.round(v / c.step) * c.step).toFixed((String(c.step).split('.')[1] ?? '').length));
  return Math.min(c.max, Math.max(c.min, stepped));
};

/** Every stage and value there, in range and on its step, in one key order: what is saved and compared. */
export const normalizeChain = (raw: unknown): VoChain => {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const out: Record<string, Record<string, unknown>> = {};
  for (const st of STAGES) {
    const was = r[st.key] ?? {};
    const def = DEFAULT_CHAIN[st.key] as Record<string, unknown>;
    out[st.key] = { on: typeof was.on === 'boolean' ? was.on : def.on };
    for (const c of st.controls) out[st.key][c.key] = clamp(was[c.key], c, def[c.key] as number);
  }
  out.loudness = { lufs: clamp(r.loudness?.lufs, LOUDNESS, DEFAULT_CHAIN.loudness.lufs) };
  return out as unknown as VoChain;
};

export const sameChain = (a: unknown, b: unknown) => JSON.stringify(normalizeChain(a)) === JSON.stringify(normalizeChain(b));
