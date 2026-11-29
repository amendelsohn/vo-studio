import React, { useEffect, useRef, useState } from 'react';
import { dbfs, HOT_DB, LOW_DB } from '../../shared/level';
import { dbLabel, levelVerdict, meterAt, resetMeter, type Input, type Meter } from '../mic';
import { token } from '../tokens';

/*
 * Voiceover's input strip, under its toolbar: which microphone, its level on a meter scaled in dB under full scale,
 * a clip light that stays lit until clicked, and the loudest peak since the take started (or the readout was clicked)
 * with what it says about the gain. While a take records, its waveform draws under the prompter as it comes in.
 */

/** Draws again whenever `subs` are called: once a frame, for a meter. */
export const useTicks = (subs: Set<() => void>) => {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    subs.add(f);
    return () => void subs.delete(f);
  }, [subs]);
};

const TICKS = [-40, -30, -20, -12, -6, -3, 0];
const pct = (db: number) => `${(meterAt(db) * 100).toFixed(2)}%`;
// Coloured by where it is, as a desk's meter is: dim green under -18 dB, green to -3, amber over.
const TRACK = `linear-gradient(to right, var(--meter-low) 0 ${pct(LOW_DB)}, var(--good) ${pct(LOW_DB)} ${pct(HOT_DB)}, var(--accent) ${pct(HOT_DB)} 100%)`;

export const InputMeter: React.FC<{ meter: Meter }> = ({ meter }) => {
  useTicks(meter.subs);
  const bar = meterAt(meter.bar) * 100;
  const rms = Math.min(bar, meterAt(dbfs(meter.rms)) * 100);
  return (
    <div
      className="meter"
      title={`The microphone's level. The bar is the peak, its dim end the average, the white tick the last peak. Aim for peaks in the bright green, ${LOW_DB} to ${HOT_DB} dB.`}
    >
      <div className="meter-bar" style={{ background: TRACK }}>
        <div className="meter-dim" style={{ left: `${rms}%`, width: `${bar - rms}%` }} />
        <div className="meter-off" style={{ left: `${bar}%` }} />
        {meter.hold > -70 && <div className="meter-hold" style={{ left: pct(meter.hold) }} />}
      </div>
      <div className="meter-scale">
        {TICKS.map((d) => (
          <span key={d} style={{ left: pct(d) }}>
            {d}
          </span>
        ))}
      </div>
    </div>
  );
};

/** Lit from the first clip until clicked, or until the next take starts. */
export const ClipLight: React.FC<{ meter: Meter }> = ({ meter }) => {
  useTicks(meter.subs);
  return (
    <button
      className={`clip-light${meter.clips ? ' on' : ''}`}
      onClick={() => resetMeter(meter)}
      title={
        meter.clips
          ? `${levelVerdict(meter.max, meter.clips).why} Click to clear.`
          : "Lights when the input clips, and stays lit until clicked. It catches a clip the system's input volume turned down, too."
      }
    >
      CLIP
    </button>
  );
};

/** The loudest peak since the take started (or the last click), and what it says about the gain. */
export const PeakReadout: React.FC<{ meter: Meter; recording: boolean }> = ({ meter, recording }) => {
  useTicks(meter.subs);
  const v = levelVerdict(meter.max, meter.clips);
  return (
    <button className="linkish peak-read" onClick={() => resetMeter(meter)} title={`${v.why} Click to start over${recording ? '' : ': read a line at full voice to check the level'}.`}>
      <span className="meta">{recording ? 'take peak' : 'peak'}</span> <b>{meter.max > 0 ? dbLabel(meter.max) : '–'}</b>
      {v.tone !== 'none' && <span className={`chip ${v.tone}`}>{v.word}</span>}
    </button>
  );
};

/** What the recorder keeps on each frame while a take records, for the Stop button's clock and the take's waveform. */
export type Live = {
  elapsed: number;
  /** The take's loudest sample so far, from the meter's frames, and how many frames it ran: none, and nothing is known. */
  peak: number;
  frames: number;
  /** Each frame's time (seconds into the take), its loudest sample, and whether it clipped. */
  ts: number[];
  ps: number[];
  cs: boolean[];
  subs: Set<() => void>;
};
export const newLive = (): Live => ({ elapsed: 0, peak: 0, frames: 0, ts: [], ps: [], cs: [], subs: new Set() });

