import { defineConfig } from 'vo-studio/plugin';
import barchart from './plugins/barchart';

export default defineConfig({
  name: 'My channel',

  // What the project adds to the editor. `barchart` is a small example in this folder: read it, change it, delete it.
  plugins: [barchart],

  // Colours and faces everything is drawn in. Any of these can be left out.
  theme: {
    // accent: '#e0a83c',
    // bgTop: '#1c2333',
    // bgBottom: '#0b0e16',
  },

  // New videos: frame size and the word clock's pace until a take is recorded.
  // frame: { width: 1080, height: 1920, fps: 30 },   // vertical
  wpm: 150,
});
