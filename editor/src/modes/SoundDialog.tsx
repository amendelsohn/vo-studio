import React, { useEffect, useRef, useState } from 'react';
import { BUILT_IN_PRESETS, LOUDNESS, STAGES, normalizeChain, sameChain, type Control, type VoChain } from '../../shared/vo-chain';
import { api, type SoundInfo, type SoundPreset, type SoundPreview, type TakeInfo } from '../api';
import { askConfirm, askText, useDialog } from '../dialog';
import { useStore } from '../store';
import { Check, Modal, Num, plural } from '../ui';

/**
 * Voiceover mode's Sound dialog: the VO chain's settings (server/vo-chain.ts), from a preset or by hand, heard on a
 * take of the open scene against the same take only levelled. Save makes them what new takes go through; Apply
 * makes the video's takes again with them, from their recordings.
 */

const fmt = (n: number | null | undefined, unit: string) => (n === null || n === undefined || !Number.isFinite(n) ? '–' : `${n.toFixed(1)} ${unit}`);

const Slider: React.FC<{ c: Control; value: number; disabled: boolean; onChange: (v: number) => void }> = ({ c, value, disabled, onChange }) => (
  <div className="sound-ctl" style={{ opacity: disabled ? 0.45 : 1 }}>
    <span className="flabel">{c.label}</span>
    <input type="range" min={c.min} max={c.max} step={c.step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
    <Num value={value} min={c.min} max={c.max} step={c.step} width={62} onChange={onChange} />
    <span className="meta">{c.unit}</span>
  </div>
);

export const SoundDialog: React.FC<{
  lesson: string;
  scene: string;
  takes: TakeInfo[];
  /** The take to listen to first: the one being heard, or the one in use. */
  take: string | undefined;
  label: (t: TakeInfo) => string;
  onClose: () => void;
  /** Takes were made again: the scene's audio has changed under the same names. */
  onApplied: () => void;
}> = ({ lesson, scene, takes, take: first, label, onClose, onApplied }) => {
  const flash = useStore((s) => s.flash);
  const [info, setInfo] = useState<SoundInfo | null>(null);
  const [chain, setChain] = useState<VoChain | null>(null);
  const [take, setTake] = useState(first ?? takes[takes.length - 1]?.id);
  const [preview, setPreview] = useState<SoundPreview | null>(null);
  const [making, setMaking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [which, setWhich] = useState<'processed' | 'raw'>('processed');
  const [busy, setBusy] = useState<string | null>(null);
  const player = useRef<HTMLAudioElement>(null);
  // Where the player was when its file changed (the other side, or new settings): it carries on from there.
  const resume = useRef<{ t: number; play: boolean } | null>(null);

  useEffect(() => {
    let dead = false;
    api
      .sound(lesson)
      .then((r) => {
        if (dead) return;
        setInfo(r);
        setChain(r.chain);
      })
      .catch((e: Error) => !dead && setFailed(e.message));
    return () => {
      dead = true;
    };
  }, [lesson]);

  // A preview of the settings as they stand, a moment after the last change.
  const asked = useRef(0);
  useEffect(() => {
    if (!chain || !take) return;
    const mine = ++asked.current;
    const t = setTimeout(() => {
      setMaking(true);
      api
        .previewSound(lesson, scene, take, chain)
        .then((p) => {
          if (mine !== asked.current) return;
          if (player.current) resume.current = { t: player.current.currentTime, play: !player.current.paused };
          setPreview(p);
          setFailed(null);
        })
        .catch((e: Error) => mine === asked.current && setFailed(e.message))
        .finally(() => mine === asked.current && setMaking(false));
    }, 450);
    return () => clearTimeout(t);
  }, [chain, take, lesson, scene]);

  if (!info || !chain)
    return (
      <Modal title="VO effects" onClose={onClose}>
        <div className="hint">{failed ?? 'Loading…'}</div>
      </Modal>
    );

  const presets: (SoundPreset & { builtIn?: true })[] = [...BUILT_IN_PRESETS.map((p) => ({ ...p, builtIn: true as const })), ...info.presets];
  const preset = presets.find((p) => sameChain(p.chain, chain));
  const dirty = !sameChain(chain, info.chain);
  const set = (stage: keyof VoChain, key: string, v: number | boolean) => setChain(normalizeChain({ ...chain, [stage]: { ...chain[stage], [key]: v } }));
  const locked = info.locked;
  const lockedWhy = "This editor is locked: the sound settings are the author's to change. You can listen.";

  const save = async (presetsNow = info.presets, what = 'Sound settings saved: new takes go through them.') => {
    setBusy('saving…');
    try {
      const r = await api.saveSound(lesson, chain, presetsNow);
      setInfo(r);
      flash(r.stale ? `${what} ${plural(r.stale, 'take')} of ${lesson} ${r.stale === 1 ? 'was' : 'were'} made with other settings: Apply makes them again.` : what);
    } catch (e) {
      flash(`Not saved: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };
  const savePreset = async () => {
    const taken = new Set(presets.map((p) => p.name));
    const name = await askText('Save these settings as a preset', '', {
      validate: (s) => (!s.trim() ? 'Give it a name' : BUILT_IN_PRESETS.some((p) => p.name === s.trim()) ? 'A built-in preset has that name' : null),
      hint: 'A saved preset with the same name is replaced.',
    });
    if (!name) return;
    const kept = info.presets.filter((p) => p.name !== name.trim());
    void save([...kept, { name: name.trim(), chain }], taken.has(name.trim()) ? `Preset ${name.trim()} replaced, and the settings saved.` : `Preset ${name.trim()} saved, and the settings with it.`);
  };
  const deletePreset = async (name: string) => {
    if (!(await askConfirm(`Delete the preset ${name}?`, { ok: 'Delete', danger: true }))) return;
    setBusy('saving…');
    try {
      // Only the preset list changes: the settings stay as they were saved.
      const r = await api.saveSound(lesson, info.chain, info.presets.filter((p) => p.name !== name));
      setInfo(r);
      flash(`Preset ${name} deleted.`);
    } catch (e) {
      flash(`Not deleted: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };
  const apply = async () => {
    setBusy(`making ${plural(info.stale, 'take')} again…`);
    try {
      const { made, failed } = await api.applySound(lesson);
      setInfo(await api.sound(lesson));
      onApplied();
      const not = failed.length ? ` Not made: ${failed.map((t) => `${t.scene}'s take of ${t.id} (${t.error})`).join('; ')}.` : '';
      flash(`${plural(made.length, 'take')} of ${lesson} made again with these settings${made.some((t) => t.inUse) ? ', the takes in use with them' : ''}.${not}`);
    } catch (e) {
      flash(`Not applied: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };
  const close = async () => {
    // Esc in a dialog on top of this one (a preset's name) is that dialog's.
    if (useDialog.getState().current) return;
    if (dirty && !locked && !(await askConfirm('Close without saving?', { message: 'The settings go back to the ones saved.', ok: 'Close', danger: true }))) return;
    onClose();
  };
  const clip = preview?.[which];

  return (
    <Modal title="VO effects" onClose={() => void close()} className="sound">
      <div className="sound-grid">
        <div className="sound-stages">
          {STAGES.map((st) => {
            const v = chain[st.key] as unknown as Record<string, number | boolean>;
            return (
              <div key={st.key} className="sound-stage" title={st.title}>
                <Check value={v.on as boolean} onChange={(on) => set(st.key, 'on', on)} label={st.label} />
                {st.controls.map((c) => (
                  <Slider key={c.key} c={c} value={v[c.key] as number} disabled={!v.on} onChange={(n) => set(st.key, c.key, n)} />
                ))}
              </div>
            );
          })}
          <div className="sound-stage" title="Every take is levelled to this. YouTube turns anything louder than about -14 LUFS down, and never turns quieter up.">
            <Slider c={LOUDNESS} value={chain.loudness.lufs} disabled={false} onChange={(n) => setChain(normalizeChain({ ...chain, loudness: { lufs: n } }))} />
          </div>
        </div>
        <div className="sound-side">
          <div className="flabel">Preset</div>
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <select
              value={preset?.name ?? ''}
              onChange={(e) => {
                const p = presets.find((x) => x.name === e.target.value);
                if (p) setChain(normalizeChain(p.chain));
              }}
              style={{ flex: 1 }}
            >
              {!preset && <option value="">Custom</option>}
              {presets.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
            {preset && !preset.builtIn ? (
              <button className="small danger" disabled={locked || !!busy} onClick={() => void deletePreset(preset.name)} title={locked ? lockedWhy : 'Delete this saved preset'}>
                Delete
              </button>
            ) : (
              <button className="small" disabled={locked || !!busy} onClick={() => void savePreset()} title={locked ? lockedWhy : 'Keep these settings as a preset of your own'}>
                Save as…
              </button>
            )}
          </div>

          <div className="flabel" style={{ marginTop: 12 }}>
            Listen
          </div>
          <select value={take ?? ''} onChange={(e) => setTake(e.target.value)} style={{ width: '100%' }}>
            {takes.map((t) => (
              <option key={t.id} value={t.id}>
                {label(t)}
                {t.current ? ' (in use)' : ''}
              </option>
            ))}
          </select>
          <div className="row" style={{ margin: '6px 0', flexWrap: 'nowrap' }}>
            {(['processed', 'raw'] as const).map((w) => (
              <button
                key={w}
                className={`small${which === w ? ' primary' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  if (player.current) resume.current = { t: player.current.currentTime, play: !player.current.paused };
                  setWhich(w);
                }}
                title={w === 'raw' ? 'The recording only levelled, to the same loudness: so the louder one does not win' : 'Through these settings'}
              >
                {w === 'processed' ? 'These settings' : 'Recording, levelled'}
              </button>
            ))}
          </div>
          {clip ? (
            <audio
              ref={player}
              src={clip.src}
              controls
              style={{ width: '100%' }}
              onLoadedMetadata={(e) => {
                const r = resume.current;
                resume.current = null;
                if (!r) return;
                e.currentTarget.currentTime = Math.min(r.t, e.currentTarget.duration || r.t);
                if (r.play) void e.currentTarget.play();
              }}
            />
          ) : (
            <div className="hint">{takes.length ? (failed ? `No preview: ${failed}` : 'Making a preview…') : 'This scene has no take to listen to.'}</div>
          )}
          {preview && (
            <table className="sound-stats">
              <tbody>
                <tr>
                  <td />
                  <th>These settings</th>
                  <th>Recording</th>
                </tr>
                <tr title="Integrated loudness">
                  <td>Loudness</td>
                  <td>{fmt(preview.processed.lufs, 'LUFS')}</td>
                  <td>{fmt(preview.raw.lufs, 'LUFS')}</td>
                </tr>
                <tr title="True peak. -1 dBTP or under is safe through YouTube's encode">
                  <td>Peak</td>
                  <td>{fmt(preview.processed.peak, 'dBTP')}</td>
                  <td>{fmt(preview.raw.peak, 'dBTP')}</td>
                </tr>
                <tr title="How far the pauses sit under the speech. More is quieter pauses">
                  <td>Pauses</td>
                  <td>{fmt(preview.processed.pauses, 'dB under')}</td>
                  <td>{fmt(preview.raw.pauses, 'dB under')}</td>
                </tr>
              </tbody>
            </table>
          )}
          <div className="hint" style={{ minHeight: 16 }}>
            {making ? 'Making a preview…' : failed && preview ? `Preview failed: ${failed}` : preview?.cut ? `The first ${preview.seconds} s of the take.` : ''}
          </div>

          <div className="sound-foot">
            {locked ? (
              <div className="hint">{lockedWhy}</div>
            ) : (
              <>
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  <span className="hint" style={{ flex: 1 }}>
                    {busy ?? (dirty ? 'Not saved. New takes go through the saved settings.' : 'Saved. New takes go through these.')}
                  </span>
                  <button className="small" disabled={!dirty || !!busy} onClick={() => setChain(info.chain)} title="Back to the saved settings">
                    Revert
                  </button>
                  <button className="small primary" disabled={!dirty || !!busy} onClick={() => void save()}>
                    Save
                  </button>
                </div>
                <div className="row" style={{ flexWrap: 'nowrap', marginTop: 8 }}>
                  <span className="hint" style={{ flex: 1 }}>
                    {info.stale ? `${plural(info.stale, 'take')} of ${lesson} ${info.stale === 1 ? 'was' : 'were'} made with other settings.` : `All ${plural(info.takes, 'take')} of ${lesson} were made with the saved settings.`}
                  </span>
                  <button
                    className="small"
                    disabled={!info.stale || dirty || !!busy}
                    onClick={() => void apply()}
                    title={dirty ? 'Save first: Apply uses the saved settings' : `Make them again from their recordings, with the saved settings`}
                  >
                    Apply to {lesson}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
};
