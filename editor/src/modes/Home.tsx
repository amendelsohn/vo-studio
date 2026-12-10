import React from 'react';
import type { LeftBehind, LessonStatus, RenderState, SceneStatus, UnitStatus } from '../../server/overview';
import { api } from '../api';
import { videoComp } from '../../../src/doc/comp-id';
import { useStore, type Mode } from '../store';
import { plural, scriptInObsidian } from '../ui';

/**
 * The homepage: the project's videos, by the folder their scripts are in, and
 * where each one's scenes are in the pipeline. Click a video to open it, or a
 * scene's segment to open that scene at that step.
 */

type Seg = 'done' | 'part' | 'stale' | 'none';

export const STEPS: {
  key: string;
  label: string;
  mode: Mode;
  seg: (s: SceneStatus) => Seg;
  tip: (s: SceneStatus) => string;
}[] = [
  {
    key: 'written',
    label: 'Written',
    mode: 'script',
    seg: (s) => (s.written ? 'done' : 'none'),
    tip: (s) => (s.written ? 'has VO' : 'no VO yet'),
  },
  {
    key: 'staged',
    label: 'Staged',
    mode: 'stage',
    // Staging that waits on a cue the VO doesn't have never plays there: not done. A cue something comes on or the
    // camera moves at is the scene's own and wants placing. One a scene after places (a split leaves those) comes back
    // with Merge into previous, so it needn't go. Any other is merged into a cue the VO has, or what waits on it goes.
    seg: (s) => (s.waiting?.length ? 'stale' : s.staged ? 'done' : 'none'),
    tip: (s) => {
      if (!s.waiting?.length) return s.staged ? 'staged' : 'nothing on stage';
      const later = s.later ?? [];
      const rest = s.waiting.filter((c) => !s.starting?.includes(c) && !later.some((g) => g.cues.includes(c)));
      const at = (cs: string[]) => cs.map((c) => `@${c}`).join(', ');
      const one = (cs: string[], a: string, b: string) => (cs.length > 1 ? b : a);
      const what = 'what leaves, moves or pulses there, or a part that lands,';
      return [
        s.starting?.length
          ? `${at(s.starting)} ${one(s.starting, "isn't", "aren't")} in its VO, so what comes on or moves the camera there never plays: place ${one(s.starting, 'it', 'them')} from the shelf in Stage`
          : '',
        ...later.map(
          (g) =>
            `${at(g.cues)} ${one(g.cues, 'is', 'are')} in ${g.twice ? 'the VO two scenes on' : "the next scene's VO"}, so ${what} never plays here: ` +
            `Merge into previous (${g.scene}'s Delete${g.twice ? ', twice' : ''}, in Script) places ${one(g.cues, 'it', 'them')} here`,
        ),
        rest.length
          ? `${at(rest)} ${one(rest, "isn't", "aren't")} in its VO, so ${what} never plays: ` +
            `merge ${one(rest, 'it', 'them')} into a cue the VO has from the shelf in Stage, or take out what waits on ${one(rest, 'it', 'them')}`
          : '',
      ]
        .filter(Boolean)
        .join('; ');
    },
  },
  {
    key: 'voiced',
    label: 'Voiced',
    mode: 'voice',
    seg: (s) => (s.voiced === 'aligned' ? 'done' : s.voiced === 'take' ? 'part' : s.voiced === 'stale' ? 'stale' : 'none'),
    tip: (s) =>
      ({
        aligned: 'take recorded and aligned',
        take: "take recorded, not aligned or its alignment isn't used",
        stale: 'the script changed since the take was recorded: re-record it',
        none: 'no take',
      })[s.voiced],
  },
  {
    key: 'rendered',
    label: 'Rendered',
    mode: 'video',
    seg: (s) => (s.rendered === 'current' ? 'done' : s.rendered === 'stale' ? 'stale' : 'none'),
    tip: (s) =>
      ({
        current: 'rendered',
        stale: 'rendered, but changed since',
        none: 'not rendered',
      })[s.rendered],
  },
];

/** Every video of the project, which the headline counts, their scenes included. */
export const allVideos = (units: UnitStatus[]) => units.flatMap((u) => u.lessons);

export const Bar: React.FC<{ lesson: LessonStatus; step: (typeof STEPS)[number] }> = ({ lesson, step }) => {
  const openAt = useStore((s) => s.openAt);
  const scenes = lesson.scenes ?? [];
  const done = scenes.filter((s) => step.seg(s) === 'done').length;
  const part = scenes.filter((s) => step.seg(s) === 'part').length;
  const stale = scenes.filter((s) => step.seg(s) === 'stale').length;
  const also = part + stale;
  // The count in words: "6/7 +1" said nothing of what the +1 is.
  const which = [part && `${part} with a take not aligned (light green)`, stale && `${stale} out of step (amber)`].filter(Boolean).join(' and ');
  const label = step.label.toLowerCase();
  const title = `${done} of ${plural(scenes.length, 'scene')} ${label}${also ? `. +${also}: ${which}, so not counted as ${label}. Point at a segment for why` : ''}`;
  return (
    <div className="stepcell">
      <div className="bar">
        {scenes.map((s) => (
          <button key={s.id} className={`seg ${step.seg(s)}`} title={`${s.title}: ${step.tip(s)}`} onClick={() => void openAt(lesson.id, step.mode, s.id)} />
        ))}
      </div>
      <span className={`count${done === scenes.length && scenes.length ? ' all' : ''}`} title={title}>
        {done}/{scenes.length}
        {also > 0 && <span className="also"> +{also}</span>}
      </span>
    </div>
  );
};

const VIDEO_TIP: Record<RenderState, string> = {
  none: 'not rendered',
  current: 'rendered and current',
  stale: 'rendered, but the video changed since',
};

