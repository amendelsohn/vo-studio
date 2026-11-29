import React, { useEffect, useState } from 'react';
import { copySelection, deleteSelection, duplicateSelection, escapeStage, nudge, paste, reorder } from './actions';
import { api, type LessonMeta } from './api';
import { GoTo } from './goto';
import { useLayout } from './layout';
import type { UnitStatus } from '../server/overview';
import { lessonOrder, scenesOf } from '../shared/script-md';
import { stepStates, useLessonStatus } from './step-state';
import { CommitDialog, openCommit } from './commit-dialog';
import { ModeBoundary } from './ErrorBoundary';
import { leaveTrail } from './nav';
import { Dialogs } from './dialog';
import { Home } from './modes/Home';
import { LibraryMode } from './modes/LibraryMode';
import { fillNewLesson, ScriptMode } from './modes/ScriptMode';
import { StageMode } from './modes/StageMode';
import { VideoMode } from './modes/VideoMode';
import { VoiceMode } from './modes/VoiceMode';
import { canvasTarget, useEditor, hasConflict, useStore, type Mode } from './store';
import { Field, Modal, Text, escLeavesSelect, letGoOfMousePicks, notSaved, plural, typing } from './ui';

type ModeTab = { id: Mode; label: string; hint: string };
// The video's pipeline, in order: each step takes the one before as input.
const FLOW: ModeTab[] = [
  { id: 'script', label: 'Script', hint: 'Write scenes and VO, place cues' },
  { id: 'stage', label: 'Stage', hint: 'Lay out a scene on the frame, cue by cue' },
  { id: 'voice', label: 'Voiceover', hint: 'Record and align each scene' },
  { id: 'video', label: 'Video', hint: 'The running order, transitions, renders' },
];
// Not a step: the shared pieces Stage draws from, edited on their own.
const LIBRARY: ModeTab[] = [
  { id: 'layouts', label: 'Layouts', hint: 'Reusable frame arrangements with slots, shared by every video' },
  { id: 'components', label: 'Components', hint: 'Reusable parts with parameters, shared by every video' },
];
const MODES = [...FLOW, ...LIBRARY];

// The shortcuts dialog (?), grouped by where each key works (the modes each group is for), in the pipeline's order. The
// open mode's groups come first.
const SHORTCUTS: [string, Mode[], [string, string][]][] = [
  [
    'Everywhere',
    [],
    [
      ["The project's name (top left)", 'Home: every video'],
      ['1–4', 'Script, Stage, Voiceover, Video'],
      ['5, 6', 'Library: Layouts, Components'],
      ['Ctrl+Z / Ctrl+Shift+Z or Ctrl+Y', 'Undo / redo (in the VO text and inspector fields too)'],
      ['Ctrl+S', 'Save now (it also autosaves)'],
      ['Ctrl+P', 'Go to a scene, video, step, layout or component'],
      ['\\', 'Hide or show the side panels (drag a panel\'s edge to size it)'],
      ['Esc in a dialog', 'Close only that dialog'],
      ['?', 'This list'],
    ],
  ],
  [
    'Script',
    ['script'],
    [
      ['Ctrl+K', 'New cue at the cursor'],
      ['Enter / Shift+Enter', 'New paragraph / new line in this one'],
      ['Backspace at the start, Delete at the end', 'Join with the paragraph before / after'],
      ['Arrows at a paragraph edge', 'On to the paragraph before / after'],
      ['Esc', 'Leave the paragraph or note, so 1–4 and ? work again'],
    ],
  ],
  [
    'Stage, Layouts and Components',
    ['stage', 'layouts', 'components'],
    [
      ['Space', 'Play / pause'],
      ['Home', 'Playhead to the start'],
      [', .', 'Park on the previous / next cue'],
      ['B', 'Toggle editing the base state'],
      ['G', 'Show what is off screen at the playhead faintly (ghosts)'],
      ['Alt-click a word', 'New cue on that word (VO strip)'],
      ['Delete, Backspace', 'Delete selection'],
      ['Ctrl+D, Ctrl+C, Ctrl+V', 'Duplicate, copy, paste'],
      ['Ctrl+A', 'Select everything not locked'],
      ['Shift-click', 'Add or remove an element'],
      ['Arrows (+Shift)', 'Nudge 1 px (10 px)'],
      ['Alt-drag', 'Move without snapping'],
      ['Shift-drag a handle', 'Keep proportions'],
      ['Shift while turning', 'Snap to 15°'],
      ['[ ] (+Shift)', 'Send back / bring forward (with Shift, to the very back / front)'],
      ['= or +, -, 0', 'Zoom the stage view in / out / to fit'],
      ['Double-click', 'Select inside an instance (edits become overrides)'],
      ['Alt-click', 'Select the part of an instance under the pointer'],
      ['Esc', 'Deselect; stop an asset pick. In a cue pick, stop it and keep the instance; the next Esc deselects'],
    ],
  ],
  [
    'Stage panels',
    ['stage', 'layouts', 'components'],
    [
      ['Shift-click in Layers', "Select the rows from the last row clicked without Shift (or what's selected, if that row isn't) to this one"],
      ['Ctrl-click in Layers', 'Add or remove a row'],
      ['Enter, Shift+↑ ↓', 'Number field: commit what is typed; step x10'],
      ['Esc in an inspector field or dropdown', 'Leave it, committing what is typed (as Enter does)'],
      ['Esc in an asset search or a palette or Layers filter', 'Leave it, keeping what is typed and an asset pick'],
    ],
  ],
  [
    'Voiceover',
    ['voice'],
    [
      ['R', 'Record a take / stop'],
      ['Space', 'Play the take'],
      ['↑ ↓', 'Previous / next scene'],
    ],
  ],
  [
    'Video',
    ['video'],
    [
      ['Space', 'Play / pause the video'],
      ['Home', 'Playhead to the start'],
    ],
  ],
  [
    'Layouts and Components list',
    ['layouts', 'components'],
    [
      ['Arrows, Home, End', 'Move through the list; → opens a folder, ← closes it or goes up'],
      ['Enter, F2, Delete', 'Open or close a folder, rename, delete a folder'],
    ],
  ],
];

