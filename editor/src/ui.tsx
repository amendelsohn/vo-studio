import React, { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { MIN_W, NARROW_AT, OWN, OWN_NARROW, maxW, useLayout, type Side } from './layout';

/** A field in a dialog: what it holds isn't in the doc, so the browser's undo and redo are its own. */
const inDialog = (el: EventTarget | null) => !!(el as Element | null)?.closest?.('.modal');

/**
 * Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y (or Cmd) in a field that commits to the doc as it is typed in: the editor's undo and
 * redo, which App runs on `vo-studio:undo` and `vo-studio:redo`. The browser's undo there came back as one more edit, and left the
 * editor's out of reach. A field in a dialog keeps the browser's. True if it took the key.
 */
export const docUndoKey = (e: React.KeyboardEvent<HTMLElement>): boolean => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
  const k = e.key.toLowerCase();
  if ((k !== 'z' && k !== 'y') || inDialog(e.currentTarget)) return false;
  e.preventDefault();
  window.dispatchEvent(new Event(k === 'y' || e.shiftKey ? 'vo-studio:redo' : 'vo-studio:undo'));
  return true;
};

/**
 * The browser's own undo or redo reaching a field that commits to the doc: from its menu, or Ctrl+Z in a search field
 * running on into the last field typed in, focused or not. Never an edit; the field keeps what it showed. In a dialog
 * it is the field's own undo, which Ctrl+Z there is left to, and it takes.
 */
export const nativeHistory = (e: React.ChangeEvent) => /^history(Undo|Redo)$/.test((e.nativeEvent as InputEvent).inputType ?? '') && !inDialog(e.target);

/** A failed save as the top bar says it: "Not saved: …", or the reason alone when it says so itself ("Nothing saved: …"). */
export const notSaved = (why: string | null | undefined) => (why && /^Nothing saved\b/.test(why) ? why : `Not saved: ${why ?? ''}`);

/**
 * Esc in a field: it leaves the field, which commits what was typed as leaving it does, and the keys go back to the
 * editor (the next Esc deselects). Not an Esc that ends an IME word, nor one in a dialog, which closes the dialog. True
 * if it took the key.
 */
export const escLeaves = (e: React.KeyboardEvent<HTMLElement>): boolean => {
  if (e.key !== 'Escape' || e.nativeEvent.isComposing || inDialog(e.currentTarget)) return false;
  e.currentTarget.blur();
  return true;
};

/**
 * Esc on a select leaves it as escLeaves has a field do, so `,` `.` B G work again and the next Esc deselects. A pick
 * is made as it changes, so there is nothing to commit. typing() gives a select every key, so App asks this first.
 * Not an Esc in a dialog, which closes the dialog. True if it took the key.
 */
export const escLeavesSelect = (e: KeyboardEvent): boolean => {
  const t = e.target as HTMLElement | null;
  if (e.key !== 'Escape' || e.isComposing || t?.tagName !== 'SELECT' || inDialog(t)) return false;
  t.blur();
  return true;
};

/** The key goes to a field: text being typed, a select's options, a slider's arrows, the Space that ticks a checkbox.
 * A checkbox ticked with Space keeps focus (one clicked lets it go: letGoOfMousePicks) but takes no other keys, so the
 * shortcuts still work after one; nor does a select take Ctrl keys, so Ctrl+Z after a pick made with its keys undoes it.
 * App's keys and the stage's zoom keys both ask it. */
export const typing = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  if (t.tagName === 'SELECT') return !(e.ctrlKey || e.metaKey);
  if (t.isContentEditable || t.tagName === 'TEXTAREA') return true;
  if (t.tagName !== 'INPUT') return false;
  const type = (t as HTMLInputElement).type;
  if (type === 'range') return e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key === 'PageUp' || e.key === 'PageDown';
  // Space works a checkbox, radio, colour well, file picker or input button, and a radio's arrows pick in its group.
  // Other keys stay shortcuts.
  if (type === 'checkbox' || type === 'color' || type === 'file' || type === 'button' || type === 'submit' || type === 'reset') return e.key === ' ';
  if (type === 'radio') return e.key === ' ' || e.key.startsWith('Arrow');
  return true;
};

/**
 * A select picked from with the mouse gives focus back, or the next keys go on picking in it (an arrow changes the
 * tone again, a digit the zoom) and the shortcuts wait until something else is clicked. One reached with Tab keeps
 * focus: its arrows are how it is used. It lets go as the change sets off, before the select's own handler: a dialog
 * that handler opens (New folder…) then finds focus on the page, not on the select, and gives none back to it when it
 * closes. Returns what stops it.
 *
 * A checkbox clicked, or its label, lets go the same way, or Space ticks it again rather than playing. One reached with
 * Tab and ticked with Space keeps focus (any key since the last press says so), and so does one in a dialog, where the
 * editor's keys are off and Tab goes on from it.
 */
