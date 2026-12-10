// A commit cut short (see commit.test.ts): a hook that hangs or fails, the editor stopped or killed while it runs, and
// the repository's index after it, as they left it but for the files committed. Its own file, so it runs beside the others.
// Run: node scripts/test.mjs editor/server/commit-cut-short
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { AI, commitOf, comp, HERE, LIB, nul, PICS, scratch, SCRIPT, SCRIPT_V1, SIDECAR, sidecar, statusOf } from './commit.fixture';

/* ------------------------------------------------------------ the repo's index, and a commit cut short */

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const until = async (what: string, ok: () => boolean, ms = 8000) => {
  for (const t = Date.now(); !ok(); await sleep(50)) if (Date.now() - t > ms) throw new Error(`waited ${ms} ms for ${what}`);
};

/** A scratch repo with the video as its author committed it. */
const committed = (name: string) => {
  const repo = scratch(name);
  repo.init();
  repo.write(`${LIB}/components/cp-a.json`, comp('cp-a', 'A'));
  repo.write(SIDECAR, sidecar(0));
  repo.write(SCRIPT, SCRIPT_V1);
  repo.write('docs/notes.md', 'notes v1\n');
  repo.git('add', '-A');
  repo.git('commit', '-q', '-m', 'author: start');
  return { repo, base: repo.git('rev-parse', 'HEAD') };
};
const hook = (repo: ReturnType<typeof scratch>, name: string, body: string) => {
  repo.write(`.git/hooks/${name}`, `#!/bin/sh\n${body}\n`);
  chmodSync(join(repo.root, '.git/hooks', name), 0o755);
};
/** What a commit leaves in the git dir that it shouldn't: locks, and the editor's temporary indexes and journals. */
const junk = (repo: ReturnType<typeof scratch>) => readdirSync(join(repo.root, '.git')).filter((f) => /vo-studio-|\.lock$/.test(f));
const MANIFEST = `${PICS}/manifest.json`;
const ZZ = { file: 'zz-pic', ext: 'png', name: 'ZZ Pic' };
/** Their edit, and the file of an asset they placed nowhere, which their commit drops. */
const withDownload = (repo: ReturnType<typeof scratch>) => {
  repo.write(SIDECAR, sidecar(1));
  repo.write(MANIFEST, [ZZ]);
  repo.write(`${PICS}/zz-pic.png`, Buffer.from('fake png'));
};
const downloads = (repo: ReturnType<typeof scratch>) => ({
  manifest: (JSON.parse(repo.read(MANIFEST)) as { file: string }[]).map((e) => e.file),
  art: existsSync(join(repo.root, PICS, 'zz-pic.png')),
});
/** How a server exited, or that it is still running 5 s on. */
const stops = (ed: { gone: Promise<unknown> }) => Promise.race([ed.gone, sleep(5000).then(() => 'still running')]);