/** A mode tab or key: from the homepage it opens the video that was open, or the last one. */
const go = (m: Mode) => {
  leaveTrail();
  const st = useStore.getState();
  if (st.home || !st.lessonId) void st.openAt(null, m);
  else st.setMode(m);
};

export const NewLesson: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const lessons = useStore((s) => s.lessons);
  const dirs = [...new Set(lessons.map((l) => l.dir).filter(Boolean))].sort();
  const [id, setId] = useState('');
  const [title, setTitle] = useState('');
  // A new video goes beside the one that is open, else at the top of the scripts folder.
  const [dir, setDir] = useState(() => lessons.find((l) => l.id === useStore.getState().lessonId)?.dir ?? '');
  const [err, setErr] = useState<string | null>(null);
  // What a plugin's importer makes the script from, when the project has one and it is picked: pasted text or a file's.
  const importers = useStore((s) => s.project?.importers) ?? [];
  const [from, setFrom] = useState('');
  const [source, setSource] = useState<{ text: string; fileName?: string }>({ text: '' });
  const importer = importers.find((i) => i.id === from);
  // One at a time: Enter held, or pressed again while the first is still making the script, asks for one video.
  const busy = React.useRef(false);
  const create = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const made = importer ? await api.runImporter(importer.id, { ...source, videoId: id.trim() || undefined, title: title.trim() || undefined }) : null;
      const meta = made ? { id: made.lesson } : await api.createLesson({ id: id.trim(), title, dir });
      const { lessons: all } = await api.lessons();
      useStore.setState({ lessons: all });
      await useStore.getState().openAt(meta.id, 'script');
      if (!made) fillNewLesson();
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      busy.current = false;
    }
  };
  return (
    <Modal title="New video" onClose={onClose}>
      {/* A form, so Enter in any field creates, as the ask dialogs' OK takes Enter. */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <p className="hint">Makes the video's script, a Markdown file in the project's scripts folder, with a first scene. Everything else happens here.</p>
        {importers.length > 0 && (
          <Field label="Start from" title="An empty script, or one a plugin makes from something you paste or pick">
            <select value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: '100%' }}>
              <option value="">An empty script</option>
              {importers.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.label}
                </option>
              ))}
            </select>
          </Field>
        )}
        {importer && (
          <Field label="Source" title={importer.hint}>
            {importer.hint && <p className="hint">{importer.hint}</p>}
            <textarea
              value={source.text}
              rows={6}
              placeholder="Paste it here"
              onChange={(e) => setSource({ text: e.target.value })}
              style={{ width: '100%', fontFamily: 'var(--mono, monospace)', fontSize: 12 }}
            />
            {importer.accept && importer.accept.length > 0 && (
              <input
                type="file"
                accept={importer.accept.join(',')}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void f.text().then((text) => setSource({ text, fileName: f.name }));
                }}
              />
            )}
          </Field>
        )}
        <Field label="Title" title={importer ? 'Optional here: without one, the importer names the video' : undefined}>
          <Text value={title} onChange={setTitle} placeholder={importer ? 'optional' : 'How bond yields work'} />
        </Field>
        <Field label="Id" title="Optional: a short code with a digit in it, for a numbered series (E12). Without one, the id is made from the title.">
          <Text value={id} onChange={setId} placeholder="optional, e.g. E12" />
        </Field>
        <Field label="Folder" title="A folder under the scripts folder: a series. Empty: at its top.">
          <input list="dirs" value={dir} placeholder="none (the top of the scripts folder)" onChange={(e) => setDir(e.target.value)} style={{ width: '100%' }} />
          <datalist id="dirs">
            {dirs.map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
        </Field>
        {err && <div className="chip bad">{err}</div>}
        <div className="row" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Create
          </button>
        </div>
      </form>
    </Modal>
  );
};