export const letGoOfMousePicks = (w: Pick<Window, 'addEventListener' | 'removeEventListener'>) => {
  let pressed: EventTarget | null = null;
  let clicked: Node | null = null;
  const down = (e: PointerEvent) => {
    pressed = e.target;
    clicked = e.target as Node | null;
  };
  const key = () => (clicked = null);
  const left = (e: FocusEvent) => e.target === pressed && (pressed = null);
  const change = (e: Event) => e.target instanceof HTMLSelectElement && e.target === pressed && e.target.blur();
  const click = (e: MouseEvent) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || t.type !== 'checkbox' || !clicked || inDialog(t)) return;
    if (t === clicked || [...(t.labels ?? [])].some((l) => l.contains(clicked))) t.blur();
  };
  w.addEventListener('pointerdown', down, true);
  w.addEventListener('keydown', key, true);
  w.addEventListener('focusout', left, true);
  w.addEventListener('change', change, true);
  w.addEventListener('click', click, true);
  return () => {
    w.removeEventListener('pointerdown', down, true);
    w.removeEventListener('keydown', key, true);
    w.removeEventListener('focusout', left, true);
    w.removeEventListener('change', change, true);
    w.removeEventListener('click', click, true);
  };
};

/** A labelled row in an inspector. */
export const Field: React.FC<{ label: string; children: React.ReactNode; wide?: boolean; title?: string }> = ({ label, children, wide, title }) => {
  // A <label> names its first input for assistive tech and clicks; wide fields hold
  // composite widgets (an asset picker's buttons), where a label click would press a button.
  const Tag = wide ? 'div' : 'label';
  return (
    <Tag className={`field${wide ? ' wide' : ''}`} title={title}>
      <span className="flabel">{label}</span>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        {children}
      </div>
    </Tag>
  );
};

/**
 * A number input that commits as you type; arrow keys step, shift x10. While typing it commits only a value in range
 * and leaves the field as typed ("1." stays "1.", a 6 on the way to 600 is not clamped up to the minimum); leaving the
 * field (Esc leaves it too) or Enter clamps what is there and commits it. A field only tabbed through commits nothing,
 * so a stored 418.6813 is not rounded to the 418.68 it shows.
 */
export const Num: React.FC<{
  value: number | undefined;
  onChange: (v: number) => void;
  /** Whole numbers only (frames). */
  int?: boolean;
  step?: number;
  min?: number;
  max?: number;
  width?: number | string;
  placeholder?: string;
  /** What the number is, shown on hover: for a field in a row with others, where the row's label names them all. */
  title?: string;
  /** False for a field not in the doc (Stagger, a setting for the next action): see Text's. */
  docUndo?: boolean;
  /**
   * For a field showing no value because what it sets differs (mixed): a step by the arrows, the spinner or the wheel,
   * by how much, for each to take from its own value. An empty field would step from nothing to its minimum, or to 10.
   */
  onStep?: (by: number) => void;
  /**
   * For a number whose sign is drawn for it (an amount a plugin's element draws with its own minus sign): typed with its minus sign, as it shows, it is
   * read as its size, -5 as 5. Only what is typed: a step by the arrows, the spinner or the wheel still stops at `min`.
   */
  unsigned?: boolean;
}> = ({ value, onChange, int, step = 1, min, max, width = '100%', placeholder, title, docUndo = true, onStep, unsigned }) => {
  const shown = value === undefined ? '' : String(round(value));
  const [text, setText] = useState(shown);
  const focused = useRef(false);
  // While the field shows no value, its steps go to onStep. Which way the spinner or the wheel stepped is kept as it
  // starts, since the step itself reaches an empty field as its minimum either way.
  const mixed = value === undefined ? onStep : undefined;
  const way = useRef(1);
  // Typed in since the last commit: only then do leaving the field and Enter commit.
  const edited = useRef(false);
  // A new value from outside (undo, another field, the canvas) replaces the text, unless it is what is being typed.
  useEffect(() => {
    if (!focused.current || value === undefined || sized(Number(text)) !== value) setText(shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const parse = (s: string) => {
    const n = Number(s);
    return s.trim() === '' || !Number.isFinite(n) ? null : n;
  };
  // What typed text says: an unsigned field reads a minus sign typed with the number as nothing more than how it shows.
  const sized = (n: number) => (unsigned ? Math.abs(n) : n);
  const typedValue = (s: string) => {
    const n = parse(s);
    return n === null ? null : sized(n);
  };
  // Typed and not committed (a lone minus sign, a number out of range): no edit yet, so Ctrl+Z takes back that typing
  // first. The editor's undo would undo some earlier step and leave the typing there; the browser's takes back the
  // whole run of typing, keystrokes already committed as steps too, and the field committed what it put back as one
  // more step.
  const draft = () => focused.current && edited.current && typedValue(text) !== value;
  const finish = () => {
    if (!edited.current) return setText(shown);
    edited.current = false;
    const n = typedValue(text);
    if (n === null) return setText(shown);
    const v = clamp(int ? Math.round(n) : n, min, max);
    if (v !== value) onChange(v);
    setText(String(round(v)));
  };
  return (
    <input
      type="number"
      value={text}
      step={step}
      min={min}
      max={max}
      placeholder={placeholder}
      title={title}
      style={{ width }}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        finish();
      }}
      onMouseDown={(e) => mixed && (way.current = e.nativeEvent.offsetY < e.currentTarget.clientHeight / 2 ? 1 : -1)}
      onWheel={(e) => mixed && (way.current = e.deltaY < 0 ? 1 : -1)}
      onChange={(e) => {
        if (docUndo && nativeHistory(e) && !draft()) return;
        // Typing comes as an InputEvent saying so; a step by the spinner or the wheel says nothing.
        if (mixed && !(e.nativeEvent as InputEvent).inputType) return mixed(way.current * step);
        setText(e.target.value);
        edited.current = true;
        const n = (e.nativeEvent as InputEvent).inputType ? typedValue(e.target.value) : parse(e.target.value);
        if (n !== null && (!int || Number.isInteger(n)) && n === clamp(n, min, max)) onChange(n);
      }}
      onKeyDown={(e) => {
        if (escLeaves(e)) return;
        // The field shows the value again; what was committed stays with the editor's undo, for the next Ctrl+Z.
        if (docUndo && draft() && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z' && !inDialog(e.currentTarget)) {
          e.preventDefault();
          setText(shown);
          return void (edited.current = false);
        }
        // The value undone to shows as it comes in (the effect above); nothing typed is left to commit on leaving.
        if (docUndo && !draft() && docUndoKey(e)) return void (edited.current = false);
        if (e.key === 'Enter') finish();
        if (mixed && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          return mixed((e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1));
        }
        if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.shiftKey) {
          e.preventDefault();
          const n = (value ?? 0) + (e.key === 'ArrowUp' ? 1 : -1) * step * 10;
          onChange(clamp(n, min, max));
        }
      }}
    />
  );
};

