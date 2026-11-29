import React from 'react';
import { RAIL_PANEL, RAIL_TABS, railTabId, tabKey, useRail, type RailEditor } from '../stage-rail';

/**
 * The scene editor's tabs (Cue, Library, Scene), as the ARIA tabs pattern has them: one tab in the Tab order (the
 * current one, or over the element editor the last one), ← and → between them, Home and End to the ends, each tied
 * to the panel it shows. Over the element editor they are quieter and none is current: a click, Enter or Space on one
 * closes the element editor on that tab, and the arrows only move the focus, so walking the row doesn't close it.
 */
export const RailTabs: React.FC<{ editor: RailEditor }> = ({ editor }) => {
  const tab = useRail((r) => r.tab);
  const setTab = useRail((r) => r.setTab);
  const row = React.useRef<HTMLElement>(null);
  const sub = editor === 'element';
  // Where the focus is in the row, for the arrows: the focused tab, else the tabbable one.
  const focusedTab = () => {
    const id = (document.activeElement as HTMLElement | null)?.id;
    return RAIL_TABS.find((x) => railTabId(x.id) === id)?.id ?? tab;
  };
  return (
    <nav
      ref={row}
      className={`rail-tabs${sub ? ' sub' : ''}`}
      role="tablist"
      aria-label="Scene editor"
      onKeyDown={(e) => {
        const to = tabKey(e.key, focusedTab());
        if (!to) return;
        e.preventDefault();
        e.stopPropagation();
        if (!sub) setTab(to);
        row.current?.querySelector<HTMLElement>(`#${railTabId(to)}`)?.focus();
      }}
    >
      {RAIL_TABS.map((tb) => {
        const on = !sub && tab === tb.id;
        return (
          <button
            key={tb.id}
            id={railTabId(tb.id)}
            role="tab"
            aria-selected={on}
            aria-controls={sub ? undefined : RAIL_PANEL}
            tabIndex={tab === tb.id ? 0 : -1}
            className={on ? 'active' : sub && tab === tb.id ? 'last' : ''}
            // A click leaves no focus on the tab: a key pressed after it (. to step a cue) would show the keyboard's ring.
            onClick={(e) => {
              setTab(tb.id);
              if (e.detail) e.currentTarget.blur();
              // From the keyboard over the element editor: the row is drawn again for the scene editor, focus kept on it.
              else if (sub) requestAnimationFrame(() => document.getElementById(railTabId(tb.id))?.focus());
            }}
            title={sub ? `${tb.hint}. Back to the scene editor on this tab; the selection stays` : tb.hint}
          >
            {tb.label}
          </button>
        );
      })}
    </nav>
  );
};