/**
 * A part both this editor and the file changed. Everything else is already
 * merged in; each clash is settled on its own, the file's version or mine, and
 * the file saves once none is left.
 */
const ClashBanner: React.FC<{ part: 'script' | 'sidecar' }> = ({ part }) => {
  const clashes = useStore((s) => s.clashes[part]);
  const resolve = useStore((s) => s.resolveClash);
  const paired = useStore((s) => s.paired);
  const what = part === 'script' ? 'script' : 'staging';
  return (
    <div className="banner clash">
      <span>
        The {what} changed on disk (another editor, an agent, or another tab) in {plural(clashes.length, 'place')} you also changed here. Everything else was merged in. Until each one is settled, the {what}{' '}
        isn't saved
        {paired ? `; the ${part === 'script' ? 'staging' : 'script'} waits with it, since the staging fits only this script's scenes` : part === 'script' ? '; staging still saves' : '; the script still saves'}.
      </span>
      <ul>
        {clashes.map((c) => (
          <li key={c.key}>
            <b>{c.name}</b>
            {c.detail && <span className="hint">{c.detail}</span>}
            <button className="small" onClick={() => resolve(part, c.key, 'theirs')} title="Replace this editor's version of this part with the file's (Ctrl+Z undoes it)">
              Use the file's
            </button>
            <button className="small" onClick={() => resolve(part, c.key, 'mine')} title="Keep this editor's version; it is written over the file's when the save goes out">
              Keep mine
            </button>
          </li>
        ))}
      </ul>
      {clashes.length > 1 && (
        <span className="row">
          <button className="small" onClick={() => resolve(part, '*', 'theirs')}>
            Use the file's for all
          </button>
          <button className="small" onClick={() => resolve(part, '*', 'mine')}>
            Keep mine for all
          </button>
        </span>
      )}
    </div>
  );
};

