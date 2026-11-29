import { createRoot } from 'react-dom/client';
import config, { editorExtensions } from 'virtual:vo-studio-project';
import { installProject } from '../../src/plugin/registry';
import { installEditorExtensions } from './extensions';
import * as actions from './actions';
import { App } from './App';
import { hasFiles } from './dnd';
import { useStore } from './store';
import './styles.css';
import './stage-layout.css';
// After styles.css: Stage's timeline builds on its tokens.
import './multitrack.css';
// Last: the polish of the modes beside Stage, over the rest.
import './modes.css';

// The project's plugins, before anything draws or reads a document.
installProject(config);
installEditorExtensions(editorExtensions);
// Each plugin's own start-up, finished before anything draws. One that fails says so and the rest carry on.
for (const r of await Promise.allSettled(editorExtensions.map(async (ext) => ext.init?.()))) if (r.status === 'rejected') console.error('A plugin failed to start:', r.reason);

if (import.meta.env.DEV) {
  // Dev handle for scripting and debugging from the console: `voStudio.store.getState()`.
  Object.assign(window, { voStudio: { store: useStore, actions } });
  // React's dev build times every render and update with performance.measure for the Performance panel's tracks, and
  // nothing takes the entries off the timeline: playing or scrubbing the stage piled up about 300 MB a minute. A trace
  // being recorded has them already, and nothing here reads them back.
  setInterval(() => performance.clearMeasures(), 2000);
}

// A file dropped anywhere but the stage would open in this tab, leaving the editor: it is refused instead.
window.addEventListener('dragover', (e) => {
  if (e.defaultPrevented || !hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer!.dropEffect = 'none';
});
window.addEventListener('drop', (e) => hasFiles(e) && e.preventDefault());

createRoot(document.getElementById('root')!).render(<App />);
