import React from 'react';
import { elementDef, symbolDef, symbolNames } from '../../../src/plugin/registry';
import type { FieldDef } from '../../../src/plugin/types';
import { fieldsOf, type AnyElement, type DocElement } from '../../../src/doc/types';
import { slotOf } from '../../../src/doc/render/slots';
import { toneNames } from '../../../src/doc/render/tones';
import { patchBase, patchElement, type ShelfRule } from '../actions';
import { picksOf, setPart } from '../picks';
import { childTarget, useCanvasTarget, type AssetPick, type CanvasTarget } from '../store';
import { Check, Field, Num, Text } from '../ui';
import { AssetPickRow, AssetSource, CueSelect } from './Inspector';

/**
 * An element's inspector drawn from the fields its definition declares (`ElementDef.fields`), with the inspector's own
 * widgets. It edits as the core's own per-type inspectors do:
 *
 *   a text, number, toggle, select, tone or symbol of the element   at the parked cue, as a move there (the base when
 *                                                                   nothing is parked, or it comes on at the cue)
 *   a cue, and everything in a list's rows                          the base: rows aren't per-cue
 *   an asset                                                        through the element's picks, so a tile fills it,
 *                                                                   a slot takes it and the pick moves on
 *
 * A part of an instance is edited in that use's override, as everywhere in the inspector.
 */

type Shown = DocElement | AnyElement;

interface Ctx {
  path: string;
  /** The element as saved. */
  el: Shown;
  /** The element as drawn at the playhead: what the fields show. */
  shown: Shown;
  t: CanvasTarget;
}

/** Where a field's value is read and written: the element itself, or a row of one of its lists. */
interface Place {
  /** The keys from the element to there: none for the element, a list's key and a row's index for a row. */
  trail: readonly (string | number)[];
  get(key: string): unknown;
  /** `base`: not per-cue. `typed`: a run of keystrokes in the field is one undo step. `shelf`: what goes of a shelf cue the edit leaves with nothing waiting. */
  set(key: string, value: unknown, how?: { base?: boolean; typed?: boolean; shelf?: ShelfRule }): void;
}

/** The object a trail of keys leads to from an element's fields. */
const dig = (root: Record<string, unknown>, trail: readonly (string | number)[]): Record<string, unknown> | undefined => {
  let at: unknown = root;
  for (const k of trail) at = at && typeof at === 'object' ? (at as Record<string | number, unknown>)[k] : undefined;
  return at && typeof at === 'object' ? (at as Record<string, unknown>) : undefined;
};

/** Unset is no field at all, so a default the element draws shows again and nothing undefined is saved. */
const put = (o: Record<string, unknown>, key: string, value: unknown) => {
  if (value === undefined) delete o[key];
  else o[key] = value;
};

const placeAt = (ctx: Ctx, trail: readonly (string | number)[]): Place => ({
  trail,
  get: (key) => dig(fieldsOf(ctx.shown), trail)?.[key],
  set: (key, value, how = {}) => {
    // The element's own: at the parked cue, as the core's fields are (a key makes a field's keystrokes one undo step).
    if (!trail.length && !how.base) return void patchElement(ctx.path, { props: { [key]: value } }, `prop-${ctx.path}-${key}`);
    patchBase(
      ctx.path,
      (e) => {
        const o = dig(fieldsOf(e), trail);
        if (o) put(o, key, value);
      },
      how.typed ? `field-${[ctx.path, ...trail, key].join('-')}` : undefined,
      how.shelf,
    );
  },
});