/** A top-bar icon: one stroked path on a 24 grid. */
const Icon: React.FC<{ d: string }> = ({ d }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

/** The picker's caret, drawn: the select under it is unseen. */
const Chevron: React.FC = () => (
  <svg className="chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 9l6 6 6-6" />
  </svg>
);

/** Hides or shows the side panels, as \ does: the stage or the script gets the whole window. */
const FoldButton: React.FC<{ held?: boolean }> = ({ held }) => {
  const fold = useLayout((x) => x.fold);
  const toggle = useLayout((x) => x.toggleFold);
  return (
    <button
      className={`small ghost icon fold-btn${fold ? ' on' : ''}`}
      onClick={toggle}
      disabled={held}
      tabIndex={held ? -1 : undefined}
      title={fold ? 'Show the side panels (\\)' : 'Hide the side panels (\\)'}
      aria-label={fold ? 'Show the side panels' : 'Hide the side panels'}
      aria-pressed={fold}
    >
      <Icon d={fold ? 'M3 4h18v16H3z' : 'M3 4h18v16H3zM8 4v16M16 4v16'} />
    </button>
  );
};

export const App: React.FC = () => {
  const s = useEditor();
  const [newLesson, setNewLesson] = useState(false);
  const [help, setHelp] = useState(false);
  const [goto, setGoto] = useState(false);

  useEffect(() => {
    void s.init().catch((e) => s.flash(`Could not load: ${(e as Error).message}`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      const save = mod && e.key.toLowerCase() === 's';
      // A dialog takes its own keys: nothing behind it is saved, deleted, undone or switched while it is open. Ctrl+S
      // there saves nothing (Commit lists the files as they were) and doesn't open the browser's Save page either.
      if (document.querySelector('.modal-back')) {
        if (save) e.preventDefault();
        return;
      }
      if (save) {
        e.preventDefault();
        void st.saveNow();
        return;
      }
      // Go to works from anywhere, a paragraph being typed in included (the browser's Print isn't the editor's).
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        if (!e.repeat) setGoto(true);
        return;
      }
      if (escLeavesSelect(e)) return;
      if (typing(e)) return;
      if (e.key === '?') return setHelp(true);
      // The homepage has no canvas and nothing to undo: only the mode keys.
      if (st.home) {
        if (!mod && !e.altKey && /^[1-6]$/.test(e.key)) go(MODES[Number(e.key) - 1].id);
        return;
      }
      if (e.key === '\\' && !mod && !e.altKey) {
        e.preventDefault();
        useLayout.getState().toggleFold();
        return;
      }
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) st.redo();
        else st.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        st.redo();
        return;
      }
      if (!mod && !e.altKey && /^[1-6]$/.test(e.key)) {
        go(MODES[Number(e.key) - 1].id);
        return;
      }
      // Video's player takes Space and Home as the stage does (VideoMode listens).
      if (st.mode === 'video' && !mod && !e.altKey && (e.key === ' ' || e.key === 'Home')) {
        e.preventDefault();
        if (!e.repeat) window.dispatchEvent(new Event(e.key === ' ' ? 'vo-studio:toggle-play' : 'vo-studio:to-start'));
        return;
      }
      const canvas = st.mode === 'stage' || st.mode === 'layouts' || st.mode === 'components';
      if (!canvas) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelection();
      } else if (e.key === 'Escape') escapeStage();
      else if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        // A held key repeats. A copy or a toggle takes the first press only; a nudge or a step goes on repeating.
        if (!e.repeat) duplicateSelection();
      } else if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        const t = canvasTarget(st);
        if (t) st.select(t.elements.filter((x) => !x.locked).map((x) => x.id));
      } else if (mod && e.key.toLowerCase() === 'c') copySelection();
      else if (mod && e.key.toLowerCase() === 'v') e.repeat || paste();
      // With Shift the keys arrive as } and {. Cmd+[ and Cmd+] are also the browser's Back and Forward.
      else if (e.key === ']' || e.key === '}' || e.key === '[' || e.key === '{') {
        e.preventDefault();
        const up = e.key === ']' || e.key === '}';
        reorder(up ? (e.shiftKey ? 'top' : 'up') : e.shiftKey ? 'bottom' : 'down');
      } else if (e.key.startsWith('Arrow') && st.selection.length) {
        e.preventDefault();
        const d = e.shiftKey ? 10 : 1;
        nudge(e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0);
      }
      // The rest are single keys. With Ctrl, Cmd or Alt they are someone else's (Alt+B, Ctrl+.).
      else if (mod || e.altKey) return;
      else if (e.key === ' ') {
        e.preventDefault();
        if (!e.repeat) window.dispatchEvent(new Event('vo-studio:toggle-play'));
      } else if (e.key === 'Home') st.setFrame(0);
      else if (e.key === '.' || e.key === ',') st.parkStep(e.key === '.' ? 1 : -1);
      else if (e.key.toLowerCase() === 'b') e.repeat || st.setBaseEdit(!st.baseEdit);
      else if (e.key.toLowerCase() === 'g') e.repeat || st.setGhosts(!st.ghosts);
    };
    // Ctrl+Z and Ctrl+Y from a field that commits as it is typed in (ui.tsx `docUndoKey`).
    const undo = () => useStore.getState().undo();
    const redo = () => useStore.getState().redo();
    window.addEventListener('keydown', onKey);
    window.addEventListener('vo-studio:undo', undo);
    window.addEventListener('vo-studio:redo', redo);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('vo-studio:undo', undo);
      window.removeEventListener('vo-studio:redo', redo);
    };
  }, []);

  useEffect(() => letGoOfMousePicks(window), []);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (useStore.getState().save !== 'saved') e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const saveLabel = { saved: 'Saved', dirty: 'Unsaved…', saving: 'Saving…', error: notSaved(s.saveError) }[s.save];
  const open = s.lessons.find((l) => l.id === s.lessonId);
  const lessonName = open ? `${open.id} ${open.title}` : '';
  const steps = stepStates(useLessonStatus(s.home ? null : s.lessonId, s.jobs.filter((j) => j.status !== 'running').length, s.save === 'saved'));
  // The scene picker beside the video's: in a video's steps, not on the homepage or in the library.
  const scenes = !s.home && s.doc.script && !LIBRARY.some((m) => m.id === s.mode) ? scenesOf(s.doc.script) : null;
  // The same element until the mode changes: each mode reads the store itself. Made anew on each App render, a save's
  // status or the undo stack changing drew the whole mode again.
  const mode = React.useMemo(
    () => (
      <ModeBoundary mode={s.mode}>
        {s.mode === 'script' && <ScriptMode />}
        {s.mode === 'stage' && <StageMode />}
        {s.mode === 'layouts' && <LibraryMode kind="layout" key="layout" />}
        {s.mode === 'components' && <LibraryMode kind="component" key="component" />}
        {s.mode === 'voice' && <VoiceMode />}
        {s.mode === 'video' && <VideoMode />}
      </ModeBoundary>
    ),
    [s.mode],
  );

  return (
    <div className={`app mode-${s.home ? 'home' : s.mode}`} style={{ gridTemplateRows: hasConflict(s.conflict) ? 'auto auto minmax(0, 1fr)' : 'auto minmax(0, 1fr)' }}>
      <div className="topbar">
        <button className={`brand${s.home ? ' active' : ''}`} onClick={s.goHome} title="Home: every video, and how far along each is">
          {s.project?.name ?? 'VO Studio'}
        </button>
        {/* The video and its scene as one pill. The video's half shows its id alone, so the scene's has room; the
            select over it (unseen) lists each video whole, and its title names the open one. */}
        <span className={`lesson-ctx${scenes ? ' with-scene' : ''}`}>
          <span className="lesson-code" aria-hidden="true">
            {open ? open.id : s.ready ? 'Pick a video' : 'Loading…'}
          </span>
          <Chevron />
          <select
            className="lesson-pick"
            aria-label="Video"
            value={s.lessonId ?? ''}
            onChange={(e) => void (s.home ? s.openAt(e.target.value, 'script') : s.openLesson(e.target.value))}
            title={lessonName}
          >
            {!s.lessonId && <option value="">{s.ready ? 'Pick a video' : 'Loading…'}</option>}
            {s.lessons.map((l) => (
              <option key={l.id} value={l.id}>
                {l.id} {l.title}
              </option>
            ))}
          </select>
        </span>
        {scenes && (
          <>
            <span className="ctx-sep" aria-hidden="true">
              /
            </span>
            <select
              className="scene-pick"
              aria-label="Scene"
              value={s.sceneId ?? ''}
              onChange={(e) => s.setScene(e.target.value)}
              title={scenes.find((x) => x.id === s.sceneId)?.heading ?? ''}
            >
              {!scenes.some((x) => x.id === s.sceneId) && <option value="">No scene</option>}
              {scenes.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.heading}
                </option>
              ))}
            </select>
          </>
        )}
        <div className="modes" aria-label="Video pipeline">
          {FLOW.map((m, i) => {
            const st = steps[m.id];
            return (
              <React.Fragment key={m.id}>
                {i > 0 && <span className="step">›</span>}
                <button
                  className={!s.home && s.mode === m.id ? 'active' : ''}
                  onClick={() => go(m.id)}
                  title={`${st ? `${m.label}: ${st.done} of ${st.of} ${st.label}. ` : ''}${m.hint} (${i + 1})`}
                >
                  {st && <span className={`stepdot ${st.state}`} aria-hidden="true" />}
                  {m.label}
                  <kbd>{i + 1}</kbd>
                </button>
              </React.Fragment>
            );
          })}
        </div>
        <div className="modes library" aria-label="Library">
          <span className="group">Library</span>
          {LIBRARY.map((m, i) => (
            <button
              key={m.id}
              className={!s.home && s.mode === m.id ? 'active' : ''}
              onClick={() => go(m.id)}
              title={`${m.hint} (${FLOW.length + i + 1})`}
            >
              {m.label}
              <kbd>{FLOW.length + i + 1}</kbd>
            </button>
          ))}
        </div>
        <span className="spacer" />
        <button className="small ghost icon goto-btn" onClick={() => setGoto(true)} title="Go to… (Ctrl+P)" aria-label="Go to">
          <Icon d="M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-3.5-3.5" />
          {/* From 1366px wide (styles.css): the words and the key, beside the magnifier. */}
          <span className="goto-label" aria-hidden="true">
            Go to
          </span>
          <span className="keyhint" aria-hidden="true">
            Ctrl P
          </span>
        </button>
        <button className="small ghost icon" onClick={() => setNewLesson(true)} title="New video" aria-label="New video">
          <Icon d="M12 5v14M5 12h14" />
        </button>
        {/* The homepage has nothing to undo (its keys don't undo either) and no panels: there they hold their place
            unseen, so the buttons right of them don't move between Home and a video. */}
        <span className={`iconbtns${s.home ? ' held' : ''}`} aria-hidden={s.home || undefined}>
          <button className="small ghost icon" disabled={s.home || !s.past.length} tabIndex={s.home ? -1 : undefined} onClick={s.undo} title="Undo (Ctrl+Z)" aria-label="Undo">
            <Icon d="M9 14L4 9l5-5M4 9h11a5 5 0 010 10h-3" />
          </button>
          <button className="small ghost icon" disabled={s.home || !s.future.length} tabIndex={s.home ? -1 : undefined} onClick={s.redo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
            <Icon d="M15 14l5-5-5-5M20 9H9a5 5 0 000 10h3" />
          </button>
          <FoldButton held={s.home} />
        </span>
        <span className={`save ${s.save}`} title={s.saveError ?? ''}>
          {saveLabel}
        </span>
        {s.otherTab > 0 && (
          <span className="chip warn" title="Edits in all of them are merged where they don't overlap; where they do, a banner asks. One tab per video is simpler.">
            also open in {s.otherTab === 1 ? 'another tab' : `${s.otherTab} other tabs`}
          </span>
        )}
        {s.locked ? (
          <span className="lockpill" title="Started with vo-studio editor --locked (VO_STUDIO_LOCKED=1): approved VO lines can't be changed and nothing is committed from here">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
              <rect x="5" y="11" width="14" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 018 0v4" />
            </svg>
            VO locked
          </span>
        ) : !s.project?.git ? null : (
          <button
            className="small"
            // Greyed out with no video open, as undo is with nothing to undo.
            disabled={!s.lessonId}
            title={s.lessonId ? "Commit this video's script, staging, takes, library, downloaded assets, pictures and Sound settings as you, with no AI trailer" : 'Open a video to commit it'}
            onClick={() => s.lessonId && void openCommit(s.lessonId)}
          >
            Commit…
          </button>
        )}
        <button className="small ghost icon" onClick={() => setHelp(true)} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">
          ?
        </button>
      </div>
      {hasConflict(s.conflict) && (
        <div className="banners">
          {s.conflict.script === 'disk' && <ClashBanner part="script" />}
          {s.conflict.script === 'locked' && (
            <div className="banner">
              <span>
                This editor is locked (VO_STUDIO_LOCKED=1), so the last script edit isn't saved:{' '}
                {s.lockedLines.length > 0 && <>it changes {plural(s.lockedLines.length, 'protected line')} (approved by the author, or not written by this editor), e.g. “{s.lockedLines[0].slice(0, 90)}”. </>}
                {s.lockedMarkers && <>it adds, moves or removes a reviewed marker, or changes text above one; only the author signs off. </>}
                {s.lockedEol && <>the file mixes CRLF and LF line endings, and writing it would change some line's ending, which git counts as a new line by a new author. Neither editor evens them out: note it in the script's open flags for the author. </>}
                {s.lockedRefusal && <>{s.lockedRefusal} </>}
                {s.paired ? "Staging waits with it, since it fits only this script's scenes." : 'Staging keeps saving.'}
              </span>
              {s.lockedLines.length > 0 && (
                <button className="small" onClick={() => s.restoreProtected()} title="Only the protected paragraphs and headings go back to the file's text; your other script edits stay and save">
                  Put the protected lines back
                </button>
              )}
              <button className="small" onClick={() => void s.reloadScript()}>
                Drop all my script edits
              </button>
            </div>
          )}
          {s.conflict.library.map((tag) => {
            const [kind, id] = tag.split(':');
            const lib = s.doc.library;
            const name = (kind === 'layout' ? lib.layouts[id]?.name : kind === 'component' ? lib.components[id]?.name : lib.templates[id]?.name) ?? id;
            return (
              <div className="banner clash" key={tag}>
                <span>
                  {(s.libClashes[tag] ?? []).some((c) => c.key === tag) ? (
                    <>The {kind} “{name}” was deleted on one side and changed on the other. It isn't saved until you choose. Everything else saves.</>
                  ) : (
                    <>The {kind} “{name}” changed on disk (another tab, or an agent) where you also changed it here. The rest of it was merged in; it isn't saved until you choose. Everything else saves.</>
                  )}
                </span>
                <ul>
                  {(s.libClashes[tag] ?? []).map((c) => (
                    <li key={c.key}>
                      <b>{c.name}</b>
                      {c.detail && <span className="hint">{c.detail}</span>}
                    </li>
                  ))}
                </ul>
                <span className="row">
                  <button className="small" onClick={() => s.resolveLibClash(tag, 'theirs')} title="The file's version of each part listed; the rest stays as merged. Undo (Ctrl+Z) asks again.">
                    Use the file's
                  </button>
                  <button className="small" onClick={() => s.resolveLibClash(tag, 'mine')} title="This editor's version of each part listed; the rest stays as merged">
                    Keep mine
                  </button>
                </span>
              </div>
            );
          })}
          {s.conflict.sidecar === 'gone' && (
            <div className="banner clash">
              <span>
                {s.goneNoCopy
                  ? 'The staging file was gone when this video opened: deleted, or put away by git (a stash, a branch switch). The editor has no copy of it.'
                  : 'The staging file is gone: deleted, or put away by git (a stash, a branch switch).'}{' '}
                Nothing is written to it until you choose, and if it comes back, it merges in as any change from disk does.{' '}
                {s.paired ? "The script waits with it, since the staging fits only this script's scenes." : 'The script still saves.'}
              </span>
              <span className="row">
                {!s.goneNoCopy && (
                  <button className="small" onClick={() => s.resolveClash('sidecar', '*', 'mine')} title="Write the staging as this editor has it to a new staging file">
                    Put it back
                  </button>
                )}
                <button className="small" onClick={() => s.resolveClash('sidecar', '*', 'theirs')} title="Take in a staging file with nothing staged, and write that (Ctrl+Z undoes it)">
                  Start the staging empty
                </button>
              </span>
            </div>
          )}
          {s.conflict.sidecar === true && <ClashBanner part="sidecar" />}
        </div>
      )}
      {!s.ready ? <div className="empty">Loading…</div> : s.home ? <Home /> : mode}
      {newLesson && <NewLesson onClose={() => setNewLesson(false)} />}
      {goto && <GoTo onClose={() => setGoto(false)} />}
      {help && (
        <Modal title="Shortcuts" onClose={() => setHelp(false)}>
          <table className="syntax">
            {[...SHORTCUTS.filter(([, m]) => !s.home && m.includes(s.mode)), ...SHORTCUTS.filter(([, m]) => s.home || !m.includes(s.mode))].map(([group, , keys]) => (
              <tbody key={group}>
                <tr>
                  <th colSpan={2}>{group}</th>
                </tr>
                {keys.map(([k, v]) => (
                  <tr key={k}>
                    <td>
                      <kbd>{k}</kbd>
                    </td>
                    <td>{v}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </Modal>
      )}
      {s.toast && <div className="toast">{s.toast}</div>}
      <CommitDialog />
      <Dialogs />
    </div>
  );
};
