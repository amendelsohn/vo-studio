import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { keepTabIn } from './ui';

/**
 * In-app replacements for prompt() and confirm(): styled, non-blocking, and
 * they work inside embedded browser panes where the native ones are disabled.
 *
 *   const name = await askText('Name the layout', 'Two columns');
 *   if (await askConfirm('Delete it?', { danger: true })) ...
 */

type TextDialog = {
  kind: 'text';
  title: string;
  value: string;
  hint?: React.ReactNode;
  /** Cleans what was typed (an id: letters, digits, dashes); the dialog shows the result. */
  clean?: (s: string) => string;
  /** A reason the cleaned value can't be used (a name already taken); the dialog stays open and says so. */
  validate?: (s: string) => string | null;
  resolve: (v: string | null) => void;
};
type ConfirmDialog = {
  kind: 'confirm';
  title: string;
  message?: React.ReactNode;
  ok: string;
  danger?: boolean;
  resolve: (v: boolean) => void;
};

type ChoiceDialog = {
  kind: 'choice';
  title: string;
  message?: React.ReactNode;
  choices: { value: string; label: string; primary?: boolean }[];
  resolve: (v: string | null) => void;
};

type Shown = TextDialog | ConfirmDialog | ChoiceDialog;

/** The dialog showing, if any. Exported for tests, which answer it as a click would. */
export const useDialog = create<{ current: Shown | null }>(() => ({ current: null }));

/**
 * What had focus when the dialog opened, and the caret in it. Closing gives them back, so what is typed next goes on
 * where it was: with focus left on the page, a "4" switched to Video. `stop` stops watching it lose focus.
 */
let opener: { el: HTMLElement; range: Range | null; stop: () => void } | null = null;

const show = (current: Shown) => {
  // A dialog that follows another (a confirm, then a name) keeps the first one's opener.
  if (!useDialog.getState().current) {
    opener?.stop();
    const el = typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null);
    const sel = el && el.isContentEditable ? window.getSelection() : null;
    opener = el && el !== document.body ? { el, range: sel?.rangeCount && el.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null, stop: () => undefined } : null;
    // Focus it gives up before the dialog takes it, to the page or anything but the dialog, was let go of on purpose:
    // it doesn't come back.
    const o = opener;
    if (o) {
      const lost = (e: FocusEvent) => {
        o.stop();
        if (opener === o && !(e.relatedTarget as Element | null)?.closest?.('[data-dialog]')) opener = null;
      };
      o.el.addEventListener('focusout', lost);
      o.stop = () => o.el.removeEventListener('focusout', lost);
    }
  }
  useDialog.setState({ current });
};

/**
 * Focus back where it was, unless that is gone from the page. A VO paragraph whose caret can't go back with it (none
 * was in it, or its words were redrawn) stays unfocused: focused bare, it would get a caret at its start, and what is
 * typed next would go in front of its words. What the answer then focuses (a new scene's VO) wins.
 */
const giveBack = () => {
  const o = opener;
  opener = null;
  o?.stop();
  if (!o?.el.isConnected) return;
  const caret = o.range && o.range.startContainer.isConnected && o.range.endContainer.isConnected ? o.range : null;
  if (o.el.isContentEditable && !caret) return;
  o.el.focus({ preventScroll: true });
  const sel = window.getSelection();
  if (caret && sel) {
    sel.removeAllRanges();
    sel.addRange(caret);
  }
};

const answer = (d: Shown, v: unknown) => {
  giveBack();
  useDialog.setState({ current: null });
  (d.resolve as (x: unknown) => void)(v);
};

/** A choice between named options; resolves to the chosen value, or null on cancel. */
export const askChoice = (title: string, choices: ChoiceDialog['choices'], message?: React.ReactNode) =>
  new Promise<string | null>((resolve) => show({ kind: 'choice', title, choices, message, resolve }));

export const askText = (title: string, value = '', opts: { hint?: React.ReactNode; clean?: (s: string) => string; validate?: (s: string) => string | null } = {}) =>
  new Promise<string | null>((resolve) => show({ kind: 'text', title, value, ...opts, resolve }));

