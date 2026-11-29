import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { DEFAULT_STEP, applyProps, instanceCue, type CueClock } from '../../../src/doc/render/state';
import type {
  Anim,
  AnyElement,
  CueRef,
  DocElement,
  Library,
  EnterPreset,
  InstanceEl,
  LibraryDoc,
  ParamSpec,
  Pulse,
  SceneDoc,
  Step,
} from '../../../src/doc/types';
import { NEVER, fieldsOf, findLibraryDoc, withOverride } from '../../../src/doc/types';
import { NONE_EMPTIED, slotField, slotOf } from '../../../src/doc/render/slots';
import { toneNames } from '../../../src/doc/render/tones';
import { revealCues } from '../../../src/doc/reveal';
import { ICONS } from '../../../src/components/blocks/Icon';
import { assetKind, backgroundDef, backgroundDefs, elementDef, symbolDef, symbolNames } from '../../../src/plugin/registry';
import { addCameraShot, addLibCue, clockName, alignMany, lockedIn, backAtNextCue, contentBox, earlyMaps, entersAt, ownSize, pickCueWords, backAtNextCueMany, setSlotArg, setSlotAsset, slotDrawer, heldFor, slotShown, defaultAssetsShown, keepDefaultAssets, mapInstanceCue, deleteSelection, detachInstance, duplicateSelection, extractToLibrary, fillFrame, flashWhereEdited, continueFromPrevious, groupOf, patchBase, patchElement, dropDeadKey, renameLibCue, renameLibDoc, renameSlot, reorder, setEnterMany, setExitMany, sizeMany, sizesOf, syncParameters, transformGroup, type Group, type ShelfRule } from '../actions';
import { animCueFor, carryKeys, carryRows, editPose, elementLabel, playFrame, resolvePath, rowLines, rowText, scopeAt, slotsIn, splitPath, startsIn } from '../doc-ops';
import { deadKeys } from '../rekey';
import { editsWhere, notOnAtCue } from '../edits-where';
import { api } from '../api';
import { activeCue, canvasTarget, childTarget, currentLibDoc, currentScene, isProtected, markOutside, settleFrame, useCanvasTarget, useStore, type AssetPick, type CanvasTarget } from '../store';
import { cueMerge, listed, placedIn, renameCueInScene, renameWhy, sameWord, sceneSection, shiftText, stagedOn } from '../vo-ops';
import { moveOrphan, orphanName, orphansOf, shelfLabel, stagedText } from '../scene-ops';
import { openMaster } from '../nav';
import { allFolders, cleanFolder, folderOf, moveDocs } from '../lib-folders';
import { assetLabel, assetShows, layerName } from '../names';
import { assetClient, assetTab, inspectorFor, multiInspectors } from '../extensions';
import { picksOf, setPicked } from '../picks';
import { askText, cueClean, idClean } from '../dialog';
import { Check, Field, IconCamera, IconClose, IconDuplicate, IconEye, IconLayer, IconLock, IconToggle, IconTrash, Num, Select, Text, useRovingToolbar } from '../ui';
import { FieldsEditor } from './FieldsEditor';

const PRESETS: EnterPreset[] = ['none', 'fade', 'pop', 'rise', 'drop', 'slide-left', 'slide-right', 'grow', 'flip'];

/**
 * What a cue list says of cues not on `t`'s list, by cue: in a scene, where the shelf says it is (shelfLabel), so one
 * the scene before places doesn't read as on the shelf alone; inside an instance, that its doc lacks it. As one
 * string, so a store change that leaves the words alone doesn't re-render.
 */
const useOffList = (t: CanvasTarget, cues: unknown[]): ((c: string) => string) => {
  const off = [...new Set(cues.filter((c): c is string => typeof c === 'string' && !t.cueOrder.includes(c)))];
  const said = useStore((s) => {
    const sc = currentScene(s) ?? undefined;
    return off.length && t.kind === 'scene' && !t.inside && s.sceneId ? JSON.stringify(off.map((c) => shelfLabel(s.doc.script, s.sceneId!, c, sc))) : '[]';
  });
  const labels: string[] = JSON.parse(said);
  return (c) => (t.inside ? `not one of ${t.inside}'s cues` : (labels[off.indexOf(c)] ?? 'on the shelf, not in the VO'));
};

/** `noStart`: an exit's, where the start would take it off as it comes on. Shown only while it is set to the start. */
export const CueSelect: React.FC<{ value: CueRef | undefined; t: CanvasTarget; onChange: (c: CueRef) => void; startLabel?: string; noStart?: boolean }> = ({ value, t, onChange, startLabel = 'start', noStart }) => {
  const extra = value && !t.cueOrder.includes(value) ? [value] : [];
  const offLabel = useOffList(t, extra);
  return (
    <select value={value ?? '__start'} onChange={(e) => onChange(e.target.value === '__start' ? null : e.target.value)} style={{ width: '100%' }}>
      {(!noStart || value == null) && <option value="__start">{startLabel}</option>}
      {[...t.cueOrder, ...extra].map((c) => (
        <option key={c} value={c}>
          @{c}
          {extra.includes(c) ? ` (${offLabel(c)})` : ` · f${t.cueFrame(c)}`}
        </option>
      ))}
    </select>
  );
};

const PRESET_LABEL: Partial<Record<EnterPreset, string>> = { none: 'instant (no animation)' };

const PULSES: Pulse['kind'][] = ['pop', 'shake', 'nod'];

/** What the element editor calls an element, over its name: its type's label, and for an instance what it is an instance of
 * (a component or a layout), the word the Library uses. */
export const kindName = (el: DocElement, library: Library): string =>
  el.type !== 'instance' ? elementLabel(el.type) : library.layouts[el.ref] ? 'layout' : findLibraryDoc(library, el.ref) ? 'component' : 'instance';