const LessonRow: React.FC<{ l: LessonStatus }> = ({ l }) => {
  const lessonId = useStore((x) => x.lessonId);
  const mode = useStore((x) => x.mode);
  const openAt = useStore((x) => x.openAt);
  const vault = useStore((x) => x.project?.obsidian);
  const link = l.script ? scriptInObsidian(l.script, vault) : null;
  const open = lessonId === l.id;
  return (
    <div className={`lrow${open ? ' open' : ''}`}>
      <span className="lid" title={l.id}>
        <span>{l.id}</span>
      </span>
      <span className="ltitle">
        <button className="linkish lname" onClick={() => void openAt(l.id, open ? mode : 'script')} title={`${l.title}: ${open ? 'back to it' : 'open it in Script'}`}>
          {l.title}
        </button>
        {open && <span className="chip good">open</span>}
        {link && (
          <span className="links">
            <a href={link} title="Open the script in Obsidian">
              script ↗
            </a>
          </span>
        )}
      </span>
      {l.error ? (
        <span className="chip bad" style={{ gridColumn: 'span 5' }}>
          {l.error}
        </span>
      ) : (
        <>
          {STEPS.map((st) => (
            <Bar key={st.key} lesson={l} step={st} />
          ))}
          <span className="video">
            {(['final', 'preview'] as const).map((k) => {
              const state = l.video?.[k] ?? 'none';
              const what = k === 'final' ? 'Rendered master' : 'Rendered preview';
              const label = k === 'final' ? 'master' : 'preview';
              // A render on disk opens in a tab; none yet is a faint label that says so.
              return state === 'none' ? (
                <span key={k} className="vstate none" title={`${what}: none yet`}>
                  {label}
                </span>
              ) : (
                <a key={k} className={`vstate ${state}`} href={`/out/${videoComp(l.id, k === 'final')}.mp4`} target="_blank" rel="noreferrer" title={`${what}: ${VIDEO_TIP[state]}. Click to open it.`}>
                  {label} ↗
                </a>
              );
            })}
          </span>
        </>
      )}
    </div>
  );
};

export const Home: React.FC = () => {
  const [data, setData] = React.useState<{ vault: string | null; units: UnitStatus[]; left: LeftBehind[] } | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const jobs = useStore((s) => s.jobs);
  const project = useStore((s) => s.project);
  const load = React.useCallback(() => {
    api.overview().then(
      (d) => {
        setData(d);
        setErr(null);
      },
      (e: Error) => setErr(e.message),
    );
  }, []);
  // Fresh on open, when the window comes back, while it sits open, and when a render or alignment finishes.
  React.useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 15000);
    window.addEventListener('focus', load);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', load);
    };
  }, [load]);
  const finished = jobs.filter((j) => j.status !== 'running').length;
  React.useEffect(load, [finished, load]);

  if (err) return <div className="empty">Couldn't read the videos: {err}</div>;
  if (!data) return <div className="empty">Loading…</div>;
  const all = allVideos(data.units);
  const scenes = all.flatMap((l) => l.scenes ?? []);
  const count = (f: (s: SceneStatus) => boolean) => scenes.filter(f).length;
  return (
    <div className="home">
      <div className="homehead">
        <h1>{project?.name ?? 'VO Studio'}</h1>
        <span className="hint">
          {/* As the rows count them: a scene out of step at a step (a take for other words) isn't done there. */}
          {plural(all.length, 'video')} · {plural(scenes.length, 'scene')}: {STEPS.map((st) => `${count((s) => st.seg(s) === 'done')} ${st.label.toLowerCase()}`).join(', ')}
        </span>
      </div>
      {data.left.map((x) => (
        <div key={x.id} className="hint warn left-behind">
          <b>{x.id}</b>: no script has this id now, so its staging{x.takes ? ' and takes are' : ' is'} left behind (<code>content/videos/{x.id}.json</code>
          {x.takes && (
            <>
              , <code>public/vo/{x.id}/</code>
            </>
          )}
          ). {x.script && <>It was made for <code>{x.script}</code>. </>}Renamed it? A script whose name gives the id {x.id} picks {x.takes ? 'them' : 'it'} up again.
        </div>
      ))}
      {all.length === 0 ? (
        <div className="empty">
          No videos yet. <b>+</b> in the top bar makes one: a Markdown script in the project's scripts folder, where each <code>##</code> heading is a scene.
        </div>
      ) : (
        <div className="legend hint" title="Each bar is a video's scenes in order. Point at a segment for why it is out of step; click it to open that scene at that step.">
          <span className="seg done" /> done <span className="seg part" title="A take, not aligned" /> unaligned <span className="seg stale" title="Out of step with the step before" /> stale <span className="seg none" /> not yet
        </div>
      )}
      {data.units.map((u) => (
        <section key={u.id} className="unit">
          <h2>
            {u.name}
            <span className="hint">{plural(u.lessons.length, 'video')}</span>
          </h2>
          <div className="lgrid">
            <div className="lrow head">
              <span />
              <span />
              {STEPS.map((st) => (
                <span key={st.key}>{st.label}</span>
              ))}
              <span>Video</span>
            </div>
            {u.lessons.map((l) => (
              <LessonRow key={l.script ?? l.id} l={l} />
            ))}
          </div>
        </section>
      ))}
      {project && project.plugins.length > 0 && (
        <div className="hint" style={{ marginTop: 24 }} title={project.plugins.map((p) => `${p.name}${p.version ? ` ${p.version}` : ''}${p.description ? `: ${p.description}` : ''}`).join('\n')}>
          Plugins: {project.plugins.map((p) => p.name).join(', ')}
        </div>
      )}
    </div>
  );
};
