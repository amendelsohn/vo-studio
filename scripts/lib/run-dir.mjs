/**
 * A directory of a run's own in tmp, for what a render script makes on the way: Remotion's webpack bundle (public/ is
 * linked into it, not copied: scripts/lib/bundler.ts) and the files Chrome and Remotion write. Given no outDir,
 * bundle() makes a directory in tmp that nothing removes, so on a RAM-backed /tmp every storyboard, contact sheet and
 * specimen sheet kept its bundle there until a reboot.
 *
 * Removed however the run ends: finished, failed, exited early, or stopped by Ctrl+C (SIGINT), the editor's Cancel
 * (SIGTERM) or a closed terminal (SIGHUP). A signal exits at once, 128 plus its number, and Remotion's own exit hook
 * still kills its browser. Only a SIGKILL (Cancel's, if a job is still running 3 s after its SIGTERM) leaves one.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { join } from 'node:path';

/** `name` is the script's, for the directory's name. `remove` can run more than once. */
export const runDir = (name) => {
  const dir = mkdtempSync(join(tmpdir(), `${name}-run-`));
  const remove = () => rmSync(dir, { recursive: true, force: true });
  process.on('exit', remove);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => {
      remove();
      process.exit(128 + constants.signals[sig]);
    });
  }
  return { dir, remove };
};