/** An element's pulses: a pop, shake or nod at a cue that leaves it where it was. */
const Pulses: React.FC<{ path: string; el: DocElement; t: CanvasTarget; describedBy?: string }> = ({ path, el, t, describedBy }) => {
  const parked = useStore((s) => activeCue(s, t));
  // One not on screen at the cue has nothing to pulse there.
  const off = notOnAtCue(el, parked, t);
  const list = el.pulses ?? [];
  const edit = (i: number, fn: (p: Pulse) => void, shelf?: ShelfRule) => patchBase(path, (e) => e.pulses?.[i] && fn(e.pulses[i]), undefined, shelf);
  return (
    <>
      {list.length > 0 && <h3 style={{ padding: '8px 0 4px' }}>Pulses</h3>}
      {list.map((p, i) => (
        <div key={i} className="row" style={{ flexWrap: 'nowrap', marginBottom: 4 }}>
          <CueSelect value={p.cue} t={t} onChange={(c) => c && edit(i, (x) => (x.cue = c), 'recued')} />
          <select value={p.kind} style={{ flex: 'none', width: 76 }} onChange={(ev) => edit(i, (x) => (x.kind = ev.target.value as Pulse['kind']))}>
            {PULSES.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <button className="small danger" onClick={() => patchBase(path, (e) => (e.pulses = e.pulses?.filter((_, j) => j !== i)), undefined, 'deleted')} title="Remove this pulse">
            ✕
          </button>
        </div>
      ))}
      {/* Off, it stays focusable (aria-disabled, the click a no-op), so the keyboard reaches it and the line under the
          element editor's chip that says why (describedBy). */}
      <button
        className="small"
        style={{ marginTop: 6 }}
        aria-disabled={!parked || !!off || undefined}
        aria-describedby={!parked || off ? describedBy : undefined}
        onClick={() => parked && !off && patchBase(path, (e) => (e.pulses = [...(e.pulses ?? []), { cue: parked, kind: 'pop' }]))}
        title={off ?? (parked ? 'A pop at this cue: draws the eye without moving it. Change it to a shake or nod in the list.' : 'Park on a cue first')}
      >
        + Pulse{parked ? ` @${parked}` : ''}
      </button>
    </>
  );
};

const AnimEditor: React.FC<{ label: string; anim: Anim | undefined; el: DocElement; t: CanvasTarget; onChange: (a: Anim | undefined) => void }> = ({ label, anim, el, t, onChange }) => {
  const parked = useStore((s) => activeCue(s, t));
  const which = label === 'Enters' ? 'enter' : 'exit';
  // Its cue's row: the two would both be "on cue", one under Enters and one under Leaves.
  const onLabel = `${label} on`;
  /** A preset with no cue yet: never one that has it leave as it comes on (animCueFor), and none at all where no cue fits. */
  const pick = (preset: EnterPreset) => {
    if (anim) return onChange({ ...anim, preset });
    const cue = animCueFor(which, el, parked, t.cueOrder, t.cueFrame, t.duration);
    const flash = useStore.getState().flash;
    const at = (c: CueRef | undefined) => (c ? `@${c}` : 'the start');
    // Where the other end plays, its delay too: an exit 30 frames after its cue leaves then, not on it.
    const when = (a: Anim | undefined) => (a?.delay ? `${Math.abs(a.delay)} frames ${a.delay > 0 ? 'after' : 'before'} ${at(a.cue)}` : at(a?.cue));
    if (cue === undefined)
      return flash(
        which === 'exit'
          ? `No cue comes after it comes on at ${when(el.enter)}, so there is none for it to leave on. Put a cue on a later word (Alt-click it in the VO strip), then pick the preset again.`
          : `It leaves at ${when(el.exit)}, so no cue comes before that for it to come on at. Move its exit later, then pick the preset again.`,
      );
    onChange({ cue, preset });
    // Not on the cue parked on (or, unparked, an exit not at the start): say where it went, and why.
    if (cue !== parked)
      flash(
        which === 'exit'
          ? `It leaves at ${at(cue)}, the first cue after it comes on at ${when(el.enter)}. Change it under "${onLabel}".`
          : `It comes on at ${at(cue)}, before it leaves at ${when(el.exit)}. Change it under "${onLabel}".`,
      );
  };
  return (
  <>
    <Field label={label}>
      <select
        value={anim ? anim.preset : '__none'}
        onChange={(e) => (e.target.value === '__none' ? onChange(undefined) : pick(e.target.value as EnterPreset))}
        style={{ width: '100%' }}
      >
        <option value="__none">{label === 'Enters' ? 'on screen from the start' : 'stays to the end'}</option>
        {PRESETS.map((p) => (
          <option key={p} value={p}>
            {PRESET_LABEL[p] ?? p}
          </option>
        ))}
      </select>
    </Field>
    {!anim && (
      // A cue picked first gives it a fade there, to change after.
      <Field label={onLabel}>
        <select
          value=""
          onChange={(e) => e.target.value && onChange({ cue: e.target.value === '__start' ? null : e.target.value, preset: 'fade' })}
          style={{ width: '100%' }}
          title={label === 'Enters' ? 'Pick a cue to fade in on' : 'Pick a cue to fade out on'}
        >
          <option value="">pick a cue</option>
          {label === 'Enters' && <option value="__start">start</option>}
          {t.cueOrder.map((c) => (
            <option key={c} value={c}>
              @{c} · f{t.cueFrame(c)}
            </option>
          ))}
        </select>
      </Field>
    )}
    {anim && (
      <>
        <Field label={onLabel}>
          <CueSelect value={anim.cue} t={t} noStart={which === 'exit'} onChange={(cue) => onChange({ ...anim, cue })} />
        </Field>
        <Field label="frames" title="How long it takes, and how many frames after the cue it starts">
          <Num int value={anim.dur ?? 18} min={0} onChange={(dur) => onChange({ ...anim, dur })} />
          <span className="hint">delay</span>
          <Num int value={anim.delay ?? 0} onChange={(delay) => onChange({ ...anim, delay })} />
        </Field>
      </>
    )}
  </>
  );
};


/* ------------------------------------------------------------- content */

/** What an asset key shows, by name: its library's name for it, a special value's label, or Empty. */
export const assetName = (kind: string, k: string | null | undefined): string => (k ? assetLabel(kind, k) : 'Empty');

/**
 * A small picture of what an asset key (or a special value) shows: the one its library's editor half draws
 * (`AssetClient.Thumb`), else its name in a box.
 */
export const AssetThumb: React.FC<{ kind: string; value: string | null | undefined; size?: number }> = ({ kind, value, size = 54 }) => {
  const Thumb = assetClient(kind)?.Thumb;
  if (Thumb) return <Thumb value={value} size={size} />;
  return (
    <div
      title={value ? assetName(kind, value) : undefined}
      style={{ width: size, height: size, flex: 'none', boxSizing: 'border-box', padding: 2, border: '1px dashed var(--line-2)', borderRadius: 4, fontSize: 10, lineHeight: 1.2, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', overflow: 'hidden', overflowWrap: 'anywhere', color: 'var(--faint)' }}
    >
      {value ? assetName(kind, value) : 'empty'}
    </div>
  );
};

/** What a row that picks an asset of `kind` says: the kind's own word for one, and where its tiles are. */
const pickWords = (kind: string) => {
  const one = (assetKind(kind)?.label ?? 'asset').toLowerCase();
  const tab = assetTab(kind)?.label;
  return { one, pick: `Pick ${one}`, picking: tab ? `Pick in ${tab}…` : 'Picking…', then: tab ? `Then click one in the ${tab} tab` : 'Then click one in its library' };
};

/** Whether two picks fill the same place, whatever a pick that moved on to it has offered before (its `done`). */
const samePick = (a: AssetPick, b: AssetPick): boolean =>
  !!a && !!b && a.kind === b.kind && a.asset === b.asset && a.path === b.path && (a.kind === 'part' ? a.key === (b as typeof a).key : a.kind === 'arg' ? a.param === (b as typeof a).param : true);

/**
 * A place's pick, for the buttons of its row: whether the pick under way is on it (`picking`), `toggle` to start a
 * pick there or stop it, and `set` to run an edit of the place. A special value or Empty on the place being picked
 * fills it, as a tile clicked does: the pick moves on (setPicked).
 */
export const useAssetPick = (pick: AssetPick | undefined) => {
  const picking = useStore((s) => !!pick && samePick(s.assetPick, pick));
  const toggle = () => {
    const s = useStore.getState();
    s.setAssetPick(pick && !samePick(s.assetPick, pick) ? pick : null);
  };
  const set = (edit: () => void) => (picking ? setPicked(edit) : edit());
  return { picking, toggle, set };
};

/**
 * One place that takes an asset: what it shows, a button that starts a pick there (the next tile clicked in the
 * kind's library fills it), one for each of the kind's special values, and Empty.
 */
export const AssetPickRow: React.FC<{
  kind: string;
  value: string | null | undefined;
  /** What a tile fills from here: the element, one of its places, or an instance's slot. None: the place is only set here. */
  pick?: NonNullable<AssetPick>;
  onSet: (v: string | null) => void;
}> = ({ kind, value, pick, onSet }) => {
  const { picking, toggle, set } = useAssetPick(pick);
  const words = pickWords(kind);
  return (
    <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
      <AssetThumb kind={kind} value={value} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
        <div className="hint" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {assetName(kind, value)}
        </div>
        <div className="row">
          {pick && (
            <button className={`small ${picking ? 'on' : ''}`} onClick={toggle} title={words.then}>
              {picking ? words.picking : words.pick}
            </button>
          )}
          {(assetKind(kind)?.specials ?? []).map((x) => (
            <button key={x.value} className="small" onClick={() => set(() => onSet(x.value))} title={`Show ${x.label.toLowerCase()} here`}>
              {x.label}
            </button>
          ))}
          <button className="small" onClick={() => set(() => onSet(null))} title={`No ${words.one} here`}>
            Empty
          </button>
        </div>
      </div>
    </div>
  );
};

/**
 * A slot of a layout or component, as one use of it fills it. Three states, said
 * plainly: the layout's default (nothing chosen here), filled here, or left
 * empty here on purpose. `onSet(undefined)` goes back to the default.
 */
export const AssetSlotRow: React.FC<{
  kind: string;
  fill: unknown;
  def: string | undefined;
  /** The slot a tile fills from here. */
  pick: NonNullable<AssetPick>;
  onSet: (v: string | null | undefined) => void;
}> = ({ kind, fill, def, pick, onSet }) => {
  const { picking, toggle, set } = useAssetPick(pick);
  const words = pickWords(kind);
  const filled = typeof fill === 'string';
  const shown = filled ? (fill as string) : fill === null ? null : (def ?? null);
  // Picked from the canvas (a click on the slot): bring it into view.
  const at = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (picking) at.current?.scrollIntoView({ block: 'nearest' });
  }, [picking]);
  return (
    <div ref={at} className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
      <div style={{ opacity: filled ? 1 : 0.5 }}>
        <AssetThumb kind={kind} value={shown} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
        <div className="hint" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {filled ? <>Filled here: <b>{assetName(kind, fill as string)}</b></> : fill === null ? 'Empty here' : def ? <>Default: {assetName(kind, def)}</> : 'Empty (the layout has no default)'}
        </div>
        <div className="row">
          <button className={`small ${picking ? 'on' : ''}`} onClick={toggle} title={words.then}>
            {picking ? words.picking : words.pick}
          </button>
          {(assetKind(kind)?.specials ?? []).map((x) => (
            <button key={x.value} className="small" onClick={() => set(() => onSet(x.value))} title={`Show ${x.label.toLowerCase()} here`}>
              {x.label}
            </button>
          ))}
          {fill !== null && (
            <button className="small" onClick={() => set(() => onSet(null))} title="Show nothing in this slot here">
              Empty
            </button>
          )}
          {fill !== undefined && def !== undefined && (
            <button className="small" onClick={() => onSet(undefined)} title="Show the layout's default again">
              Reset to default
            </button>
          )}

        </div>
      </div>
    </div>
  );
};

/**
 * Where the asset an element shows comes from, said once and edited in the right place:
 *   a slot inside an instance on a scene  -> that instance's slot fill
 *   a slot in a layout or component        -> the slot's preview default
 *   anything else                          -> the element's own asset
 * For an element whose slot fills one asset (its `ElementDef.slot` is of an asset kind). `el` is the element as drawn.
 * Nothing for any other element.
 */
export const AssetSource: React.FC<{
  path: string;
  el: DocElement | AnyElement;
  t: CanvasTarget;
  /** Sets the element's own asset, where no slot does. Default: its slot's field, as a move at the parked cue. */
  onSetOwn?: (v: string | null) => void;
  /** What its row is called where no slot names it. Default: the kind's label. */
  label?: string;
}> = ({ path, el, t, onSetOwn, label }) => {
  const library = useStore((s) => s.doc.library);
  const libDoc = useStore((s) => currentLibDoc(s));
  const edit = useStore((s) => s.edit);
  const slot = slotOf(el.type);
  const kind = slot && assetKind(slot.kind);
  if (!slot || !kind) return null;
  const asset = kind.kind;
  const one = kind.label.toLowerCase();
  const held = (e: DocElement | AnyElement | undefined) => (e ? (fieldsOf(e)[slot.field] as string | null | undefined) : undefined);
  const setOwn = onSetOwn ?? ((v: string | null) => patchElement(path, { props: { [slot.field]: v } }, `prop-${path}-${slot.field}`));
  // A tile fills the element through its definition's `picks`: with none, it is only set here.
  const own: NonNullable<AssetPick> | undefined = picksOf(el as DocElement, asset) ? { kind: 'element', asset, path } : undefined;
  const { top, child } = splitPath(path);
  if (child && el.slot) {
    const inst = t.elements.find((e) => e.id === top);
    const doc = inst?.type === 'instance' ? findLibraryDoc(library, inst.ref) : undefined;
    const fill = inst?.type === 'instance' ? (inst.args[el.slot] as string | null | undefined) : undefined;
    const def = doc?.params.find((p) => p.name === el.slot)?.default as string | undefined;
    // With no default, an unfilled slot shows what the element itself holds (the master's, or this use's override),
    // not the slot's fill that `el` carries for display.
    const master = resolvePath(t.elements, path, library);
    return (
      <Field label={`Slot “${el.slot}”`} wide title={`This ${one} is a slot of the layout: what you pick here fills it for this use only`}>
        <AssetSlotRow
          kind={asset}
          fill={fill}
          def={def ?? held(master) ?? undefined}
          pick={{ kind: 'arg', asset, path: top, param: el.slot }}
          onSet={(v) =>
            patchBase(top, (e) => {
              if (e.type !== 'instance') return;
              const args = { ...e.args };
              if (v === undefined) delete args[el.slot as string];
              else args[el.slot as string] = v;
              e.args = args;
            })
          }
        />
      </Field>
    );
  }
  if (!child && el.slot && t.kind === 'library') {
    // The doc being edited, not the first doc with an element of this id: a duplicate keeps its elements' ids.
    const owner = libDoc;
    const def = owner?.params.find((p) => p.name === el.slot)?.default as string | undefined;
    const setDef = (v: string | null) =>
      edit((d) => {
        const key = owner?.kind === 'layout' ? 'layouts' : 'components';
        const o = owner ? d.library[key][owner.id] : undefined;
        if (!o) return;
        const p = o.params.find((x) => x.name === el.slot);
        if (p) p.default = v ?? undefined;
        else o.params.push({ name: el.slot as string, kind: asset, default: v ?? undefined });
      });
    return (
      <Field label={`Slot “${el.slot}”`} wide title={`Each use of this layout fills the slot; this ${one} only previews it here`}>
        <AssetPickRow kind={asset} value={def ?? held(el)} pick={own} onSet={setDef} />
        <div className="hint">Preview {one}. Every scene that uses this fills the slot with its own.</div>
      </Field>
    );
  }
  return (
    <Field label={label ?? kind.label} wide>
      <AssetPickRow kind={asset} value={held(el)} pick={own} onSet={setOwn} />
    </Field>
  );
};

/**
 * A line's or arrow's two ends as numbers, where it stands at the parked cue: the tail and the head (an arrow points
 * from one to the other). Typing one moves that end and leaves the other where it is, as dragging its handle does.
 */
const LineEnds: React.FC<{ path: string; el: DocElement; t: CanvasTarget }> = ({ path, el, t }) => {
  const cue = useStore((s) => activeCue(s, t));
  // A line in an instance is edited in its override, the base: its moves are on the instance's doc's cues, not these.
  const tf = editPose(el, path.includes('/') ? null : cue, t).tf;
  const a = (tf.rotation * Math.PI) / 180;
  const half = (tf.w * tf.scale) / 2;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const ends = [
    { x: tf.x - half * Math.cos(a), y: tf.y - half * Math.sin(a) },
    { x: tf.x + half * Math.cos(a), y: tf.y + half * Math.sin(a) },
  ];
  const set = (end: 0 | 1, axis: 'x' | 'y', p: { x: number; y: number }) => {
    const fixed = ends[1 - end];
    const len = Math.hypot(p.x - fixed.x, p.y - fixed.y);
    // A keystroke on the way to a number ("1" of "1250") can put the ends on top of each other: wait for the rest.
    if (len < 8) return;
    const raw = (Math.atan2(end ? p.y - fixed.y : fixed.y - p.y, end ? p.x - fixed.x : fixed.x - p.x) * 180) / Math.PI;
    // The turn nearest the one it has, so a move at a cue never spins the line the long way round.
    const deg = raw + 360 * Math.round((tf.rotation - raw) / 360);
    // Unrounded: each keystroke edits again, and rounding would walk the other end a little each time.
    patchElement(path, { tf: { x: (p.x + fixed.x) / 2, y: (p.y + fixed.y) / 2, w: len / (tf.scale || 1), rotation: deg } }, `ends-${path}-${end}-${axis}`);
  };
  return (
    <>
      {(['From', 'To'] as const).map((label, i) => (
        <Field key={label} label={`${label} x, y`} title={i ? 'The head: where an arrow points' : 'The tail'}>
          <Num value={r1(ends[i].x)} onChange={(v) => set(i as 0 | 1, 'x', { ...ends[i], x: v })} />
          <Num value={r1(ends[i].y)} onChange={(v) => set(i as 0 | 1, 'y', { ...ends[i], y: v })} />
        </Field>
      ))}
    </>
  );
};

/** What on-screen text gets wrong as it's typed, not only once a render's lint finds it. */
const TextWarnings: React.FC<{ text: string | undefined; t: CanvasTarget }> = ({ text, t }) => {
  if (!text) return null;
  const marks = [...new Set(revealCues(text))];
  // Inside an instance, its words wait on its doc's cues and on those above it (instanceCue's `mark`, as the renderer
  // reads them): only a name none of them places holds what follows back for good.
  const clock = t.cueFrame as CueClock;
  const held = marks.filter((c) => (t.inside ? (clock.mark ?? clock)(c) >= NEVER : !t.cueOrder.includes(c)));
  // One of the doc's own is held back by its map: mapped to a cue nothing above places.
  const mapped = t.inside ? held.filter((c) => t.cueOrder.includes(c)) : [];
  const lost = held.filter((c) => !mapped.includes(c));
  const above = t.kind === 'scene' ? 'on a word of the VO' : 'of this doc';
  const where = t.inside ? `of ${t.inside} or ${above}` : above;
  const list = (cs: string[]) => cs.map((c) => `{@${c}}`).join(', ');
  return (
    <>
      {lost.length > 0 && (
        <div className="hint warn">
          {list(lost)} {lost.length === 1 ? "isn't a cue" : "aren't cues"} {where}, so what follows stays hidden.
        </div>
      )}
      {mapped.length > 0 && (
        <div className="hint warn">
          {list(mapped)} {mapped.length === 1 ? 'is' : 'are'} mapped to a cue that isn't {above}, so what follows stays hidden.
        </div>
      )}
    </>
  );
};

/**
 * A table's Row N fields, its cue and mark. Each is keyed to its row as the Rows box carries the row's cue and mark
 * (carryKeys), not by where it stands: a field in use as the Rows box puts its lines in (a click on it is what leaves
 * the box) goes with its row, and what is picked in it lands on that row.
 */
const RowFields: React.FC<{ path: string; rows: { cells: string[]; cue?: CueRef; mark?: boolean }[]; t: CanvasTarget }> = ({ path, rows, t }) => {
  const seen = React.useRef({ path: '', texts: [] as string[], keys: [] as string[], next: 0 });
  const texts = rows.map((r) => rowText(r.cells));
  const s = seen.current;
  if (s.path !== path || texts.length !== s.texts.length || texts.some((x, i) => x !== s.texts[i])) {
    const fresh = () => `r${s.next++}`;
    seen.current = { path, texts, keys: s.path === path ? carryKeys(s.texts, s.keys, texts, fresh) : texts.map(fresh), next: s.next };
  }
  const keys = seen.current.keys;
  // The row with this key in the table as it is now, should the rows have changed since this field was drawn.
  const row = (k: string, fn: (r: { cue?: CueRef; mark?: boolean }) => void, shelf?: ShelfRule) =>
    patchBase(
      path,
      (e) => {
        if (e.type !== 'table') return;
        const { texts: was, keys: had } = seen.current;
        const i = carryKeys(was, had, e.rows.map((r) => rowText(r.cells)), () => '').indexOf(k);
        if (e.rows[i]) fn(e.rows[i]);
      },
      undefined,
      shelf,
    );
  const keepRowsBox = (e: React.MouseEvent) => {
    if (document.activeElement instanceof HTMLTextAreaElement) e.preventDefault();
  };
  return (
    <>
      {rows.map((r, i) => (
        <Field key={keys[i]} label={`Row ${i + 1}`} title="The cue it lands on, and whether it is the one the video picks">
          <CueSelect value={r.cue} t={t} startLabel="with the table" onChange={(c) => row(keys[i], (x) => (x.cue = c ?? undefined), 'recued')} />
          {/* A press on mark from the Rows box keeps the focus there: leaving the box puts its lines in, the fields moved
              with their rows between press and release, and the click marked nothing. The box puts them in when it is
              left, the mark going with its row's text. */}
          <span style={{ display: 'contents' }} onMouseDown={keepRowsBox}>
            <Check label="mark" value={r.mark} onChange={(v) => row(keys[i], (x) => (x.mark = v || undefined))} />
          </span>
        </Field>
      ))}
    </>
  );
};

/** A registered symbol, or none. One a document names that no plugin here has stays listed, to be seen and changed. */
export const SymbolSelect: React.FC<{ value: string | undefined; onChange: (v: string | undefined) => void; style?: React.CSSProperties }> = ({ value, onChange, style = { width: '100%' } }) => {
  const names = symbolNames();
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} style={style}>
      <option value="">none</option>
      {names.map((s) => (
        <option key={s} value={s}>
          {symbolDef(s)?.label ?? s}
        </option>
      ))}
      {value && !names.includes(value) && <option value={value}>{value}</option>}
    </select>
  );
};

