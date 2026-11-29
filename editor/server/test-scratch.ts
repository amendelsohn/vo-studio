/*
 * Scratch directories for the tests that copy this code somewhere and import it from there (the server finds the package
 * from where its own files are). tsx keeps every module it compiles in tmp, by path, for 8 days: a copy at a fresh
 * mkdtemp path leaves one there per module that nothing reads again, about 1,200 files and 17 MB a full run, which
 * with renders and other runs can fill /tmp until tests fail with ENOSPC. A slot is the same path every time it
 * is used, so the next run reads those back instead.
 *
 * A slot is held with flock(1) by a small process that lives as long as the test process does: two runs at once, in
 * this checkout or another, never share one, and the next run to hold a slot a killed run left empties it first. No
 * flock, or every slot busy: a fresh mkdtemp directory, as before. Tests only.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SLOTS = 8;

/** Slots this process has held: a module imported from one stays loaded, so a second copy there would get it back. */
const held = new Set<string>();

/**
 * Locks `$1` and leaves a process holding the lock until pid `$2` is gone, then prints that holder's pid. Exits 75 when
 * another process holds it. `sleep` gets no copy of the lock, so killing the holder lets it go at once.
 */
const HOLD = [
  'exec 9>>"$1" || exit 1',
  'flock -n 9 || exit 75',
  '(while kill -0 "$2" 2>/dev/null; do sleep 1 9>&-; done) </dev/null >/dev/null 2>&1 &',
  'echo "$!"',
].join('\n');

/** Whether there is a flock(1) to hold a slot with. Without one, HOLD's `flock` exits 127 and every slot would read as busy. */
let flock: boolean | undefined;
const hasFlock = () => (flock ??= spawnSync('flock', ['-V'], { stdio: 'ignore' }).status === 0);

/** The pid of the process holding `file`'s lock for this one; null if another holds it, undefined if it can't be held. */
const hold = (file: string): number | null | undefined => {
  const r = spawnSync('sh', ['-c', HOLD, 'sh', file, String(process.pid)], { encoding: 'utf8' });
  if (r.status === 75) return null;
  const pid = Number(r.stdout?.trim());
  return r.status === 0 && Number.isInteger(pid) && pid > 0 ? pid : undefined;
};

export interface Scratch {
  /** An empty directory, this process's alone until `remove`. */
  dir: string;
  /** Deletes it and lets the slot go. */
  remove(): void;
}

/** A scratch directory for `name` (a test file's, or a test's): a slot if one is free, else a fresh mkdtemp directory. */
export const scratchDir = (name: string): Scratch => {
  const base = join(tmpdir(), `vo-studio-test-${process.getuid?.() ?? 0}`);
  mkdirSync(base, { recursive: true });
  for (let k = 0; hasFlock() && k < SLOTS; k++) {
    const dir = join(base, `${name}-${k}`);
    if (held.has(dir)) continue;
    const holder = hold(`${dir}.lock`);
    if (holder === undefined) break;
    if (holder === null) continue;
    held.add(dir);
    // What a run killed while it held the slot left.
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir);
    return {
      dir,
      remove() {
        rmSync(dir, { recursive: true, force: true });
        try {
          process.kill(holder);
        } catch {
          // Gone already.
        }
      },
    };
  }
  const dir = mkdtempSync(join(tmpdir(), `vo-studio-${name}-`));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
};
