import { CLIP, clipMarks, dbfs, HOT_DB, LOW_DB } from '../shared/level';
import { SILENT_PEAK } from './take-check';

/*
 * The microphone in Voiceover: one input, open while the tab is (unless it is turned off there), that the level meter
 * reads and every take records from. A take recorded from the input already open starts on R, not after the browser
 * opens the microphone again, so its first word isn't cut.
 */

/** dB a second the meter's bar falls back after a peak. */
const FALL = 20;
/** How long the peak tick holds before it falls with the bar. */
const HOLD_MS = 1500;

/**
 * The input's level, set on every frame the page draws. Only the meter and its readout draw it, through `subs`, so the
 * rest of the tab isn't drawn again sixty times a second.
 */
export type Meter = {
  /** This frame's loudest sample, and its RMS. */
  peak: number;
  rms: number;
  /** What the bar shows, in dB: the peak, falling back at FALL dB a second. */
  bar: number;
  /** The peak tick, in dB, and when it was set. */
  hold: number;
  holdAt: number;
  /** The loudest sample since the meter was reset (as each take starts, or on a click), and how many times it clipped since. */
  max: number;
  clips: number;
  /** Whether the frame before clipped: a clip that spans frames counts once. */
  clipping: boolean;
  at: number;
  subs: Set<() => void>;
};

export const newMeter = (): Meter => ({ peak: 0, rms: 0, bar: -120, hold: -120, holdAt: 0, max: 0, clips: 0, clipping: false, at: 0, subs: new Set() });

export const resetMeter = (m: Meter) => {
  m.max = 0;
  m.clips = 0;
  m.hold = m.bar;
  m.subs.forEach((f) => f());
};

/** One frame of the input (its latest samples, full scale 1) at `now` ms. */
export const meterFrame = (m: Meter, x: ArrayLike<number>, now: number) => {
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < x.length; i++) {
    const v = Math.abs(x[i]);
    if (v > peak) peak = v;
    sum += v * v;
  }
  const dt = m.at ? Math.min(0.25, (now - m.at) / 1000) : 0;
  m.at = now;
  m.peak = peak;
  m.rms = x.length ? Math.sqrt(sum / x.length) : 0;
  const db = dbfs(peak);
  m.bar = Math.max(db, m.bar - FALL * dt);
  if (db >= m.hold) {
    m.hold = db;
    m.holdAt = now;
  } else if (now - m.holdAt > HOLD_MS) m.hold = m.bar;
  m.max = Math.max(m.max, peak);
  const clipped = clipMarks(x, peak, 1).includes(1);
  if (clipped && !m.clipping) m.clips++;
  m.clipping = clipped;
};

/**
 * Where `db` sits along the meter, 0 to 1. The IEC 60268-18 scale: the top 20 dB, where a voice's peaks belong, take
 * half the meter, and everything under -60 dB the first 2.5%.
 */
export const meterAt = (db: number) =>
  (db < -70
    ? 0
    : db < -60
      ? (db + 70) * 0.25
      : db < -50
        ? (db + 60) * 0.5 + 2.5
        : db < -40
          ? (db + 50) * 0.75 + 7.5
          : db < -30
            ? (db + 40) * 1.5 + 15
            : db < -20
              ? (db + 30) * 2 + 30
              : db < 0
                ? (db + 20) * 2.5 + 50
                : 100) / 100;

/** What a recording's peaks say about the input gain: `word` for a chip, `why` for its title. */
export type Verdict = { tone: 'good' | 'warn' | 'bad' | 'none'; word: string; why: string };

export const levelVerdict = (peak: number, clips: number): Verdict => {
  const times = clips === 1 ? 'once' : `${clips} times`;
  if (clips && peak < CLIP)
    return {
      tone: 'bad',
      word: 'clipped',
      why: `It clipped ${times}, cut flat at ${dbLabel(peak)}: the interface hit full scale, and the system's input volume for the interface is under 100%, which turned the clip down before this page got it. Set that volume to 100%, so the meter's 0 dB is the interface's, then turn the input gain down and record it again.`,
    };
  if (clips)
    return {
      tone: 'bad',
      word: 'clipped',
      why: `It hit full scale ${times}: the loudest words are cut off, and the chain can't put them back. Turn the input gain down and record it again.`,
    };
  if (peak <= SILENT_PEAK) return { tone: 'none', word: 'no signal', why: "Nothing louder than -40 dB: speak, or check the microphone isn't muted." };
  const db = dbfs(peak);
  if (db > HOT_DB)
    return { tone: 'warn', word: 'hot', why: `Peaks ${(-db).toFixed(1)} dB under full scale: a louder word could clip. Turn the input gain down a little.` };
  if (db < LOW_DB)
    return { tone: 'warn', word: 'low', why: `Peaks under ${LOW_DB} dB: levelling the take lifts the room's hiss with the voice. Turn the input gain up.` };
  return { tone: 'good', word: 'good', why: `Peaks between ${LOW_DB} and ${HOT_DB} dB: loud enough, with room for a louder word.` };
};

