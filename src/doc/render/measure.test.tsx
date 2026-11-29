// Measured text waits for its font. Run: node scripts/test.mjs src/doc/render/measure
// Effects don't run here, so drawing again and letting the frame go are checked in a real render instead.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { fontWait } from './measure';

// delayRender keeps its handles on window. Node has none, so give it one to count them on.
const win = { remotion_delayRenderHandles: [] as number[], remotion_delayRenderTimeouts: {} };
(globalThis as { window?: unknown }).window = win;

test('measuring before the font is in holds the render; once it is in, nothing waits', async () => {
  let load = () => {};
  const wait = fontWait(new Promise<void>((resolve) => (load = resolve)));
  const Measured: React.FC = () => <>{String(wait.useLoaded())}</>;
  assert.equal(renderToStaticMarkup(<Measured />), 'false');
  assert.equal(win.remotion_delayRenderHandles.length, 1);
  load();
  await wait.settled;
  assert.equal(renderToStaticMarkup(<Measured />), 'true');
  assert.equal(win.remotion_delayRenderHandles.length, 1);
});

test('a font that fails to load does not leave measured text waiting', async () => {
  const wait = fontWait(Promise.reject(new Error('no font')));
  await wait.settled;
  win.remotion_delayRenderHandles.length = 0;
  const Measured: React.FC = () => <>{String(wait.useLoaded())}</>;
  assert.equal(renderToStaticMarkup(<Measured />), 'true');
  assert.equal(win.remotion_delayRenderHandles.length, 0);
});