const Content: React.FC<{ path: string; el: DocElement; shown: DocElement; t: CanvasTarget }> = ({ path, el, shown, t }) => {
  const prop = (k: string) => (v: unknown) => patchElement(path, { props: { [k]: v } }, `prop-${path}-${k}`);
  // A key makes a run of keystrokes in one field one undo step.
  const base = (fn: (e: DocElement) => void, key?: string, shelf?: ShelfRule) => patchBase(path, fn, key && `${key}-${path}`, shelf);
  // The theme's tones and the plugins', and the symbols the plugins registered: read as drawn, so a project's show.
  const tones = toneNames();
  const symbols = symbolNames();
  switch (shown.type) {
    case 'text':
      return (
        <>
          <Field label="Text" wide>
            <Text multiline value={shown.text} onChange={prop('text')} />
          </Field>
          <TextWarnings text={shown.text} t={t} />
          <Field label="Fit" title="Shrink the text to fit the box instead of wrapping it: for a slot whose text changes from use to use">
            <Check label="shrink to fit the box" value={shown.fit} onChange={(v) => prop('fit')(v || undefined)} />
          </Field>
          <div className="hint" style={{ margin: '-2px 0 6px' }}>
            <code>*3*</code> draws the 3 in the accent colour; <code>{'{good:+1}'}</code> draws +1 in a tone ({tones.join(', ')}); <code>{'{check}'}</code> draws an icon in the
            line: a line icon ({ICONS.join(', ')}){symbols.length > 0 && <> or a symbol ({symbols.join(', ')})</>}. <code>{'{@b}'}</code> holds back
            what follows until cue @b, in its place: a sum that builds up as it's said.
          </div>
          <Field label="Font" title="Chalk writes the text in the handwritten face with a chalk grain; the other is the theme's main face">
            <Select
              value={shown.font ?? 'inter'}
              options={['inter', 'chalk'] as const}
              labels={{ inter: 'Main face' }}
              onChange={(v) => prop('font')(v === 'chalk' ? v : undefined)}
            />
          </Field>
          <Field label="Size / weight">
            <Num value={shown.size} min={6} onChange={prop('size')} />
            <Num value={shown.weight ?? 700} step={100} min={100} max={900} onChange={prop('weight')} />
          </Field>
          <Field label="Tone">
            <Select value={shown.tone ?? 'text'} options={tones} onChange={prop('tone')} />
          </Field>
          <Field label="Align">
            <Select value={shown.align ?? 'center'} options={['left', 'center', 'right'] as const} onChange={prop('align')} />
          </Field>
          <Field label="Style">
            <Check label="caps" value={shown.uppercase} onChange={prop('uppercase')} />
            <Check label="plate" value={shown.plate} onChange={prop('plate')} />
          </Field>
          <Field label="Tracking">
            <Num value={shown.letterSpacing ?? 0} onChange={prop('letterSpacing')} />
          </Field>
        </>
      );
    case 'pill':
      return (
        <>
          <Field label="Text" title="The same markup as a text: *3* is the accent colour, {good:+1} a tone, {check} an icon, {@b} holds back what follows until cue @b">
            <Text value={shown.text} onChange={prop('text')} />
          </Field>
          <TextWarnings text={shown.text} t={t} />
          <Field label="Label">
            <Text value={shown.label} onChange={prop('label')} placeholder="dim caption" />
          </Field>
          {(symbols.length > 0 || shown.symbol) && (
            <Field label="Symbol">
              <SymbolSelect value={shown.symbol} onChange={prop('symbol')} />
            </Field>
          )}
          <Field label="Icon" title="A line icon before the text: a check for a good call, a cross for a leak">
            <select value={shown.icon ?? ''} onChange={(e) => prop('icon')(e.target.value || undefined)} style={{ width: '100%' }}>
              <option value="">none</option>
              {ICONS.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
          <Field label="Tone / shape">
            <Select value={shown.tone ?? 'accent'} options={['accent', 'good', 'warn', 'bad', 'dim'] as const} onChange={prop('tone')} />
            <Select value={shown.variant ?? 'stamp'} options={['stamp', 'chip'] as const} onChange={prop('variant')} />
          </Field>
          <Field label="Size">
            <Num value={shown.size ?? 40} min={8} onChange={prop('size')} />
            <Check label="faded" value={shown.faded} onChange={prop('faded')} />
          </Field>
        </>
      );
    case 'counter':
      return (
        <>
          <Field label="Value" title="At a cue, a new value ticks to it">
            <Num value={shown.value} onChange={prop('value')} />
          </Field>
          <Field label="Label">
            <Text value={shown.label} onChange={prop('label')} />
          </Field>
          <Field label={symbols.length > 0 || shown.symbol ? 'Symbol / tone' : 'Tone'}>
            {(symbols.length > 0 || shown.symbol) && <SymbolSelect value={shown.symbol} onChange={prop('symbol')} />}
            <Select value={shown.tone ?? 'bad'} options={tones} onChange={prop('tone')} />
          </Field>
        </>
      );
    case 'shape':
      return (
        <>
          <Field label="Shape">
            <Select value={shown.shape} options={['rect', 'ellipse', 'line', 'arrow'] as const} onChange={prop('shape')} />
          </Field>
          <Field label="Stroke">
            <Select value={shown.stroke ?? 'text'} options={tones} onChange={prop('stroke')} />
            <Num value={shown.strokeWidth ?? 4} min={0} onChange={prop('strokeWidth')} />
          </Field>
          <Field label="Fill">
            <Select value={shown.fill ?? 'none'} options={['none', 'plate', ...tones]} onChange={prop('fill')} />
            <Num value={shown.fillAlpha ?? 1} step={0.05} min={0} max={1} onChange={prop('fillAlpha')} />
          </Field>
          {shown.shape === 'line' || shown.shape === 'arrow' ? (
            <>
              <LineEnds path={path} el={el} t={t} />
              <Field label="Bend / dash" title="Bend: 0 is straight; positive bows up, negative down (0.25 is a gentle curve)">
                <Num
                  value={shown.bend ?? 0}
                  step={0.05}
                  min={-1}
                  max={1}
                  onChange={(v) =>
                    // The box grows to take in the curve, so clicking the curve selects it.
                    patchElement(path, { props: { bend: v || undefined }, tf: { h: Math.max(60, Math.round(Math.abs(v) * shown.w * 2 + (shown.strokeWidth ?? 4) * 6)) } }, `prop-${path}-bend`)
                  }
                />
                <Check label="dashed" value={shown.dashed} onChange={prop('dashed')} />
              </Field>
              {shown.shape === 'arrow' && (
                <Field label="Heads">
                  <Check label="both ends" value={shown.twoWay} onChange={(v) => prop('twoWay')(v || undefined)} />
                </Field>
              )}
            </>
          ) : (
            <>
              <Field label="Corner / dash">
                <Num value={shown.radius ?? 18} min={0} onChange={prop('radius')} />
                <Check label="dashed" value={shown.dashed} onChange={prop('dashed')} />
              </Field>
              <Field label="Zone label">
                <Text value={shown.label} onChange={prop('label')} placeholder="names the region" />
              </Field>
            </>
          )}
        </>
      );
    case 'image':
      return (
        <>
          <Field label="public/ path">
            <Text value={shown.src} onChange={prop('src')} />
          </Field>
          <Field label="Fit">
            <Select value={shown.fit ?? 'contain'} options={['contain', 'cover'] as const} onChange={prop('fit')} />
          </Field>
          <div className="hint">A file under public/, like images/logo.png. A picture file dropped on this image saves to images/ and shows here.</div>
        </>
      );
    case 'video':
      return (
        <>
          <Field label="public/ path">
            <Text value={shown.src} onChange={prop('src')} />
          </Field>
          <Field label="Fit">
            <Select value={shown.fit ?? 'cover'} options={['contain', 'cover'] as const} onChange={prop('fit')} />
          </Field>
          <Field label="From / speed" title="Seconds into the file it starts from, and how fast it plays: 1 is as recorded, 2 twice as fast">
            <Num value={shown.from ?? 0} step={0.5} min={0} onChange={prop('from')} />
            <Num value={shown.rate ?? 1} step={0.25} min={0.1} onChange={prop('rate')} />
          </Field>
          <Field label="Volume" title="0 (silent) to 1 (as recorded)">
            <Num value={shown.volume ?? 0} step={0.05} min={0} max={1} onChange={prop('volume')} />
          </Field>
          <Field label="Loop">
            <Check label="start again when the file ends" value={shown.loop} onChange={(v) => prop('loop')(v || undefined)} />
          </Field>
          <Field label="Corner">
            <Num value={shown.radius ?? 0} min={0} onChange={prop('radius')} />
          </Field>
          <div className="hint">A file under public/, like video/demo.mp4. It plays from the cue it enters on, silent unless Volume is above 0.</div>
        </>
      );
    case 'audio':
      return (
        <>
          <Field label="public/ path">
            <Text value={shown.src} onChange={prop('src')} />
          </Field>
          <Field label="Volume" title="0 (silent) to 1 (as recorded)">
            <Num value={shown.volume ?? 1} step={0.05} min={0} max={1} onChange={prop('volume')} />
          </Field>
          <Field label="From" title="Seconds into the file it starts from">
            <Num value={shown.from ?? 0} step={0.5} min={0} onChange={prop('from')} />
          </Field>
          <Field label="Loop">
            <Check label="start again when the file ends" value={shown.loop} onChange={(v) => prop('loop')(v || undefined)} />
          </Field>
          <Field label="Fade" title="Frames it fades in over, and out over when it has an exit">
            <Num int value={shown.fade ?? 0} min={0} onChange={prop('fade')} />
          </Field>
          <Field label="Duck" title="Its volume is multiplied by this while the narration plays: 0.25 drops a music bed under the voice">
            <Num value={shown.duck ?? 1} step={0.05} min={0} max={1} onChange={prop('duck')} />
          </Field>
          <div className="hint">A file under public/, like audio/bed.mp3. It plays from the cue it enters on until it leaves, and nothing is drawn in a render. Duck 1 means no ducking: it keeps its volume under the narration.</div>
        </>
      );
    case 'icon':
      return (
        <>
          <Field label="Icon">
            <Select value={shown.icon} options={ICONS} onChange={prop('icon')} />
          </Field>
          <Field label="Tone">
            <Select value={shown.tone ?? 'accent'} options={tones} onChange={prop('tone')} />
          </Field>
          <Field label="Ring" title="A dark disc behind it, to sit on a picture or a busy frame">
            <Check label="on a disc" value={shown.ring} onChange={(v) => prop('ring')(v || undefined)} />
          </Field>
        </>
      );
    case 'table': {
      // Cells are kept as typed (spaces and all) so the box round-trips while typing; the table trims them when drawn.
      const cells = (line: string) => line.split('|');
      const typed = (fn: (e: DocElement) => void, k: string) => patchBase(path, fn, `table-${k}-${path}`);
      const n = Math.max(shown.header?.length ?? 0, ...shown.rows.map((r) => r.cells.length), 1);
      // A field per column, in column order, sharing the inspector's width: as many to a line as fit at a width that
      // still shows "centre", the rest on the next line, so no count pushes the inspector wider. Width 0 and flex: the
      // row's room, not the fields' own widths, sizes them.
      const columns: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(60px, 100%), 1fr))', gap: 6, flex: 1, minWidth: 0, width: 0 };
      return (
        <>
          <Field label="Header" title="Column headings, split by |. Leave empty for none.">
            <Text value={(shown.header ?? []).join('|')} onChange={(v) => typed((e) => e.type === 'table' && (e.header = v.trim() ? cells(v) : undefined), 'header')} />
          </Field>
          <Field label="Rows" wide title="One row per line, cells split by |. *3* is the accent colour, {good:+1} a tone, {check} an icon. Enter or leaving the box puts the rows in.">
            {/* Lazy: rebuilt per keystroke and kept by position, a line added above a row moved every cue and mark below
                it on by one. Each line keeps those of the row with its text (carryRows), else of the row in its place.
                Empty lines at the end aren't rows: Enter after the last row puts it in with the line break, and that
                line break is where the next row goes, not a row of its own. Empty lines between rows are rows. */}
            <Text
              multiline
              lazy
              tidy={rowLines}
              value={shown.rows.map((r) => r.cells.join('|')).join('\n')}
              onChange={(v) =>
                patchBase(path, (e) => {
                  if (e.type === 'table') e.rows = carryRows(e.rows, rowLines(v).split('\n'));
                })
              }
            />
          </Field>
          <RowFields path={path} rows={shown.rows} t={t} />
          <Field label="Widths" title="Relative column widths: 3 and 1 make the first column three times the second">
            <div style={columns}>
              {Array.from({ length: n }, (_, i) => (
                <Num
                  key={i}
                  value={shown.cols?.[i]?.w ?? 1}
                  step={0.5}
                  min={0.1}
                  onChange={(v) =>
                    typed((e) => {
                      if (e.type !== 'table') return;
                      const cols = [...(e.cols ?? [])];
                      while (cols.length <= i) cols.push({});
                      cols[i] = { ...cols[i], w: v };
                      e.cols = cols;
                    }, `w${i}`)
                  }
                />
              ))}
            </div>
          </Field>
          <Field label="Align" title="Each column's alignment. By default the first is left and the rest right.">
            <div style={columns}>
              {Array.from({ length: n }, (_, i) => (
                <select
                  key={i}
                  style={{ width: '100%' }}
                  value={shown.cols?.[i]?.align ?? (i === 0 ? 'left' : 'right')}
                  onChange={(ev) =>
                    base((e) => {
                      if (e.type !== 'table') return;
                      const cols = [...(e.cols ?? [])];
                      while (cols.length <= i) cols.push({});
                      cols[i] = { ...cols[i], align: ev.target.value as 'left' | 'center' | 'right' };
                      e.cols = cols;
                    })
                  }
                >
                  <option value="left">left</option>
                  <option value="center">centre</option>
                  <option value="right">right</option>
                </select>
              ))}
            </div>
          </Field>
          <Field label="Size">
            <Num value={shown.size ?? 40} min={10} onChange={prop('size')} />
          </Field>
        </>
      );
    }
    case 'instance':
      return <InstanceContent path={path} el={el as InstanceEl} t={t} />;
    default:
      return <PluginContent path={path} el={el} shown={shown} t={t} />;
  }
};