export const askConfirm = (title: string, opts: { message?: React.ReactNode; ok?: string; danger?: boolean } = {}) =>
  new Promise<boolean>((resolve) => show({ kind: 'confirm', title, ok: opts.ok ?? 'OK', ...opts, resolve }));

/** Cue and slot names: what survives as an id in a `%%cue:…%%` marker. */
export const idClean = (s: string) => s.trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9_-]/g, '');

/** Cue names: an id, lower case like the ones the editor makes from words. */
export const cueClean = (s: string) => idClean(s).toLowerCase();

export const Dialogs: React.FC = () => {
  const d = useDialog((s) => s.current);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // The value is in place on the first paint and selected before it, so typing straight away replaces it.
  const [shown, setShown] = useState<typeof d>(null);
  if (d !== shown) {
    setShown(d);
    if (d?.kind === 'text') setText(d.value);
  }
  useLayoutEffect(() => {
    if (d?.kind === 'text') {
      input.current?.focus();
      input.current?.select();
    }
  }, [d]);
  // Esc cancels wherever focus is, and goes no further. Taken on its way out of the dialog, it closed the dialog before
  // the editor's own Esc looked for one (that Esc then deselected and stopped the asset and cue picks), and a Modal
  // under it (Help, Sound) closed too. Enter presses the focused button (Cancel first on a dangerous confirm). Tab
  // goes round the dialog's field and buttons, as in a Modal, never to the page behind.
  useEffect(() => {
    if (!d) return;
    const onKey = (e: KeyboardEvent) => {
      if (box.current && keepTabIn(e, box.current)) return;
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      answer(d, d.kind === 'confirm' ? false : null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [d]);
  if (!d) return null;
  const close = (v: unknown) => answer(d, v);
  const cleaned = d.kind === 'text' && d.clean ? d.clean(text) : text.trim();
  const invalid = d.kind === 'text' && d.validate && cleaned ? d.validate(cleaned) : null;
  return (
    // A press on the backdrop cancels, but not the second press of a double-click that opened the dialog (a cue chip's).
    // It takes no focus of its own, which would undo the focus given back.
    <div
      className="modal-back"
      data-dialog
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget || e.detail >= 2) return;
        e.preventDefault();
        close(d.kind === 'confirm' ? false : null);
      }}
    >
      <div ref={box} className="modal" style={{ minWidth: 380 }}>
        <h2>{d.title}</h2>
        {d.kind === 'choice' ? (
          <>
            {d.message && <div style={{ color: 'var(--dim)', lineHeight: 1.5 }}>{d.message}</div>}
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
              <button onClick={() => close(null)}>Cancel</button>
              {d.choices.map((c) => (
                <button key={c.value} className={c.primary ? 'primary' : ''} autoFocus={c.primary} onClick={() => close(c.value)}>
                  {c.label}
                </button>
              ))}
            </div>
          </>
        ) : d.kind === 'text' ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (cleaned && !invalid) close(cleaned);
            }}
          >
            <input ref={input} autoFocus value={text} onChange={(e) => setText(e.target.value)} style={{ width: '100%' }} />
            {d.clean && text && cleaned !== text.trim() && <div className="hint">Saved as: {cleaned || '(nothing usable)'}</div>}
            {invalid && <div className="hint" style={{ color: 'var(--bad-ink)', marginTop: 4 }}>{invalid}</div>}
            {d.hint && <div className="hint" style={{ marginTop: 6 }}>{d.hint}</div>}
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
              <button type="button" onClick={() => close(null)}>
                Cancel
              </button>
              <button type="submit" className="primary" disabled={!cleaned || !!invalid}>
                OK
              </button>
            </div>
          </form>
        ) : (
          <>
            {d.message && <div style={{ color: 'var(--dim)', lineHeight: 1.5 }}>{d.message}</div>}
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
              <button autoFocus={!!d.danger} onClick={() => close(false)}>
                Cancel
              </button>
              <button className={d.danger ? 'primary danger-fill' : 'primary'} autoFocus={!d.danger} onClick={() => close(true)}>
                {d.ok}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
