import './project';
import { migrateLesson, migrateLibraryDoc } from './migrate';
import type { Library, LibraryDoc, LessonDoc, SceneTemplateDoc } from './types';

/**
 * The project's saved documents, for the Remotion bundle (renders, the
 * storyboard, Remotion Studio). Webpack's `require.context` picks up every JSON
 * under the project's `content/` at bundle time, so a video saved in the editor
 * becomes a composition with no list to update. `@vo-studio-project` is the
 * project's folder (an alias the bundler is given, see remotion.config.ts). The
 * editor itself (Vite) never imports this file; it loads documents through its
 * own server.
 *
 * Import `./project` first: the documents are migrated as they are read, and
 * the plugins' migrations have to be installed by then.
 */
declare const require: {
  context(dir: string, recursive: boolean, re: RegExp): { keys(): string[]; (id: string): unknown };
};

const all = <T,>(ctx: ReturnType<typeof require.context>): T[] => ctx.keys().map((k) => ctx(k) as T);

const byId = <T extends { id: string }>(docs: T[]): Record<string, T> => Object.fromEntries(docs.map((d) => [d.id, d]));

/** Library docs that fail to read are skipped with a console error, as sidecars are. */
const libDocs = <T extends LibraryDoc | SceneTemplateDoc>(ctx: ReturnType<typeof require.context>): T[] =>
  all<unknown>(ctx).flatMap((raw) => {
    try {
      return [migrateLibraryDoc<T>(raw)];
    } catch (e) {
      console.error(`content/library: skipped a doc: ${(e as Error).message}`);
      return [];
    }
  });

/** Sidecars that fail to read are skipped with a console error, so one bad file can't take down every render. */
export const LESSONS: LessonDoc[] = all<unknown>(require.context('@vo-studio-project/content/videos', false, /\.json$/)).flatMap((raw) => {
  try {
    return [migrateLesson(raw)];
  } catch (e) {
    console.error(`content/videos: skipped a sidecar: ${(e as Error).message}`);
    return [];
  }
});

export const LIBRARY: Library = {
  components: byId(libDocs<LibraryDoc>(require.context('@vo-studio-project/content/library/components', false, /\.json$/))),
  layouts: byId(libDocs<LibraryDoc>(require.context('@vo-studio-project/content/library/layouts', false, /\.json$/))),
  templates: byId(libDocs<SceneTemplateDoc>(require.context('@vo-studio-project/content/library/templates', false, /\.json$/))),
};
