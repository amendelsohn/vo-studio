import React, { useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { assetsHeld } from './actions';
import { api, ApiError, type BecomesYours, type CommitLibFile, type CommitStatus } from './api';
import { forgetAssets } from './assets';
import { assetKinds } from '../../src/plugin/registry';

/** Assets a commit dropped as unused: every library forgets them, so placing one again downloads it again. */
const forgetUnused = (keys: string[]) => assetKinds().forEach((k) => forgetAssets(k.kind, keys));
import { useStore } from './store';
import { Modal, notSaved, plural } from './ui';
import { listed } from './vo-ops';

/**
 * Commit…: one dialog, one click. It lists the VO lines that will count as the committer's, then every file the commit
 * takes, with the message and the Commit button under them. What it listed goes back with the commit (`seen`), so the
 * server commits nothing that changed since.
 */

/**
 * What the dialog shows: the video, what the server listed for it, and the message to start from. `held`: downloaded
 * assets nothing places, kept and committed because this page could still put them back (`assetsHeld`). `unticked`: the
 * library docs and Sound settings unticked before Look again, which start unticked; `changed`: those of them whose
 * contents changed since they were unticked, marked so.
 */
type Unused = { file: string; name: string };
export type CommitOpen = { lesson: string; st: CommitStatus; message: string; held?: Unused[]; unticked?: string[]; changed?: string[] };

/**
 * The Commit dialog showing, if any. `n` counts each opening and closing: each opening starts afresh, and an answer
 * read before one (Look again, a second click on Commit…) is dropped rather than shown.
 */
export const useCommit = create<{ open: CommitOpen | null; n: number }>(() => ({ open: null, n: 0 }));

const close = () => useCommit.setState((c) => ({ open: null, n: c.n + 1 }));

/** Saves, then asks the server what a commit of `lesson` takes, with the assets this page could still put back kept. */
const look = async (lesson: string) => {
  await useStore.getState().saveNow();
  let st = await api.status(lesson);
  if (st.blocked) return { st, held: [] };
  // An asset this page could still put back (undo, the clipboard) is committed, not dropped: asked for again with it kept,
  // so the list shows all that goes in.
  const keys = assetsHeld(st.unusedAssets.map((c) => c.file));
  const held = st.unusedAssets.filter((c) => keys.has(c.file)).map(({ file, name }) => ({ file, name }));
  if (held.length) st = await api.status(lesson, [...keys]);
  return { st, held };
};

/**
 * Saves, asks the server what a commit of `lesson` takes, and shows it; or flashes why there is nothing to show. Not
 * while the dialog is up: Tab can reach the top bar's Commit… behind it, and a fresh dialog would drop a commit's
 * answer still to come.
 */
export const openCommit = async (lesson: string, message = `content(${lesson}): edit in VO Studio`) => {
  if (useCommit.getState().open) return;
  const s = useStore.getState();
  // A dialog opened or closed while this read (a second click on Commit…) has the last word.
  const at = useCommit.getState().n;
  try {
    const { st, held } = await look(lesson);
    if (useCommit.getState().n !== at) return;
    if (st.blocked) return s.flash(`Can't commit: ${st.blocked}`);
    if (!st.files.length) return s.flash('Nothing to commit for this video.');
    useCommit.setState((c) => ({ open: { lesson, st, message, held }, n: c.n + 1 }));
  } catch (e) {
    if (useCommit.getState().n === at) s.flash(`Couldn't read what to commit: ${(e as Error).message}`);
  }
};

export const CommitDialog: React.FC = () => {
  const open = useCommit((c) => c.open);
  const n = useCommit((c) => c.n);
  return open ? <CommitForm key={n} {...open} /> : null;
};

const list = (xs: React.ReactNode[]) => <ul className="commit-list">{xs}</ul>;

/** A downloaded asset as its library names it, else as its manifest does. */
const unusedName = (c: Unused) => assetKinds().find((k) => k.has(c.file))?.name(c.file) ?? c.name;

/** Git can't follow a line this short when it moves (blame -M10 counts letters and digits), so once moved it counts as new. */
const SHORT = 10;
const short = (l: BecomesYours) => (l.text.match(/[A-Za-z0-9]/g)?.length ?? 0) < SHORT;

/** The lines in runs by scene, as the script has them: by the scene's id, since two scenes can share a heading. */
const byScene = (ls: BecomesYours[]) =>
  ls.reduce<{ id?: string; scene: string; lines: BecomesYours[] }[]>((gs, l) => {
    const id = l.sceneId ?? l.scene;
    const g = gs[gs.length - 1];
    if (g && g.id === id) g.lines.push(l);
    else gs.push({ id, scene: l.scene || '(untitled scene)', lines: [l] });
    return gs;
  }, []);

/** Why a library doc starts unticked: it may be another video's, or an agent's. */
const notOurs = (f: CommitLibFile) =>
  f.kind === 'template' ? "a template: nothing says which video's" : f.kind ? 'not used by this video' : 'not a component, layout or template';

/**
 * What the dialog says in place of the form until it is closed: a commit that didn't simply go in (`out`: a hook's
 * output to read and copy, a warning with a command in it), or what Look again found. `again`: offer to look again.
 */
type Outcome = { title: string; out?: string; note?: string; again?: boolean };

/** The dialog itself: its ticks, message and answer are its own, and go when it closes. */
export const CommitForm: React.FC<CommitOpen> = ({ lesson, st, message: first, held = [], unticked = [], changed = [] }) => {
  const { files, hashes, library, unusedAssets: unused, becomeYours, branch } = st;
  // Changed Sound settings: shared by every video, and changed only in the unlocked editor, so they start ticked.
  const sound = st.sound ?? null;
  // Library docs and Sound settings to leave out of this commit, as they are. A doc not known to be this video's starts
  // out: it may be an agent's edit or another video's, and committed here it would be the committer's, with no trailer, for one click.
  const starts = library.filter((f) => f.unused).map((f) => f.path);
  const [leave, setLeave] = useState<Set<string>>(() => new Set([...starts, ...unticked.filter((p) => files.includes(p))]));
  const setTicked = (path: string, ticked: boolean) => {
    const next = new Set(leave);
    if (ticked) next.delete(path);
    else next.add(path);
    setLeave(next);
  };
  const [message, setMessage] = useState(first);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // Live: an edit can come in while the status is read or the dialog is up (an alignment re-timing the staging, a
  // change on disk merged), and the commit takes the files as they were listed.
  const save = useStore((s) => s.save);
  const saveError = useStore((s) => s.saveError);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const taken = files.length - leave.size;
  const msg = message.trim();
  const commit = async () => {
    if (!msg || !taken || busy) return;
    const s = useStore.getState();
    setBusy(true);
    let r: Awaited<ReturnType<typeof api.commit>>;
    try {
      // What the dialog showed goes back with it: anything written since, and the server commits nothing.
      r = await api.commit(lesson, msg, [...unused.map((c) => c.file), ...leave], { files: hashes, lines: becomeYours });
    } catch (e) {
      // The server says whether the commit went in (`committed`); with no answer, or the editor stopped, no one knows.
      // One that went in may carry a warning from before the failure, with a command in it.
      const went = e instanceof ApiError ? e.body.committed : undefined;
      const warning = e instanceof ApiError && typeof e.body.warning === 'string' ? e.body.warning : '';
      setOutcome({
        title: went === false ? 'Nothing was committed' : went === true ? 'Committed, then this failed' : 'Commit failed',
        out: warning ? `${(e as Error).message}\n\n${warning}` : (e as Error).message,
        note: went === undefined ? "Whether anything was committed isn't known: git log shows it." : undefined,
        again: true,
      });
      setBusy(false);
      // In, then a failure: the lines are the committer's now, and the assets it left out are gone, as after any commit.
      if (went === true) {
        forgetUnused(unused.map((c) => c.file));
        await s.refreshApprovals().catch(() => undefined);
      }
      return;
    }
    setBusy(false);
    forgetUnused(r.dropped);
    // What it did beyond the files listed, briefly: the assets it deleted, the docs and settings it left out.
    const deleted = unused.filter((c) => r.dropped.includes(c.file)).map(unusedName);
    const left = [...library.filter((f) => r.left.includes(f.path)).map((f) => f.name), ...(sound && r.left.includes(sound) ? ['Sound settings'] : [])];
    const went = `Committed ${r.sha}${r.branch ? ` on ${r.branch}` : ''}`;
    const also = [deleted.length ? `Deleted unused downloads: ${listed(deleted)}.` : '', left.length ? `Left out: ${listed(left)}.` : ''].filter(Boolean).join(' ');
    if (r.warning) setOutcome({ title: went, out: r.warning, note: also || undefined });
    else {
      close();
      s.flash(also ? `${went}. ${also}` : `${went}.`);
    }
    // The badges after it, outside the commit: a failure here is no failed commit.
    await s.refreshApprovals().catch(() => undefined);
  };

  /**
   * Reads again what a commit would take, with this message and what was unticked, and shows it in a fresh form; or says
   * here why there is nothing to show. Dropped if the dialog was closed or opened again while it read.
   */
  const again = async () => {
    if (reading) return;
    setReading(true);
    const at = useCommit.getState().n;
    const fresh = () => useCommit.getState().n === at;
    try {
      const { st, held } = await look(lesson);
      if (!fresh()) return;
      if (st.blocked) setOutcome({ title: "Can't commit", note: `Looked again: ${st.blocked}`, again: true });
      else if (!st.files.length) setOutcome({ title: 'Nothing to commit', note: 'Looked again: nothing for this video is left to commit.' });
      else {
        // What was unticked stays unticked while it is listed, changed or not: ticked again, one click would commit what
        // was chosen to be left out, or what hasn't been seen. One that changed since it was unticked is marked.
        const kept = [...leave].filter((p) => !starts.includes(p) && st.files.includes(p));
        const moved = kept.filter((p) => changed.includes(p) || st.hashes[p] !== hashes[p]);
        useCommit.setState((c) => ({ open: { lesson, st, message, held, unticked: kept, changed: moved }, n: c.n + 1 }));
      }
    } catch (e) {
      if (fresh()) setOutcome({ title: "Couldn't look again", note: `Couldn't read what to commit: ${(e as Error).message}`, again: true });
    } finally {
      setReading(false);
    }
  };

  if (outcome)
    return (
      <Modal title={outcome.title} className="commit" onClose={close}>
        <div className="commit-body">
          {outcome.out && <pre className="commit-out">{outcome.out}</pre>}
          {outcome.note && <p>{outcome.note}</p>}
        </div>
        <div className="commit-foot">
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            {outcome.again && (
              <button type="button" onClick={() => void again()} disabled={reading} title="Read again what a commit would take, with this message">
                {reading ? 'Looking again…' : 'Look again'}
              </button>
            )}
            <button type="button" className="primary" onClick={close} autoFocus>
              Close
            </button>
          </div>
        </div>
      </Modal>
    );

  const lib = new Set(library.map((f) => f.path));
  const art = (f: string) => /(^|\/)public\//.test(f) && !/(^|\/)public\/vo\//.test(f);
  const own = files.filter((f) => !lib.has(f) && !art(f) && f !== sound);
  const cards = files.filter((f) => !lib.has(f) && art(f));
  // A file the commit deletes (a take's folder emptied, a script's old name) says so.
  const gone = (f: string) => hashes[f] === null && <i> (deleted)</i>;
  // An untick Look again kept, on a file whose contents changed since it was unticked.
  const since = (f: string) =>
    changed.includes(f) && (
      <>
        {' '}
        <span className="chip warn" title="Its contents changed since you unticked it. Look at it before you tick it.">
          changed since
        </span>
      </>
    );
  const fileItems = (xs: string[]) =>
    list(
      xs.map((f) => (
        <li key={f}>
          {f}
          {gone(f)}
        </li>
      )),
    );

  return (
    <Modal title={`Commit ${plural(taken, 'file')}`} className="commit" onClose={() => !busy && close()}>
      <form
        className="commit-form"
        onSubmit={(e) => {
          e.preventDefault();
          void commit();
        }}
        onKeyDown={(e) => {
          // Enter commits from the message and the Commit button only. On a tick the choice of what goes in is still being made.
          const t = e.target as HTMLInputElement;
          if (e.key === 'Enter' && t.tagName === 'INPUT' && t.type !== 'text') e.preventDefault();
        }}
      >
        <div className="commit-body">
          {save !== 'saved' && (
            // A save that failed, or a staging file gone, can stand with no edit waiting: say what the top bar says.
            <p className="commit-unsaved">
              {save === 'error'
                ? `${saveError ? notSaved(saveError).replace(/\.$/, '') : 'Not saved'}. This commit takes the files as they are on disk, not as the editor shows them.`
                : "Some of your edits on screen aren't saved yet, so this commit doesn't have them."}
            </p>
          )}
          {becomeYours.length > 0 && (
            // Exactly which VO lines this commit makes the committer's: what is being signed. First, so they are read first.
            <section>
              <b>{plural(becomeYours.length, 'VO line')} will count as yours</b>
              <p>
                Committed without an AI trailer, these lines count as approved by you. Each is new or changed since the last commit, or signed off by a reviewed
                marker. Read them first:
              </p>
              {byScene(becomeYours).map((g, k) => (
                <React.Fragment key={k}>
                  <div className="commit-scene">{g.scene}</div>
                  {list(
                    g.lines.map((l, i) => (
                      <li key={i}>
                        {l.text}
                        {l.draft && (
                          <>
                            {' '}
                            <span className="chip warn">{l.draft === 'tag' ? 'an AI draft, its NEW VO tag taken off' : 'an AI draft, moved or copied'}</span>
                          </>
                        )}
                        {l.marker && (
                          <>
                            {' '}
                            <span className="chip warn">an AI draft, signed off by {l.marker}</span>
                          </>
                        )}
                      </li>
                    )),
                  )}
                </React.Fragment>
              ))}
              <p>
                Lines still tagged NEW VO stay AI drafts, so they aren't listed. Nor is an AI draft you only cued, or moved where git can follow it:
                cue markers and moves don't change who wrote a line.
                {becomeYours.some(short) &&
                  ` A line of under ${SHORT} letters and digits is the exception: git can't follow one that short, so once moved it counts as new.`}
                {becomeYours.some((l) => l.draft === 'moved' && !short(l)) &&
                  ' A longer draft marked moved or copied is one git lost track of: its script was renamed and rewritten too far for git to call it a rename.'}
              </p>
            </section>
          )}
          <section>
            {own.length > 0 && (
              <>
                <b>Video ({own.length})</b>
                {fileItems(own)}
              </>
            )}
            {sound && (
              <ul className="commit-list ticks">
                <li>
                  <label title={sound}>
                    <input type="checkbox" checked={!leave.has(sound)} onChange={(e) => setTicked(sound, e.target.checked)} /> <b>Sound settings</b> (all videos)
                    {gone(sound)}
                    {since(sound)}
                  </label>
                  {leave.has(sound) && !!st.soundTakes && (
                    <div className="hint warn">
                      Left out, {st.soundTakes === 1 ? 'the take' : `the ${st.soundTakes} takes`} of {lesson} made with these settings will show as made with other
                      settings in a checkout of this commit.
                    </div>
                  )}
                </li>
              </ul>
            )}
            {library.length > 0 && (
              <>
                <b>Library ({library.length})</b>, shared by every video. Untick one to leave it out of this commit, as it is.
                {library.some((f) => f.unused) && " One not known to be this video's starts unticked: it may be another video's, or an agent's."}
                <ul className="commit-list ticks">
                  {library.map((f) => (
                    <li key={f.path}>
                      <label title={f.path}>
                        <input type="checkbox" checked={!leave.has(f.path)} onChange={(e) => setTicked(f.path, e.target.checked)} />{' '}
                        {f.name} {f.kind && <span>({f.kind})</span>} {f.unused && <span className="chip warn">{notOurs(f)}</span>}
                        {gone(f.path)}
                        {since(f.path)}
                      </label>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {cards.length > 0 && (
              <>
                <b>Pictures, clips and assets ({cards.length})</b>
                {fileItems(cards)}
                {held.length > 0 && (
                  // Why an asset nothing places goes in, and how to drop it: the rule `assetsHeld` keeps it by.
                  <p>
                    {held.map(unusedName).join(', ')}: {held.length === 1 ? 'its file and manifest entry go' : 'their files and manifest entries go'} in though nothing
                    places {held.length === 1 ? 'it' : 'them'} now, since undo, redo or the clipboard could still put {held.length === 1 ? 'it' : 'them'} back. Reload the
                    page to drop {held.length === 1 ? 'it' : 'them'}.
                  </p>
                )}
              </>
            )}
            {unused.length > 0 && (
              <p>
                Leaves out downloaded assets no video uses ({unused.map(unusedName).join(', ')}; {(unused.reduce((n, c) => n + c.bytes, 0) / 1e6).toFixed(1)} MB) and
                deletes them here: placing one again downloads it again.
              </p>
            )}
          </section>
        </div>
        <div className="commit-foot">
          <label className="commit-msg">
            Message
            <input ref={input} value={message} onChange={(e) => setMessage(e.target.value)} disabled={busy} />
          </label>
          <div className="hint">
            Committed as you{branch ? ` on ${branch}` : ''}, with no AI trailer.{!taken && ' Every file is left out: tick one to commit it.'}
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
            <button type="button" onClick={close} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={!msg || !taken || busy}>
              {busy ? 'Committing…' : 'Commit'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
};