const round = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, min?: number, max?: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));

/**
 * A text input that commits as you type. While it has focus it shows what was typed, not the value read back: a field
 * whose value is parsed (a list of numbers, a number default) keeps a trailing comma or a lone minus sign until you
 * leave it, and then shows what was kept.
 */
export const Text: React.FC<{
  value: string | undefined;
  /** A lazy field's change may answer later, false if it didn't take (a rename refused): see `commit`. */
  onChange: (v: string) => unknown;
  placeholder?: string;
  multiline?: boolean;
  /**
   * Commit once, on leaving the field or Enter, not per keystroke: for names other things refer to (a slot), and a
   * box whose every commit rebuilds what it lists (a table's rows).
   */
  lazy?: boolean;
  /**
   * False for a field whose value isn't in the doc: Ctrl+Z there is the browser's, in the field, as in a dialog. The
   * editor's would undo a step that has nothing to do with it.
   */
  docUndo?: boolean;
  /**
   * What a lazy field commits of what was typed (a table's rows: without the empty lines at the end). While it has
   * focus, what was typed stays as it is when it tidies to the value: the line break an Enter just put in stays.
   */
  tidy?: (typed: string) => string;
}> = ({ value, onChange, placeholder, multiline, lazy, docUndo = true, tidy }) => {
  const [draft, setDraft] = useState(value ?? '');
  const focused = useRef(false);
  // A lazy field typed in since its last commit. Only that commits: Enter and then leaving the field commits once.
  const dirty = useRef(false);
  const commits = useRef(0);
  // Undone or redone from inside the field: it shows the value the undo left, though it has focus.
  const undone = useRef(false);
  const [undos, undid] = useReducer((n: number) => n + 1, 0);
  // A lazy field with nothing typed since its last commit shows the value too, focused or not: a slot deleted on a
  // confirm whose dialog gave the field focus back before the deletion landed shows it gone, not the old name.
  useEffect(() => {
    const same = focused.current && !undone.current && !!tidy && tidy(draft) === (value ?? '');
    if (!same && (!focused.current || undone.current || (lazy && !dirty.current))) setDraft(value ?? '');
    undone.current = false;
  }, [value, undos]);
  // A box of lines (a table's rows) commits on Enter once the line break is in: its text as it reads after the Enter.
  const enter = useRef(false);
  const commit = (draftNow = draft) => {
    if (!lazy || !dirty.current) return;
    dirty.current = false;
    const typed = tidy ? tidy(draftNow) : draftNow;
    if (typed === (value ?? '')) return;
    const was = value ?? '';
    const mine = ++commits.current;
    const r = onChange(typed);
    // One that answers later and didn't take (a rename refused or declined) leaves the value as it was: the field
    // shows it again, unless typed in or committed again since. One that took shows its new value already.
    if (r instanceof Promise)
      r.then(
        (ok) => ok === false && mine === commits.current && !dirty.current && setDraft(was),
        () => undefined,
      );
  };
  // Removed while typed in (the inspector moving to another element), it gets no blur: what was typed still commits.
  const commitLater = useRef(commit);
  commitLater.current = commit;
  useEffect(() => () => commitLater.current(), []);
  const props = {
    value: draft,
    placeholder,
    style: { width: '100%' },
    onFocus: () => (focused.current = true),
    onBlur: () => {
      focused.current = false;
      commit();
      setDraft(value ?? '');
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (escLeaves(e)) return;
      // A lazy field's draft isn't an edit yet: the browser's undo takes back what was typed in it.
      if (docUndo && !(lazy && dirty.current) && docUndoKey(e)) {
        undone.current = true;
        return undid();
      }
      const enters = !!lazy && e.key === 'Enter' && !e.nativeEvent?.isComposing;
      // Committed as the line break goes in, not before: Enter where a line starts (to add a row above it) would
      // commit the two lines run together.
      enter.current = enters && !!multiline;
      if (enters && !multiline) commit();
    },
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (docUndo && nativeHistory(e) && !(lazy && dirty.current && focused.current)) return;
      setDraft(e.target.value);
      if (lazy) dirty.current = true;
      else onChange(e.target.value);
      if (enter.current) commit(e.target.value);
      enter.current = false;
    },
  };
  return multiline ? <textarea {...props} rows={3} /> : <input {...props} />;
};

