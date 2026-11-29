// How a job's run ends: a browser it leaves running is killed, and a disk full or over its quota is said plainly.
// Run: node scripts/test.mjs editor/server/job-ends
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs, { existsSync, readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, beforeEach, describe, test } from 'node:test';
import { spaceProblem, watchTree } from './job-ends';
import { scratchDir } from './test-scratch';

const SCRATCH = scratchDir('job-ends');
const started = new Set<number>();
after(() => {
  for (const pid of started) if (alive(pid)) process.kill(pid, 'SIGKILL');
  SCRATCH.remove();
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => boolean, ms = 5000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(20)) if (f()) return;
  throw new Error('timed out');
};
// Ignores SIGTERM, as a browser left by a crashed page does.
const STUBBORN = "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)";

describe('a run that ends', () => {
  test("leaves nothing it started running: a browser in a group of its own, and one in the run's group, both deaf to SIGTERM", async () => {
    const pids = join(SCRATCH.dir, 'pids');
    // As remotion: a browser launched in a process group of its own (detached), one more process in the run's group,
    // then the run fails a moment later and leaves both.
    const run = `
      const { spawn } = require('node:child_process');
      const a = spawn(process.execPath, ['-e', ${JSON.stringify(STUBBORN)}], { detached: true, stdio: 'ignore' });
      const b = spawn(process.execPath, ['-e', ${JSON.stringify(STUBBORN)}], { stdio: 'ignore' });
      require('node:fs').writeFileSync(${JSON.stringify(pids)}, a.pid + ' ' + b.pid);
      setTimeout(() => process.exit(1), 400);
    `;
    const other = spawn(process.execPath, ['-e', STUBBORN], { stdio: 'ignore' });
    started.add(other.pid!);
    const root = spawn(process.execPath, ['-e', run], { stdio: 'ignore' });
    const tree = watchTree(root.pid, 50);
    await new Promise((r) => root.on('close', r));
    const [a, b] = readFileSync(pids, 'utf8').split(' ').map(Number);
    for (const p of [a, b]) started.add(p);
    assert.ok(alive(a) && alive(b), 'left running by the run');
    assert.equal(tree.sweep(), 2);
    await until(() => !alive(a) && !alive(b));
    // Something it didn't start is left alone.
    assert.ok(alive(other.pid!));
    other.kill('SIGKILL');
  });

  test('with nothing left, kills nothing; with no process, watches nothing', async () => {
    const root = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 100)'], { stdio: 'ignore' });
    const tree = watchTree(root.pid, 50);
    await new Promise((r) => root.on('close', r));
    assert.equal(tree.sweep(), 0);
    assert.equal(watchTree(undefined).sweep(), 0);
    assert.ok(existsSync('/proc/self/stat'), 'a Linux /proc, where the editor runs');
  });
});

