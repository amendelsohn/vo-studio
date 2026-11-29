// The side panels' layout: a dragged width kept per mode and side, a double-click forgetting it, and the fold kept for
// this browser. Run: node scripts/test.mjs editor/src/layout
import './test-browser';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { useLayout } from './layout';

beforeEach(() => {
  localStorage.removeItem('vo-studio.cols');
  localStorage.removeItem('vo-studio.fold');
  useLayout.setState({ widths: {}, fold: false });
});

test('a width is kept per mode and side, rounded, and null forgets it', () => {
  const { setWidth } = useLayout.getState();
  setWidth('stage.l', 244.6);
  setWidth('script.r', 300);
  assert.deepEqual(useLayout.getState().widths, { 'stage.l': 245, 'script.r': 300 });
  assert.deepEqual(JSON.parse(localStorage.getItem('vo-studio.cols')!), { 'stage.l': 245, 'script.r': 300 });
  setWidth('stage.l', null);
  assert.deepEqual(useLayout.getState().widths, { 'script.r': 300 });
});

test('the fold toggles and is kept', () => {
  useLayout.getState().toggleFold();
  assert.equal(useLayout.getState().fold, true);
  assert.equal(localStorage.getItem('vo-studio.fold'), 'true');
  useLayout.getState().toggleFold();
  assert.equal(useLayout.getState().fold, false);
  assert.equal(localStorage.getItem('vo-studio.fold'), 'false');
});
