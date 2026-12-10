import React, { useEffect, useRef, useState } from 'react';
import { alignVO, readTranscript } from '../../../src/doc/align';
import { alignmentProblem, MAX_EXTRA } from '../../../src/doc/timing';
import { spokenText, voTokens } from '../../../src/doc/vo';
import { sceneVO, scenesOf } from '../../shared/script-md';
import { readKey, staleTake } from '../../shared/sync';
import { api, waitForJob, type TakeInfo } from '../api';
import { useEditor, queueVoiceResult, useStore } from '../store';
import type { LessonDoc } from '../../../src/doc/types';
import { askConfirm } from '../dialog';
import { Check, Field, IconDisclose, Num, tc, typing, useColumns } from '../ui';
import { atRisk, dropTake, keepTake, unsentTakes, type UnsentTake } from '../unsent-takes';
import { sceneSection } from '../vo-ops';
import { labelRoom } from '../label-rows';
import { cueGroups, cuePillText } from '../tracks';
import { loudest, takeTrouble } from '../take-check';
import { SoundDialog } from './SoundDialog';
import { beginVoiceJob, ownJobs, useVoiceJobs, USING, voiceJobs } from '../voice-jobs';
import { cueTip, cueWordOf } from '../vo/VoEditable';
import { audioInputs, dbLabel, levelVerdict, micProblem, openInput, resetMeter, type Input } from '../mic';
import type { Level } from '../../shared/level';
import { InputStrip, MicButton, newLive, RecWave, useTicks, type Live } from './InputStrip';
import { useWave } from '../wave';
import { colorToken, token } from '../tokens';

/**
 * Voiceover: read each scene's lines off a prompter, record takes in the
 * browser (or upload them), listen back, and put the best one in use. The take
 * in use is the one aligned: the scene's length becomes the take's length, and
 * its cues move to the words as actually spoken.
 */

/** "Take 3 · 10:31": numbered in the order they were recorded; the id is the recording time. */
const takeLabel = (takes: TakeInfo[], t: TakeInfo) => {
  const at = new Date(t.id.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, 'T$1:$2:$3.$4Z'));
  const today = at.toDateString() === new Date().toDateString();
  const when = today ? at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : at.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `Take ${takes.indexOf(t) + 1} · ${when}`;
};

/** A reason as a sentence on its own: a title. */
const sentence = (m: string) => `${m[0].toUpperCase()}${m.slice(1)}.`;

/** What the aligner warned about (words it couldn't find in the take), by video, scene and take, while the editor is open. */
const alignNotes = new Map<string, string[]>();
const noteKey = (lesson: string, scene: string, take: string | undefined) => `${lesson}/${scene}/${take ?? ''}`;
/** The loudest sample of each take saved while the editor is open, as it was recorded (before the VO chain), by noteKey. */
const takePeaks = new Map<string, number>();

/** The loudest sample in a recording or a file, or undefined if this browser can't decode it. */
const blobPeak = async (blob: Blob): Promise<number | undefined> => {
  try {
    const ctx = new AudioContext();
    // Closed whether or not the file decodes: a browser allows only a few open at once.
    const audio = await ctx.decodeAudioData(await blob.arrayBuffer()).finally(() => void ctx.close());
    return loudest(Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i)));
  } catch {
    return undefined;
  }
};

// The take's peaks (useWave) are shared with Stage's timeline: wave.ts.
export { useWave };

/** The speeds a take can be heard at. */
const RATES = [1, 1.25, 1.5, 2];

/** The cue pills' type, as Stage's timeline sets them (MultiTrack's CUE_FONT), and their padding either side. */
const CUE_FONT = '700 10px Figtree, system-ui, sans-serif';
const CUE_PAD = 14;
/** Cues this close in px share a pill, as on Stage's cues lane (MultiTrack's CUE_NEAR): nearer, even their dots would touch. */
const CUE_NEAR = 10;
let measurer: CanvasRenderingContext2D | null = null;
const measure = (s: string): number => {
  measurer ??= document.createElement('canvas').getContext('2d');
  if (!measurer) return s.length * 6;
  measurer.font = CUE_FONT;
  return measurer.measureText(s).width;
};

const Wave: React.FC<{ peaks: number[] | null; duration: number; time: number; marks: { t: number; label: string }[]; words: number[]; onSeek: (t: number) => void }> = ({
  peaks,
  duration,
  time,
  marks,
  words,
  onSeek,
}) => {
  const ref = useRef<HTMLCanvasElement>(null);
  // The wave's width in CSS px, for the cue pills over it.
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    setWidth(c.clientWidth);
    const ro = new ResizeObserver(() => setWidth(c.clientWidth));
    ro.observe(c);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const w = (c.width = c.clientWidth * devicePixelRatio);
    const h = (c.height = c.clientHeight * devicePixelRatio);
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, w, h);
    // Amber, as Stage's timeline draws the take: what has played full, what is still to come mixed back into the panel
    // (--wave-take). The cue lines as the timeline draws them (--cue-edge). Both mixes are the stylesheet's, worked out.
    const [wave, played0, word, cue, head, casing] = [
      colorToken('--wave-take', 'rgb(140, 108, 48)'),
      token('--accent', '#e5ad42'),
      token('--wave-word', 'rgba(239,235,227,0.18)'),
      colorToken('--cue-edge', 'rgb(129, 116, 152)'),
      token('--playhead', '#e5ad42'),
      token('--bg', '#131211'),
    ];
    if (peaks?.length) {
      const max = Math.max(0.05, ...peaks);
      // What has played is lighter than what is still to come, so the playhead reads at a glance.
      const played = (time / duration) * w;
      peaks.forEach((p, i) => {
        const x = (i / peaks.length) * w;
        const bh = (p / max) * h * 0.9;
        g.fillStyle = x < played ? played0 : wave;
        g.fillRect(x, (h - bh) / 2, Math.max(1, w / peaks.length - 0.5), bh);
      });
    }
    g.fillStyle = word;
    for (const t of words) g.fillRect((t / duration) * w, h - 8 * devicePixelRatio, 1, 8 * devicePixelRatio);
    // Each cue a thin line down the wave; its name is a pill in the row above (below).
    g.fillStyle = cue;
    for (const m of marks) g.fillRect((m.t / duration) * w, 0, 1 * devicePixelRatio, h);
    // The playhead in amber over an amber take: a 1px casing in the page's dark either side, so it reads on the wave.
    const dpr = devicePixelRatio;
    const px = Math.round((time / duration) * w);
    g.fillStyle = casing;
    g.fillRect(px - dpr, 0, 4 * dpr, h);
    g.fillStyle = head;
    g.fillRect(px, 0, 2 * dpr, h);
  }, [peaks, duration, time, marks, words]);
  // The pills on two rows, as Stage's cues lane sets them (tracks.ts): cues on one word, or a few px apart, share a pill
  // ("@attack +1"), a tight cluster pairs up, the first reading leftwards, and a pill with no room for "@a…" is a dot.
  const byLabel = React.useMemo(() => new Map(marks.map((m) => [m.label, m.t])), [marks]);
  const groups = React.useMemo(
    () => (duration && width ? cueGroups(marks.map((m) => ({ id: m.label, x: (m.t / duration) * width })), CUE_NEAR) : []),
    [marks, duration, width],
  );
  const room = React.useMemo(
    () => labelRoom(groups.map((g) => ({ x: g.x, w: measure(cuePillText(g.ids, Infinity, () => 0)) + CUE_PAD })), 4, 2, { flip: 2, max: width }),
    [groups, width],
  );
  const seek = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onSeek(((e.clientX - r.left) / r.width) * duration);
  };
  return (
    <div className="wave-box">
      {groups.length > 0 && (
        <div className="wave-cues" onClick={seek}>
          {groups.map((g, i) => {
            const text = cuePillText(g.ids, room.room[i] - CUE_PAD, measure);
            const t = byLabel.get(g.ids[0]) ?? 0;
            return (
              <span
                key={g.ids[0]}
                className="cue-mark wave-cue"
                style={{ left: g.x, ['--row' as string]: room.row[i] }}
                title={`${g.ids.map((c) => `@${c}`).join(', ')} · ${t.toFixed(1)}s. Click to play from here.`}
                // On the cue, not where the click fell in its 17px strip: the take plays from the cue's word.
                onClick={(e) => {
                  e.stopPropagation();
                  onSeek(t);
                }}
              >
                <span className={`pill${room.left[i] ? ' flip' : ''}${text ? '' : ' dot'}`}>{text}</span>
              </span>
            );
          })}
        </div>
      )}
      <canvas ref={ref} className="wave" onClick={seek} />
    </div>
  );
};

