/*
 * Just enough of a browser for the store and actions to load under Node (tests only): storage in memory, no timers
 * that poll, no other tabs, no server.
 */
const mem: Record<string, string> = {};
const g = globalThis as Record<string, unknown>;
g.localStorage = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => void (mem[k] = v), removeItem: (k: string) => void delete mem[k] };
g.window = globalThis;
g.addEventListener = () => {};
g.removeEventListener = () => {};
g.document = { visibilityState: 'hidden', activeElement: null, addEventListener: () => {} };
g.location = { hash: '', search: '', pathname: '/', href: 'http://x/' };
g.history = { replaceState() {}, pushState() {} };
g.fetch = async () => {
  throw new Error('no server in tests');
};
g.BroadcastChannel = undefined;
g.setInterval = () => 0;
export {};
