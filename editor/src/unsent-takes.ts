/**
 * Recordings not yet safe on the server. A take is kept in this browser
 * (IndexedDB, and in memory if that is unavailable) from the moment the
 * recorder stops until the server has it, so a failed upload, a reload or a
 * closed tab doesn't throw it away: Voiceover lists what is left, with Retry
 * and Download.
 *
 * Also what leaving the page would lose right now: a microphone being opened,
 * a take being recorded, an upload on its way. While any of those is going,
 * the page asks before it unloads.
 */

export interface UnsentTake {
  /** `<video>/<scene>/<recorded at>`. */
  key: string;
  lesson: string;
  scene: string;
  /** When the recorder stopped (ms since the epoch). */
  at: number;
  blob: Blob;
  /** What the scene's VO read as it was recorded (`readKey`), sent with it. */
  read?: string;
  /** Why the last upload failed. */
  error?: string;
}

const DB = 'vo-studio-voice';
const STORE = 'unsent';
const mem = new Map<string, UnsentTake>();

const open = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'key' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

const run = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const r = f(tx.objectStore(STORE));
    tx.oncomplete = () => {
      db.close();
      resolve(r.result);
    };
    tx.onerror = tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
  });
};

/** Keep a take until `dropTake`. Never throws: without IndexedDB it lives as long as the page. */
export const keepTake = async (t: UnsentTake) => {
  mem.set(t.key, t);
  try {
    await run('readwrite', (s) => s.put(t));
  } catch {
    /* kept in memory only */
  }
};

/** The server has it. */
export const dropTake = async (key: string) => {
  mem.delete(key);
  try {
    await run('readwrite', (s) => s.delete(key));
  } catch {
    /* nothing stored to remove */
  }
};

/** Every take of a video not yet on the server, oldest first. */
export const unsentTakes = async (lesson: string): Promise<UnsentTake[]> => {
  const all = new Map(mem);
  try {
    for (const t of await run<UnsentTake[]>('readonly', (s) => s.getAll())) if (!all.has(t.key)) all.set(t.key, t);
  } catch {
    /* memory only */
  }
  return [...all.values()].filter((t) => t.lesson === lesson).sort((a, b) => a.at - b.at);
};

/** What leaving the page now would lose. */
export const atRisk = { starting: 0, recording: 0, uploading: new Set<string>() };

const hold = (e: BeforeUnloadEvent) => {
  if (!atRisk.starting && !atRisk.recording && !atRisk.uploading.size) return;
  e.preventDefault();
  // Older browsers want a returnValue as well.
  e.returnValue = '';
};
// For the life of the page, not of the Voiceover tab: an upload carries on after the tab is left.
if (typeof window !== 'undefined') window.addEventListener('beforeunload', hold);