// Against a /proc made up here, where pids are reused at once: nothing is really killed, process.kill is stood in for.
describe('a run that ends, its pids since taken by other processes', () => {
  type P = { ppid: number; pgid: number; start: number };
  const procs = new Map<number, P>();
  const killed: number[] = [];
  const real = { readdirSync: fs.readdirSync, readFileSync: fs.readFileSync, kill: process.kill };
  beforeEach(() => {
    procs.clear();
    killed.length = 0;
    procs.set(process.pid, { ppid: 1, pgid: process.pid, start: 50 }); // the editor, leading its own group
    const f = fs as unknown as Record<string, unknown>;
    f.readdirSync = (p: string, ...r: unknown[]) => (p === '/proc' ? [...procs.keys()].map(String).concat(['self', 'sys']) : (real.readdirSync as (...a: unknown[]) => unknown)(p, ...r));
    f.readFileSync = (p: string, ...r: unknown[]) => {
      const m = typeof p === 'string' && /^\/proc\/(\d+|self)\/stat$/.exec(p);
      if (!m) return (real.readFileSync as (...a: unknown[]) => unknown)(p, ...r);
      const q = procs.get(m[1] === 'self' ? process.pid : Number(m[1]));
      if (!q) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      // pid (name) state ppid pgrp session tty tpgid flags minflt cminflt majflt cmajflt utime stime cutime cstime
      // priority nice threads itrealvalue starttime ...
      return `${m[1] === 'self' ? process.pid : m[1]} (x) S ${q.ppid} ${q.pgid} ${q.pgid} 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 ${q.start} 0 0`;
    };
    (process as unknown as Record<string, unknown>).kill = (pid: number, sig?: string | number) => {
      if (sig === 0) return true;
      killed.push(pid);
      procs.delete(pid);
      return true;
    };
    syncBuiltinESMExports();
  });
  afterEach(() => {
    const f = fs as unknown as Record<string, unknown>;
    f.readdirSync = real.readdirSync;
    f.readFileSync = real.readFileSync;
    process.kill = real.kill;
    syncBuiltinESMExports();
  });
  const ROOT = 900001;
  const NEVER = 1e8; // no look but the first and those asked for

  test("a group that emptied during the job, its number since taken by a command in another terminal, is left alone", () => {
    procs.set(ROOT, { ppid: process.pid, pgid: process.pid, start: 100 });
    procs.set(900002, { ppid: ROOT, pgid: 900002, start: 110 }); // the job's browser, in a group of its own
    const tree = watchTree(ROOT, NEVER);
    procs.delete(900002); // it closes; group 900002 is empty and its number free
    // The pid counter comes round: a command typed in another terminal gets 900002 and leads group 900002, with a
    // child of its own.
    procs.set(777, { ppid: 1, pgid: 777, start: 10 });
    procs.set(900002, { ppid: 777, pgid: 900002, start: 9000 });
    procs.set(900003, { ppid: 900002, pgid: 900002, start: 9001 });
    procs.delete(ROOT); // the job ends
    assert.equal(tree.sweep(), 0);
    assert.deepEqual(killed, []);
  });

  test("once the job's process is reaped and its pid taken, what runs under that pid is not noted", () => {
    procs.set(ROOT, { ppid: process.pid, pgid: process.pid, start: 100 });
    const tree = watchTree(ROOT, NEVER);
    procs.delete(ROOT); // ended and reaped: 'close' waits on its output, and the looks go on till then
    procs.set(ROOT, { ppid: 777, pgid: ROOT, start: 9000 }); // its pid, taken by a process leading a group of its own
    procs.set(900010, { ppid: ROOT, pgid: ROOT, start: 9001 });
    tree.note();
    procs.delete(ROOT);
    tree.sweep();
    assert.deepEqual(killed, []);
  });

  test('what the job left is still killed: a browser group a seen member still holds, with one never seen in it', () => {
    procs.set(ROOT, { ppid: process.pid, pgid: process.pid, start: 100 });
    procs.set(900002, { ppid: ROOT, pgid: 900002, start: 110 });
    procs.set(900004, { ppid: ROOT, pgid: process.pid, start: 111 }); // under the job, in the editor's group
    const tree = watchTree(ROOT, NEVER);
    procs.set(900005, { ppid: 1, pgid: 900002, start: 120 }); // a crash handler, forked twice, never seen under the job
    procs.set(900006, { ppid: 1, pgid: process.pid, start: 130 }); // not the job's, in the editor's group: never killed
    procs.delete(ROOT);
    assert.equal(tree.sweep(), 3);
    assert.deepEqual(killed.sort(), [900002, 900004, 900005]);
  });
});

describe('a disk full or over its quota', () => {
  const tmp = tmpdir();
  test('is said plainly, with where when the line names a path', () => {
    assert.equal(
      spaceProblem(`Error: ENOSPC: no space left on device, write '${tmp}/remotion-x/element-0.png'`),
      `Out of disk space in ${tmp}, where a render keeps its frames: free some space and run it again.`,
    );
    assert.equal(spaceProblem("Error: EDQUOT: disk quota exceeded, open '/home/a/videos/out/.x.mp4'"), 'Over the disk quota on the disk holding /home/a/videos/out: free some space and run it again.');
  });
  test("a quota Node has no name for (errno -122, EDQUOT on Linux) is one, and with no path it names both places", () => {
    assert.equal(spaceProblem('Error: Unknown system error -122: Unknown system error -122, write'), `Over the disk quota (on the disk, or in ${tmp}): free some space and run it again.`);
    assert.equal(spaceProblem('[Error: write failed] { errno: -122, code: undefined }')?.startsWith('Over the disk quota'), true);
  });
  test("Python's, as an align job says it, is one", () => {
    assert.equal(spaceProblem("OSError: [Errno 122] Disk quota exceeded: '/home/a/vo-studio/aligner/out.json'"), 'Over the disk quota on the disk holding /home/a/vo-studio/aligner: free some space and run it again.');
    assert.equal(spaceProblem("OSError: [Errno 28] No space left on device: '/home/a/x'"), 'Out of disk space on the disk holding /home/a: free some space and run it again.');
  });
  test("any other line is not one: the limit on file watchers (ENOSPC too), a service's quota, a -122 that isn't an errno", () => {
    for (const l of [
      'Error: Page crashed!',
      'Rendered 122/300',
      'Error: exit -12',
      'TypeError: x is not a function',
      "Error: ENOSPC: System limit for number of file watchers reached, watch '/home/a/vo-studio/src'",
      'huggingface_hub.errors.HfHubHTTPError: 429 Client Error: Too Many Requests: quota exceeded for this model',
      'warning: the error -122 frames dropped',
    ])
      assert.equal(spaceProblem(l), null, l);
  });
});