export const Select = <T extends string>({
  value,
  options,
  onChange,
  labels,
}: {
  value: T | undefined;
  options: readonly T[];
  onChange: (v: T) => void;
  labels?: Partial<Record<T, string>>;
}) => (
  <select value={value ?? ''} onChange={(e) => onChange(e.target.value as T)} style={{ width: '100%' }}>
    {value === undefined && <option value="">–</option>}
    {options.map((o) => (
      <option key={o} value={o}>
        {labels?.[o] ?? o}
      </option>
    ))}
  </select>
);

/** `mixed`: some of a selection have it and some don't (drawn half-ticked); a click sets it on all of them. */
export const Check: React.FC<{ value: boolean | undefined; onChange: (v: boolean) => void; label?: string; mixed?: boolean; disabled?: boolean }> = ({ value, onChange, label, mixed, disabled }) => (
  <label className="row" style={{ gap: 4, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.5 : undefined }}>
    <input
      type="checkbox"
      disabled={disabled}
      checked={!!value}
      ref={(n) => {
        if (n) n.indeterminate = !!mixed;
      }}
      onChange={(e) => onChange(e.target.checked)}
    />
    {label && <span>{label}</span>}
  </label>
);

/** What Tab stops at in a dialog, in order: the fields, buttons, links and players that are enabled and drawn. */
const tabStops = (box: HTMLElement) =>
  [...box.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, audio[controls], video[controls], [tabindex]')].filter(
    (el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && (el as HTMLInputElement).type !== 'hidden' && el.getClientRects().length > 0,
  );

/** A field that takes typed text, not a tick, a slider or a button. */
const takesText = (el: HTMLElement) =>
  el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(checkbox|radio|range|color|file|button|submit|reset|image)$/.test((el as HTMLInputElement).type));

/**
 * Focus into a dialog as it opens: its first text field, or the dialog itself when it has none, so its keys are its
 * own. Left where it was, focus stayed on the button behind that opened it or on one clicked before (a mode tab): Space
 * and Enter pressed that, and what was typed for the dialog went nowhere. Focus already in it (a field or button the
 * dialog focuses itself) stays.
 */
export const focusInto = (box: HTMLElement) => {
  if (box.contains(document.activeElement)) return;
  (tabStops(box).find(takesText) ?? box).focus();
};

/**
 * Tab and Shift+Tab go round a dialog's fields and buttons and never out of it, to the page behind, where Space and
 * Enter would press what Tab reached. From focus outside it (a button that was focused, disabled or gone) Tab goes to
 * its first, Shift+Tab to its last. True if it took the key.
 *
 * A player is one stop here but six in the browser (play, the timeline, volume and the rest), all reported as the
 * player, so Tab in one is left to the browser: wrapping from it would skip the rest. Modal's focus backstop takes
 * focus back when Tab goes on out of the dialog from there.
 */