/** The Stop button's clock: it draws each of the recorder's frames itself, so the rest of the tab isn't drawn again for one. */
export const RecClock: React.FC<{ live: Live }> = ({ live }) => {
  useTicks(live.subs);
  return <>{live.elapsed.toFixed(1)}</>;
};

/** How loud a take was as recorded, before the chain levelled it: its peak, and a chip when the gain was wrong. */
export const TakeLevel: React.FC<{ level: Level }> = ({ level }) => {
  const v = levelVerdict(level.peak, level.clips);
  const why = `As recorded, before the VO chain: ${v.why}`;
  return (
    <>
      <span className="meta" title={why}>
        peak {dbLabel(level.peak)}
      </span>
      {(v.tone === 'warn' || v.tone === 'bad') && (
        <span className={`chip ${v.tone}`} title={why}>
          {v.word}
        </span>
      )}
    </>
  );
};

/** The video's scenes and where each one stands. Drawn again when a scene, the one open, a recording or the voice work under way changes (`jobs`), not as a take plays. */
const SceneList = React.memo(function SceneList(p: {
  scenes: ReturnType<typeof scenesOf>;
  lesson: LessonDoc;
  sceneId: string;
  recording: boolean;
  unsent: UnsentTake[];
  jobs: number;
  onPick: (id: string) => void;
}) {
  const { scenes, lesson, sceneId, recording, unsent, onPick } = p;
  return (
    <>
      <div className="list">
        {scenes.map((x) => {
          const sc = lesson.scenes[x.id];
          // A take of other words than the scene has now (a paragraph moved in or out since): it needs recording again.
          const stale = sc?.audio ? staleTake(sc.audio.read, sceneVO(x)) : null;
          return (
            <div key={x.id} className={`item${x.id === sceneId ? ' active' : ''}`} onClick={() => !recording && onPick(x.id)}>
              <span>{x.heading}</span>
              <span className="meta" title={stale ? sentence(stale) : undefined}>
                {/* What a scene is doing shows here too: at the mic, the last scene aligns while the next one records. */}
                {voiceJobs(lesson.id, x.id)[0] ??
                  (unsent.some((u) => u.scene === x.id)
                    ? '⚠ take not saved'
                    : !sc?.audio
                      ? '–'
                      : stale
                        ? '⚠ script changed'
                        : sc.timing.source === 'aligned'
                          ? '✓ aligned'
                          : sc.audio.words
                            ? '⚠ alignment rejected'
                            : '● recorded')}
              </span>
            </div>
          );
        })}
      </div>
      <div className="section hint" style={{ marginTop: 8 }}>
        {scenes.filter((x) => lesson.scenes[x.id]?.audio).length} of {scenes.length} recorded. Read in the voice you'll publish with; a phone-quality scratch take works for timing.
      </div>
    </>
  );
});

type PromptCue = { id: string; f?: number };

/**
 * The scene's lines on the prompter, a paragraph at a time: as a take plays, only the paragraph the lit word is in (or
 * leaves) is drawn again. A word clicked seeks to it, through one handler on its paragraph. A cue shows as Script mode
 * shows it, a dot in its word's purple highlight, its name and frame on hover; `cues` false hides them.
 */
export const Prompter = React.memo(function Prompter({
  vo,
  frames,
  cues: shown = true,
  spoken,
  lit,
  seekable,
  onSeek,
}: {
  vo: string;
  frames?: Record<string, number>;
  cues?: boolean;
  spoken: number;
  lit: boolean;
  seekable: boolean;
  onSeek: (i: number) => void;
}) {
  const { paras, cueAt, toks, text } = React.useMemo(() => {
    const text = spokenText(vo);
    const { toks, cues } = voTokens(vo);
    const cueAt = new Map<number, PromptCue[]>();
    for (const c of cues) cueAt.set(c.tok, [...(cueAt.get(c.tok) ?? []), { id: c.id, f: frames?.[c.id] }]);
    return { text, toks, cueAt, paras: text.split(/\n\n+/).map((p) => p.split(/\s+/).filter(Boolean)) };
  }, [vo, frames]);
  // As the take plays, the view follows the lit word: once it passes two thirds of the way down (or is out of view),
  // it goes back to a third of the way down, so the lines coming up are always there to read.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    const w = lit ? el?.querySelector('.spoken') : null;
    if (!el || !w) return;
    const r = w.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.top + (b.height * 2) / 3) el.scrollTo({ top: el.scrollTop + r.top - b.top - b.height / 3, behavior: 'smooth' });
  }, [spoken, lit]);
  let k = 0;
  return (
    <div ref={box} className={`prompter${shown ? '' : ' cues-hidden'}`}>
      {paras.map((words, i) => {
        const start = k;
        k += words.length;
        // Every value of `spoken` before this paragraph, or after it, draws it the same: one each, so it isn't drawn again.
        const here = Math.min(Math.max(spoken, start - 2), start + words.length - 1);
        return <PromptPara key={i} words={words} start={start} cueAt={cueAt} spoken={here} lit={lit} seekable={seekable} onSeek={onSeek} />;
      })}
      {!text && <div className="hint">No VO in this scene.</div>}
      {toks.length !== k && <div className="hint">({toks.length} words)</div>}
    </div>
  );
});