/** The editor API in a process of its own, which a test stops as Ctrl+C or kill -9 would. */
const APART = `import { createServer } from 'node:http';
// As Vite 8 has it: signal-exit (in its bundle) on SIGINT, SIGTERM and SIGHUP, which acts only when it is the only
// listener, by raising the signal again with none left; and Vite's own SIGTERM listener, which shuts the server down.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  const l = () => process.listeners(sig).length === 1 && (process.off(sig, l), process.kill(process.pid, sig));
  process.on(sig, l);
}
process.once('SIGTERM', () => (console.log('SHUTTING DOWN'), setTimeout(() => process.exit(0), 300)));
const { handle } = await import('./api.ts');
const srv = createServer((q, r) => void handle(q, r).then((ok: boolean) => ok || ((r.statusCode = 404), r.end())));
srv.listen(0, '127.0.0.1', () => console.log('PORT ' + (srv.address() as { port: number }).port));
`;
const apart: ChildProcess[] = [];
const serveApart = async (repo: ReturnType<typeof scratch>, env: Record<string, string> = {}) => {
  const file = join(repo.code, 'editor/server/serve-apart.mts');
  writeFileSync(file, APART);
  const loader = pathToFileURL(join(HERE, '../../node_modules/tsx/dist/loader.mjs')).href;
  const hooks = pathToFileURL(join(HERE, '../../bin/hooks.mjs')).href;
  const child = spawn(process.execPath, ['--import', loader, '--import', hooks, file], {
    cwd: repo.project,
    env: { ...process.env, VO_STUDIO_PROJECT: repo.project, VO_STUDIO_LOCKED: '0', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  apart.push(child);
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d));
  const gone = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((done) => child.on('exit', (code, signal) => done({ code, signal })));
  await Promise.race([until('the server', () => /PORT \d+/.test(out), 20_000), gone.then(() => Promise.reject(new Error(`the server exited: ${err}`)))]);
  return { url: `http://127.0.0.1:${/PORT (\d+)/.exec(out)?.[1]}`, child, gone, out: () => out };
};

describe("the repo's index, and a commit cut short", () => {
  // A server a failed test left running.
  after(() => apart.forEach((c) => c.exitCode === null && c.signalCode === null && c.kill('SIGKILL')));

  test('a hook that never finishes is stopped after the time limit: they are told why, nothing is committed or staged or left behind', async () => {
    const { repo, base } = committed('commit-hung');
    try {
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0', VO_STUDIO_COMMIT_TIMEOUT_MS: '1500' });
      hook(repo, 'pre-commit', 'sleep 30');
      repo.write(SIDECAR, sidecar(1));
      const r = await commitOf(url, 'T1');
      assert.equal(r.status, 500);
      assert.match(r.error, /git commit was still running after 2 s and was stopped/);
      assert.equal(r.committed, false);
      assert.equal(repo.git('rev-parse', 'HEAD'), base);
      assert.deepEqual(repo.staged(), []);
      assert.deepEqual(junk(repo), []);
      rmSync(join(repo.root, '.git/hooks/pre-commit'));
      assert.equal((await commitOf(url, 'T1')).status, 200);
    } finally {
      repo.close();
    }
  });

  test('a post-commit hook that never finishes is stopped, and their commit, in before it, is theirs: named, and the index caught up', async () => {
    const { repo, base } = committed('commit-hung-post');
    try {
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0', VO_STUDIO_COMMIT_TIMEOUT_MS: '1500' });
      hook(repo, 'post-commit', 'sleep 30');
      repo.write(SIDECAR, sidecar(1));
      const r = await commitOf(url, 'T1');
      assert.equal(r.status, 200, r.error);
      assert.equal(r.sha, repo.git('rev-parse', '--short', 'HEAD'));
      assert.match(String(r.warning), /was stopped .* The commit had gone in before that\./);
      assert.equal(repo.git('rev-parse', 'HEAD~1'), base);
      assert.deepEqual(repo.committed(), [SIDECAR]);
      assert.deepEqual(repo.staged(), []);
      assert.deepEqual(junk(repo), []);
    } finally {
      repo.close();
    }
  });

  test('a post-commit hook hangs and they kill that git from a terminal: their commit, in before it, is theirs, the index caught up and the download dropped', async () => {
    const { repo, base } = committed('commit-killed-after');
    try {
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0' });
      // Stand-in for them killing the hung git (htop, kill): the hook sends its git SIGTERM.
      hook(repo, 'post-commit', 'kill -TERM $PPID\nsleep 1');
      withDownload(repo);
      const r = await commitOf(url, 'T1', ['zz-pic']);
      assert.equal(r.status, 200, r.error);
      assert.equal(r.sha, repo.git('rev-parse', '--short', 'HEAD'));
      assert.equal(repo.git('log', '-1', '--format=%s'), 'content(T1): edit in VO Studio');
      assert.equal(repo.git('rev-parse', 'HEAD~1'), base);
      assert.match(String(r.warning), /^git commit ended by SIGTERM\. The commit had gone in before that\./);
      assert.deepEqual(repo.staged(), []);
      assert.equal(repo.run('diff', '--quiet', 'HEAD', '--', MANIFEST).status, 0, 'the manifest is as committed');
      assert.equal(downloads(repo).art, false);
      assert.deepEqual(junk(repo), []);
    } finally {
      repo.close();
    }
  });

  test("an error after their commit went in (the editor's journal can't be cleared): they are told it went in, not that nothing was, and keeps the warning before it", async () => {
    const { repo, base } = committed('commit-after');
    try {
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0' });
      // The journal turned into a folder, so catching the index up (which writes it) and clearing it up both throw.
      hook(repo, 'post-commit', 'for f in .git/index.vo-studio-journal-*.json; do rm -f "$f"; mkdir "$f"; done');
      repo.write(SIDECAR, sidecar(1));
      const r = await commitOf(url, 'T1');
      assert.equal(r.status, 500);
      assert.equal(r.committed, true, r.error);
      assert.match(String(r.warning), new RegExp(`Run git reset -q -- '${SIDECAR}' first\\.$`), JSON.stringify(r));
      assert.equal(repo.git('rev-parse', 'HEAD~1'), base);
      assert.deepEqual(repo.committed(), [SIDECAR]);
    } finally {
      repo.close();
    }
  });

  test("another session's commit while their hook runs (their lock deleted, as git's message invites): git refuses theirs, and they are told, the downloads as they were", async () => {
    const { repo } = committed('commit-lock-taken');
    try {
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0' });
      // Only the editor's commit, of an index of its own, waits in the hook.
      hook(repo, 'pre-commit', 'case "$GIT_INDEX_FILE" in *vo-studio-commit*) touch .git/hook-ran; sleep 1;; esac');
      withDownload(repo);
      const reply = commitOf(url, 'T1', ['zz-pic']);
      await until('the hook', () => existsSync(join(repo.root, '.git/hook-ran')));
      rmSync(join(repo.root, '.git/index.lock'));
      repo.write('docs/notes.md', 'notes by an agent\n');
      repo.git('add', 'docs/notes.md');
      repo.git('commit', '-q', '-m', 'agent: notes', '-m', AI);
      const agent = repo.git('rev-parse', 'HEAD');
      const r = await reply;
      assert.equal(r.status, 500, JSON.stringify(r));
      assert.match(r.error, /git commit failed/);
      assert.equal(r.committed, false);
      assert.equal(r.sha, undefined);
      assert.equal(repo.git('rev-parse', 'HEAD'), agent);
      assert.deepEqual(downloads(repo), { manifest: ['zz-pic'], art: true });
      assert.deepEqual(junk(repo), []);
    } finally {
      repo.close();
    }
  });

  test("a commit that fails while an agent's download writes the manifest: the manifest keeps what the agent wrote", async () => {
    const { repo } = committed('commit-download-meanwhile');
    try {
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0' });
      hook(repo, 'pre-commit', 'touch .git/hook-ran\nsleep 1\nexit 1');
      withDownload(repo);
      const reply = commitOf(url, 'T1', ['zz-pic']);
      await until('the hook', () => existsSync(join(repo.root, '.git/hook-ran')));
      assert.deepEqual(downloads(repo).manifest, [], 'the commit took the entry out of the manifest');
      repo.write(MANIFEST, [ZZ, { file: 'new-pic', ext: 'png', name: 'New Pic' }]);
      const r = await reply;
      assert.equal(r.status, 500);
      assert.deepEqual(downloads(repo), { manifest: ['zz-pic', 'new-pic'], art: true });
    } finally {
      repo.close();
    }
  });

  test("another session's unstaged change, made in the second the index was written, is still one after their commit", async () => {
    const { repo } = committed('commit-racy');
    // Nothing rewrites the index between the change and the commit, as when the editor's last `git status` came before.
    process.env.GIT_OPTIONAL_LOCKS = '0';
    try {
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0' });
      // Staged, then changed again within the same second at the same size: racily clean, so git reads it to tell.
      for (;;) {
        while (Date.now() % 1000 > 300) await sleep(20);
        repo.write('docs/notes.md', 'aaaa staged\n');
        repo.git('add', 'docs/notes.md');
        repo.write('docs/notes.md', 'bbbb unstag\n');
        const f = statSync(join(repo.root, 'docs/notes.md'));
        const ix = statSync(join(repo.root, '.git/index'));
        if (Math.floor(f.mtimeMs / 1000) === Math.floor(ix.mtimeMs / 1000) && Math.floor(f.ctimeMs / 1000) === Math.floor(ix.mtimeMs / 1000)) break;
      }
      assert.deepEqual(nul(repo.run('diff-files', '--name-only', '-z').stdout), ['docs/notes.md'], 'git sees the change to start with');
      await sleep(1300);
      repo.write(SIDECAR, sidecar(1));
      const r = await commitOf(url, 'T1');
      assert.equal(r.status, 200, r.error);
      assert.deepEqual(repo.committed(), [SIDECAR]);
      assert.equal(repo.git('cat-file', '-p', ':docs/notes.md'), 'aaaa staged');
      assert.deepEqual(nul(repo.run('diff-files', '--name-only', '-z').stdout), ['docs/notes.md']);
    } finally {
      delete process.env.GIT_OPTIONAL_LOCKS;
      repo.close();
    }
  });

  // The editor runs git's maintenance itself after a commit, in the foreground when the repository says so
  // (`git maintenance run --no-detach`, which git has from 2.47): on an older git there is no such run to test.
  const detaches = /--\[no-\]detach/.test(spawnSync('git', ['maintenance', 'run', '-h'], { encoding: 'utf8' }).stderr + spawnSync('git', ['maintenance', 'run', '-h'], { encoding: 'utf8' }).stdout);
  test("git's auto gc after their commit keeps a blob only the repo's index stages", { skip: detaches ? false : 'this git has no `maintenance run --no-detach` (2.47 on)' }, async () => {
    const { repo } = committed('commit-gc');
    try {
      // Two packs of about one size and a limit of one, so the commit's auto maintenance repacks, in the foreground.
      repo.git('repack', '-d', '-q');
      for (let i = 0; i < 14; i++) repo.write(`docs/bulk/f${i}.md`, `bulk ${i}\n`);
      repo.git('add', '-A');
      repo.git('commit', '-q', '-m', 'author: other');
      repo.git('repack', '-d', '-q');
      const packDir = join(repo.root, '.git/objects/pack');
      const packs = readdirSync(packDir).filter((f) => f.endsWith('.pack'));
      assert.equal(packs.length, 2);
      repo.git('config', 'gc.autoPackLimit', '1');
      repo.git('config', 'gc.autoDetach', 'false');
      repo.git('config', 'maintenance.autoDetach', 'false');
      // Staged three weeks ago by another session and never committed, then packed by a gc since.
      repo.write('docs/notes.md', 'staged weeks ago, only in the index\n');
      repo.git('add', 'docs/notes.md');
      const blob = repo.git('rev-parse', ':docs/notes.md');
      repo.git('repack', '-d', '-q');
      const old = new Date(Date.now() - 21 * 86400e3);
      for (const f of readdirSync(packDir)) if (f.endsWith('.pack') && !packs.includes(f)) utimesSync(join(packDir, f), old, old);
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0' });
      repo.write(SIDECAR, sidecar(1));
      const r = await commitOf(url, 'T1');
      assert.equal(r.status, 200, r.error);
      assert.ok(!existsSync(join(packDir, packs[0])), 'auto maintenance repacked');
      assert.equal(repo.run('cat-file', '-e', blob).status, 0, 'the staged blob is still there');
      const c = repo.run('commit', '-q', '-m', 'agent: notes', '-m', AI);
      assert.equal(c.status, 0, c.stderr);
    } finally {
      repo.close();
    }
  });

  describe('hooks', () => {
    const { repo, base } = committed('commit-hooks');
    let url = '';
    before(async () => (url = await repo.serve({ VO_STUDIO_LOCKED: '0', VO_STUDIO_COMMIT_TIMEOUT_MS: '6000' })));
    beforeEach(() => {
      for (const h of ['pre-commit', 'post-commit']) rmSync(join(repo.root, '.git/hooks', h), { force: true });
      repo.git('reset', '-q', '--hard', base);
    });
    after(() => repo.close());

    test('a post-commit hook that leaves a job running: the commit is over, index.lock let go, as soon as git exits', async () => {
      hook(repo, 'post-commit', '(sleep 20) &\nexit 0');
      repo.write(SIDECAR, sidecar(1));
      const st = await statusOf(url, 'T1');
      const t = Date.now();
      const r = await commitOf(url, 'T1', [], st);
      assert.equal(r.status, 200, r.error);
      assert.ok(Date.now() - t < 3000, `the commit took ${Date.now() - t} ms`);
      assert.deepEqual(junk(repo), []);
    });

    test('a post-commit hook that commits again: the flash names their commit, not the one after it', async () => {
      hook(repo, 'post-commit', "git -c core.hooksPath=/dev/null commit -q --allow-empty -m 'hook: after'");
      repo.write(SIDECAR, sidecar(1));
      const r = await commitOf(url, 'T1');
      assert.equal(r.status, 200, r.error);
      assert.equal(repo.git('log', '-1', '--format=%s', 'HEAD'), 'hook: after');
      assert.equal(r.sha, repo.git('rev-parse', '--short', 'HEAD~1'));
      assert.equal(repo.git('log', '-1', '--format=%s', 'HEAD~1'), 'content(T1): edit in VO Studio');
      assert.deepEqual(repo.staged(), []);
    });

    test('another git holding index.lock for a moment is waited for', async () => {
      repo.write('.git/index.lock', '');
      setTimeout(() => rmSync(join(repo.root, '.git/index.lock'), { force: true }), 300);
      repo.write(SIDECAR, sidecar(1));
      const r = await commitOf(url, 'T1');
      assert.equal(r.status, 200, r.error);
      assert.deepEqual(repo.committed(), [SIDECAR]);
    });
  });

  for (const [sig, as] of [
    ['SIGINT', 'Ctrl+C'],
    ['SIGHUP', 'its terminal closed'],
  ] as const) {
    test(`the editor stopped (${as}) while a hook runs: it exits as it would have, with no commit landing after it and nothing left behind`, async () => {
      const { repo, base } = committed(`commit-${sig.toLowerCase()}`);
      try {
        const ed = await serveApart(repo);
        hook(repo, 'pre-commit', 'touch .git/hook-ran\nsleep 2');
        withDownload(repo);
        void commitOf(ed.url, 'T1', ['zz-pic']).catch(() => {});
        await until('the hook', () => existsSync(join(repo.root, '.git/hook-ran')));
        assert.ok(existsSync(join(repo.root, '.git/index.lock')), 'the editor holds index.lock while the hook runs');
        ed.child.kill(sig);
        assert.deepEqual(await stops(ed), { code: null, signal: sig });
        assert.deepEqual(junk(repo), []);
        await sleep(2500);
        assert.equal(repo.git('rev-parse', 'HEAD'), base, 'a commit landed after the editor stopped');
        assert.equal(repo.run('add', 'docs/notes.md').status, 0);
        assert.deepEqual(repo.staged(), []);
        assert.deepEqual(downloads(repo), { manifest: ['zz-pic'], art: true });
      } finally {
        repo.close();
      }
    });
  }

  test("the editor stopped (SIGTERM) while a hook runs: the server's own shutdown goes on, and the commit is settled", async () => {
    const { repo, base } = committed('commit-sigterm');
    try {
      const ed = await serveApart(repo);
      hook(repo, 'pre-commit', 'touch .git/hook-ran\nsleep 2');
      repo.write(SIDECAR, sidecar(1));
      void commitOf(ed.url, 'T1').catch(() => {});
      await until('the hook', () => existsSync(join(repo.root, '.git/hook-ran')));
      ed.child.kill('SIGTERM');
      assert.deepEqual(await stops(ed), { code: 0, signal: null });
      assert.match(ed.out(), /SHUTTING DOWN/);
      assert.deepEqual(junk(repo), []);
      assert.equal(repo.git('rev-parse', 'HEAD'), base);
    } finally {
      repo.close();
    }
  });

  test('the editor killed (kill -9) and its commit landing after: the next editor to start gives the index the committed files', async () => {
    const { repo, base } = committed('commit-kill-landed');
    try {
      const ed = await serveApart(repo);
      hook(repo, 'pre-commit', 'touch .git/hook-ran\nsleep 1');
      // Another session's staging, which the commit leaves as it is.
      repo.write('docs/notes.md', 'notes by another session\n');
      repo.git('add', 'docs/notes.md');
      repo.write(SIDECAR, sidecar(1));
      void commitOf(ed.url, 'T1').catch(() => {});
      await until('the hook', () => existsSync(join(repo.root, '.git/hook-ran')));
      ed.child.kill('SIGKILL');
      await ed.gone;
      await until('the commit', () => repo.git('rev-parse', 'HEAD') !== base);
      assert.ok(existsSync(join(repo.root, '.git/index.lock')), 'the killed editor left its lock');
      // As git left it, the next commit would put the sidecar back as it was.
      assert.deepEqual(repo.staged(), ['docs/notes.md', SIDECAR].sort());
      await repo.serve({ VO_STUDIO_LOCKED: '0' });
      assert.deepEqual(junk(repo), []);
      assert.deepEqual(repo.committed(), [SIDECAR]);
      assert.deepEqual(repo.staged(), ['docs/notes.md']);
      assert.equal(repo.git('cat-file', '-p', ':docs/notes.md'), 'notes by another session');
    } finally {
      repo.close();
    }
  });

  test('the editor killed (kill -9) while a hook runs: the next editor to start stops that commit, and nothing lands', async () => {
    const { repo, base } = committed('commit-kill-running');
    try {
      const ed = await serveApart(repo);
      hook(repo, 'pre-commit', 'touch .git/hook-ran\nsleep 2');
      repo.write(SIDECAR, sidecar(1));
      void commitOf(ed.url, 'T1').catch(() => {});
      await until('the hook', () => existsSync(join(repo.root, '.git/hook-ran')));
      ed.child.kill('SIGKILL');
      await ed.gone;
      await repo.serve({ VO_STUDIO_LOCKED: '0' });
      assert.deepEqual(junk(repo), []);
      await sleep(2500);
      assert.equal(repo.git('rev-parse', 'HEAD'), base, 'the commit landed after the editor started again');
      assert.deepEqual(repo.staged(), []);
    } finally {
      repo.close();
    }
  });

  test('the editor killed (kill -9), its commit refused after, and another commit made since: the next editor to start counts their as not made', async () => {
    const { repo, base } = committed('commit-kill-refused');
    try {
      const ed = await serveApart(repo);
      hook(repo, 'pre-commit', 'touch .git/hook-ran\nsleep 1\nexit 1');
      withDownload(repo);
      void commitOf(ed.url, 'T1', ['zz-pic']).catch(() => {});
      await until('the hook', () => existsSync(join(repo.root, '.git/hook-ran')));
      ed.child.kill('SIGKILL');
      await ed.gone;
      await sleep(1500);
      assert.equal(repo.git('rev-parse', 'HEAD'), base, 'the hook refused their commit');
      // They deletes the stale lock, as git's message says, and commits something else.
      rmSync(join(repo.root, '.git/index.lock'));
      rmSync(join(repo.root, '.git/hooks/pre-commit'));
      repo.write('docs/notes.md', 'notes v2\n');
      repo.git('add', 'docs/notes.md');
      repo.git('commit', '-q', '-m', 'author: notes');
      await repo.serve({ VO_STUDIO_LOCKED: '0' });
      assert.deepEqual(downloads(repo), { manifest: ['zz-pic'], art: true });
      assert.deepEqual(junk(repo), []);
      assert.deepEqual(repo.staged(), []);
    } finally {
      repo.close();
    }
  });
});