export const keepTabIn = (e: KeyboardEvent, box: HTMLElement): boolean => {
  if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return false;
  const stops = tabStops(box);
  const at = e.target as Node | null;
  const first = stops[0];
  const last = stops[stops.length - 1];
  const inside = !!at && at !== box && box.contains(at);
  if (inside && /^(AUDIO|VIDEO)$/.test((at as HTMLElement).tagName)) return false;
  const to = !first ? box : !inside ? (e.shiftKey ? last : first) : e.shiftKey && at === first ? last : !e.shiftKey && at === last ? first : null;
  if (!to) return false;
  e.preventDefault();
  to.focus();
  return true;
};

/**
 * A dialog over the editor. Focus goes into it as it opens (`focusInto`), Tab keeps it there (`keepTabIn`), Esc closes
 * it, and none of the editor's keys work behind it (App checks for `.modal-back`). Enter in a field is the field's
 * form's: a dialog with an action to submit puts its fields in a `<form>`, as New video and Commit do. As it closes,
 * focus goes back to what had it as it opened.
 */
export const Modal: React.FC<{ title: string; onClose: () => void; children: React.ReactNode; className?: string }> = ({ title, onClose, children, className }) => {
  const back = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // Read as it first draws, before a field in it takes focus with autoFocus.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  // The way the last Tab went: 1 on, -1 back, 0 for any other key since.
  const tabbed = useRef(0);
  useLayoutEffect(() => {
    if (box.current) focusInto(box.current);
  }, []);
  /** This dialog, when it is the one on top: an ask dialog over it takes its own keys and focus. */
  const topBox = () => ([...document.querySelectorAll('.modal-back')].at(-1) === back.current ? box.current : null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = topBox();
      if (!el) return;
      tabbed.current = e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : 0;
      if (e.key === 'Escape' && !e.isComposing) onClose();
      else keepTabIn(e, el);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  useEffect(() => {
    // The backstop: focus that lands behind the dialog comes back, whatever took it there (Tab on out of a player, or a
    // stop keepTabIn doesn't know). A Tab goes round, to the first or, with Shift, the last; anything else as it opened.
    const onFocus = (e: FocusEvent) => {
      const el = topBox();
      if (!el || el.contains(e.target as Node)) return;
      const stops = tabStops(el);
      if (tabbed.current) ((tabbed.current > 0 ? stops[0] : stops.at(-1)) ?? el).focus();
      else focusInto(el);
    };
    window.addEventListener('focusin', onFocus);
    return () => {
      window.removeEventListener('focusin', onFocus);
      // Back to what had focus, if it is still on the page and focus went nowhere else as the dialog went: a dialog
      // drawn in its place takes it first.
      const now = document.activeElement;
      if (opener?.isConnected && opener !== document.body && (!now || now === document.body)) opener.focus();
    };
  }, []);
  return (
    // A press on the backdrop closes it, but not the second press of a double-click that opened it (Commit…'s).
    <div ref={back} className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && e.detail < 2 && onClose()}>
      {/* It takes focus itself (tabIndex -1) when it has no text field, and when a click lands on its words, so that
          focus doesn't fall to the page behind it. */}
      <div ref={box} tabIndex={-1} className={`modal${className ? ` ${className}` : ''}`}>
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
          <h2>{title}</h2>
          <button className="small ghost" onClick={onClose} title="Close (Esc)">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

/** A timecode as the editor shows time everywhere: minutes, seconds and tenths (0:07.4). */
export const tc = (frame: number, fps = 30) => `${Math.floor(frame / fps / 60)}:${((frame / fps) % 60).toFixed(1).padStart(4, '0')}`;

/** A link that opens a note in Obsidian: `vaultRel` is its path in the vault, `.md` or not. */
export const obsidian = (vault: string, vaultRel: string) =>
  `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(vaultRel.replace(/\.md$/, ''))}`;

/** The link that opens a script in Obsidian, from its path in the repository; null when the project names no vault. */
export const scriptInObsidian = (script: string, info: { vault: string; root: string } | null | undefined): string | null => {
  if (!info) return null;
  const root = info.root && info.root !== '.' ? `${info.root}/` : '';
  return obsidian(info.vault, root && script.startsWith(root) ? script.slice(root.length) : script);
};

/** "1 take", "2 takes". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * A pane's height as a Splitter sets it, kept for this browser under `key`: null until dragged, and after a double-click,
 * so the pane keeps its own size.
 */
export const useKeptHeight = (key: string): [number | null, (h: number | null) => void] => {
  const [h, setH] = useState<number | null>(() => {
    const v = Number(localStorage.getItem(key));
    return v > 0 ? v : null;
  });
  const set = React.useCallback(
    (v: number | null) => {
      setH(v);
      if (v === null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(Math.round(v)));
    },
    [key],
  );
  return [h, set];
};

/**
 * A bar between two stacked panes: dragged up or down, it sizes `pane`, the one under it (`onSize`, in px), and the pane
 * above takes what is left. The pane grows to 40% of the window at most (its own style caps a height kept from a taller
 * window at that too), and only as far as `from`, the pane above, can give while keeping `keep` px; it shrinks to `min`.
 * Double-click gives the pane back its own size (null).
 */
export const Splitter: React.FC<{
  pane: React.RefObject<HTMLElement | null>;
  from: () => HTMLElement | null | undefined;
  onSize: (h: number | null) => void;
  min?: number;
  keep?: number;
  title: string;
}> = ({ pane, from, onSize, min = 40, keep = 160, title }) => {
  const [drag, setDrag] = useState(false);
  return (
    <div
      className={`splitter${drag ? ' drag' : ''}`}
      title={`${title}. Double-click for the default size.`}
      onPointerDown={(e) => {
        const el = pane.current;
        if (!el || e.button !== 0) return;
        e.preventDefault();
        const bar = e.currentTarget;
        const y0 = e.clientY;
        const h0 = el.getBoundingClientRect().height;
        const max = Math.min(window.innerHeight * 0.4, h0 + Math.max(0, (from()?.getBoundingClientRect().height ?? 0) - keep));
        bar.setPointerCapture(e.pointerId);
        setDrag(true);
        const move = (m: PointerEvent) => onSize(Math.round(Math.max(Math.min(min, h0), Math.min(Math.max(max, h0), h0 + y0 - m.clientY))));
        const up = () => {
          bar.removeEventListener('pointermove', move);
          bar.removeEventListener('pointerup', up);
          bar.removeEventListener('pointercancel', up);
          setDrag(false);
        };
        bar.addEventListener('pointermove', move);
        bar.addEventListener('pointerup', up);
        bar.addEventListener('pointercancel', up);
      }}
      onDoubleClick={() => onSize(null)}
    />
  );
};

/**
 * A bar on the edge between a side panel and the middle of a workspace: dragged, it sizes that panel (kept per mode), and
 * a double-click gives the panel back its own width. It sits in the panel's grid column, over the panel's border, so the
 * workspace keeps its three columns.
 */
const ColSplitter: React.FC<{ mode: string; side: Side; col: number; rows: string }> = ({ mode, side, col, rows }) => {
  const [drag, setDrag] = useState(false);
  const setWidth = useLayout((x) => x.setWidth);
  const key = `${mode}.${side}`;
  return (
    <div
      className={`colsplit ${side}${drag ? ' drag' : ''}`}
      // An absolute grid item's auto end line is the container's edge: span one column, and its rows (`useColumns`).
      style={{ gridColumn: `${col} / span 1`, gridRow: rows }}
      title={`Drag to size the ${side === 'l' ? 'left' : 'right'} panel. Double-click for its own width; \\ hides both side panels.`}
      onPointerDown={(e) => {
        const ws = e.currentTarget.parentElement;
        const panel = side === 'l' ? ws?.firstElementChild : ws?.querySelector(':scope > .panel.right');
        if (!panel || e.button !== 0) return;
        e.preventDefault();
        const bar = e.currentTarget;
        const x0 = e.clientX;
        const w0 = panel.getBoundingClientRect().width;
        bar.setPointerCapture(e.pointerId);
        setDrag(true);
        const move = (m: PointerEvent) => {
          const dx = m.clientX - x0;
          setWidth(key, Math.max(MIN_W, Math.min(maxW(), w0 + (side === 'l' ? dx : -dx))));
        };
        const up = () => {
          bar.removeEventListener('pointermove', move);
          bar.removeEventListener('pointerup', up);
          bar.removeEventListener('pointercancel', up);
          setDrag(false);
        };
        bar.addEventListener('pointermove', move);
        bar.addEventListener('pointerup', up);
        bar.addEventListener('pointercancel', up);
      }}
      onDoubleClick={() => setWidth(key, null)}
    />
  );
};

/** Whether the window is `NARROW_AT` wide or less, kept up to date as it is resized. */
const narrowQuery = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(`(max-width: ${NARROW_AT}px)`) : null);
const useNarrow = () =>
  React.useSyncExternalStore(
    (on) => {
      const q = narrowQuery();
      q?.addEventListener('change', on);
      return () => q?.removeEventListener('change', on);
    },
    () => narrowQuery()?.matches ?? false,
    () => false,
  );

/**
 * A workspace's columns: its side panels at the widths dragged in this mode (or their own, narrower up to NARROW_AT
 * wide), or folded away, and the bars
 * that size them. `left: false` for a workspace with only a right panel (Video). `own`: a side's width before any drag,
 * where the mode's isn't the usual. `rows`: the grid rows the bars run down, by side (one row unless given: Stage's left
 * rail runs the full height, its timeline row too).
 */
export const useColumns = (
  mode: string,
  { left = true, own = {}, rows = {} }: { left?: boolean; own?: Partial<Record<Side, string>>; rows?: Partial<Record<Side, string>> } = {},
) => {
  const fold = useLayout((x) => x.fold);
  const lw = useLayout((x) => x.widths[`${mode}.l`]);
  const rw = useLayout((x) => x.widths[`${mode}.r`]);
  // Their own widths are narrower in a window up to NARROW_AT wide, for the middle; a dragged width wins.
  const base = useNarrow() ? OWN_NARROW : OWN;
  const track = (side: Side, w: number | undefined) => (fold ? '0px' : w ? `min(${w}px, 40vw)` : (own[side] ?? base[side]));
  const cols = [...(left ? [track('l', lw)] : []), 'minmax(0, 1fr)', track('r', rw)];
  return {
    className: fold ? ' fold' : '',
    style: { gridTemplateColumns: cols.join(' ') } as React.CSSProperties,
    splitters: fold ? null : (
      <>
        {left && <ColSplitter mode={mode} side="l" col={1} rows={rows.l ?? '1 / span 1'} />}
        <ColSplitter mode={mode} side="r" col={cols.length} rows={rows.r ?? '1 / span 1'} />
      </>
    ),
  };
};

/* ---------------------------------------------------------------- icons */

/**
 * The editor's line icons: 16px boxes drawn in currentColor at a 1.5px stroke, so they take the text colour of what they
 * sit in and centre with its words (`.icon` is inline-flex, vertical-align middle). Monochrome, unlike an emoji.
 */
const Svg: React.FC<{ children: React.ReactNode; size?: number; className?: string }> = ({ children, size = 14, className }) => (
  <svg
    className={`icon${className ? ` ${className}` : ''}`}
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {children}
  </svg>
);
export const IconCamera: React.FC<{ size?: number; className?: string }> = (p) => (
  <Svg {...p}>
    <rect x="1.75" y="4.25" width="9" height="7.5" rx="1.5" />
    <path d="M10.75 7l3.5-2v6l-3.5-2" />
  </Svg>
);
export const IconFolder: React.FC<{ size?: number; className?: string }> = (p) => (
  <Svg {...p}>
    <path d="M1.75 4.25a1 1 0 0 1 1-1h3.4l1.5 1.75h5.6a1 1 0 0 1 1 1v6.25a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1z" />
  </Svg>
);
export const IconLock: React.FC<{ size?: number; className?: string; open?: boolean }> = ({ open, ...p }) => (
  <Svg {...p}>
    <rect x="3.25" y="7.25" width="9.5" height="6.5" rx="1.5" />
    <path d={open ? 'M5.5 7.25V5a2.5 2.5 0 0 1 4.9-.7' : 'M5.5 7.25V5a2.5 2.5 0 0 1 5 0v2.25'} />
  </Svg>
);
export const IconEye: React.FC<{ size?: number; className?: string; off?: boolean }> = ({ off, ...p }) => (
  <Svg {...p}>
    <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" />
    <circle cx="8" cy="8" r="2" />
    {off && <path d="M2.5 13.5l11-11" />}
  </Svg>
);
const CHEVRON = { left: 'M9.75 3.5L5.25 8l4.5 4.5', right: 'M6.25 3.5L10.75 8l-4.5 4.5', down: 'M3.5 6.25L8 10.75l4.5-4.5' } as const;
export const IconChevron: React.FC<{ size?: number; className?: string; dir: keyof typeof CHEVRON }> = ({ dir, ...p }) => (
  <Svg {...p}>
    <path d={CHEVRON[dir]} />
  </Svg>
);
/** A disclosure's chevron: points right, and turns down as what it folds opens (.take-chev.open). */
export const IconDisclose: React.FC<{ open: boolean }> = ({ open }) => (
  <svg className={`take-chev${open ? ' open' : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 6l6 6-6 6" />
  </svg>
);
/**
 * A panel header that folds the part under it (Layouts' and Components' Library, Script's Read-aloud): an h3 holding one
 * button, the chevron and the name, so it reads as the panel's other headers do and the keyboard can open it.
 */
export const Disclosure: React.FC<{ open: boolean; onToggle: () => void; title?: string; className?: string; children: React.ReactNode }> = ({
  open,
  onToggle,
  title,
  className,
  children,
}) => (
  <h3 className={`disclose${className ? ` ${className}` : ''}`}>
    <button aria-expanded={open} onClick={onToggle} title={title}>
      <IconDisclose open={open} />
      {children}
    </button>
  </h3>
);
export const IconClose: React.FC<{ size?: number; className?: string }> = (p) => (
  <Svg {...p}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Svg>
);
/** Empty: a circle struck through, for a field left blank on purpose. */
export const IconEmpty: React.FC<{ size?: number; className?: string }> = (p) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="5" />
    <path d="M4.5 11.5l7-7" />
  </Svg>
);
/** Duplicate: two sheets, one over the other. */
export const IconDuplicate: React.FC<{ size?: number; className?: string }> = (p) => (
  <Svg {...p}>
    <rect x="5.25" y="5.25" width="8.5" height="8.5" rx="1.5" />
    <path d="M10.75 2.25h-7a1.5 1.5 0 0 0-1.5 1.5v7" />
  </Svg>
);
/**
 * To the front or the back: two sheets stacked, the one that goes there filled. Front: the upper sheet whole and
 * filled, the lower one's edge showing behind it. Back: the lower sheet filled where it shows, the upper one an outline.
 */
export const IconLayer: React.FC<{ size?: number; className?: string; dir: 'front' | 'back' }> = ({ dir, ...p }) => (
  <Svg {...p}>
    {dir === 'front' ? (
      <>
        <path d="M10 6h2.25a1.25 1.25 0 0 1 1.25 1.25v5a1.25 1.25 0 0 1-1.25 1.25h-5A1.25 1.25 0 0 1 6 12.25V10" />
        <rect x="2.5" y="2.5" width="7.5" height="7.5" rx="1.25" fill="currentColor" fillOpacity={0.45} />
      </>
    ) : (
      <>
        <path d="M10 6h2.25a1.25 1.25 0 0 1 1.25 1.25v5a1.25 1.25 0 0 1-1.25 1.25h-5A1.25 1.25 0 0 1 6 12.25V10h4z" fill="currentColor" fillOpacity={0.45} />
        <rect x="2.5" y="2.5" width="7.5" height="7.5" rx="1.25" />
      </>
    )}
  </Svg>
);
/** Delete: a bin. */
export const IconTrash: React.FC<{ size?: number; className?: string }> = (p) => (
  <Svg {...p}>
    <path d="M2.75 4.25h10.5M6.25 4.25V2.75h3.5v1.5M4.25 4.25l.6 8.6a1 1 0 0 0 1 .9h4.3a1 1 0 0 0 1-.9l.6-8.6" />
  </Svg>
);
export const IconMore: React.FC<{ size?: number; className?: string }> = (p) => (
  <Svg {...p}>
    <circle cx="3.5" cy="8" r="0.6" fill="currentColor" />
    <circle cx="8" cy="8" r="0.6" fill="currentColor" />
    <circle cx="12.5" cy="8" r="0.6" fill="currentColor" />
  </Svg>
);

/**
 * An on/off setting as a small round icon button, in place of a checkbox and its word: pressed while on (aria-pressed),
 * the icon saying which state it is in. Its name (`label`: "Lock", "Hide") stays the same whichever state it is in, as
 * a toggle button's must, or a screen reader says the state twice; `title` is the longer tooltip, which may say the state.
 */
export const IconToggle: React.FC<{
  value: boolean | undefined;
  onChange: (v: boolean) => void;
  label: string;
  title: string;
  tabIndex?: number;
  children: React.ReactNode;
}> = ({ value, onChange, label, title, tabIndex, children }) => (
  <button type="button" className={`small icon-toggle${value ? ' on' : ''}`} aria-pressed={!!value} aria-label={label} title={title} tabIndex={tabIndex} onClick={() => onChange(!value)}>
    {children}
  </button>
);

/** The index a key moves to in a row that takes one Tab stop (a toolbar, a tab row): ← and → wrap round, Home and End the ends. null: not one of those keys. */
export const rovingKey = (key: string, i: number, n: number): number | null => {
  if (n <= 0) return null;
  const to = key === 'ArrowRight' ? (i + 1) % n : key === 'ArrowLeft' ? (i - 1 + n) % n : key === 'Home' ? 0 : key === 'End' ? n - 1 : -1;
  return to < 0 ? null : to;
};

/**
 * A toolbar's one Tab stop (the ARIA toolbar pattern): Tab lands on the button last moved to (the first, to begin
 * with), ←/→/Home/End move between its buttons. Spread the result on the toolbar; each button gets tabIndex
 * `stop(i)`. Buttons are found in the toolbar's order, a disabled one skipped (aria-disabled ones stay in it).
 */
export const useRovingToolbar = () => {
  const [at, setAt] = useState(0);
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const i = items.indexOf(e.target as HTMLButtonElement);
    if (i < 0) return;
    const to = rovingKey(e.key, i, items.length);
    if (to === null) return;
    // Its own: not the editor's too, where an arrow nudges the selection and Home goes to the start.
    e.preventDefault();
    e.stopPropagation();
    setAt(to);
    items[to].focus();
  };
  // A click (or focus by any other way) moves the stop there too.
  const onFocus = (e: React.FocusEvent<HTMLElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const i = items.indexOf(e.target as HTMLButtonElement);
    if (i >= 0) setAt(i);
  };
  return { toolbar: { role: 'toolbar' as const, onKeyDown, onFocus }, stop: (i: number) => (i === at ? 0 : -1) };
};