export const PromptPara = React.memo(function PromptPara(p: {
  words: string[];
  start: number;
  cueAt: Map<number, PromptCue[]>;
  spoken: number;
  lit: boolean;
  seekable: boolean;
  onSeek: (i: number) => void;
}) {
  const { words, start, cueAt, spoken, lit, seekable, onSeek } = p;
  return (
    <p
      onClick={(e) => {
        // The word's own span, or its cue highlight or dot inside it.
        const w = ((e.target as HTMLElement).closest?.('[data-w]') as HTMLElement | null)?.dataset.w;
        if (w !== undefined) onSeek(Number(w));
      }}
    >
      {words.map((w, j) => {
        const idx = start + j;
        const cues = cueAt.get(idx);
        const hl = cues && cueWordOf(w);
        return (
          <span key={j} data-w={idx} className={idx <= spoken ? 'past' : idx === spoken + 1 && lit ? 'spoken' : ''} style={{ cursor: seekable ? 'pointer' : undefined }}>
            {cues && hl ? (
              <>
                {/* One dot however many cues the word has (two read as a typo); the tip counts and names them. */}
                <span className="cueword" data-tip={cues.length > 1 ? `${cues.length} cues\n${cueTip(cues)}` : cueTip(cues)}>
                  <span className="cuechip mark" />
                  {hl}
                </span>
                {w.slice(hl.length)}
              </>
            ) : (
              w
            )}{' '}
          </span>
        );
      })}
    </p>
  );
});