/** The take as it records: the waveform so far over at least 20 seconds, its clipped moments in red, a line where it's hot. */
export const RecWave: React.FC<{ live: Live }> = ({ live }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const draw = () => {
      const c = ref.current;
      const g = c?.getContext?.('2d');
      if (!c || !g) return;
      const dpr = devicePixelRatio;
      const w = (c.width = c.clientWidth * dpr);
      const h = (c.height = c.clientHeight * dpr);
      g.clearRect(0, 0, w, h);
      const span = Math.max(20, live.elapsed);
      // The loudest frame in each column of pixels, and whether one clipped.
      const col = new Float32Array(Math.ceil(w));
      const cut = new Uint8Array(col.length);
      live.ts.forEach((t, i) => {
        const x = Math.min(col.length - 1, Math.floor((t / span) * w));
        col[x] = Math.max(col[x], live.ps[i]);
        if (live.cs[i]) cut[x] = 1;
      });
      const hot = 10 ** (HOT_DB / 20);
      const [wave, hotC, clip, head] = [token('--wave', '#3c6fd6'), token('--wave-hot', '#e5ad42'), token('--wave-clip', '#ff5050'), token('--bad', '#e0604f')];
      g.fillStyle = hotC;
      g.globalAlpha = 0.35;
      g.fillRect(0, h / 2 - (hot * h) / 2, w, 1);
      g.fillRect(0, h / 2 + (hot * h) / 2, w, 1);
      g.globalAlpha = 1;
      const end = Math.min(col.length, Math.ceil((live.elapsed / span) * w));
      for (let x = 0; x < end; x++) {
        const p = col[x];
        g.fillStyle = cut[x] ? clip : p > hot ? hotC : wave;
        const bh = Math.max(1, p * h);
        g.fillRect(x, (h - bh) / 2, 1, bh);
      }
      g.fillStyle = head;
      g.fillRect(end, 0, 2 * dpr, h);
    };
    live.subs.add(draw);
    draw();
    return () => void live.subs.delete(draw);
  }, [live]);
  return <canvas ref={ref} className="wave rec-wave" />;
};

/** The mic's state in a word or two, from why it couldn't open (mic.ts micProblem). */
const micState = (error: string) => (/blocked/i.test(error) ? 'Mic blocked' : /no microphone/i.test(error) ? 'No mic' : /in use/i.test(error) ? 'Mic in use' : 'Mic unavailable');

/** Blocked by the browser (or the system): nothing in the input row can be used until it is allowed. */
export const micBlocked = (error: string | null) => !!error && /blocked/i.test(error);

/**
 * The microphone's switch: "Mic on", "Mic off", or, when it is on but can't be had, its state in a word or two ("⚠ Mic
 * blocked") with the reason in its title. One place says it: the input row, or the toolbar while that row is hidden.
 */
export const MicButton: React.FC<{ error: string | null; micOn: boolean; recording: boolean; onMic: (on: boolean) => void }> = ({ error, micOn, recording, onMic }) => (
  <button
    className={`toggle mic${micOn ? (error ? ' failed' : ' on') : ''}`}
    aria-pressed={micOn}
    disabled={recording}
    onClick={() => onMic(!micOn)}
    title={
      micOn && error
        ? `${error} Click to stop asking for it.`
        : micOn
          ? 'Close the microphone while no take records. R opens it again for the take.'
          : 'Keep the microphone open on this tab, to watch its level between takes.'
    }
  >
    {micOn && error ? (
      <>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3L2 20h20L12 3zM12 10v4M12 17h.01" />
        </svg>
        {micState(error)}
      </>
    ) : (
      <>Mic {micOn ? 'on' : 'off'}</>
    )}
  </button>
);

/**
 * Which microphone, its level, its peaks, and the mic's switch. While the mic can't be had, its state is the one chip in
 * the toolbar (VoiceMode), not a sentence here; blocked, nothing here can be used, so the row isn't shown at all.
 */
export const InputStrip: React.FC<{
  input: Input | null;
  error: string | null;
  micOn: boolean;
  recording: boolean;
  device: string;
  devices: { id: string; label: string }[];
  onMic: (on: boolean) => void;
  onDevice: (id: string) => void;
}> = ({ input, error, micOn, recording, device, devices, onMic, onDevice }) =>
  micOn && micBlocked(error) && !input ? null : (
    <div className="toolbar input-strip">
      <select
        className="pill"
        value={devices.some((d) => d.id === device) ? device : ''}
        disabled={recording || micBlocked(error)}
        onChange={(e) => onDevice(e.target.value)}
        title={input?.label ? `Recording from ${input.label}` : 'The microphone takes record from'}
      >
        <option value="">System default microphone</option>
        {devices.map((d) => (
          <option key={d.id} value={d.id}>
            {d.label}
          </option>
        ))}
      </select>
      {input ? (
        <>
          <InputMeter meter={input.meter} />
          <ClipLight meter={input.meter} />
          <PeakReadout meter={input.meter} recording={recording} />
        </>
      ) : error ? null : micOn ? (
        <span className="hint">Opening the microphone…</span>
      ) : (
        <span className="hint">The meter is off. R still records, and shows the level while it does.</span>
      )}
      <span className="spacer" />
      {!(micOn && error) && <MicButton error={error} micOn={micOn} recording={recording} onMic={onMic} />}
    </div>
  );
