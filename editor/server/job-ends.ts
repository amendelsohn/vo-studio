// How a job's run ends: what it leaves running, and a failure for want of disk space said plainly.
import { readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';

type Proc = { pid: number; ppid: number; pgid: number; start: number };

/**
 * A process as /proc/<pid>/stat has it: its parent, its process group, and when it started (clock ticks since boot),
 * which tells it from a later process given the same pid. The name, in brackets, can hold spaces and brackets: the
 * fields are read from after its last one. Null when there is no such process (or no /proc).
 */
const stat = (pid: number | 'self'): Proc | null => {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, 'latin1');
    // After the name: state, ppid, pgrp, ... starttime is field 22 of the line, the 20th after the name.
    const f = s.slice(s.lastIndexOf(')') + 2).split(' ');
    return { pid: Number(s.slice(0, s.indexOf(' '))), ppid: Number(f[1]), pgid: Number(f[2]), start: Number(f[19]) };
  } catch {
    return null;
  }
};

const all = (): Proc[] => {
  try {
    return readdirSync('/proc')
      .filter((d) => /^\d+$/.test(d))
      .map((d) => stat(Number(d)))
      .filter((p): p is Proc => !!p);
  } catch {
    return [];
  }
};

/**
 * Watches what a job's process `root` starts while it runs: every process under it, and the process group of each.
 * Remotion launches its browser in a process group of its own, and closes it on the way out; a run that fails badly
 * (the page crashed, the disk full) can leave the browser's processes running, and they ignore SIGTERM. Once they are
 * orphans nothing points from the job to them, so they are noted as they appear, every `every` ms, and whenever
 * `note` is called: as the run says it failed, and before Cancel stops it, so what runs then is noted however new.
 * Once the job's process is gone its pid is free, so nothing more is noted under it. `sweep`, once the job's process
 * has ended, stops watching and kills (SIGKILL) whatever it noted that is still running: a process seen under it (the
 * same pid, started at the same time), and any process of a group seen under it that started after the job did,
 * while a process seen under it still holds that group. A group that empties frees its number, for any later process
 * to take as its pid and lead a group of that number; a live member keeps it from being taken. The editor's own group
 * is never one: the job's process is in it (spawned so, a Ctrl+C in the editor's terminal reaches it). Says how many it
 * killed. Linux only (/proc); elsewhere it watches nothing and kills nothing.
 */
export const watchTree = (root: number | undefined, every = 500): { note: () => void; sweep: () => number } => {
  const me = stat('self');
  const born = root === undefined ? undefined : stat(root)?.start;
  if (!me || root === undefined || born === undefined) return { note: () => {}, sweep: () => 0 };
  const seen = new Map<number, number>();
  const groups = new Set<number>();
  const look = () => {
    // The job's process gone (reaped, its pid free for another process): nothing is under it any more.
    if (stat(root)?.start !== born) return;
    const under = new Map<number, Proc[]>();
    for (const p of all()) {
      const kids = under.get(p.ppid);
      if (kids) kids.push(p);
      else under.set(p.ppid, [p]);
    }
    const stack = [...(under.get(root) ?? [])];
    for (let p = stack.pop(); p; p = stack.pop()) {
      seen.set(p.pid, p.start);
      if (p.pgid !== me.pgid) groups.add(p.pgid);
      stack.push(...(under.get(p.pid) ?? []));
    }
  };
  look();
  const timer = setInterval(look, every);
  timer.unref();
  return {
    note: look,
    sweep: () => {
      clearInterval(timer);
      let n = 0;
      const now = all();
      // A group is still the job's only while a process seen under it holds it: once a group empties, its number is
      // free, and any later process can take it as its pid and lead a group of that number.
      const held = new Set(now.filter((p) => seen.get(p.pid) === p.start && groups.has(p.pgid)).map((p) => p.pgid));
      for (const p of now) {
        if (p.pid === process.pid || p.pid === root) continue;
        if (seen.get(p.pid) !== p.start && !(held.has(p.pgid) && p.start >= born)) continue;
        try {
          process.kill(p.pid, 'SIGKILL');
          n++;
        } catch {
          /* gone already, or not ours to kill */
        }
      }
      return n;
    },
  };
};

/**
 * A line of a run's output that says the disk filled up or went over its quota, said plainly, with where when the
 * line names a path: /tmp (where a render keeps its frames) or the disk holding it. Null for any other line. Node
 * reports a quota it has no name for as "Unknown system error -122" (EDQUOT on Linux), Python as "[Errno 122]". A
 * quota that isn't the disk's (a service's "quota exceeded") is not one, nor the limit on file watchers, which Linux
 * also reports as ENOSPC.
 */
export const spaceProblem = (line: string): string | null => {
  if (/file watchers|inotify/i.test(line)) return null;
  const quota = /\bEDQUOT\b|disk quota exceeded|system error -122\b|\berrno:? -122\b|\[errno 122\]/i.test(line);
  if (!quota && !/\bENOSPC\b|no space left on device/i.test(line)) return null;
  const path = /'(\/[^']+)'/.exec(line)?.[1] ?? /"(\/[^"]+)"/.exec(line)?.[1];
  const tmp = tmpdir();
  const inTmp = !!path && (path === tmp || path.startsWith(`${tmp}/`));
  const what = quota ? 'Over the disk quota' : 'Out of disk space';
  const where = !path ? ` (on the disk, or in ${tmp})` : inTmp ? ` in ${tmp}, where a render keeps its frames` : ` on the disk holding ${dirname(path)}`;
  return `${what}${where}: free some space and run it again.`;
};
