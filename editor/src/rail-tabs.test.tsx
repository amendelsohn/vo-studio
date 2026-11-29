// Stage's rail tabs as the ARIA tabs pattern has them: one tab in the Tab order, ← → Home End between them, each
// tied to the panel it shows. Run: node scripts/test.mjs editor/src/rail-tabs
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type React from 'react';
import { RailTabs } from './panels/RailTabs';
import { RAIL_PANEL, tabKey, useRail } from './stage-rail';
import { elementsIn, runComponent } from './test-hooks';

type El = React.ReactElement<Record<string, unknown>>;
const draw = (editor: 'scene' | 'element') => elementsIn(runComponent(RailTabs, { editor }).out) as El[];
const tabs = (els: El[]) => els.filter((e) => e.props.role === 'tab');
const key = (els: El[], k: string) => {
  let prevented = false;
  const list = els.find((e) => e.props.role === 'tablist')!;
  (list.props.onKeyDown as (e: object) => void)({ key: k, preventDefault: () => (prevented = true), stopPropagation: () => {} });
  return prevented;
};

test('the arrows wrap round the row, Home and End go to its ends, other keys do nothing', () => {
  assert.deepEqual([tabKey('ArrowRight', 'cue'), tabKey('ArrowRight', 'scene'), tabKey('ArrowLeft', 'cue'), tabKey('Home', 'scene'), tabKey('End', 'cue'), tabKey('a', 'cue')], ['library', 'cue', 'scene', 'cue', 'scene', null]);
});

test('in the scene editor: the current tab is selected and the one in the Tab order, each controls the panel, and an arrow moves the tab', () => {
  useRail.getState().setTab('cue');
  const els = draw('scene');
  const row = els.find((e) => e.props.role === 'tablist')!;
  assert.equal(row.props['aria-label'], 'Scene editor');
  assert.deepEqual(
    tabs(els).map((t) => [t.props.id, t.props['aria-selected'], t.props.tabIndex, t.props['aria-controls']]),
    [
      ['rail-tab-cue', true, 0, RAIL_PANEL],
      ['rail-tab-library', false, -1, RAIL_PANEL],
      ['rail-tab-scene', false, -1, RAIL_PANEL],
    ],
  );
  assert.ok(key(els, 'ArrowRight'));
  assert.equal(useRail.getState().tab, 'library');
  assert.ok(key(draw('scene'), 'End'));
  assert.equal(useRail.getState().tab, 'scene');
  assert.ok(!key(draw('scene'), 'x'), 'a key it has no use for is left to the editor (. steps a cue)');
});

test('over the element editor: none selected, the last one tabbable and marked, the arrows only move the focus', () => {
  const r = useRail.getState();
  r.setTab('library');
  r.open('element');
  const els = draw('element');
  assert.deepEqual(
    tabs(els).map((t) => [t.props['aria-selected'], t.props.tabIndex, t.props.className, t.props['aria-controls']]),
    [
      [false, -1, '', undefined],
      [false, 0, 'last', undefined],
      [false, -1, '', undefined],
    ],
  );
  assert.ok(key(els, 'ArrowLeft'));
  assert.deepEqual([useRail.getState().editor, useRail.getState().tab], ['element', 'library']);
  // A click (or Enter) on one goes back to the scene editor on it.
  (tabs(els)[2].props.onClick as (e: object) => void)({ detail: 1, currentTarget: { blur: () => {} } });
  assert.deepEqual([useRail.getState().editor, useRail.getState().tab], ['scene', 'scene']);
});