/** One of a list, as a select. `clearable` adds a first choice that unsets it. A value not on the list stays listed, to be seen and changed. */
const Choice: React.FC<{
  value: unknown;
  options: readonly { value: string; label: string }[];
  clearable?: boolean;
  /** What the choice that unsets it says. */
  none?: string;
  onChange: (v: string | undefined) => void;
}> = ({ value, options, clearable, none = 'none', onChange }) => {
  const cur = typeof value === 'string' ? value : '';
  return (
    <select value={cur} onChange={(e) => onChange(e.target.value || undefined)} style={{ width: '100%' }}>
      {(clearable || !cur) && <option value="">{clearable ? none : 'not set'}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
      {cur && !options.some((o) => o.value === cur) && <option value={cur}>{cur}</option>}
    </select>
  );
};

/**
 * An asset field. The field the element's slot fills is edited where its asset comes from (AssetSource: the
 * instance's slot, a layout's preview, or its own). Any other field of the element is one of its places, as its
 * definition's picks name them (the place with the field's key, or its only one), so a tile fills it. In a list's row,
 * or with no such place, it is only set here: a special value, or Empty.
 */
const AssetField: React.FC<{ f: Extract<FieldDef, { kind: 'asset' }>; at: Place; ctx: Ctx }> = ({ f, at, ctx }) => {
  const own = !at.trail.length;
  const slot = slotOf(ctx.el.type);
  if (own && slot?.field === f.key && slot.kind === f.asset) return <AssetSource path={ctx.path} el={ctx.shown} t={ctx.t} label={f.label} />;
  const def = own ? picksOf(ctx.el as DocElement, f.asset) : undefined;
  const targets = def?.targets(ctx.el as AnyElement, ctx.shown as AnyElement) ?? [];
  const target = targets.find((k) => k.key === f.key) ?? (targets.length === 1 ? targets[0] : undefined);
  const pick: NonNullable<AssetPick> | undefined = !target
    ? undefined
    : targets.length === 1 && target.key === ''
      ? { kind: 'element', asset: f.asset, path: ctx.path }
      : { kind: 'part', asset: f.asset, path: ctx.path, key: target.key };
  const held = at.get(f.key);
  return (
    <Field label={f.label} wide>
      <AssetPickRow
        kind={f.asset}
        value={target ? target.value : typeof held === 'string' ? held : null}
        pick={pick}
        onSet={(v) => (target ? setPart(ctx.path, target.key, v, f.asset) : at.set(f.key, v))}
      />
    </Field>
  );
};

/** A list's rows, each with its own fields under its number, a button that removes it, and one that adds a row. */
const ListField: React.FC<{ f: Extract<FieldDef, { kind: 'list' }>; at: Place; ctx: Ctx }> = ({ f, at, ctx }) => {
  const held = at.get(f.key);
  const rows = Array.isArray(held) ? held : [];
  const one = f.itemLabel ?? 'Row';
  const edit = (fn: (rows: unknown[]) => unknown[], shelf?: ShelfRule) =>
    patchBase(
      ctx.path,
      (e) => {
        const o = dig(fieldsOf(e), at.trail);
        if (o) o[f.key] = fn(Array.isArray(o[f.key]) ? (o[f.key] as unknown[]) : []);
      },
      undefined,
      shelf,
    );
  return (
    <>
      <h3 style={{ padding: '8px 0 4px' }}>{f.label}</h3>
      {rows.map((_, i) => (
        <div key={i} className="section" style={{ padding: '4px 0', borderBottom: '1px dashed var(--line)' }}>
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
            <b>
              {one} {i + 1}
            </b>
            <button className="small danger" onClick={() => edit((r) => r.filter((_x, j) => j !== i), 'deleted')} title={`Remove ${one.toLowerCase()} ${i + 1}`} aria-label={`Remove ${one.toLowerCase()} ${i + 1}`}>
              ✕
            </button>
          </div>
          <FieldList fields={f.item} at={placeAt(ctx, [...at.trail, f.key, i])} ctx={ctx} />
        </div>
      ))}
      <button className="small" style={{ marginTop: 4 }} onClick={() => edit((r) => [...r, f.create()])}>
        + {one.toLowerCase()}
      </button>
    </>
  );
};

const OneField: React.FC<{ f: FieldDef; at: Place; ctx: Ctx }> = ({ f, at, ctx }) => {
  const v = at.get(f.key);
  switch (f.kind) {
    case 'text':
      return (
        <Field label={f.label} wide={f.multiline}>
          <Text multiline={f.multiline} value={typeof v === 'string' ? v : v == null ? undefined : String(v)} onChange={(x) => at.set(f.key, x, { typed: true })} />
        </Field>
      );
    case 'number':
      return (
        <Field label={f.label}>
          <Num value={typeof v === 'number' ? v : undefined} step={f.step} min={f.min} max={f.max} onChange={(x) => at.set(f.key, x, { typed: true })} />
        </Field>
      );
    case 'toggle':
      return (
        <Field label={f.label}>
          <Check value={!!v} onChange={(x) => at.set(f.key, x)} />
        </Field>
      );
    case 'select':
      return (
        <Field label={f.label}>
          <Choice value={v} options={f.options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o))} clearable={f.clearable} onChange={(x) => at.set(f.key, x)} />
        </Field>
      );
    case 'tone':
      return (
        <Field label={f.label}>
          <Choice value={v} options={toneNames().map((n) => ({ value: n, label: n }))} clearable={f.clearable} none="default" onChange={(x) => at.set(f.key, x)} />
        </Field>
      );
    case 'symbol': {
      // With no symbol registered there is nothing to pick, unless one is set already and can be taken off.
      const names = symbolNames();
      if (!names.length && !v) return null;
      return (
        <Field label={f.label}>
          <Choice value={v} options={names.map((n) => ({ value: n, label: symbolDef(n)?.label ?? n }))} clearable={f.clearable} onChange={(x) => at.set(f.key, x)} />
        </Field>
      );
    }
    case 'cue':
      return (
        <Field label={f.label}>
          {/* Its start is no cue at all: unset, as a row that lands with its element is. */}
          <CueSelect value={typeof v === 'string' ? v : undefined} t={ctx.t} startLabel={f.startLabel} onChange={(c) => at.set(f.key, c ?? undefined, { base: true, shelf: 'recued' })} />
        </Field>
      );
    case 'asset':
      return <AssetField f={f} at={at} ctx={ctx} />;
    case 'list':
      return <ListField f={f} at={at} ctx={ctx} />;
  }
};

const FieldList: React.FC<{ fields: readonly FieldDef[]; at: Place; ctx: Ctx }> = ({ fields, at, ctx }) => (
  <>
    {fields.map((f) => (
      <React.Fragment key={`${f.kind}-${f.key}`}>
        <OneField f={f} at={at} ctx={ctx} />
        {'hint' in f && f.hint && (
          <div className="hint" style={{ margin: '-2px 0 6px' }}>
            {f.hint}
          </div>
        )}
      </React.Fragment>
    ))}
  </>
);

export const FieldsEditor: React.FC<{
  /** The element's path on the canvas (ids joined by "/"). */
  path: string;
  /** The element as saved. */
  el: Shown;
  /** The element as drawn at the playhead: its slot filled, the moves so far applied. */
  shown: Shown;
  /** The fields to draw. Default: the ones the element's definition declares. */
  fields?: readonly FieldDef[];
  /** The canvas as the element's cue pickers read it. Default: the one open, a part of an instance offered its doc's cues. */
  t?: CanvasTarget;
}> = ({ path, el, shown, fields, t }) => {
  const open = useCanvasTarget();
  const target = t ?? (open ? childTarget(open, path) : null);
  if (!target) return null;
  const ctx: Ctx = { path, el, shown, t: target };
  return <FieldList fields={fields ?? elementDef(el.type)?.fields ?? []} at={placeAt(ctx, [])} ctx={ctx} />;
};