/**
 * What a plugin's element shows for its content: the inspector its editor extension gives the type, else the fields
 * its definition declares, else a line saying it has none.
 */
const PluginContent: React.FC<{ path: string; el: DocElement; shown: DocElement; t: CanvasTarget }> = ({ path, el, shown, t }) => {
  const Own = inspectorFor(el.type);
  if (Own) return <Own path={path} el={el} shown={shown} />;
  const def = elementDef(el.type);
  if (def?.fields?.length) return <FieldsEditor path={path} el={el} shown={shown} t={t} fields={def.fields} />;
  return <div className="hint">{def ? `${def.label} has no settings of its own.` : `No plugin in this project has a “${el.type}” element, so it has no settings here.`}</div>;
};

const InstanceContent: React.FC<{ path: string; el: InstanceEl; t: CanvasTarget }> = ({ path, el, t }) => {
  const library = useStore((s) => s.doc.library);
  const cuePick = useStore((s) => s.cuePick);
  const offLabel = useOffList(t, Object.values(el.cueMap ?? {}));
  const doc = findLibraryDoc(library, el.ref);
  if (!doc)
    return (
      <div className="section">
        <div className="hint">
          “{el.name ?? 'This instance'}” points at a {el.ref.startsWith('ly') ? 'layout' : 'component'} that no longer exists ({el.ref}). Remove it from the scene, or, if you deleted that {el.ref.startsWith('ly') ? 'layout' : 'component'} in this session, undo the deletion (Ctrl+Z).
        </div>
        <button className="small danger" onClick={() => deleteSelection()}>
          Remove it
        </button>
      </div>
    );
  const params: ParamSpec[] = doc.params.length ? doc.params : slotsIn(doc.elements).map((p) => ({ name: p.name, kind: p.kind }));
  // Fills and mappings under names the doc no longer has (a rename or deletion this video missed): they do nothing.
  const dead = deadKeys(el, doc);
  // A slot no element shows or passes on (it passed through to one deleted since): filling it does nothing.
  const reached = new Set(slotsIn(doc.elements).map((x) => x.name));
  const removeDead = (field: 'args' | 'cueMap', k: string, what: string) => (
    <button className="small" onClick={() => dropDeadKey(path, field, k)} title={`It does nothing: ${what} was renamed or deleted after this was set. Take it off.`}>
      remove
    </button>
  );
  // A cue mapped onto one before the instance comes on can't play there: it fires with the entrance.
  const enters = entersAt(el, t.cueFrame);
  const early = earlyMaps(el, t.cueFrame);
  // A copy keeping its original's clock (clockFrom): where that starts, which counts only before the entrance. Read as
  // the render reads it (instanceCue): an anchor on a cue nothing above the copy has starts it at the entrance. One kept
  // from before the scene's start is a continued one's (continueFromPrevious): its clock carries on from the scene before.
  const clock = el.clockFrom && { at: instanceCue(el, doc.cues, enters, t.cueFrame)(null), name: clockName({ cue: el.clockFrom.cue, delay: el.clockFrom.delay ?? 0 }) };
  const carried = !!clock && el.clockFrom?.cue === null && clock.at < Math.min(0, enters);
  // A scene's instance can have its cues mapped by clicking words in the VO strip, one after another.
  const canPick = t.kind === 'scene' && !path.includes('/');
  const setArg = (k: string, v: unknown, key?: string) => setSlotArg(path, k, v, key);
  // Asset slots showing a default nothing picked, which the render check warns of: Keep fills them with it.
  const kept = defaultAssetsShown(t, path);
  // What they hold, in their kind's own words where they are all of one kind.
  const keptKind = kept.every((k) => k.asset === kept[0].asset) ? assetKind(kept[0]?.asset ?? '') : undefined;
  const keptWord = kept.length > 1 ? (keptKind?.plural ?? 'defaults').toLowerCase() : (keptKind?.label ?? 'default').toLowerCase();
  /** What a pass-through slot shows now, read from the slot around it, as a fill of its kind: filled with it, it looks the same. */
  const seed = (p: ParamSpec): unknown => {
    const v = slotShown(t, path, p.name);
    if (assetKind(p.kind)) return typeof v === 'string' ? v : null;
    if (p.kind === 'number') return typeof v === 'number' ? v : v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : 0;
    return v === null || v === undefined ? '' : String(v);
  };
  return (
    <>
      {/* What it is an instance of on a line of its own, its two buttons together under it. */}
      <div className="row inst-row" style={{ marginBottom: 6 }}>
        <span className="inst-of" title={`An instance of the ${doc.kind} ${doc.name}`}>
          {doc.kind}: {doc.name}
        </span>
        <button
          className="small"
          onClick={() => openMaster(doc.kind, doc.id)}
          title="Open the library doc. Changes show up in every scene that uses it."
        >
          Edit master
        </button>
        {!path.includes('/') && (
          <button className="small" onClick={() => void detachInstance(path)} title="Turn this instance into loose elements; it stops following the library">
            Detach
          </button>
        )}
      </div>
      {params.length + dead.fills.length > 0 && <h3 style={{ padding: '6px 0' }}>Slots</h3>}
      {kept.length > 0 && (
        <div className="row" style={{ marginBottom: 6 }}>
          <button
            className="small"
            onClick={() => keepDefaultAssets(path)}
            title={`Fill ${listed(kept.map((k) => k.param), 8)} with the ${keptKind ? `default ${keptWord}` : keptWord} ${kept.length > 1 ? 'they show' : 'it shows'}, so the render check stops warning. Nothing on screen changes.`}
          >
            {kept.length > 1 ? `Keep these ${keptWord}` : `Keep this ${keptWord}`}
          </button>
        </div>
      )}
      {/* Each slot's name over its field, which takes the rail's width. */}
      <div className="stack">
      {dead.fills.map((k) => (
        <Field key={`dead-${k}`} label={k} wide>
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <span className="hint warn">
              fills “{k}”, which {doc.name} doesn't have
            </span>
            {removeDead('args', k, `the slot “${k}”`)}
          </div>
        </Field>
      ))}
      {params.map((p) => {
        // Left empty, a slot shows its default, else what the master's own element holds: say which, faintly. A
        // plugin's element that holds no number of its own (a bar that follows what is beside it) shows the one its
        // definition says it draws.
        const master = doc.elements.find((x) => x.slot === p.name);
        // What draws it, where it passes on to an instance inside: its words can be left out there too.
        const drawer = master ?? slotDrawer(library, doc, p.name);
        const field = master ? slotField(master.type) : undefined;
        // As this use draws it: its own change to the part, if it made one.
        const held = master && withOverride(master, el.overrides?.[master.id]);
        const own = field ? (held as unknown as Record<string, unknown>)[field] : undefined;
        const def = master ? elementDef(master.type) : undefined;
        const drawn = field && own == null ? def?.drawn?.[field] : undefined;
        const inside = drawn && master ? scopeAt(t.elements, `${path}/${master.id}`, library, t.args) : undefined;
        const shown =
          p.default ??
          (inside && drawn
            ? drawn((def?.fill ? def.fill(inside.el, inside.args, NONE_EMPTIED) : inside.el) as AnyElement)
            : field
              ? own
              : master
                ? undefined
                : heldFor(library, doc, el.overrides, p.name));
        // Filled from a slot of the doc around it (a pass-through): say so, not "[object Object]"; filling it here is a
        // separate, deliberate step, since that use stops following the slot.
        const pass = el.args[p.name];
        if (pass && typeof pass === 'object' && '$param' in (pass as object)) {
          const from = (pass as { $param: string }).$param;
          return (
            <Field key={p.name} label={p.name} wide>
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <span className="chip" title={`Filled by the slot “${from}” of the ${t.kind === 'library' ? 'doc being edited' : 'layout it sits in'}, so each use of that fills it`}>
                  from slot “{from}”
                </span>
                <button
                  className="small ghost"
                  onClick={() => setArg(p.name, seed(p))}
                  title={`Fill it here instead: it stops following “${from}”, and that slot goes if nothing else uses it`}
                >
                  fill here
                </button>
              </div>
            </Field>
          );
        }
        const clearable = (drawer?.type === 'text' || drawer?.type === 'pill') && shown !== undefined && shown !== '';
        return (
        <React.Fragment key={p.name}>
        <Field label={p.name} wide={!!assetKind(p.kind)}>
          {assetKind(p.kind) ? (
            <AssetSlotRow
              kind={p.kind}
              fill={el.args[p.name]}
              def={p.default as string | undefined}
              pick={{ kind: 'arg', asset: p.kind, path, param: p.name }}
              onSet={(v) => setSlotAsset(path, p.name, v, p.kind)}
            />
          ) : p.kind === 'number' ? (
            <Num value={el.args[p.name] as number | undefined} placeholder={String(shown ?? '')} onChange={(v) => setArg(p.name, v, `arg-${path}-${p.name}`)} />
          ) : (
            <>
              {/* Left empty, the slot shows the master's text, said in the placeholder. Words left out here on purpose
                  are an empty fill, set by Empty (a cleared field goes back to the master's text), and Reset to
                  default undoes that. Only where the slot draws words: an empty picture or number is no blank. */}
              {/* Clear (×, at the field's end): the words left out here, an empty fill. A field emptied by hand goes
                  back to the master's text; Reset to default undoes a clear. Only where the slot draws words: an
                  empty picture or number is no blank. */}
              <span className={`clearable${clearable ? ' has-x' : ''}`}>
                <Text
                  value={el.args[p.name] as string | undefined}
                  placeholder={el.args[p.name] === '' ? 'empty here' : shown !== undefined && shown !== '' ? `shows “${String(shown)}”` : ''}
                  onChange={(v) => setArg(p.name, v || undefined, `arg-${path}-${p.name}`)}
                />
                {clearable && el.args[p.name] !== '' && (
                  <button
                    className="clear-x"
                    onClick={() => setArg(p.name, '')}
                    aria-label="Clear"
                    title={`Clear: ${drawer.type === 'pill' ? "leave the words out here, and the pill with them: it isn't drawn in this use" : 'leave the words out here'}`}
                  >
                    <IconClose size={12} />
                  </button>
                )}
              </span>
              {clearable && el.args[p.name] === '' && (
                <button className="small" onClick={() => setArg(p.name, undefined)} title={`Show “${String(shown)}” again`}>
                  Reset to default
                </button>
              )}
            </>
          )}
        </Field>
        {!reached.has(p.name) && <div className="hint warn">“{p.name}” reaches nothing in {doc.name}: no element shows it, so filling it does nothing.</div>}
        </React.Fragment>
        );
      })}
      </div>
      {clock && (
        <div className="hint">
          {carried
            ? `Its ${doc.kind}'s clock carries on from the scene before (it started ${-clock.at} f before this scene): what it did there has played.`
            : clock.at < enters
              ? `Its ${doc.kind}'s clock starts at ${clock.name}, ${enters - clock.at} f before it comes on, with the one it was copied from: what the ${doc.kind} does before the copy comes on has already happened, and its auto cues and “with the entrance” count from that start.`
              : `Its ${doc.kind}'s clock is kept on ${clock.name}, which isn't before it comes on now, so the ${doc.kind} plays from its own entrance.`}{' '}
          <button
            className="small"
            onClick={() =>
              patchBase(path, (e) => {
                if (e.type === 'instance') delete e.clockFrom;
              })
            }
            title={el.enter ? `Play the ${doc.kind} through from this instance's own entrance` : `Play the ${doc.kind} through from this scene's start: what it did there plays again`}
          >
            {el.enter ? 'Start at its entrance' : 'Start from this scene'}
          </button>
        </div>
      )}
      {doc.cues.length + dead.maps.length > 0 && (
        <>
          <h3 style={{ padding: '6px 0' }}>Its cues → {t.inside ? `${t.inside}'s cues` : t.kind === 'scene' ? 'this scene' : 'this doc'}</h3>
          {dead.maps.map((c) => (
            <Field key={`dead-${c}`} label={`@${c}`} wide>
              <span className="hint warn">
                maps @{c}, which {doc.name} doesn't have
              </span>
              {removeDead('cueMap', c, `the cue @${c}`)}
            </Field>
          ))}
          {doc.cues.map((c) => (
            <Field key={c} label={`@${c}`}>
              <select
                value={el.cueMap?.[c] === undefined ? '__auto' : (el.cueMap[c] ?? '__start')}
                onChange={(ev) => mapInstanceCue(path, c, ev.target.value === '__auto' ? undefined : ev.target.value === '__start' ? null : ev.target.value)}
                // Width 0 so the long option names don't push the pick button out of the panel; flex gives it the room.
                style={{ flex: 1, minWidth: 0, width: 0 }}
              >
                <option value="__auto" title="Unmapped cues land a few frames apart after the entrance">
                  auto, after the entrance
                </option>
                <option value="__start">{carried && !el.enter ? 'had played by the cut' : clock && clock.at < enters ? "with its clock's start" : 'with the entrance'}</option>
                {t.cueOrder.map((x) => (
                  <option key={x} value={x}>
                    @{x} · f{t.cueFrame(x)}
                    {t.cueFrame(x) < enters ? ' · too early' : ''}
                  </option>
                ))}
                {typeof el.cueMap?.[c] === 'string' && !t.cueOrder.includes(el.cueMap[c] as string) && (
                  <option value={el.cueMap[c] as string}>@{el.cueMap[c]} ({offLabel(el.cueMap[c] as string)})</option>
                )}
              </select>
              {canPick && (
                <button
                  className={`small${cuePick?.path === path && cuePick.cue === c ? ' on' : ''}`}
                  onClick={() => pickCueWords(path, c)}
                  title={`Click a word in the VO strip for @${c}: it maps to the cue on that word, or a new one there. Then it moves on to the next of its cues waiting for a word. Esc stops.`}
                >
                  pick
                </button>
              )}
            </Field>
          ))}
          {early.length > 0 && (
            <div className="hint warn">
              {early.map((c) => `@${c} → @${el.cueMap?.[c]}`).join(', ')} {early.length > 1 ? 'are' : 'is'} before the instance comes on at f{enters}, so {early.length > 1 ? 'they fire' : 'it fires'} with its entrance: map {early.length > 1 ? 'them' : 'it'} to a later cue, or auto.
            </div>
          )}
        </>
      )}
    </>
  );
};