/** "-4.2 dB" */
export const dbLabel = (x: number) => `${dbfs(x).toFixed(1)} dB`;

/** An open microphone and the meter reading it. `device`: the one the browser gave, which may not be the one asked for. */
export type Input = {
  stream: MediaStream;
  meter: Meter;
  device: string;
  label: string;
  /** Run on each frame after the meter, by the take recording from it. */
  onFrame: (() => void) | null;
  /** A take is recording from it: it stays open until the take stops. */
  recording: boolean;
  /** The microphone went (unplugged, or taken by the system). */
  onEnded: (() => void) | null;
  close: () => void;
};

/** Open a microphone (`device`, or the system's when empty) and start its meter. */
export const openInput = async (device: string): Promise<Input> => {
  // A browser gives a page a microphone only over https or on localhost: elsewhere it has no `mediaDevices` at all.
  if (!navigator.mediaDevices?.getUserMedia) {
    throw Object.assign(new Error('no microphone for this page'), { name: globalThis.isSecureContext === false ? 'InsecureContextError' : 'NotSupportedError' });
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, ...(device ? { deviceId: { ideal: device } } : {}) },
  });
  let ctx: AudioContext | undefined;
  try {
    const track = stream.getAudioTracks?.()[0];
    const settings = track?.getSettings?.();
    // At the microphone's rate: resampled to the speakers', a clip's flat top would come out rippled.
    ctx = new AudioContext(settings?.sampleRate ? { sampleRate: settings.sampleRate } : undefined);
    const an = ctx.createAnalyser();
    // 43 ms at 48 kHz: frames overlap down to 24 a second, so a peak between two frames isn't missed.
    an.fftSize = 2048;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize);
    let raf = 0;
    let shut = false;
    const c = ctx;
    // Made before the page was clicked, the context waits for a click or a key: the first one starts the meter.
    const wake = () => {
      void c.resume?.();
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', wake);
    };
    if (c.state === 'suspended') {
      window.addEventListener('pointerdown', wake);
      window.addEventListener('keydown', wake);
    }
    const input: Input = {
      stream,
      meter: newMeter(),
      device: settings?.deviceId ?? device,
      label: track?.label ?? '',
      onFrame: null,
      recording: false,
      onEnded: null,
      close: () => {
        if (shut) return;
        shut = true;
        cancelAnimationFrame(raf);
        if (c.state === 'suspended') wake();
        stream.getTracks().forEach((t) => t.stop());
        void c.close();
      },
    };
    if (track) track.onended = () => input.onEnded?.();
    const tick = () => {
      if (shut) return;
      an.getFloatTimeDomainData(buf);
      meterFrame(input.meter, buf, performance.now());
      input.onFrame?.();
      input.meter.subs.forEach((f) => f());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return input;
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    void ctx?.close();
    throw e;
  }
};

/** The microphones the browser offers (named only once one has been allowed), without its own "default" entries. */
export const audioInputs = async (): Promise<{ id: string; label: string }[]> => {
  const all = (await navigator.mediaDevices?.enumerateDevices?.()) ?? [];
  return all
    .filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
    .map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
};

/** Why the microphone wouldn't open, as the strip says it. */
export const micProblem = (e: unknown) => {
  const name = (e as { name?: string })?.name;
  if (name === 'NotAllowedError') return 'The browser blocked the microphone. Allow it for this page from the address bar.';
  if (name === 'NotFoundError') return 'No microphone found.';
  if (name === 'InsecureContextError') return 'The browser allows the microphone only over https or on localhost. Upload takes recorded elsewhere, or serve the editor over https (docs/self-hosting.md).';
  if (name === 'NotSupportedError') return 'This browser cannot record from a microphone.';
  if (name === 'NotReadableError') return 'The microphone is in use by another program, or the system blocked it.';
  return `Microphone: ${(e as Error)?.message ?? String(e)}`;
};
