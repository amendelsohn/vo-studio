/** The project's config file, through the bundler's `@vo-studio-project` alias (scripts/lib/bundler.ts, editor/vite.config.ts). */
declare module '@vo-studio-project/vo-studio.config' {
  import type { ProjectConfig } from './plugin/types';
  const config: ProjectConfig;
  export default config;
}
