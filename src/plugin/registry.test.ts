// What a project's plugins register, and how an install puts it in place. Run: node scripts/test.mjs src/plugin/registry
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import {
  assetKind,
  assetKinds,
  backgroundDef,
  backgroundDefs,
  checkDefs,
  clipDef,
  clipDefs,
  elementDef,
  elementDefs,
  installProject,
  manifestDefs,
  migrateElementRaw,
  migrateParamRaw,
  onInstall,
  pluginTones,
  plugins,
  projectConfig,
  registeredFonts,
  registryVersion,
  symbolDef,
  symbolNames,
  themeOverrides,
} from './registry';
import type { AssetKind, BackgroundDef, CheckDef, ClipDef, VoStudioPlugin, ElementDef, SymbolDef } from './types';

const element = (type: string, label = type): ElementDef => ({ type, label, Body: () => null, create: () => ({ w: 100, h: 100 }) });
const asset = (kind: string): AssetKind => ({ kind, label: kind, plural: `${kind}s`, has: () => true, name: (k) => k });
const symbol = (): SymbolDef => ({ w: 1, h: 1, render: () => null });
const background = (kind: string): BackgroundDef => ({ kind, label: kind, render: () => null });
const clip = (id: string, durationInFrames = 30): ClipDef => ({ id, label: id, component: () => null, durationInFrames });
const check = (id: string): CheckDef => ({ id });

/** A plugin with one of everything, each named for it. */
const full = (name: string): VoStudioPlugin => ({
  name,
  elements: [element(`${name}.box`)],
  assets: [asset(`${name}.pic`)],
  symbols: { [`${name}-mark`]: symbol() },
  tones: { [`${name}-ink`]: '#123456' },
  backgrounds: [background(`${name}.wall`)],
  clips: [clip(`${name}.outro`)],
  checks: [check(`${name}.check`)],
});

beforeEach(() => installProject({}));

describe('an install', () => {
  test('registers what each plugin lists, in the order the project lists them', () => {
    const a = full('alpha');
    const b = full('beta');
    const config = { name: 'Demo', plugins: [a, b] };
    installProject(config);
    assert.equal(projectConfig(), config);
    assert.deepEqual(plugins(), [a, b]);
    assert.deepEqual(elementDefs().map((e) => e.type), ['alpha.box', 'beta.box']);
    assert.equal(elementDef('beta.box'), b.elements?.[0]);
    assert.deepEqual(assetKinds().map((k) => k.kind), ['alpha.pic', 'beta.pic']);
    assert.equal(assetKind('alpha.pic'), a.assets?.[0]);
    assert.deepEqual(symbolNames(), ['alpha-mark', 'beta-mark']);
    assert.equal(symbolDef('alpha-mark'), a.symbols?.['alpha-mark']);
    assert.deepEqual([...pluginTones()], [['alpha-ink', '#123456'], ['beta-ink', '#123456']]);
    assert.deepEqual(backgroundDefs().map((x) => x.kind), ['alpha.wall', 'beta.wall']);
    assert.equal(backgroundDef('beta.wall'), b.backgrounds?.[0]);
    assert.deepEqual(clipDefs().map((c) => c.id), ['alpha.outro', 'beta.outro']);
    assert.equal(clipDef('alpha.outro'), a.clips?.[0]);
    assert.deepEqual(checkDefs().map((c) => c.id), ['alpha.check', 'beta.check']);
  });

  test('a name nothing registered, and a core type, have no definition', () => {
    installProject({ plugins: [full('alpha')] });
    for (const got of [elementDef('text'), elementDef('gone.box'), assetKind('gone.pic'), symbolDef('gone'), backgroundDef('color'), clipDef('gone.outro')]) assert.equal(got, undefined);
  });

  test('replaces what was installed before: nothing of the last project is left', () => {
    installProject({ name: 'One', plugins: [full('alpha')] });
    installProject({ name: 'Two', plugins: [full('beta')], theme: { accent: '#fff' } });
    assert.equal(projectConfig().name, 'Two');
    assert.deepEqual(plugins().map((p) => p.name), ['beta']);
    assert.equal(elementDef('alpha.box'), undefined);
    assert.equal(assetKind('alpha.pic'), undefined);
    assert.equal(symbolDef('alpha-mark'), undefined);
    assert.equal(pluginTones().has('alpha-ink'), false);
    assert.equal(backgroundDef('alpha.wall'), undefined);
    assert.equal(clipDef('alpha.outro'), undefined);
    assert.deepEqual(checkDefs().map((c) => c.id), ['beta.check']);
    installProject({});
    assert.deepEqual([plugins().length, elementDefs().length, checkDefs().length, registeredFonts().length], [0, 0, 0, 0]);
    assert.deepEqual(themeOverrides(), {});
  });

  test('with the same config again is harmless: the same things, once each', () => {
    const config = { plugins: [full('alpha')] };
    installProject(config);
    installProject(config);
    assert.deepEqual(elementDefs().map((e) => e.type), ['alpha.box']);
    assert.deepEqual(checkDefs().map((c) => c.id), ['alpha.check']);
  });

  test('bumps the version, for caches keyed on what is registered', () => {
    const was = registryVersion();
    installProject({});
    installProject({ plugins: [full('alpha')] });
    assert.equal(registryVersion(), was + 2);
  });
});