/* --------------------------------------------------------------- element */

export const ElementInspector: React.FC<{ path: string; t: CanvasTarget }> = ({ path, t }) => {
  const frame = useStore((s) => s.frame);
  const library = useStore((s) => s.doc.library);
  const cue = useStore((s) => activeCue(s, t));
  const baseEdit = useStore((s) => s.baseEdit);
  const parked = useStore((s) => s.parked);
  // The line under the chip, which an off Pulse or Frame it points at for its reason.
  const whyId = React.useId();
  const bar = useRovingToolbar();
  const { top, child } = splitPath(path);
  const topEl = t.elements.find((e) => e.id === top);
  const el = resolvePath(t.elements, path, library);
  if (!topEl || !el) return <div className="empty">Nothing selected</div>;
  // What the fields show is the pose being edited: the base, or the end of the move at the parked cue.
  void frame;
  const pose = child ? null : editPose(el, cue, t);
  const tf = pose?.tf ?? el;
  const def = elementDef(el.type);
  // Inside an instance, a plugin's element that holds slots beyond its own (its places, each a slot) shows what fills
  // them in scope, a passed-down fill too, as the stage draws them.
  const filled = (() => {
    if (!child || !def?.fill) return el;
    const at = scopeAt(t.elements, path, library, t.args);
    return at ? (def.fill(el, at.args, NONE_EMPTIED) as DocElement) : el;
  })();
  // Inside an instance, a slotted field shows what the slot puts there: the instance's arg, or the doc's default.
  const slotted = (() => {
    const slot = child && el.slot ? slotOf(el.type) : undefined;
    if (!slot || topEl.type !== 'instance' || !el.slot) return {};
    const preset = findLibraryDoc(library, topEl.ref)?.params.find((p) => p.name === el.slot)?.default;
    const v = el.slot in (topEl.args ?? {}) ? topEl.args[el.slot] : preset;
    return v === undefined ? {} : { [slot.field]: slot.coerce ? slot.coerce(v) : slot.kind === 'number' ? Number(v) : v };
  })();
  const shown = applyProps({ ...filled, ...slotted } as DocElement, pose?.props ?? {});
  // A type whose height follows its width (its definition's `heightFor`): the height shown is that, and sets the width.
  const fixedH = def?.heightFor;
  // The asset its slot's field holds, where it holds one: a move that changes it is said by what it shows from then.
  const ownSlot = slotOf(el.type);
  const assetField = ownSlot && assetKind(ownSlot.kind) ? ownSlot : undefined;
  const tfSet = (k: 'x' | 'y' | 'w' | 'h' | 'rotation' | 'scale' | 'opacity') => (v: number) => patchElement(path, { tf: { [k]: v } }, `tf-${path}-${k}`);
  const where = editsWhere(el, { cue, parked, baseEdit, child: !!child, t });
  const offHere = child ? undefined : notOnAtCue(el, cue, t);
  const topOff = child ? notOnAtCue(topEl, cue, t) : undefined;
  return (
    <>
      <div className="section">
        {/* What it is, and where its edits go, in the transport's words: the scene's Start, base mode, a move at the
            parked cue, or (not on before the cue's stretch ends) how it looks as it comes on. */}
        <div className="el-where">
          <span className="el-kind">{kindName(el, library)}</span>
          {/* Words, not a pill: it isn't a button. Only the cue it names is the cue's pill. */}
          <span className={`el-state${where.kind === 'override' ? ' warn' : ''}`} title={where.title}>
            {where.chip}
            {where.at && <span className={`chip cue${where.kind === 'cue' ? ' editing' : ''}`}>@{where.at}</span>}
          </span>
        </div>
        {/* Why, and what to do instead: said once, here, at the top (not again under Timing). */}
        {where.hint && (
          <div className="hint el-why" id={whyId}>
            {where.hint}
          </div>
        )}
        {!child && (
          <Field label="Name">
            <Text
              value={el.name}
              placeholder={layerName({ ...el, name: undefined } as DocElement, library, scopeAt(t.elements, path, library, t.args))}
              onChange={(v) => patchBase(path, (e) => (e.name = v || undefined), `name-${path}`)}
            />
          </Field>
        )}
        <div className="grid2">
          <div className="mini" title="Centre x, stage pixels"><span>x</span><Num value={tf.x} onChange={tfSet('x')} /></div>
          <div className="mini" title="Centre y, stage pixels"><span>y</span><Num value={tf.y} onChange={tfSet('y')} /></div>
          {ownSize(el.type) ? (
            // Its w and h draw nothing, so they aren't offered: its scale is what sizes it.
            <div className="hint" style={{ gridColumn: '1 / -1' }}>
              {el.type === 'pill' ? 'As big as its words and Size make it.' : 'It draws at one size, whatever its box.'} Scale sizes it: drag a corner on the stage, or set scale.
            </div>
          ) : (
            <>
              <div className="mini" title="Width"><span>w</span><Num value={tf.w} min={1} onChange={tfSet('w')} /></div>
              <div className="mini" title={fixedH ? 'Height (it follows the width: setting it sets the width)' : 'Height'}>
                <span>h</span>
                {fixedH ? (
                  <Num value={Math.round(fixedH(el, tf.w) * 100) / 100} min={1} onChange={(v) => tfSet('w')(Math.round((v * tf.w) / fixedH(el, tf.w)))} />
                ) : (
                  <Num value={tf.h} min={1} onChange={tfSet('h')} />
                )}
              </div>
            </>
          )}
          <div className="mini" title="Rotation, degrees"><span>rotate</span><Num value={tf.rotation} onChange={tfSet('rotation')} /></div>
          <div className="mini" title="Scale"><span>scale</span><Num value={tf.scale} step={0.05} min={0} onChange={tfSet('scale')} /></div>
          <div className="mini" title="Opacity, 0 to 1"><span>opacity</span><Num value={tf.opacity} step={0.05} min={0} max={1} onChange={tfSet('opacity')} /></div>
          {!child && (
            <button className="small" onClick={(e) => fillFrame([path], { over: e.shiftKey })} title="As big as the frame allows (90%), clear of whatever else is on screen. Shift: over it, centred">
              ⤢ fill frame
            </button>
          )}
          {!child && t.kind === 'scene' && (
            <button className="small wide" onClick={() => continueFromPrevious(path)} title="Start where the same element ended in the scene before, so the cut doesn't jump">
              ↤ continue from last scene
            </button>
          )}
        </div>
        {child && (
          <div className="row" style={{ marginTop: 6 }}>
            <button
              className="small"
              onClick={() =>
                // On the instance itself: a child path would hand the callback the child's copy, which has no overrides.
                patchBase(top, (e) => {
                  if (e.type === 'instance' && e.overrides) delete e.overrides[child];
                })
              }
            >
              Reset override
            </button>
            {t.kind === 'scene' && (
              <button className="small with-icon" disabled={!!topOff} onClick={() => addCameraShot([path])} title={topOff ?? 'A camera shot at this cue that frames this part, where its instance draws it'}>
                <IconCamera /> Frame it{cue ? ` @${cue}` : ''}
              </button>
            )}
          </div>
        )}
      </div>
      <div className="section">
        <h3 style={{ padding: '6px 0' }}>Content</h3>
        {/* Inside an instance its cue pickers offer its doc's cues, the ones it is clocked in. */}
        <Content path={path} el={el} shown={shown} t={child ? childTarget(t, path) : t} />
        {/* A plugin's element with no slot of its own has none to name: where it holds slots, its own inspector names them. */}
        {t.kind === 'library' && !child && el.type !== 'instance' && (!def || !!def.slot) && (
          <Field label="Slot" title="Name it to make this a parameter that each use fills in">
            <Text
              lazy
              value={el.slot}
              placeholder="not a slot"
              onChange={(v) => {
                const next = v.replace(/[^A-Za-z0-9_-]/g, '') || undefined;
                return renameSlot(el.slot, next, (els) => {
                  const e = els.find((x) => x.id === path);
                  if (e) e.slot = next;
                });
              }}
            />
          </Field>
        )}
      </div>
      {!child && (
        // Labels beside their fields, as everywhere in the rail: a cue's name and frame fit at a 272px rail.
        <div className="section timing">
          <h3 style={{ padding: '6px 0' }} title="To time a move: park on a cue (click its chip), then drag or edit. The change is recorded as a move at that cue.">
            Timing
          </h3>
          <AnimEditor label="Enters" anim={el.enter} el={el} t={t} onChange={(a) => patchBase(path, (e) => (a ? (e.enter = a) : delete e.enter), undefined, 'recued')} />
          <AnimEditor label="Leaves" anim={el.exit} el={el} t={t} onChange={(a) => patchBase(path, (e) => (a ? (e.exit = a) : delete e.exit), undefined, 'recued')} />
          {(el.steps ?? []).length > 0 && (
            <button
              className="small"
              style={{ marginBottom: 4 }}
              title="Leave on the cue of its last move, starting the frame that move ends: a pip that lands, then fades"
              onClick={() =>
                patchBase(
                  path,
                  (e) => {
                    // The move that ends last, which needn't be the one on the latest cue: a long flight outlasts a short pop after it.
                    const ends = (x: Step) => (x.delay ?? 0) + (x.ease === 'snap' ? 0 : (x.dur ?? DEFAULT_STEP));
                    const last = [...(e.steps ?? [])].sort((a, b) => t.cueFrame(a.cue) + ends(a) - (t.cueFrame(b.cue) + ends(b))).pop();
                    if (last) e.exit = { preset: 'fade', ...e.exit, cue: last.cue, delay: ends(last) };
                  },
                  undefined,
                  'recued',
                )
              }
            >
              Leave as its last move ends
            </button>
          )}
          {(el.steps ?? []).length > 0 && <h3 style={{ padding: '8px 0 4px' }}>Moves</h3>}
          {(el.steps ?? []).map((s) => (
            <div key={s.id} className="job">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="chip cue">@{s.cue}</span>
                <span className="hint">
                  {Object.entries(s.set)
                    .map(([k, v]) => `${k} ${Math.round(Number(v) * 100) / 100}`)
                    .concat(Object.entries(s.props ?? {}).map(([k, v]) => (elementDef(el.type)?.moveLabel?.(el as never, k, v) ?? (k === assetField?.field ? `now ${assetShows(assetField.kind, v)}` : k))))
                    .join(' · ') || 'nothing'}
                </span>
                <span className="row" style={{ flex: 'none', flexWrap: 'nowrap' }}>
                  {t.cueOrder.some((c) => t.cueFrame(c) > playFrame(s, t.cueFrame)) && (
                    <button className="small" onClick={() => backAtNextCue(path, s.id)} title="For this beat only: put back what this move changes at the next cue">
                      ↩ next cue
                    </button>
                  )}
                  <button className="small danger" onClick={() => patchBase(path, (e) => (e.steps = e.steps?.filter((x) => x.id !== s.id)), undefined, 'deleted')}>
                    ✕
                  </button>
                </span>
              </div>
              <div className="row" style={{ marginTop: 4, flexWrap: 'nowrap' }}>
                <CueSelect value={s.cue} t={t} onChange={(c) => c && patchBase(path, (e) => e.steps?.forEach((x) => x.id === s.id && (x.cue = c)), undefined, 'recued')} />
                <select value={s.ease ?? 'spring'} title="How it eases" style={{ flex: 'none', width: 84 }} onChange={(ev) => patchBase(path, (e) => e.steps?.forEach((x) => x.id === s.id && (x.ease = ev.target.value as typeof x.ease)))}>
                  {['spring', 'smooth', 'linear', 'snap'].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </div>
              <div className="row" style={{ marginTop: 4, flexWrap: 'nowrap' }}>
                <span className="hint" title="Frames the move takes">frames</span>
                <Num int width={56} value={s.dur ?? 24} min={0} onChange={(v) => patchBase(path, (e) => e.steps?.forEach((x) => x.id === s.id && (x.dur = v)))} />
                <span className="hint" title="Frames after the cue it starts: to land after something else on the same cue">
                  delay
                </span>
                <Num int width={48} value={s.delay ?? 0} min={0} onChange={(v) => patchBase(path, (e) => e.steps?.forEach((x) => x.id === s.id && (x.delay = v || undefined)))} />
                {(s.set.x !== undefined || s.set.y !== undefined || (!!def?.staggered && s.props?.[def.staggered] !== undefined)) && (
                  <>
                    <span className="hint" title="Bend the path: 0 is straight, 1 bows up by half the distance, negative bows down">
                      arc
                    </span>
                    <Num width={56} value={s.arc ?? 0} step={0.1} min={-2} max={2} onChange={(v) => patchBase(path, (e) => e.steps?.forEach((x) => x.id === s.id && (x.arc = v || undefined)))} />
                  </>
                )}
              </div>
            </div>
          ))}
          <Pulses path={path} el={el} t={t} describedBy={where.hint ? whyId : undefined} />
        </div>
      )}
      {!child && (
        // Its actions, held at the rail's foot so they are a click away however far down the fields go.
        // One Tab stop, the arrows between its buttons (useRovingToolbar). Its groups: framing | arrange | lock and
        // hide | delete, a hairline between each.
        <div className="el-actions" aria-label="Element actions" {...bar.toolbar}>
          {t.kind === 'scene' && (
            <>
              {/* Off, it stays focusable (aria-disabled, the click a no-op), so the keyboard reaches its reason: the
                  tooltip, and the line under the chip. */}
              <button
                className="small icon-btn"
                tabIndex={bar.stop(0)}
                aria-disabled={!!offHere || undefined}
                aria-describedby={offHere && where.hint ? whyId : undefined}
                onClick={() => !offHere && addCameraShot([path])}
                title={offHere ?? `Frame it${cue ? ` @${cue}` : ''}: a camera shot ${cue ? `at @${cue}` : 'at the start'} that frames this element`}
                aria-label={`Frame it${cue ? ` @${cue}` : ''}`}
              >
                <IconCamera />
              </button>
              <span className="tb-sep" aria-hidden="true" />
            </>
          )}
          {(() => {
            // The stops count from 0 at the first button there is: Frame it is only in a scene.
            const o = t.kind === 'scene' ? 1 : 0;
            return (
              <>
                <button className="small icon-btn" tabIndex={bar.stop(o)} onClick={duplicateSelection} title="Duplicate (Ctrl+D)" aria-label="Duplicate">
                  <IconDuplicate />
                </button>
                <button className="small icon-btn" tabIndex={bar.stop(o + 1)} onClick={() => reorder('top')} title="To the front (])" aria-label="To the front">
                  <IconLayer dir="front" />
                </button>
                <button className="small icon-btn" tabIndex={bar.stop(o + 2)} onClick={() => reorder('bottom')} title="To the back ([)" aria-label="To the back">
                  <IconLayer dir="back" />
                </button>
                <span className="tb-sep" aria-hidden="true" />
                <IconToggle
                  value={el.locked}
                  tabIndex={bar.stop(o + 3)}
                  onChange={(v) => patchBase(path, (e) => (e.locked = v || undefined))}
                  label="Lock"
                  title={el.locked ? 'Locked: it stays as it is on the stage. Click to unlock' : 'Lock: keep it as it is on the stage'}
                >
                  <IconLock open={!el.locked} />
                </IconToggle>
                <IconToggle
                  value={el.hidden}
                  tabIndex={bar.stop(o + 4)}
                  onChange={(v) => patchBase(path, (e) => (e.hidden = v || undefined))}
                  label="Hide"
                  title={el.hidden ? 'Hidden: not drawn. Click to show' : 'Hide: leave it out of the render'}
                >
                  <IconEye off={!!el.hidden} />
                </IconToggle>
                <span className="spacer" />
                <span className="tb-sep" aria-hidden="true" />
                <button className="small icon-btn danger" tabIndex={bar.stop(o + 5)} onClick={deleteSelection} title="Delete (Del)" aria-label="Delete">
                  <IconTrash />
                </button>
              </>
            );
          })()}
        </div>
      )}
    </>
  );
};

/* ------------------------------------------------------------ multi-select */

/**
 * Exact numbers for what the canvas's group box does: where the group's box is centred, and a scale about that
 * centre. Both at the parked cue, or in the base.
 */
const GroupFields: React.FC<{ t: CanvasTarget; cue: string | null }> = ({ t, cue }) => {
  const selection = useStore((s) => s.selection);
  const group = groupOf(t, selection, cue);
  // A scale is typed against the group as it stood before the first keystroke, so each keystroke replaces the last.
  // `left` is where that left the box: if it has moved since by other means, the next keystroke starts from there.
  const from = React.useRef<{ g: Group; key: string; left: Group['box'] } | null>(null);
  const [pct, setPct] = React.useState(100);
  // A width or height typed is one undo step until its field is left, as a scale is.
  const sizing = React.useRef<{ w?: string; h?: string }>({});
  if (!group) return null;
  const now = () => {
    const s = useStore.getState();
    const ct = canvasTarget(s);
    return ct && groupOf(ct, s.selection, activeCue(s, ct));
  };
  const cx = Math.round((group.box.x0 + group.box.x1) / 2);
  const cy = Math.round((group.box.y0 + group.box.y1) / 2);
  const ids = group.items.map((i) => i.id).join(',');
  const moveTo = (axis: 'x' | 'y', v: number) => {
    const g = now();
    if (!g) return;
    const before = canvasTarget(useStore.getState())?.elements;
    const c = Math.round(axis === 'x' ? (g.box.x0 + g.box.x1) / 2 : (g.box.y0 + g.box.y1) / 2);
    transformGroup(g, axis === 'x' ? { dx: v - c } : { dy: v - c }, `group-${axis}-${ids}`);
    flashWhereEdited(g.items.map((x) => x.id), { before });
  };
  const scaleTo = (v: number) => {
    const g = now();
    if (!g) return;
    const same = (a: Group['box'], b: Group['box']) => Math.abs(a.x0 - b.x0) + Math.abs(a.y0 - b.y0) + Math.abs(a.x1 - b.x1) + Math.abs(a.y1 - b.y1) < 1e-6;
    if (!from.current || !same(from.current.left, g.box)) from.current = { g, key: `resize-${Date.now()}`, left: g.box };
    const f = from.current;
    setPct(v);
    const before = canvasTarget(useStore.getState())?.elements;
    transformGroup(f.g, { f: v / 100, ax: (f.g.box.x0 + f.g.box.x1) / 2, ay: (f.g.box.y0 + f.g.box.y1) / 2 }, f.key);
    f.left = now()?.box ?? f.left;
    flashWhereEdited(f.g.items.map((x) => x.id), { before });
  };
  // Each one's own width or height, the same for all of them; blank (mixed) while they differ. One whose height
  // follows its width has no h of its own, and one sized by its scale alone has neither (sizesOf).
  const sizes = (k: 'w' | 'h') => sizesOf(t, selection, k, cue).map((x) => Math.round(x.v * 100) / 100);
  const [ws, hs] = [sizes('w'), sizes('h')];
  const common = (vs: number[]) => (vs.every((v) => v === vs[0]) ? vs[0] : undefined);
  const sizeTo = (k: 'w' | 'h', to: number | { by: number }) => sizeMany(useStore.getState().selection, k, to, (sizing.current[k] ??= `resize-${Date.now()}`));
  const size = (k: 'w' | 'h', title: string) => (
    <div
      className="mini"
      title={title}
      onBlur={() => {
        delete sizing.current[k];
        useStore.getState().endCoalesce();
      }}
    >
      <span>{k}</span>
      {/* Mixed, an arrow or the spinner steps each from its own size. */}
      <Num value={common(k === 'w' ? ws : hs)} placeholder="mixed" min={1} onChange={(v) => sizeTo(k, v)} onStep={(by) => sizeTo(k, { by })} />
    </div>
  );
  return (
    <div className="grid2" style={{ marginTop: 6 }}>
      <div className="mini" title="Move the group: the centre of the box around what it draws, stage pixels">
        <span>group x</span>
        <Num int value={cx} onChange={(v) => moveTo('x', v)} />
      </div>
      <div className="mini" title="Move the group: the centre of the box around what it draws, stage pixels">
        <span>group y</span>
        <Num int value={cy} onChange={(v) => moveTo('y', v)} />
      </div>
      {ws.length > 0 && size('w', "Each one's width, about its own centre, as its own inspector sets it (a pill has none: scale sizes it). What you type before leaving the field is one undo step.")}
      {hs.length > 0 && size('h', "The height of each that has one of its own (not one whose height follows its width), about its own centre, as its own inspector sets it. What you type before leaving the field is one undo step.")}
      <div
        className="mini"
        title="Scale the group about its centre, in percent: 50 halves it. Reads 100 again once you leave the field, and what you typed there is one undo step."
        onBlur={() => {
          from.current = null;
          setPct(100);
          useStore.getState().endCoalesce();
        }}
      >
        <span>scale by %</span>
        <Num value={pct} min={1} onChange={scaleTo} />
      </div>
    </div>
  );
};

export const MultiInspector: React.FC<{ t: CanvasTarget }> = ({ t }) => {
  const selection = useStore((s) => s.selection);
  const frame = useStore((s) => s.frame);
  const tops = selection.filter((p) => !p.includes('/'));
  const items = tops.map((p) => t.elements.find((e) => e.id === p)).filter((e): e is DocElement => !!e);
  // What is done here leaves a locked one as it is (actions.ts `unlocked`): it is named, and the controls read the rest.
  const locked = lockedIn(t, tops);
  const free = items.filter((e) => !e.locked);
  const cue = useStore((st) => activeCue(st, t));
  void frame;
  // What the plugins add for several selected: each is given the whole selection, a part of an instance too, with the
  // element at each path as saved, and decides from it whether it has anything to show.
  const picked = selection.flatMap((p) => {
    const e = resolvePath(t.elements, p, t.library);
    return e ? [{ path: p, el: e }] : [];
  });
  const [preset, setPreset] = React.useState<EnterPreset>('rise');
  const [outPreset, setOutPreset] = React.useState<EnterPreset>('fade');
  const [stagger, setStagger] = React.useState(6);
  return (
    <div className="section">
      <h3 style={{ padding: '8px 0' }}>{items.length} selected</h3>
      {locked.length > 0 && (
        <div className="hint" style={{ paddingBottom: 6 }}>
          🔒 {locked.map((e) => layerName(e, t.library)).join(', ')} {locked.length === 1 ? 'is locked: it stays as it is' : 'are locked: they stay as they are'} on the stage and under what is done here, but Delete deletes {locked.length === 1 ? 'it' : 'them'} too.
          {free.length > 0 && ` Lining up lines the rest up to ${locked.length === 1 ? 'it; spacing leaves it out' : 'the box around them; spacing leaves them out'}.`} Unlock in Layers to change {locked.length === 1 ? 'it' : 'them'} with the rest.
        </div>
      )}
      <div className="grid4">
        {(['l', 'c', 'r', 'h', 't', 'm', 'b', 'v'] as const).map((m) => (
          <button key={m} className="small" onClick={() => alignMany(tops, m)}>
            {{ l: '⇤ left', c: '↔ centre', r: 'right ⇥', h: 'space ↔', t: '⤒ top', m: '↕ middle', b: 'bottom ⤓', v: 'space ↕' }[m]}
          </button>
        ))}
      </div>
      <GroupFields t={t} cue={cue} />
      <button className="small" style={{ marginTop: 6 }} onClick={(e) => fillFrame(selection, { over: e.shiftKey })} title="Grow them together, keeping their layout, to fill the frame (90%), clear of whatever else is on screen. Shift: over it, centred">
        ⤢ Fill frame{cue ? ` @${cue}` : ''}
      </button>
      {cue && free.some((e) => e.steps?.some(startsIn(t, cue))) && t.cueOrder.some((c) => t.cueFrame(c) > t.cueFrame(cue)) && (
        <button className="small" style={{ marginTop: 6, marginLeft: 4 }} onClick={() => backAtNextCueMany(tops, cue)} title={`For this beat only: put back what their moves at @${cue} change, at the next cue`}>
          ↩ Back at next cue
        </button>
      )}
      {multiInspectors().map((More, i) => (
        <More key={i} paths={picked.map((x) => x.path)} elements={picked.map((x) => x.el)} />
      ))}
      <h3 style={{ padding: '12px 0 4px' }}>Enter together</h3>
      <Field label="Preset">
        <Select value={preset} options={PRESETS} onChange={setPreset} labels={PRESET_LABEL} />
      </Field>
      <Field label="Stagger (f)" title="Frames between each, left to right by the middle of what each draws, a column (middles within 20 px of its leftmost) top to bottom. Leave together staggers by it too">
        <Num int value={stagger} min={0} onChange={setStagger} docUndo={false} />
      </Field>
      <div className="row">
        <button className="small" onClick={() => setEnterMany(selection, preset, cue, stagger)}>
          Enter {cue ? `@${cue}` : 'at start'}
        </button>
        <button className="small" onClick={() => setEnterMany(selection, null, null, 0)} title="On screen from the start">
          Clear entrances
        </button>
        {t.kind === 'scene' && (
          <button className="small with-icon" onClick={() => addCameraShot(selection)}>
            <IconCamera /> Frame them{cue ? ` @${cue}` : ''}
          </button>
        )}
      </div>
      <h3 style={{ padding: '12px 0 4px' }}>Leave together</h3>
      <Field label="Preset">
        <Select value={outPreset} options={PRESETS} onChange={setOutPreset} labels={PRESET_LABEL} />
      </Field>
      <div className="row">
        <button className="small" disabled={!cue} onClick={() => setExitMany(selection, outPreset, cue, stagger)} title={cue ? 'They go at this cue, staggered as above' : 'Park on the cue they leave at'}>
          Leave {cue ? `@${cue}` : '(park on a cue)'}
        </button>
        <button className="small" onClick={() => setExitMany(selection, null, null, 0)} title="On screen to the end of the scene">
          Clear exits
        </button>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="small" onClick={async () => {
          const n = await askText('Name the new component');
          if (n) extractToLibrary('component', n);
        }}>
          Make component
        </button>
        <button className="small" onClick={async () => {
          const n = await askText('Name the new layout');
          if (n) extractToLibrary('layout', n);
        }}>
          Make layout
        </button>
        <button className="small" onClick={duplicateSelection} title="Ctrl+D: a copy of each, as they stand to each other">
          Duplicate
        </button>
        <button className="small danger" onClick={deleteSelection}>
          Delete
        </button>
      </div>
    </div>
  );
};

/* ------------------------------------------------------- scene / library */

export const SceneSettings: React.FC<{ scene: SceneDoc; t: CanvasTarget }> = ({ scene, t }) => {
  const sceneId = useStore((s) => s.sceneId);
  const edit = useStore((s) => s.edit);
  const cue = useStore((s) => activeCue(s, t));
  const lessonWpm = useStore((s) => s.doc.lesson?.wpm ?? 140);
  const set = (fn: (sc: SceneDoc) => void, key?: string) => edit((d) => {
    const sc = d.lesson?.scenes[sceneId ?? ''];
    if (sc) fn(sc);
  }, key);
  // Staging kept for a scene the script dropped, timed to cues in this one's VO now: it can come in from here.
  const doc = useStore((s) => s.doc);
  const kept = React.useMemo(() => orphansOf(doc).filter((o) => o.home === sceneId && (o.elements || o.shots)), [doc, sceneId]);
  // The backdrops the plugins registered, then the core's two. One the scene names that no plugin here has stays listed.
  const backdrops = backgroundDefs();
  const backdropKinds = [...new Set([...backdrops.map((b) => b.kind), 'color', 'none', scene.background.kind])];
  const backdropLabels = Object.fromEntries(backdrops.map((b) => [b.kind, b.label.toLowerCase()]));
  return (
    <>
      <div className="section">
        <h3 style={{ padding: '8px 0' }}>Scene</h3>
        <Field label="Background">
          <Select value={scene.background.kind} options={backdropKinds} labels={backdropLabels} onChange={(v) => set((sc) => (sc.background.kind = v))} />
        </Field>
        {backgroundDef(scene.background.kind) && (
          <Field label="Wash" title="How far the backdrop is darkened, 0 to 1. Empty, it is the backdrop's own.">
            <Num value={scene.background.wash} placeholder="its own" step={0.05} min={0} max={1} onChange={(v) => set((sc) => (sc.background.wash = v), 'wash')} />
          </Field>
        )}
        {scene.background.kind === 'color' && (
          <Field label="Colour">
            <input type="color" value={scene.background.color ?? '#0b0e16'} onChange={(e) => set((sc) => (sc.background.color = e.target.value), 'bgc')} />
          </Field>
        )}
        <Field label="Lead / tail" title="Frames before the first word, and of hold after the last">
          <Num int value={scene.lead ?? 0} min={0} onChange={(v) => set((sc) => (sc.lead = v), 'lead')} />
          <Num int value={scene.tail ?? 30} min={0} onChange={(v) => set((sc) => (sc.tail = v), 'tail')} />
        </Field>
        <Field
          label="Words/min"
          title={`The word clock, until a recording exists. Empty, it is the video's ${lessonWpm} (Video's Words/min); a number here is this scene's own.`}
        >
          <Num value={scene.wpm} placeholder={`${lessonWpm}, the video's`} min={60} max={260} onChange={(v) => set((sc) => (sc.wpm = v), 'wpm')} />
          {scene.wpm !== undefined && (
            <button className="small ghost" title={`Back to the video's ${lessonWpm}`} onClick={() => set((sc) => void delete sc.wpm, 'wpm')}>
              ↺
            </button>
          )}
        </Field>
        <div className="hint">
          {scene.timing.words} words · {scene.timing.end} frames ({(scene.timing.end / 30).toFixed(1)}s) · timed by {scene.timing.source === 'aligned' ? 'the aligned recording' : scene.audio ? 'the recording length' : 'the word clock'}
        </div>
        {kept.map((o) => (
          <div key={o.id} className="hint" style={{ marginTop: 6 }}>
            Staging kept from {orphanName(o)} ({stagedText(o)}) is timed to cues here.{' '}
            <button className="small" onClick={() => moveOrphan(o.id)}>
              Move it in
            </button>
          </div>
        ))}
      </div>
      <div className="section">
        <h3 style={{ padding: '8px 0' }}>Camera</h3>
        {scene.camera.map((sh) => (
          <div key={sh.id} className="job">
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <CueSelect value={sh.cue} t={t} onChange={(c) => set((sc) => sc.camera.forEach((x) => x.id === sh.id && (x.cue = c)))} />
              <button className="small danger" onClick={() => set((sc) => (sc.camera = sc.camera.filter((x) => x.id !== sh.id)))}>
                ✕
              </button>
            </div>
            <div className="grid2" style={{ marginTop: 4 }}>
              <div className="mini" title="Centre of the shot, x"><span>x</span><Num value={sh.x} onChange={(v) => set((sc) => sc.camera.forEach((x) => x.id === sh.id && (x.x = v)), `cam-${sh.id}`)} /></div>
              <div className="mini" title="Centre of the shot, y"><span>y</span><Num value={sh.y} onChange={(v) => set((sc) => sc.camera.forEach((x) => x.id === sh.id && (x.y = v)), `cam-${sh.id}`)} /></div>
              <div className="mini" title="Zoom: 1 is the full frame"><span>zoom</span><Num value={sh.zoom} step={0.1} min={0.2} onChange={(v) => set((sc) => sc.camera.forEach((x) => x.id === sh.id && (x.zoom = v)), `cam-${sh.id}`)} /></div>
              <div className="mini" title="Frames the push takes"><span>frames</span><Num int value={sh.dur ?? 30} min={0} onChange={(v) => set((sc) => sc.camera.forEach((x) => x.id === sh.id && (x.dur = v)), `cam-${sh.id}`)} /></div>
            </div>
          </div>
        ))}
        {/* A second shot at one cue would only hide the first, so where there is one the button sets that one back (and
            zoom 1 alone isn't the full stage: the shot's x and y still move it off centre). */}
        {(() => {
          const there = scene.camera.findLast((sh) => (sh.cue ?? null) === cue);
          if (there && there.zoom === 1 && there.x === t.size.w / 2 && there.y === t.size.h / 2) return null;
          const at = cue ? `@${cue}` : 'at start';
          return (
            <div className="row">
              <button className="small" onClick={() => addCameraShot([])} title={there ? `Set the shot ${at} above back to the full stage` : 'Back to the full stage at the cue under the playhead'}>
                {there ? `Full stage ${at}` : `+ full-stage shot ${at}`}
              </button>
            </div>
          );
        })()}
        <div className="hint">
          To push in on something, select it and use <IconCamera className="dim" /> Frame it in its inspector.
        </div>
      </div>
    </>
  );
};

/**
 * Why a cue can't be renamed to `to`, a cue the scene has already, as the two made one (`cueMerge`): both are in the
 * scene's VO on different words, so one name would be in two places, say. On one word they time the same moment, and
 * the rename makes them one (`renameCueInScene`). The refusal says how to merge them anyway, in the words of where
 * the rename was asked for: Script's VO, or the VO strip under the stage. Or a marker the rename puts on a line of its
 * own would change the words heard (`renameWhy`).
 */
const renameClash = (sceneId: string, from: string, to: string): string | null => {
  const s = useStore.getState();
  const sec = sceneSection(s.doc.script, sceneId);
  const placed = placedIn(sec);
  const out = s.mode === 'script' ? 'Backspace over its chip' : 'the × on its chip in the VO strip';
  if (to !== from && placed.has(to) && placed.has(from) && !sameWord(sec, from, to))
    return `@${to} is in this scene's VO already, on another word. To make them one cue, take @${from} out of the VO (${out}), then drop it from the shelf onto @${to}'s chip, or rename it then.`;
  return renameWhy(s.doc, sceneId, from, to, (b) => s.locked && isProtected(s.approvals, b));
};

/** Parked on `cue` again, as an edit left it (base edits or not), the playhead where its changes settle if Stage shows it. */
const parkOn = (cue: string) => {
  const t = canvasTarget(useStore.getState());
  useStore.setState(t?.cueOrder.includes(cue) ? { parked: cue, frame: settleFrame(t, cue) } : { parked: cue });
};

/** Ask for a cue's new name, refusing one the scene's VO has as well without closing the dialog, then rename it everywhere. */
export const askCueRename = async (from: string, inScene?: string) => {
  const sceneId = inScene ?? useStore.getState().sceneId;
  if (!sceneId) return;
  const to = await askText(`Rename @${from}`, from, { clean: cueClean, validate: (v) => renameClash(sceneId, from, v) });
  if (to && to !== from) renameCue(from, to, sceneId);
};

/**
 * Rename a cue in the VO markers, the cue table, and every element that refers to it. Onto a name only on the
 * shelf, the two become one and what waited there plays on it (`renameCueInScene`); a flash says what. So do two
 * on one word of the VO: `from`'s marker goes, and its staging plays on `to`. A shelf cue dropped on a cue in the
 * VO merges into it this way (`mergeShelfCue`).
 */
export const renameCue = (from: string, to: string, inScene?: string) => {
  const s = useStore.getState();
  const sceneId = inScene ?? s.sceneId;
  if (!sceneId) return;
  const clash = renameClash(sceneId, from, to);
  if (clash) return s.flash(clash);
  const placed = placedIn(sceneSection(s.doc.script, sceneId));
  const merge = cueMerge(s.doc, sceneId, from, to);
  // Both in the VO (on one word, or renameClash would have said): `from`'s staging plays on `to` now.
  const stacked = !!merge?.stacked;
  // The one of the two waiting on the shelf, if the other is in the VO: its staging plays there now.
  const shelved = stacked ? null : placed.has(from) ? to : placed.has(to) ? from : null;
  const waits = shelved ? stagedOn(s.doc, sceneId, [shelved]) : stacked ? stagedOn(s.doc, sceneId, [from]) : [];
  const parked = s.parked === from && s.sceneId === sceneId;
  const before = s.doc;
  let r: { lifted: boolean } | null = null;
  s.edit((d) => {
    r = renameCueInScene(d, sceneId, from, to, (b) => s.locked && isProtected(s.approvals, b));
  });
  // Parked on it: on its new name, where its changes settle, and back on the old one with an undo of the rename's step.
  const made = useStore.getState().doc;
  if (parked && made !== before) {
    parkOn(to);
    const back = (was: string, now: string) => async (p?: string | null) => {
      if (p === was && useStore.getState().sceneId === sceneId) parkOn(now);
    };
    markOutside(made, { undo: back(to, from), redo: back(from, to) });
  }
  const done = r as { lifted: boolean } | null;
  if (!done) return;
  const plays = waits.length > 1 ? 'play' : 'plays';
  const later = shiftText(merge, waits.length > 1);
  const msg = [
    stacked ? `@${from} was on @${to}'s word, so the two are one cue now${waits.length ? `: ${listed(waits)} ${plays} on @${to}${later}` : ''}.` : '',
    waits.length && !stacked ? `@${shelved} was waiting on the shelf: ${listed(waits)} ${plays} on ${shelved === to ? 'it' : `@${to}`} now${later}.` : '',
    done.lifted ? `@${to} went on a line of its own above a protected line, so it lands on that line's first word.` : '',
  ].filter(Boolean);
  if (msg.length) s.flash(msg.join(' '));
};

/** Which folder the doc sits in. Picking one moves it there (one undo step). */
const FolderPick: React.FC<{ doc: LibraryDoc }> = ({ doc }) => {
  const kept = useStore((s) => s.doc.folders?.[doc.kind]);
  const lib = useStore((s) => s.doc.library[doc.kind === 'layout' ? 'layouts' : 'components']);
  const all = React.useMemo(() => allFolders(Object.values(lib), kept ?? []), [lib, kept]);
  const NEW = '\u0000new';
  return (
    <Field label="Folder" title="Where it sits in the list. Renders don't care.">
      <select
        value={folderOf(doc)}
        onChange={async (e) => {
          const v = e.target.value;
          if (v !== NEW) return moveDocs(doc.kind, [doc.id], v);
          const name = await askText('Move to a new folder', folderOf(doc) ? `${folderOf(doc)}/` : '', { hint: 'A / makes folders inside folders: "Value/Ledgers".' });
          if (name && cleanFolder(name)) moveDocs(doc.kind, [doc.id], cleanFolder(name));
        }}
      >
        <option value="">(top level)</option>
        {all.map((p) => (
          <option key={p} value={p}>
            {p.split('/').join(' / ')}
          </option>
        ))}
        <option value={NEW}>New folder…</option>
      </select>
    </Field>
  );
};

/**
 * Fit a component's frame to its elements. Only before it is placed anywhere:
 * an instance scales the frame to its own box, so a new frame would move and
 * resize what every instance shows.
 */
const fitFrame = async (doc: LibraryDoc, set: (fn: (d: LibraryDoc) => void) => void) => {
  const box = contentBox(doc);
  const flash = useStore.getState().flash;
  if (!box) return flash('Nothing in the frame to fit to.');
  const st = useStore.getState();
  // The open video as it is here, not as it was saved: a use just removed doesn't count.
  const uses = (await api.libraryUsage(doc.id)).uses.filter((u) => u.lesson !== st.lessonId);
  const here = Object.values(st.doc.lesson?.scenes ?? {}).some((sc) => JSON.stringify(sc.elements).includes(`"ref":"${doc.id}"`));
  if (uses.length || here)
    return flash(`It is placed in ${[...uses.map((u) => u.label), ...(here ? ['this video'] : [])].join(', ')}. Fitting would move what every one of them shows.`);
  const pad = 16;
  const dx = Math.round(pad - box.x0);
  const dy = Math.round(pad - box.y0);
  set((d) => {
    d.size = { w: Math.ceil(box.x1 - box.x0 + 2 * pad), h: Math.ceil(box.y1 - box.y0 + 2 * pad) };
    for (const e of d.elements) {
      e.x += dx;
      e.y += dy;
      for (const st of e.steps ?? []) {
        if (st.set.x !== undefined) st.set.x += dx;
        if (st.set.y !== undefined) st.set.y += dy;
      }
    }
  });
};

const LibrarySettings: React.FC<{ doc: LibraryDoc }> = ({ doc }) => {
  const edit = useStore((s) => s.edit);
  const key = doc.kind === 'layout' ? 'layouts' : 'components';
  const set = (fn: (d: LibraryDoc) => void, k?: string) => edit((d) => {
    const x = d.library[key][doc.id];
    if (x) fn(x);
  }, k);
  const library = useStore((s) => s.doc.library);
  const slots = slotsIn(doc.elements, library);
  // Where it is placed: Fit frame would shift every one of those, so it is off while there are any.
  const [placed, setPlaced] = React.useState<string[]>([]);
  const lessonId = useStore((s) => s.lessonId);
  React.useEffect(() => {
    let dead = false;
    api
      .libraryUsage(doc.id)
      .then(({ uses }) => !dead && setPlaced(uses.filter((u) => u.lesson !== lessonId).map((u) => u.label)))
      .catch(() => undefined);
    return () => {
      dead = true;
    };
  }, [doc.id, lessonId]);
  const scenes = useStore((s) => s.doc.lesson?.scenes);
  // The open video counts as it is here, saved or not, so the server's list leaves it out.
  const here = React.useMemo(() => JSON.stringify(scenes ?? {}).includes(`"ref":"${doc.id}"`), [scenes, doc.id]);
  const fitOff = placed.length > 0 || here;
  return (
    <>
      <div className="section">
        <h3 style={{ padding: '8px 0' }}>{doc.kind}</h3>
        <Field label="Name">
          {/* A rename lands once it's typed: on the way through, the name could match a use named on purpose and free it. */}
          <Text lazy value={doc.name} onChange={(v) => v.trim() && renameLibDoc(doc.kind, doc.id, v.trim())} />
        </Field>
        <Field label="About" wide>
          <Text multiline value={doc.description} placeholder="what it's for, when to reach for it" onChange={(v) => set((d) => (d.description = v || undefined), 'docdesc')} />
        </Field>
        <Field label="Tags">
          <Text value={(doc.tags ?? []).join(', ')} onChange={(v) => set((d) => (d.tags = v.split(',').map((x) => x.trim()).filter(Boolean)), 'doctags')} />
        </Field>
        <FolderPick doc={doc} />
        {doc.kind === 'component' && (
          <>
            <Field label="Frame w / h">
              <Num value={doc.size.w} min={20} onChange={(v) => set((d) => (d.size.w = v), 'docw')} />
              <Num value={doc.size.h} min={20} onChange={(v) => set((d) => (d.size.h = v), 'doch')} />
            </Field>
            {/* A use scales the frame to its own width, so a new frame resizes or moves what each one shows. */}
            {fitOff && <div className="hint">Placed already: a new frame changes what every use shows.</div>}
            <button
              className="small"
              style={{ marginTop: 4 }}
              disabled={fitOff}
              onClick={() => void fitFrame(doc, set)}
              title={
                fitOff
                  ? `Placed in ${[...placed, ...(here ? ['this video'] : [])].join(', ')}: fitting would move what every one of them shows.`
                  : 'Shrink or grow the frame to what is drawn in it, with a small margin'
              }
            >
              Fit frame to contents
            </button>
          </>
        )}
      </div>
      <div className="section">
        <h3 style={{ padding: '8px 0' }}>Slots</h3>
        {!slots.length && <div className="hint">None. Select an element and give it a slot name, so each use can fill in its own.</div>}
        {slots.map((sl) => {
          const p = doc.params.find((x) => x.name === sl.name);
          return (
            <Field key={sl.name} label={sl.name}>
              <span className="chip">{sl.kind}</span>
              {!assetKind(sl.kind) && (
                <Text value={p?.default as string | undefined} placeholder="default" onChange={(v) => set((d) => {
                  // A cleared number has no default at all, rather than 0.
                  const def = sl.kind !== 'number' ? v : v.trim() ? Number(v) : undefined;
                  // Half a number ("-", "1e") keeps the default it had until it reads as one.
                  if (typeof def === 'number' && !Number.isFinite(def)) return;
                  const next = def === undefined ? { name: sl.name, kind: sl.kind } : { name: sl.name, kind: sl.kind, default: def };
                  // In its place: the slots list the instances show follows this order.
                  const i = d.params.findIndex((x) => x.name === sl.name);
                  if (i < 0) d.params.push(next);
                  else d.params[i] = next;
                }, `param-${sl.name}`)} />
              )}
              {assetKind(sl.kind) && <span className="hint">{p?.default ? String(p.default) : 'preview: empty'}</span>}
            </Field>
          );
        })}
        <button
          className="small"
          // One no element names goes as a deleted slot does: asked first, its fills with it.
          onClick={() => void syncParameters(doc.id)}
          title="Keep the slot list in step with the slot names on the elements"
        >
          Sync slots
        </button>
      </div>
      <div className="section">
        <h3 style={{ padding: '8px 0' }}>Internal cues</h3>
        {doc.cues.map((c, i) => (
          <Field key={c} label={`${i + 1}`}>
            <span className="chip cue">@{c}</span>
            <button className="small" onClick={async () => {
              // A name it has already is refused there, as a cue renamed in the script is.
              const to = await askText(`Rename @${c}`, c, { clean: idClean, validate: (v) => (v !== c && doc.cues.includes(v) ? `@${v} is already one of its cues.` : null) });
              if (to && to !== c) void renameLibCue(c, to);
            }}>✎</button>
            <button className="small" disabled={i === 0} onClick={() => set((d) => void d.cues.splice(i - 1, 0, d.cues.splice(i, 1)[0]))}>↑</button>
            <button className="small danger" onClick={() => renameLibCue(c, null)}>✕</button>
          </Field>
        ))}
        <button
          className="small"
          onClick={async () => {
            const n = await askText('New cue name', `c${doc.cues.length + 1}`, { clean: idClean });
            if (n && !doc.cues.includes(n)) void addLibCue(n);
          }}
        >
          + cue
        </button>
        <div className="hint">A scene maps these onto its own VO cues. In the preview they land a second apart.</div>
      </div>
    </>
  );
};

/* ------------------------------------------------------------------ main */

export const Inspector: React.FC = () => {
  // Only what picks the inspector, not each change to the store: what each one shows, it reads itself.
  const s = useStore(useShallow((st) => ({ selection: st.selection, scene: currentScene(st), libDoc: currentLibDoc(st) })));
  const t = useCanvasTarget();
  if (!t) return <div className="empty">Nothing open</div>;
  // Keyed, so a field typed in belongs to one element: selecting another gives fresh fields, not these with its values.
  if (s.selection.length === 1) return <ElementInspector key={s.selection[0]} path={s.selection[0]} t={t} />;
  if (s.selection.length > 1) return <MultiInspector t={t} />;
  const sc = s.scene;
  if (t.kind === 'scene' && sc) return <SceneSettings scene={sc} t={t} />;
  const doc = s.libDoc;
  if (doc) return <LibrarySettings key={doc.id} doc={doc} />;
  return null;
};

