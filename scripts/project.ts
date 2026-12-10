/**
 * The commands about the project itself and its plugins:
 *
 *   vo-studio plugins                 what is installed and what each adds
 *   vo-studio export <video> [id]     run an exporter (subtitles, timings, a plugin's); --list names them
 *   vo-studio library add <pack>      copy a pack of layouts, components and templates into the project
 *   vo-studio <plugin> <command>      a plugin's own command
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { migrateLibraryDoc } from '../src/doc/migrate';
import { assetKinds, backgroundDefs, clipDefs, elementDefs, plugins, symbolNames } from '../src/plugin/registry';
import { CORE_EXPORTERS, exportInput } from '../editor/server/exporters';
import { listLessons } from '../editor/server/lessons';
import { LIBRARY_DIR, OUT, PKG, projectRel, writeJson } from '../editor/server/paths';
import { exported, importers, loadProject, pluginExporters, projectPaths } from '../editor/server/project';

const [cmd, ...args] = process.argv.slice(2);
const { server } = await loadProject();

const fail = (msg: string, code = 1): never => {
  console.error(msg);
  process.exit(code);
};

/** Copy a pack's docs into the project's library. One the project already has (by file name) is left as it is. */
const addPack = (dir: string, what: string) => {
  let added = 0;
  let kept = 0;
  for (const kind of ['components', 'layouts', 'templates']) {
    const from = join(dir, kind);
    if (!existsSync(from)) continue;
    const to = join(LIBRARY_DIR, kind);
    mkdirSync(to, { recursive: true });
    for (const f of readdirSync(from).filter((x) => x.endsWith('.json'))) {
      if (existsSync(join(to, f))) {
        kept++;
        continue;
      }
      // Through the migrations, so a pack saved by an older version lands in today's shape.
      writeJson(join(to, f), migrateLibraryDoc(JSON.parse(readFileSync(join(from, f), 'utf8'))));
      added++;
    }
  }
  // Pictures the pack's docs draw, beside them in `public/`.
  if (existsSync(join(dir, 'public'))) cpSync(join(dir, 'public'), projectPaths(what).public, { recursive: true, force: false });
  console.log(`${what}: added ${added} doc${added === 1 ? '' : 's'} to ${projectRel(LIBRARY_DIR)}${kept ? `, left ${kept} the project already has` : ''}.`);
};

switch (cmd) {
  case 'plugins': {
    const all = plugins();
    if (!all.length) console.log('No plugins. Add them to `plugins` in vo-studio.config.ts.');
    for (const p of all) {
      const ext = server.get(p.name);
      console.log(`${p.name}${p.version ? ` ${p.version}` : ''}${p.description ? `: ${p.description}` : ''}`);
      const says = (label: string, items: string[]) => items.length && console.log(`  ${label}: ${items.join(', ')}`);
      says('elements', (p.elements ?? []).map((e) => e.type));
      says('asset libraries', (p.assets ?? []).map((a) => a.kind));
      says('symbols', Object.keys(p.symbols ?? {}));
      says('tones', Object.keys(p.tones ?? {}));
      says('backgrounds', (p.backgrounds ?? []).map((b) => b.kind));
      says('clips', (p.clips ?? []).map((c) => c.id));
      says('checks', (p.checks ?? []).map((c) => c.id));
      says('importers', (ext?.importers ?? []).map((i) => i.id));
      says('exporters', (ext?.exporters ?? []).map((e) => e.id));
      says('commands', Object.keys(ext?.commands ?? {}));
      if (ext?.library) console.log(`  library pack: vo-studio library add ${p.name}`);
    }
    console.log(`\nIn all: ${elementDefs().length} element types, ${assetKinds().length} asset libraries, ${symbolNames().length} symbols, ${backgroundDefs().length} backgrounds, ${clipDefs().length} clips.`);
    break;
  }
  case 'export': {
    const all = [...CORE_EXPORTERS.map((exp) => ({ plugin: 'core', exp })), ...(await pluginExporters())];
    if (args.includes('--list') || !args.length) {
      for (const { plugin, exp } of all) console.log(`${exp.id.padEnd(22)} ${exp.label}${plugin === 'core' ? '' : ` (${plugin})`}`);
      if ((await importers()).length) console.log(`\nImporters (in the editor's New video dialog): ${(await importers()).map((x) => x.imp.id).join(', ')}`);
      break;
    }
    const [video, id = 'subtitles.srt'] = args;
    if (!listLessons().some((l) => l.id === video)) fail(`No video ${video}. Videos: ${listLessons().map((l) => l.id).join(', ') || 'none yet'}.`);
    const found = all.find((x) => x.exp.id === id) ?? fail(`No exporter ${id}. vo-studio export --list names them.`);
    const outDir = join(OUT, 'export', video);
    mkdirSync(outDir, { recursive: true });
    for (const f of exported(found.plugin, id, await found.exp.run(exportInput(video), outDir, projectPaths(found.plugin)))) console.log(projectRel(f));
    break;
  }
  case 'library': {
    const [verb, pack] = args;
    if (verb !== 'add' || !pack) fail('usage: vo-studio library add <core|plugin name>', 2);
    if (pack === 'core') addPack(join(PKG, 'templates', 'library'), 'core');
    else {
      const dir = server.get(pack)?.library;
      if (!dir || !existsSync(dir)) fail(`${pack} has no library pack. Packs: core${[...server].filter(([, e]) => e.library).map(([n]) => `, ${n}`).join('')}.`);
      addPack(dir as string, pack);
    }
    break;
  }
  case 'plugin': {
    const [name, sub, ...rest] = args;
    const ext = server.get(name);
    if (!ext && plugins().some((p) => p.name === name)) fail(`vo-studio: the plugin "${name}" has no commands of its own.`, 2);
    if (!ext) fail(`vo-studio: no command "${name}" (vo-studio help lists them), and no plugin of that name in this project.`, 2);
    const commands = ext!.commands ?? {};
    if (!sub || !commands[sub]) {
      if (sub) console.error(`vo-studio: ${name} has no command "${sub}".${Object.keys(commands).length ? ' Its commands:' : ''}`);
      console.log(Object.keys(commands).length ? Object.entries(commands).map(([k, c]) => `vo-studio ${name} ${k.padEnd(12)} ${c.summary}`).join('\n') : `${name} has no commands.`);
      process.exit(sub ? 2 : 0);
    }
    process.exit((await commands[sub].run(rest, projectPaths(name))) ?? 0);
  }
  default:
    fail(`unknown command ${basename(cmd ?? '')}`, 2);
}