export const VoiceMode: React.FC = () => {
  const cols = useColumns('voice');
  const s = useEditor();
  const lesson = s.doc.lesson;
  const sec = sceneSection(s.doc.script, s.sceneId);
  const scene = lesson && s.sceneId ? lesson.scenes[s.sceneId] : undefined;
  const [recording, setRecording] = useState(false);
  const jobs = useVoiceJobs();
  const [time, setTime] = useState(0);
  // How fast the take plays, for checking one quickly. Not the take's: it is set again on each take loaded.
  const [rate, setRate] = useState(1);
  // The player is sounding: a take row's ▶ pauses the take being heard rather than starting it over.
  const [sounding, setSounding] = useState(false);
  const [autoAlign, setAutoAlign] = useState(() => localStorage.getItem('vo-studio.autoAlign') !== '0');
  // Cues shown on the prompter, or hidden so it reads as plain text: a viewing choice, kept for this browser only.
  const [showCues, setShowCues] = useState(() => localStorage.getItem('vo-studio.voiceCues') !== '0');
  const rec = useRef<{ mr: MediaRecorder; input: Input; chunks: Blob[]; t0: number; live: Live } | null>(null);
  // The microphone: open while this tab is, unless turned off here (kept for this browser), on the one picked. A take
  // records from it and keeps it open until the take stops.
  const [micOn, setMicOn] = useState(() => localStorage.getItem('vo-studio.mic') !== '0');
  const [device, setDevice] = useState(() => localStorage.getItem('vo-studio.micDevice') ?? '');
  const [input, setInput] = useState<Input | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [devices, setDevices] = useState<{ id: string; label: string }[]>([]);
  // `gen`: bumped whenever the input closes, so one still opening then is closed as it arrives.
  const mic = useRef({ input: null as Input | null, opening: null as Promise<Input> | null, gen: 0, alive: true, on: micOn, device });
  mic.current.on = micOn;
  /** Close the input (or the one opening). */
  const shutInput = (i: Input | null = mic.current.input) => {
    const m = mic.current;
    if (!i || i === m.input) {
      m.gen++;
      m.opening = null;
      m.input = null;
      setInput(null);
    }
    i?.close();
  };
  /** The input open now, or opened: one at a time, however many ask while it opens. */
  const ensureInput = (): Promise<Input> => {
    const m = mic.current;
    if (m.input) return Promise.resolve(m.input);
    if (m.opening) return m.opening;
    const gen = m.gen;
    const p: Promise<Input> = openInput(m.device).then(
      (i) => {
        if (m.opening === p) m.opening = null;
        // Closed, or another microphone picked, while it opened.
        if (gen !== m.gen || !m.alive) {
          i.close();
          throw new Error('it was closed as it opened');
        }
        m.input = i;
        i.onEnded = () => {
          shutInput(i);
          setMicError('The microphone went away (unplugged?). Pick it again, or another.');
        };
        setInput(i);
        setMicError(null);
        // Named only once one is allowed.
        void audioInputs().then(setDevices, () => undefined);
        return i;
      },
      (e) => {
        if (m.opening === p) m.opening = null;
        if (gen === m.gen && m.alive) setMicError(micProblem(e));
        throw e;
      },
    );
    m.opening = p;
    return p;
  };
  const pickDevice = (id: string) => {
    setDevice(id);
    localStorage.setItem('vo-studio.micDevice', id);
    mic.current.device = id;
    if (mic.current.input?.recording) return;
    shutInput();
    if (micOn) void ensureInput().catch(() => undefined);
  };
  const audio = useRef<HTMLAudioElement>(null);
  const script = s.doc.script;
  const scenes = React.useMemo(() => (script ? scenesOf(script) : []), [script]);
  // Every take of this scene (null until they come, never another scene's), and the one being listened to (null: the
  // one in use).
  const [fetched, setFetched] = useState<{ of: string; takes: TakeInfo[] } | null>(null);
  const [takesRev, setTakesRev] = useState(0);
  const [audition, setAudition] = useState<string | null>(null);
  // The Sound dialog, and how many times its Apply has made takes again: the files change under the same names.
  const [soundOpen, setSoundOpen] = useState(false);
  const [soundRev, setSoundRev] = useState(0);
  const playOnLoad = useRef<number | null>(null);
  const lessonKey = lesson?.id;
  const sceneKey = s.sceneId;
  const inUseKey = scene?.audio ? (scene.audio.take ?? scene.audio.duration) : null;
  const takesOf = `${lessonKey}/${sceneKey}`;
  const takes = fetched?.of === takesOf ? fetched.takes : null;
  // Bumped whenever the scene changes or the tab closes: a microphone that answers after that is shut, not recorded.
  const session = useRef(0);
  useEffect(() => {
    setAudition(null);
    setTime(0);
    const mine = ++session.current;
    // Leaving mid-take (another tab, Back, another video) ends the take and keeps it, rather than leave the microphone open.
    return () => {
      if (session.current === mine) session.current++;
      const r = rec.current;
      if (!r) return;
      rec.current = null;
      r.mr.stop();
      setRecording(false);
      useStore.getState().flash('Recording stopped. The take is saved to the scene it was recorded for.');
    };
  }, [lessonKey, sceneKey]);
  // The microphone opens with the tab and closes when it goes or is turned off. A take recording from it then closes it as it stops.
  useEffect(() => {
    localStorage.setItem('vo-studio.mic', micOn ? '1' : '0');
    if (micOn) void ensureInput().catch(() => undefined);
    else if (!mic.current.input?.recording) shutInput();
  }, [micOn]);
  useEffect(() => {
    const m = mic.current;
    m.alive = true;
    const md = globalThis.navigator?.mediaDevices;
    const list = () => void audioInputs().then(setDevices, () => undefined);
    list();
    md?.addEventListener?.('devicechange', list);
    return () => {
      m.alive = false;
      md?.removeEventListener?.('devicechange', list);
      if (!m.input?.recording) shutInput();
    };
  }, []);
  // Keys for a recording session: R records and stops, Space plays the take, up and down change scene.
  const keys = useRef<{ rec: () => void; play: () => void; scene: (d: number) => void } | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !keys.current) return;
      // By App's rule: a ticked checkbox keeps only its Space, so R and the arrows still work after one.
      if (typing(e)) return;
      // A dialog takes its own keys: no take starts or plays behind "Delete take?".
      if (document.querySelector('.modal-back')) return;
      const toggle = e.key === 'r' || e.key === 'R' || e.key === ' ';
      // A held key's repeats toggle nothing: holding R would start and stop a take on every repeat.
      if (toggle && e.repeat) return e.preventDefault();
      if (e.key === 'r' || e.key === 'R') keys.current.rec();
      else if (e.key === ' ') keys.current.play();
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') keys.current.scene(e.key === 'ArrowDown' ? 1 : -1);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (!lessonKey || !sceneKey) return setFetched(null);
    let dead = false;
    const of = `${lessonKey}/${sceneKey}`;
    api
      .takes(lessonKey, sceneKey)
      .then((r) => !dead && setFetched({ of, takes: r.takes }))
      .catch(() => !dead && setFetched({ of, takes: [] }));
    return () => {
      dead = true;
    };
  }, [lessonKey, sceneKey, takesRev, inUseKey]);
  // Whether each aligned take's alignment would be used against the script as it is now, and if not why: a take that
  // matches too little, or still has a paragraph moved out of the scene, says so before it is picked, not only once in use.
  // `extra`: it has a line the script doesn't, which the forced aligner can't place, so aligning it again would only hide it.
  const [verdicts, setVerdicts] = useState<Record<string, { problem: string | null; unreadable?: boolean; extra?: boolean }>>({});
  const voText = sec ? sceneVO(sec) : '';
  useEffect(() => {
    let dead = false;
    const toks = voTokens(voText).toks;
    void Promise.all(
      (takes ?? [])
        .filter((t) => t.aligned)
        .map(async (t) => {
          try {
            const words = readTranscript(await (await fetch(`/${t.src.replace(/\.m4a$/, '.words.json')}`, { cache: 'no-cache' })).json());
            const aligned = alignVO(toks, words);
            return [t.id, { problem: alignmentProblem(aligned), extra: (aligned?.extra.length ?? 0) > MAX_EXTRA }] as const;
          } catch {
            // A words file that can't be fetched or read isn't shown as a good alignment.
            return [t.id, { problem: null, unreadable: true }] as const;
          }
        }),
    ).then((r) => !dead && setVerdicts(Object.fromEntries(r)));
    return () => {
      dead = true;
    };
  }, [takes, voText]);
  // Recordings of this video the server doesn't have yet (an upload failed, or the page went before it finished).
  const [unsent, setUnsent] = useState<UnsentTake[]>([]);
  const [unsentRev, setUnsentRev] = useState(0);
  useEffect(() => {
    if (!lessonKey) return setUnsent([]);
    let dead = false;
    void unsentTakes(lessonKey).then((u) => !dead && setUnsent(u));
    return () => {
      dead = true;
    };
  }, [lessonKey, unsentRev]);
  const heard = audition ? takes?.find((t) => t.id === audition && !(scene?.audio && t.current)) : undefined;
  const heardUrl = heard ? `/${heard.src}` : scene?.audio ? `/${scene.audio.src}${scene.audio.take ? `?take=${scene.audio.take}` : ''}` : undefined;
  const playUrl = heardUrl && soundRev ? `${heardUrl}${heardUrl.includes('?') ? '&' : '?'}sound=${soundRev}` : heardUrl;
  const peaks = useWave(playUrl);

  useEffect(() => localStorage.setItem('vo-studio.autoAlign', autoAlign ? '1' : '0'), [autoAlign]);
  useEffect(() => localStorage.setItem('vo-studio.voiceCues', showCues ? '1' : '0'), [showCues]);
  // Set again below once there is a scene to record; until then the keys do nothing (never an old scene's handlers).
  keys.current = null;
  const starting = useRef(false);
  /** The unseen file input the Upload… button opens. */
  const uploadInput = useRef<HTMLInputElement>(null);
  // A word clicked on the prompter seeks to it: one handler for every render, so the prompter isn't drawn again for a new one.
  const seekRef = useRef<(i: number) => void>(() => undefined);
  const onSeek = React.useCallback((i: number) => seekRef.current(i), []);

  if (!lesson || !sec || !scene || !s.sceneId) return <div className="empty">Open a video and pick a scene.</div>;
  const sceneId = s.sceneId;
  const lessonId = lesson.id;
  const vo = sceneVO(sec);
  const wordCount = voTokens(vo).toks.length;
  /** Why take `t` can't be a reading of the scene (silent, too short), or null. Silence is known for a take saved while the
   * editor is open, and for the one playing, from its waveform. */
  const troubleOf = (t: TakeInfo) => {
    const playing = (heard ? heard.id === t.id : inUse(t)) && peaks?.length ? Math.max(...peaks) : undefined;
    return takeTrouble(t.duration, wordCount, t.level?.peak ?? takePeaks.get(noteKey(lessonId, sceneId, t.id)) ?? playing);
  };
  const text = spokenText(vo);
  const fps = lesson.fps;
  // Frames before the take starts, as the scene plays it: its own lead, or the transition into it when that is longer.
  const lead = scene.timing.lead ?? scene.lead ?? 0;
  // This scene's voice work under way, if any: it holds this scene's take buttons, never recording.
  const busy = voiceJobs(lessonId, sceneId)[0] ?? null;
  const begin = (what: string) => beginVoiceJob(lessonId, sceneId, what);
  /** Whether this scene is still the one open. Work that finishes after another scene was opened says which scene it was for. */
  const here = () => useStore.getState().lessonId === lessonId && useStore.getState().sceneId === sceneId;
  const named = () => (here() ? '' : ` (${sec.heading})`);

  const align = async (take = scene.audio?.take) => {
    if (!s.alignerReady) return s.flash('The aligner is not installed: run `npx vo-studio aligner install`, then reload this page. See docs/aligner.md.');
    const end = begin('Aligning…');
    try {
      const job = await api.align(lessonId, sceneId, text, take);
      ownJobs.add(job.id);
      s.trackJob(job);
      const done = await waitForJob(job.id, (j) => s.trackJob(j));
      // The aligner's own error line leads the job's error: say that, not the lines after it.
      if (done.status !== 'done' || !done.result?.words) throw new Error((done.error ?? 'alignment failed').split('\n')[0].replace(/^align: error: /, ''));
      setTakesRev((r) => r + 1);
      // The take as the server has it: the one asked for, or, if that one is gone from takes/, the scene's file under its new id.
      const aligned = done.result.take ?? take;
      const warnings = done.warnings ?? [];
      alignNotes.set(noteKey(lessonId, sceneId, aligned), warnings);
      if (!done.result.current) return s.flash(`Aligned${named()}, but another take went into use meanwhile; that one keeps its timing.`);
      const words = readTranscript(await (await fetch(`/${done.result.words}`, { cache: 'no-cache' })).json());
      const wordsFile = done.result.words;
      // Applied to the video it was run for, now or when it is next open; never to another video's scene of the same id,
      // and only while the take it was run on is still in use.
      queueVoiceResult(lessonId, (st) => {
        const sc = st.doc.lesson?.scenes[sceneId];
        if (!sc?.audio || (sc.audio.take !== take && sc.audio.take !== aligned)) return;
        st.setTake(sceneId, { ...sc.audio, ...(aligned ? { take: aligned } : {}), words: wordsFile }, words);
        // A take that doesn't match the script stays timed by its length: say so, not "aligned".
        const t = useStore.getState().doc.lesson?.scenes[sceneId]?.timing;
        // A silent or near-empty take matches next to nothing: say that rather than only a rate.
        const was = takes?.find((x) => x.id === take || x.id === aligned);
        const trouble = was && troubleOf(was);
        if (t?.source !== 'aligned')
          st.flash(`Alignment not used${named()}: ${trouble ? `the take ${trouble.why}, so ` : ''}${t?.problems?.[0] ?? 'the take matches too little of the script'}`);
        else st.flash(`Aligned${named()}: cues now land on the words as spoken.${warnings.length ? ` The aligner warned: ${warnings[0]}` : ''}`);
      });
    } catch (e) {
      s.flash(`Alignment${named()}: ${(e as Error).message}`);
    } finally {
      end();
    }
  };

  /** Time the scene to a take. A take aligned before brings its alignment; one that wasn't is aligned now if that's on. */
  const use = async (take: string) => {
    const end = begin(USING);
    try {
      const res = await api.useTake(lessonId, sceneId, take);
      // The take is in use on disk now: an alignment that won't read leaves it timed by its length, not the old take in use.
      let wordsFile = res.words;
      let words = null;
      try {
        if (wordsFile) words = readTranscript(await (await fetch(`/${wordsFile}`, { cache: 'no-cache' })).json());
      } catch {
        wordsFile = undefined;
      }
      const unreadable = !!verdicts[take]?.unreadable || (!!res.words && !wordsFile);
      // Out of the undo history: the files on disk are this take's now, whatever is undone.
      queueVoiceResult(lessonId, (st) =>
        st.setTake(sceneId, { src: res.src, duration: res.duration, take: res.take, ...(res.read ? { read: res.read } : {}), ...(wordsFile ? { words: wordsFile } : {}) }, words),
      );
      if (here()) {
        setAudition(null);
        setTime(0);
      }
      setTakesRev((r) => r + 1);
      end();
      if (!wordsFile && autoAlign && s.alignerReady) await align(take);
      else if (unreadable) s.flash(`That take's alignment couldn't be read${named()}, so the scene is timed by the take's length. Press Align to redo it.`);
    } catch (e) {
      s.flash(`Take${named()}: ${(e as Error).message}`);
    } finally {
      end();
    }
  };

  /**
   * Send a take to the server. A recording (`kept`) stays in this browser until the server has it, with what the VO
   * read as it was recorded; a file is taken as reading the VO as it is now.
   */
  const upload = async (blob: Blob, kept?: UnsentTake, meterPeak?: number) => {
    const key = kept?.key ?? `file:${Date.now()}`;
    atRisk.uploading.add(key);
    const end = begin('Saving the take…');
    setUnsentRev((r) => r + 1);
    let t: TakeInfo;
    try {
      t = await api.uploadAudio(lessonId, sceneId, blob, kept ? kept.read : readKey(vo));
      if (kept) await dropTake(kept.key);
    } catch (e) {
      const why = (e as Error).message;
      if (kept) await keepTake({ ...kept, error: why });
      s.flash(kept ? `Upload${named()}: ${why}. The recording is kept in this browser: Retry or Download it under the prompter.` : `Upload${named()}: ${why}`);
      return;
    } finally {
      atRisk.uploading.delete(key);
      setUnsentRev((r) => r + 1);
      end();
    }
    setTakesRev((r) => r + 1);
    // As recorded, before the VO chain levels it: as the server measured it, else decoded here, else what the meter saw.
    const peak = t.level?.peak ?? (await blobPeak(blob)) ?? meterPeak;
    if (peak !== undefined) takePeaks.set(noteKey(lessonId, sceneId, t.id), peak);
    const trouble = takeTrouble(t.duration, wordCount, peak);
    // A scene's first take goes straight into use, unless it can't be a reading (an R pressed twice, a muted microphone).
    // After that the one in use stays until you pick another, unless it reads other words than the scene has now
    // ("script changed"): a take of these words replaces it. The scene as it is now: with R free, a take recorded just
    // before this one may have gone into use (or be going) meanwhile.
    const st = useStore.getState();
    const now = st.lessonId === lessonId ? st.doc.lesson?.scenes[sceneId] : scene;
    const outread = !!now?.audio && !!staleTake(now.audio.read, vo) && !staleTake(t.read, vo);
    const first = (!now?.audio || outread) && !voiceJobs(lessonId, sceneId).includes(USING);
    if (first && !trouble) return await use(t.id);
    if (here()) {
      setAudition(t.id);
      setTime(0);
    }
    if (trouble)
      return s.flash(`Take saved${here() ? '' : ` for ${sec.heading}`}, but it ${trouble.why}, so it ${first ? "isn't put" : "isn't"} in use. Record again, or Use it if it is right.`);
    if (!here()) return s.flash(`Take saved for ${sec.heading}. Listen to it there, and Use it to time that scene to it.`);
    s.flash('Take saved. Listen to it here, and Use it to time the scene to it.');
  };

  const download = (u: UnsentTake) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(u.blob);
    const ext = u.blob.type.includes('ogg') ? 'ogg' : u.blob.type.includes('mp4') ? 'm4a' : 'webm';
    a.download = `${u.lesson}-${u.scene}-${new Date(u.at).toISOString().replace(/[:.]/g, '-')}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  };

  const forget = async (u: UnsentTake) => {
    if (!(await askConfirm('Delete this recording?', { message: 'It never reached the server, so this is the only copy. Download it first to keep it.', ok: 'Delete', danger: true }))) return;
    await dropTake(u.key);
    setUnsentRev((r) => r + 1);
  };

  const discard = async (t: TakeInfo, label: string) => {
    if (!(await askConfirm(`Delete ${label}?`, { message: `The recording is deleted from public/vo/${lessonId}/takes. This cannot be undone.`, ok: 'Delete', danger: true }))) return;
    try {
      await api.deleteTake(lessonId, sceneId, t.id);
      if (audition === t.id) setAudition(null);
      setTakesRev((r) => r + 1);
    } catch (e) {
      s.flash(`Take: ${(e as Error).message}`);
    }
  };

  /** Listen to a take from `at` seconds: another take, or (null) the one in use. */
  const listen = (take: string | null, at = 0) => {
    const same = (take ?? null) === (heard?.id ?? null);
    if (!same) {
      playOnLoad.current = at;
      setAudition(take);
      setTime(at);
      return;
    }
    if (!audio.current) return;
    audio.current.currentTime = at;
    setTime(at);
    void audio.current.play();
  };

  const start = async () => {
    // A second press while the microphone is still being asked for would open a second stream nothing stops.
    if (starting.current || rec.current) return;
    starting.current = true;
    atRisk.starting++;
    const asked = session.current;
    // What it reads: the VO as the take starts, not as it is when the upload lands.
    const read = readKey(vo);
    let opened: Input | undefined;
    try {
      const i = (opened = await ensureInput());
      if (session.current !== asked) {
        if (!mic.current.on) shutInput(i);
        return;
      }
      // Uncompressed where the browser can (Chromium), so the VO chain works on what the mic heard. Opus elsewhere.
      const mime = ['audio/webm;codecs=pcm', 'audio/webm;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
      const mr = new MediaRecorder(i.stream, mime ? { mimeType: mime, audioBitsPerSecond: 192000 } : undefined);
      const chunks: Blob[] = [];
      const live = newLive();
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.onstop = () => {
        i.onFrame = null;
        i.recording = false;
        // Opened for this take only (the meter is off), or the tab went while it recorded.
        if (!mic.current.alive || !mic.current.on) shutInput(i);
        // The microphone went mid-take, and the recorder stopped by itself.
        if (rec.current?.mr === mr) {
          rec.current = null;
          setRecording(false);
        }
        const at = Date.now();
        const kept: UnsentTake = { key: `${lessonId}/${sceneId}/${at}`, lesson: lessonId, scene: sceneId, at, read, blob: new Blob(chunks, { type: mr.mimeType || 'audio/webm' }) };
        // The loudest the meter saw, for a recording this browser can't decode again to check it isn't silent. Unknown
        // until the meter has run a frame: a take recorded with the tab hidden (no frames) is not called silent for it.
        const meterPeak = live.frames ? live.peak : undefined;
        // Into this browser's keeping before it is sent, so a failed upload or a reload can't lose it.
        void keepTake(kept).then(() => {
          atRisk.recording--;
          return upload(kept.blob, kept, meterPeak);
        });
      };
      const t0 = performance.now();
      // The readout and the clip light are this take's from here.
      resetMeter(i.meter);
      i.onFrame = () => {
        live.elapsed = (performance.now() - t0) / 1000;
        live.peak = Math.max(live.peak, i.meter.peak);
        live.frames++;
        live.ts.push(live.elapsed);
        live.ps.push(i.meter.peak);
        live.cs.push(i.meter.clipping);
        live.subs.forEach((f) => f());
      };
      mr.start(250);
      i.recording = true;
      atRisk.recording++;
      rec.current = { mr, input: i, chunks, t0, live };
      setRecording(true);
      // The player goes while a take records, so a take it was playing never says it paused.
      setSounding(false);
    } catch (e) {
      // A recorder that failed to start leaves nothing open behind it but the meter's microphone.
      if (opened && !opened.recording) {
        opened.onFrame = null;
        if (!mic.current.on) shutInput(opened);
      }
      s.flash(micProblem(e));
    } finally {
      starting.current = false;
      atRisk.starting--;
    }
  };

  const stop = () => {
    if (!rec.current) return;
    rec.current.mr.stop();
    rec.current = null;
    setRecording(false);
  };

  keys.current = {
    // Nothing another scene is doing holds R: its take saves and aligns on its own.
    rec: () => (recording ? stop() : text ? void start() : s.flash('This scene has no VO to record.')),
    play: () => {
      const a = audio.current;
      if (!a || recording) return;
      if (a.paused) void a.play();
      else a.pause();
    },
    scene: (d) => {
      if (recording || starting.current) return;
      const i = scenes.findIndex((x) => x.id === sceneId);
      const next = scenes[i + d];
      if (next) s.setScene(next.id);
    },
  };

  // Which word is being spoken, for the prompter highlight.
  const wordFrames = scene.timing.wordFrames ?? [];
  const playFrame = Math.round(time * fps) + lead;
  let spoken = -1;
  const hearingInUse = !!scene.audio && !heard;
  if (hearingInUse && time > 0) wordFrames.forEach((f, i) => f <= playFrame && (spoken = i));
  seekRef.current = (i: number) => {
    const f = wordFrames[i];
    if (f === undefined || !scene.audio) return;
    const t = Math.max(0, (f - lead) / fps);
    if (heard) return listen(null, t);
    if (!audio.current) return;
    audio.current.currentTime = t;
    setTime(t);
  };
  const live = rec.current?.live;
  const duration = heard?.duration ?? scene.audio?.duration ?? 1;
  // Two takes alike to the byte (a recording sent twice) are both current to the server: the one the scene names is in use.
  const namedTake = takes?.find((t) => t.current && t.id === scene.audio?.take);
  const inUse = (t: TakeInfo) => !!scene.audio && t.current && (!namedTake || t === namedTake);
  /** An aligned take whose alignment its scene isn't timed to, or wouldn't be in use: it doesn't match the script. */
  const loose = (t: TakeInfo) => (inUse(t) ? scene.timing.source !== 'aligned' : !!verdicts[t.id]?.problem || unreadable(t));
  const unreadable = (t: TakeInfo) => !!verdicts[t.id]?.unreadable;
  const inUseTake = takes?.find(inUse);
  // Aligning a take that still holds a line the scene no longer has would wipe the warning and keep the line playing.
  const alignHides = !!inUseTake && !!verdicts[inUseTake.id]?.extra;

  return (
    <div className={`workspace three${cols.className}`} style={cols.style}>
      <div className="panel">
        <h3>Scenes</h3>
        <SceneList scenes={scenes} lesson={lesson} sceneId={sceneId} recording={recording} unsent={unsent} jobs={jobs} onPick={s.setScene} />
      </div>
      <div className="center">
        <div className="toolbar">
          {!recording ? (
            <button className="primary" onClick={start} disabled={!text} title="Record a take of this scene (R)">
              <span className="rec" /> Record take
            </button>
          ) : (
            <button className="primary" onClick={stop}>
              ■ Stop{live && <> (<RecClock live={live} />s)</>}
            </button>
          )}
          {/* On air: the record dot pulses for as long as the take runs. */}
          {recording && <span className="rec live" title="Recording" />}
          {/* A button, reached with Tab as the others are, over the unseen file input. */}
          <input ref={uploadInput} type="file" accept="audio/*" hidden onChange={(e) => {
              const file = e.target.files?.[0];
              // Emptied, so the same file chosen again is a change too.
              e.target.value = '';
              if (file) void upload(file);
            }}
          />
          <button onClick={() => uploadInput.current?.click()} title="Upload a take of this scene from a file">
            Upload…
          </button>
          <button
            onClick={() => void align()}
            disabled={!scene.audio || !!busy || recording || !s.alignerReady || alignHides}
            title={
              !s.alignerReady
                ? 'The aligner is not installed: npx vo-studio aligner install (docs/aligner.md)'
                : alignHides
                  ? "The take in use has words the script doesn't (a line moved out of the scene): aligning it again would only hide them. Record the scene again, or put the line back."
                  : 'Run the forced aligner on the take in use'
            }
          >
            Align
          </button>
          <span className="auto-align" title={s.alignerReady ? 'Align a take as soon as it goes into use' : 'The aligner is not installed: npx vo-studio aligner install (docs/aligner.md)'}>
            <Check label="Auto-align" value={autoAlign && s.alignerReady} onChange={setAutoAlign} disabled={!s.alignerReady} />
          </span>
          <button className="fx-btn" onClick={() => setSoundOpen(true)} disabled={recording} title="VO processing: presets and effects" aria-label="Effects">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
              <circle cx="16" cy="6" r="2" />
              <circle cx="10" cy="12" r="2" />
              <circle cx="18" cy="18" r="2" />
            </svg>
            <span className="fx-label">Effects…</span>
          </button>
          <button
            className={`toggle${showCues ? ' on' : ''}`}
            aria-pressed={showCues}
            title={showCues ? 'Hide the cues: the prompter reads as plain text. They stay in the script.' : 'Show the cues: each cue word in purple, its name and frame on hover.'}
            onClick={() => setShowCues(!showCues)}
          >
            Cues {showCues ? 'on' : 'off'}
          </button>
          <span className="spacer" />
          {/* The keys (R, Space, ↑ ↓) are in the shortcuts list (?). */}
          {busy && <span className="save saving">{busy}</span>}
          {/* On, but the browser or the system won't give it: its state once, here, the reason in its title. */}
          {micOn && micError && <MicButton error={micError} micOn={micOn} recording={recording} onMic={setMicOn} />}
        </div>
        <InputStrip
          input={input}
          error={micError}
          micOn={micOn}
          recording={recording}
          device={device}
          devices={devices}
          onMic={setMicOn}
          onDevice={pickDevice}
        />
        <Prompter vo={vo} frames={scene.timing.frames} cues={showCues} spoken={spoken} lit={hearingInUse && time > 0} seekable={!!scene.audio} onSeek={onSeek} />
        {recording && live && (
          <div className="rec-wave-box">
            <RecWave live={live} />
          </div>
        )}
        {unsent.some((u) => u.scene === sceneId) && (
          <div className="takes" style={{ borderTop: '1px solid var(--line)', background: 'var(--panel)', padding: 8 }}>
            {unsent
              .filter((u) => u.scene === sceneId)
              .map((u) => {
                const sending = atRisk.uploading.has(u.key);
                return (
                  <div key={u.key} className="take">
                    <span className="chip bad">not saved</span>
                    <span>
                      Recorded {new Date(u.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {Math.max(1, Math.round(u.blob.size / 1024))} KB
                    </span>
                    <span className="meta" style={{ whiteSpace: 'normal' }}>
                      {sending ? 'saving…' : u.error ? `Upload failed: ${u.error}` : 'Kept in this browser; the server does not have it yet.'}
                    </span>
                    <span className="spacer" />
                    <button className="small" disabled={sending || recording} onClick={() => void upload(u.blob, u)} title="Send it to the server again">
                      Retry
                    </button>
                    <button className="small" onClick={() => download(u)} title="Save the recording as a file">
                      Download
                    </button>
                    <button className="small danger" disabled={sending} onClick={() => void forget(u)} title="Delete this recording">
                      ×
                    </button>
                  </div>
                );
              })}
          </div>
        )}
        {/* Not while recording: nothing in it can be used then, and the prompter has the room. */}
        {!recording && (scene.audio || !!takes?.length) && (
          <div style={{ borderTop: '1px solid var(--line)', background: 'var(--panel)', padding: 8 }}>
            {!!takes?.length && (
              <div className="takes">
                {takes.map((t) => {
                  const label = takeLabel(takes, t);
                  const on = heard ? heard.id === t.id : inUse(t);
                  // The take in the player: ❚❚ pauses it and ▶ carries on from there, as Space does. Any other starts from the top.
                  const hearing = on && !!audio.current;
                  return (
                    <div key={t.id} className={`take${on ? ' on' : ''}`}>
                      <button
                        className="linkish"
                        onClick={() => {
                          const a = audio.current;
                          if (hearing && a && !a.paused) a.pause();
                          else if (hearing && a && !a.ended && a.currentTime > 0) void a.play();
                          else listen(inUse(t) ? null : t.id);
                        }}
                        title={hearing && sounding ? 'Pause this take' : 'Listen to this take'}
                      >
                        {/* A chevron, not a second ▶ over the player's: the take in the player is lit, the others open in it. */}
                        <IconDisclose open={on} />
                        {label}
                      </button>
                      <span className="meta">{t.duration.toFixed(1)}s</span>
                      {t.level && <TakeLevel level={t.level} />}
                      {troubleOf(t) && (
                        <span className="chip warn" title={`This take ${troubleOf(t)!.why}.`}>
                          {troubleOf(t)!.chip}
                        </span>
                      )}
                      {staleTake(t.read, vo) && (
                        <span className="chip warn" title={sentence(staleTake(t.read, vo)!)}>
                          script changed since this take
                        </span>
                      )}
                      {/* An alignment its scene isn't (or wouldn't be) timed to: it doesn't match the script. */}
                      {t.aligned &&
                        (loose(t) ? (
                          <span
                            className="chip warn"
                            title={
                              unreadable(t)
                                ? `Its alignment file couldn't be read: ${inUse(t) ? '' : 'put it in use and '}press Align to redo it`
                                : inUse(t)
                                  ? scene.audio?.words
                                    ? `Aligned, but ${verdicts[t.id]?.problem ?? "it doesn't match the script"}, so the scene is timed by the take's length`
                                    : "Aligned, but the scene isn't timed to it yet: press Align"
                                  :`Aligned, but ${verdicts[t.id]?.problem}: in use, the scene would be timed by the take's length`
                            }
                          >
                            {unreadable(t) ? 'alignment unreadable' : 'alignment not used'}
                          </span>
                        ) : (
                          <span className="chip">aligned</span>
                        ))}
                      <span className="spacer" />
                      {inUse(t) ? (
                        <span className="chip good">in use</span>
                      ) : (
                        <>
                          <button className="small" disabled={!!busy || recording} onClick={() => void use(t.id)} title="Time the scene to this take">
                            Use
                          </button>
                          {(!t.current || (!!scene.audio && !!namedTake)) && !s.locked && (
                            <button className="small danger" disabled={!!busy || recording} onClick={() => void discard(t, label)} title="Delete this take">
                              ×
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {playUrl && (
              <>
                {/* The take in use says so by its badge; only another one heard needs a word. */}
                {heard && (
                  <div className="hint" style={{ margin: '6px 0 4px' }}>
                    Listening to {takeLabel(takes!, heard)}. The scene stays timed to {inUseTake ? takeLabel(takes!, inUseTake) : 'the take in use'} until you Use this one.
                  </div>
                )}
                <audio
                  ref={audio}
                  src={playUrl}
                  onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
                  onPlay={() => setSounding(true)}
                  onPause={() => setSounding(false)}
                  onEmptied={() => setSounding(false)}
                  onSeeked={(e) => setTime(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => {
                    e.currentTarget.playbackRate = rate;
                    const at = playOnLoad.current;
                    if (at === null) return;
                    playOnLoad.current = null;
                    e.currentTarget.currentTime = at;
                    void e.currentTarget.play();
                  }}
                />
                <div className="take-transport">
                  <button
                    className="small play"
                    disabled={recording}
                    onClick={() => keys.current?.play()}
                    title={sounding ? 'Pause (Space)' : 'Play (Space)'}
                    aria-label={sounding ? 'Pause' : 'Play'}
                  >
                    {sounding ? '❚❚' : '▶'}
                  </button>
                  <button
                    className="small ghost"
                    onClick={() => {
                      const a = audio.current;
                      if (!a) return;
                      a.currentTime = Math.max(0, a.currentTime - 5);
                      setTime(a.currentTime);
                    }}
                    title="Back 5 seconds"
                  >
                    −5s
                  </button>
                  <span className="tc">
                    <span className="tc-now">{tc(time * fps, fps)}</span> / {tc(duration * fps, fps)}
                  </span>
                  <span className="spacer" />
                  <span className="rates" role="group" aria-label="Playback speed">
                    {RATES.map((r) => (
                      <button
                        key={r}
                        className={`small ghost${r === rate ? ' on' : ''}`}
                        aria-pressed={r === rate}
                        onClick={() => {
                          setRate(r);
                          if (audio.current) audio.current.playbackRate = r;
                        }}
                        title={r === 1 ? 'Play at the speed it was spoken' : `Play ${r}× as fast, to check a take quickly`}
                      >
                        {r}×
                      </button>
                    ))}
                  </span>
                </div>
                <Wave
                  peaks={peaks}
                  duration={duration}
                  time={time}
                  words={hearingInUse ? wordFrames.map((f) => (f - lead) / fps) : []}
                  marks={hearingInUse ? Object.entries(scene.timing.frames).map(([c, f]) => ({ t: (f - lead) / fps, label: c })) : []}
                  onSeek={(t) => {
                    if (audio.current) audio.current.currentTime = t;
                    setTime(t);
                  }}
                />
              </>
            )}
          </div>
        )}
      </div>
      {soundOpen && (
        <SoundDialog
          lesson={lessonId}
          scene={sceneId}
          takes={takes ?? []}
          take={heard?.id ?? inUseTake?.id}
          label={(t) => takeLabel(takes ?? [], t)}
          onClose={() => setSoundOpen(false)}
          onApplied={() => {
            setSoundRev((n) => n + 1);
            setTakesRev((n) => n + 1);
          }}
        />
      )}
      <div className="panel right">
        <h3>Timing</h3>
        <div className="section">
          {(scene.timing.problems ?? []).map((p) => (
            <div key={p} className="chip bad" style={{ whiteSpace: 'normal', marginBottom: 6 }}>
              {p}
            </div>
          ))}
          {inUseTake && troubleOf(inUseTake) && (
            <div className="chip bad" style={{ whiteSpace: 'normal', marginBottom: 6 }}>
              The take in use {troubleOf(inUseTake)!.why}.
            </div>
          )}
          {scene.audio?.words &&
            (alignNotes.get(noteKey(lessonId, sceneId, scene.audio.take)) ?? []).map((w) => (
              <div key={w} className="chip warn" style={{ whiteSpace: 'normal', marginBottom: 6 }} title="What the aligner said about this take">
                {w}
              </div>
            ))}
          <div className="hint" style={{ marginBottom: 8 }}>
            {scene.timing.source === 'aligned'
              ? `Cues sit on the words as spoken in this take${scene.timing.matchRate !== undefined ? ` (${Math.round(scene.timing.matchRate * 100)}% of the script matched)` : ''}.`
              : scene.audio
                ? 'Take recorded, not aligned: cues are spread over the take by word count.'
                : `No take yet: the word clock at ${scene.wpm ?? lesson.wpm} wpm.`}
          </div>
          <Field label="Take">
            <span>{scene.audio ? `${inUseTake && takes ? `${takeLabel(takes, inUseTake).split(' · ')[0]} · ` : ''}${scene.audio.duration.toFixed(1)}s` : '–'}</span>
          </Field>
          <Field label="Scene">
            <span>
              {scene.timing.end} f · {(scene.timing.end / fps).toFixed(1)}s
            </span>
          </Field>
          <Field label="Lead / tail" title="Frames before the take starts, and of hold after the last word">
            <Num int value={scene.lead ?? 0} min={0} onChange={(v) => s.edit((d) => void (d.lesson!.scenes[sceneId].lead = v), 'lead')} />
            <Num int value={scene.tail ?? 30} min={0} onChange={(v) => s.edit((d) => void (d.lesson!.scenes[sceneId].tail = v), 'tail')} />
          </Field>
          {lead > (scene.lead ?? 0) && <div className="hint" style={{ marginBottom: 8 }}>{scene.audio ? 'The take' : 'The first word'} starts at frame {lead}, after the transition into this scene.</div>}
          {scene.audio && (
            <button
              className="small danger"
              onClick={async () => {
                if (!(await askConfirm('Detach this take?', { message: 'The scene goes back to the word clock. The take stays in the list; Use puts it back.', ok: 'Detach', danger: true }))) return;
                s.setTake(sceneId, null, null);
              }}
            >
              Detach take
            </button>
          )}
        </div>
        <h3>Cues</h3>
        <div className="list">
          {Object.entries(scene.timing.frames)
            .sort((a, b) => a[1] - b[1])
            .map(([c, f]) => (
              <div
                key={c}
                className="item"
                onClick={() => scene.audio && listen(null, Math.max(0, (f - lead) / fps))}
              >
                <span className="chip cue">@{c}</span>
                <span className="meta">
                  f{f} · {(f / fps).toFixed(1)}s
                </span>
              </div>
            ))}
        </div>
      </div>
      {cols.splitters}
    </div>
  );
};
