/// <reference types="vite/client" />

declare module 'virtual:vo-studio-project' {
  import type { ProjectConfig } from '../../src/plugin/types';
  import type { EditorExtension } from '../../src/plugin/editor';
  const config: ProjectConfig;
  export default config;
  export const editorExtensions: EditorExtension[];
}
