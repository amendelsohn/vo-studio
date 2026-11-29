import { useEffect, useState } from 'react';

/** A take's waveform, null until it is read: the peaks of `url` only, never those of the take heard before it. */
export const useWave = (url: string | undefined) => {
  const [wave, setWave] = useState<{ url: string; peaks: number[] } | null>(null);
  useEffect(() => {
    if (!url) return;
    let dead = false;
    (async () => {
      const buf = await (await fetch(url, { cache: 'no-cache' })).arrayBuffer();
      const ctx = new AudioContext();
      // Closed whether or not the file decodes: a browser allows only a few open at once.
      const audio = await ctx.decodeAudioData(buf).finally(() => void ctx.close());
      const ch = audio.getChannelData(0);
      const n = 1200;
      const step = Math.max(1, Math.floor(ch.length / n));
      const out: number[] = [];
      for (let i = 0; i < n; i++) {
        let m = 0;
        for (let j = i * step; j < Math.min(ch.length, (i + 1) * step); j++) m = Math.max(m, Math.abs(ch[j]));
        out.push(m);
      }
      if (!dead) setWave({ url, peaks: out });
    })().catch(() => !dead && setWave({ url, peaks: [] }));
    return () => {
      dead = true;
    };
  }, [url]);
  return wave && wave.url === url ? wave.peaks : null;
};