describe('two plugins that register the same thing', () => {
  const clash = (what: string, key: string, part: Partial<VoStudioPlugin>) =>
    test(`${what}: the install throws, naming the plugin that came second`, () => {
      assert.throws(() => installProject({ plugins: [{ name: 'first', ...part }, { name: 'second', ...part }] }), {
        message: `vo-studio: plugin "second" registers ${what} "${key}", which is already registered`,
      });
    });
  clash('element type', 'shared.box', { elements: [element('shared.box')] });
  clash('asset kind', 'shared.pic', { assets: [asset('shared.pic')] });
  clash('symbol', 'coin', { symbols: { coin: symbol() } });
  clash('tone', 'sky', { tones: { sky: '#00f' } });
  clash('background', 'shared.wall', { backgrounds: [background('shared.wall')] });
  clash('clip', 'shared.outro', { clips: [clip('shared.outro')] });

  test('one plugin that lists a thing twice is refused the same way', () => {
    assert.throws(() => installProject({ plugins: [{ name: 'solo', elements: [element('solo.box'), element('solo.box')] }] }), /plugin "solo" registers element type "solo\.box", which is already registered/);
    // A type without a dot could be, or become, one of the core's: refused, with the name it should have.
    assert.throws(() => installProject({ plugins: [{ name: 'solo', elements: [element('text')] }] }), /registers the element type "text": a plugin's type is two names with a dot between \("solo\.text"\)/);
    assert.throws(() => installProject({ plugins: [{ name: 'solo', elements: [element('box')] }] }), /two names with a dot between/);
  });

  test('a plugin listed twice is refused by name', () => {
    assert.throws(() => installProject({ plugins: [{ name: 'twin' }, { name: 'twin' }] }), { message: 'vo-studio: plugin "twin" is listed twice' });
  });

  test('checks and fonts are lists, not names: two plugins may each bring one alike', () => {
    installProject({ plugins: [{ name: 'first', checks: [check('same')], fonts: [{ family: 'Face', src: 'a.woff2' }] }, { name: 'second', checks: [check('same')], fonts: [{ family: 'Face', src: 'b.woff2' }] }] });
    assert.equal(checkDefs().length, 2);
    assert.deepEqual(registeredFonts().map((f) => f.src), ['a.woff2', 'b.woff2']);
  });
});

describe("a plugin's name", () => {
  test('is lower-case letters, digits and hyphens, starting with a letter: anything else is refused', () => {
    for (const name of ['Chess', 'my_plugin', '9lives', '-lead', 'has space', 'dot.ted', '']) {
      assert.throws(() => installProject({ plugins: [{ name }] }), { message: `vo-studio: plugin name "${name}" must be lower-case letters, digits and hyphens` }, name);
    }
    for (const name of ['a', 'chess', 'my-plugin', 'v2', 'a-1-b']) assert.doesNotThrow(() => installProject({ plugins: [{ name }] }), name);
  });
});

describe('an install that is refused', () => {
  test('leaves what was installed in place: the same plugins, the same version, and no listener is told', () => {
    installProject({ name: 'Kept', plugins: [full('alpha')] });
    const version = registryVersion();
    let told = 0;
    const stop = onInstall(() => told++);
    told = 0;
    assert.throws(() => installProject({ name: 'Broken', plugins: [full('beta'), { name: 'Bad Name' }] }));
    assert.equal(projectConfig().name, 'Kept');
    assert.deepEqual(plugins().map((p) => p.name), ['alpha']);
    assert.equal(elementDef('beta.box'), undefined);
    assert.equal(registryVersion(), version);
    assert.equal(told, 0);
    stop();
  });
});

describe('a listener', () => {
  test('runs once when it is added, then after every install, with the new registry in place', () => {
    const seen: (string | undefined)[] = [];
    const stop = onInstall(() => seen.push(projectConfig().name));
    assert.deepEqual(seen, [undefined]);
    installProject({ name: 'One' });
    installProject({ name: 'Two' });
    assert.deepEqual(seen, [undefined, 'One', 'Two']);
    stop();
  });

  test('stops when asked, and the others go on', () => {
    let a = 0;
    let b = 0;
    const stopA = onInstall(() => a++);
    const stopB = onInstall(() => b++);
    installProject({});
    stopA();
    installProject({});
    assert.deepEqual([a, b], [2, 3]);
    stopB();
    installProject({});
    assert.deepEqual([a, b], [2, 3]);
  });

  test('one added before an install is kept across it, however many follow', () => {
    let n = 0;
    const stop = onInstall(() => n++);
    for (let i = 0; i < 3; i++) installProject({ plugins: [full('alpha')] });
    assert.equal(n, 4);
    stop();
  });
});

describe('the theme and the fonts', () => {
  test("each plugin's theme is laid over the one before it, and the project's own over them all", () => {
    installProject({
      plugins: [
        { name: 'first', theme: { accent: 'first', good: 'first', bad: 'first' } },
        { name: 'second', theme: { good: 'second', bad: 'second', warn: 'second' } },
      ],
      theme: { bad: 'project', font: 'project' },
    });
    assert.deepEqual(themeOverrides(), { accent: 'first', good: 'second', bad: 'project', warn: 'second', font: 'project' });
  });

  test("the plugins' fonts come first, in their order, then the project's", () => {
    const f = (family: string) => ({ family, src: `fonts/${family}.woff2` });
    installProject({ plugins: [{ name: 'first', fonts: [f('A'), f('B')] }, { name: 'second', fonts: [f('C')] }], fonts: [f('D')] });
    assert.deepEqual(registeredFonts().map((x) => x.family), ['A', 'B', 'C', 'D']);
  });

  test('a project with no plugins still has its own theme and fonts', () => {
    installProject({ theme: { accent: '#abc' }, fonts: [{ family: 'Own', src: 'own.woff2' }] });
    assert.deepEqual(themeOverrides(), { accent: '#abc' });
    assert.deepEqual(registeredFonts().map((x) => x.family), ['Own']);
  });
});

describe('migrations', () => {
  test("a saved element goes through each plugin's, in the order the project lists them, the next given what the last returned", () => {
    const trail = (name: string, from: string, to: string): VoStudioPlugin => ({
      name,
      migrate: { element: (raw) => (raw.type === from ? { ...raw, type: to, by: [...((raw.by as string[]) ?? []), name] } : raw) },
    });
    installProject({ plugins: [trail('first', 'old', 'mid'), trail('second', 'mid', 'new'), { name: 'none' }] });
    assert.deepEqual(migrateElementRaw({ id: 'e', type: 'old' }), { id: 'e', type: 'new', by: ['first', 'second'] });
    // The other way round, the second never sees its type.
    installProject({ plugins: [trail('second', 'mid', 'new'), trail('first', 'old', 'mid')] });
    assert.deepEqual(migrateElementRaw({ id: 'e', type: 'old' }), { id: 'e', type: 'mid', by: ['first'] });
  });

  test("a library doc's parameter goes through them the same way, apart from the elements'", () => {
    installProject({
      plugins: [
        { name: 'first', migrate: { param: (raw) => (raw.kind === 'pic' ? { ...raw, kind: 'first.pic' } : raw) } },
        { name: 'second', migrate: { param: (raw) => ({ ...raw, seen: raw.kind }), element: () => ({ never: true }) } },
      ],
    });
    assert.deepEqual(migrateParamRaw({ name: 'a', kind: 'pic' }), { name: 'a', kind: 'first.pic', seen: 'first.pic' });
  });

  test("one that returns no element is refused, naming its plugin: it would empty every doc it reads", () => {
    installProject({ plugins: [{ name: 'forgets', migrate: { element: ((raw: Record<string, unknown>) => void (raw.type = 'new')) as never, param: (() => null) as never } }] });
    assert.throws(() => migrateElementRaw({ id: 'e', type: 'old' }), /^Error: plugin forgets: migrate\.element returned nothing, not the element/);
    assert.throws(() => migrateParamRaw({ name: 'a', kind: 'pic' }), /^Error: plugin forgets: migrate\.param returned null, not the parameter/);
  });

  test('with no plugin that migrates, what is given comes back as it is', () => {
    installProject({ plugins: [full('alpha')] });
    const el = { id: 'e', type: 'text' };
    const param = { name: 'a', kind: 'text' };
    assert.equal(migrateElementRaw(el), el);
    assert.equal(migrateParamRaw(param), param);
  });
});

describe('manifests', () => {
  test("every plugin's are listed, in order, each with its own loader and its reset where it has one", () => {
    const calls: string[] = [];
    const manifest = (path: string, reset: boolean) => ({ path, load: (json: unknown) => void calls.push(`load ${path} ${JSON.stringify(json)}`), ...(reset ? { reset: () => void calls.push(`reset ${path}`) } : {}) });
    installProject({
      plugins: [{ name: 'first', manifests: [manifest('pics/manifest.json', true), manifest('clips/manifest.json', false)] }, { name: 'none' }, { name: 'second', manifests: [manifest('sounds/manifest.json', true)] }],
    });
    const defs = manifestDefs();
    assert.deepEqual(defs.map((m) => [m.path, typeof m.reset]), [['pics/manifest.json', 'function'], ['clips/manifest.json', 'undefined'], ['sounds/manifest.json', 'function']]);
    // As the server reads one again after it changed: reset first where there is one, then load.
    for (const m of defs) {
      m.reset?.();
      m.load([m.path]);
    }
    assert.deepEqual(calls, [
      'reset pics/manifest.json',
      'load pics/manifest.json ["pics/manifest.json"]',
      'load clips/manifest.json ["clips/manifest.json"]',
      'reset sounds/manifest.json',
      'load sounds/manifest.json ["sounds/manifest.json"]',
    ]);
  });

  test('a project whose plugins keep none has none', () => {
    installProject({ plugins: [full('alpha')] });
    assert.deepEqual(manifestDefs(), []);
  });
});

describe('one registry a process', () => {
  test('a second copy of this module, loaded another way, sees the same plugins and tells the same listeners', async () => {
    const copy = (await import(`./registry.ts?copy=${Date.now()}`)) as typeof import('./registry');
    assert.notEqual(copy.installProject, installProject);
    let told = 0;
    const stop = onInstall(() => told++);
    copy.installProject({ name: 'From the copy', plugins: [full('alpha')] });
    assert.equal(projectConfig().name, 'From the copy');
    assert.equal(elementDef('alpha.box'), copy.elementDef('alpha.box'));
    assert.ok(elementDef('alpha.box'));
    assert.equal(registryVersion(), copy.registryVersion());
    assert.equal(told, 2);
    stop();
  });
});
