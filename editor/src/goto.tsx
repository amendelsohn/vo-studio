import React from 'react';
import { scenesOf } from '../shared/script-md';
import { leaveTrail, openLib } from './nav';
import { useStore, type Mode } from './store';
import { Modal } from './ui';

/**
 * Go to (Ctrl+P): type a few letters of a scene, a video, a step or a library doc and Enter to go there. Scenes open in
 * the step that is open (Script from the homepage or the library), videos too, so the step carries on across them.
 */
export interface Place {
  kind: 'scene' | 'lesson' | 'step' | 'layout' | 'component';
  label: string;
  /** What it is, on the right: "scene · Stage", "video", "layout · Charts". */
  detail: string;
  go: () => void;
}

const STEPS: [Mode, string][] = [
  ['script', 'Script'],
  ['stage', 'Stage'],
  ['voice', 'Voiceover'],
  ['video', 'Video'],
  ['layouts', 'Layouts'],
  ['components', 'Components'],
];
const FLOW = new Set<Mode>(['script', 'stage', 'voice', 'video']);
const stepName = (m: Mode) => STEPS.find(([id]) => id === m)?.[1] ?? m;

/** Every place there is to go, from the store as it is now: this video's scenes first, then videos, steps and the library. */
export const places = (): Place[] => {
  const s = useStore.getState();
  const flow: Mode = !s.home && FLOW.has(s.mode) ? s.mode : 'script';
  const out: Place[] = [];
  if (s.doc.script && s.lessonId)
    for (const sc of scenesOf(s.doc.script))
      out.push({
        kind: 'scene',
        label: sc.heading,
        detail: `scene · ${stepName(flow)}`,
        go: () => {
          leaveTrail();
          void s.openAt(s.lessonId, flow, sc.id);
        },
      });
  for (const l of s.lessons)
    out.push({ kind: 'lesson', label: `${l.id} ${l.title}`, detail: l.id === s.lessonId ? 'video · open' : 'video', go: () => void s.openAt(l.id, flow) });
  out.push({ kind: 'step', label: 'Home', detail: 'every video', go: () => s.goHome() });
  for (const [m, name] of STEPS)
    out.push({
      kind: 'step',
      label: name,
      detail: 'step',
      go: () => {
        leaveTrail();
        void s.openAt(null, m);
      },
    });
  for (const [kind, key] of [
    ['layout', 'layouts'],
    ['component', 'components'],
  ] as const)
    for (const d of Object.values(s.doc.library[key]))
      out.push({ kind, label: d.name, detail: d.folder ? `${kind} · ${d.folder.split('/').join(' / ')}` : kind, go: () => openLib(kind, d.id) });
  return out;
};

/**
 * How well `q` matches `text`, or null: its letters in order, ignoring case and spaces. A run of letters together and a
 * letter starting a word count for more, and an earlier first letter breaks a tie, so "pit" finds "S5 · Pitfalls" before
 * "Split".
 */
export const score = (q: string, text: string): number | null => {
  const needle = q.toLowerCase().replace(/\s+/g, '');
  if (!needle) return 0;
  const hay = text.toLowerCase();
  let at = -1;
  let total = 0;
  let run = 0;
  let first = -1;
  for (const ch of needle) {
    const i = hay.indexOf(ch, at + 1);
    if (i < 0) return null;
    if (first < 0) first = i;
    run = at >= 0 && i === at + 1 ? run + 1 : 0;
    const wordStart = i === 0 || /[\s·\-_/(]/.test(hay[i - 1]);
    total += 1 + run * 2 + (wordStart ? 3 : 0);
    at = i;
  }
  return total - first * 0.01;
};

/** Of two as good a match, the one nearer what is open: this video's scenes, then the steps, then videos and the library. */
const NEAR: Record<Place['kind'], number> = { scene: 3, step: 2, lesson: 1, layout: 0, component: 0 };

/** The places matching `q`, best first, at most `limit`; with nothing typed, all of them in their own order. */
export const match = (all: Place[], q: string, limit = 60): Place[] => {
  if (!q.trim()) return all.slice(0, limit);
  return all
    .map((p, i) => {
      const sc = score(q, p.label);
      return { p, i, sc: sc === null ? null : sc + NEAR[p.kind] };
    })
    .filter((x): x is { p: Place; i: number; sc: number } => x.sc !== null)
    .sort((a, b) => b.sc - a.sc || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.p);
};

export const GoTo: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const all = React.useMemo(places, []);
  const [q, setQ] = React.useState('');
  const [at, setAt] = React.useState(0);
  const shown = React.useMemo(() => match(all, q), [all, q]);
  const list = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => setAt(0), [q]);
  React.useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [at]);
  const pick = (p: Place | undefined) => {
    if (!p) return;
    onClose();
    p.go();
  };
  return (
    <Modal title="Go to" onClose={onClose} className="goto">
      <input
        autoFocus
        value={q}
        placeholder="A scene, video, step, layout or component"
        aria-label="Go to"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const d = e.key === 'ArrowDown' ? 1 : -1;
            setAt((i) => (shown.length ? (i + d + shown.length) % shown.length : 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            pick(shown[at]);
          }
        }}
      />
      <div ref={list} className="goto-list" role="listbox" aria-label="Places">
        {shown.length === 0 && <div className="hint goto-empty">Nothing by that name.</div>}
        {shown.map((p, i) => (
          <div
            key={`${p.kind}:${p.label}:${i}`}
            data-i={i}
            role="option"
            aria-selected={i === at}
            className={`goto-item ${p.kind}${i === at ? ' at' : ''}`}
            onMouseMove={() => i !== at && setAt(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(p)}
          >
            <span className="goto-label">{p.label}</span>
            <span className="goto-detail">{p.detail}</span>
          </div>
        ))}
      </div>
      <div className="hint goto-foot">↑ ↓ to choose · Enter to go · Esc to close</div>
    </Modal>
  );
};
