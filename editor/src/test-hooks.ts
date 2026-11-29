/*
 * One function component run under Node with stand-in hooks (tests only), where a server render can't reach: what it
 * returns, with its event handlers to call, and every store read it subscribes to, to read again after a change. Its
 * child components aren't run, effects don't run, and state stays as first given.
 */
import React from 'react';

type Hooks = Record<string, unknown>;
// React keeps the hooks of the component rendering now here: stand-ins for the run's length.
const internals = (React as unknown as Record<string, { H: Hooks | null }>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

export const runComponent = <P extends object>(type: React.FC<P>, props: P): { out: React.ReactNode; reads: (() => unknown)[] } => {
  const reads: (() => unknown)[] = [];
  const was = internals.H;
  internals.H = {
    useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => (reads.push(get), get()),
    useCallback: <F>(f: F) => f,
    useMemo: <T>(f: () => T) => f(),
    useDeferredValue: <T>(v: T) => v,
    useRef: <T>(current: T) => ({ current }),
    useState: <T>(v: T | (() => T)) => [typeof v === 'function' ? (v as () => T)() : v, () => undefined],
    useReducer: <T>(_r: unknown, v: T) => [v, () => undefined],
    useContext: (c: { _currentValue: unknown }) => c._currentValue,
    useEffect: () => undefined,
    useLayoutEffect: () => undefined,
    useInsertionEffect: () => undefined,
    useImperativeHandle: () => undefined,
    useDebugValue: () => undefined,
    useId: () => ':test:',
  };
  try {
    return { out: type(props) as React.ReactNode, reads };
  } finally {
    internals.H = was;
  }
};

/**
 * One function component kept mounted: its state, refs, memos and effects last from one render to the next, as React
 * keeps them (a memo or callback while its deps are the same). `act` runs a handler and renders again if it set state; `rerender` gives it new props; `unmount` runs the
 * effects' cleanups. Effects run after each render whose deps changed; layout effects don't run.
 */
export const mountComponent = <P extends object>(type: React.FC<P>, first: P) => {
  const slots: unknown[] = [];
  let i = 0;
  let props = first;
  let dirty = false;
  let effects: (() => void)[] = [];
  let out: React.ReactNode = null;
  const effectSlots = new Set<number>();
  const hooks: Hooks = {
    useState: <T>(init: T | (() => T)) => {
      const k = i++;
      if (!(k in slots)) slots[k] = typeof init === 'function' ? (init as () => T)() : init;
      const set = (v: unknown) => {
        const next = typeof v === 'function' ? (v as (x: unknown) => unknown)(slots[k]) : v;
        if (!Object.is(next, slots[k])) (slots[k] = next), (dirty = true);
      };
      return [slots[k], set];
    },
    useReducer: (r: (s: unknown, a?: unknown) => unknown, init: unknown) => {
      const k = i++;
      if (!(k in slots)) slots[k] = init;
      return [slots[k], (a?: unknown) => ((slots[k] = r(slots[k], a)), (dirty = true))];
    },
    useRef: <T>(current: T) => {
      const k = i++;
      if (!(k in slots)) slots[k] = { current };
      return slots[k];
    },
    useEffect: (f: () => (() => void) | void, deps?: unknown[]) => {
      const k = i++;
      effectSlots.add(k);
      const was = slots[k] as { deps?: unknown[]; cleanup?: (() => void) | void } | undefined;
      if (!was || !deps || deps.some((d, j) => !Object.is(d, was.deps?.[j])))
        effects.push(() => {
          if (was?.cleanup) was.cleanup();
          slots[k] = { deps, cleanup: f() };
        });
    },
    useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get(),
    useDeferredValue: <T>(v: T) => v,
    // The same value while the deps are, as React keeps it: a test can tell a memo kept from one made again.
    useMemo: <T>(f: () => T, deps?: unknown[]) => {
      const k = i++;
      const was = slots[k] as { deps?: unknown[]; value: T } | undefined;
      if (!was || !deps || !was.deps || deps.length !== was.deps.length || deps.some((d, j) => !Object.is(d, was.deps![j]))) slots[k] = { deps, value: f() };
      return (slots[k] as { value: T }).value;
    },
    useCallback: <F>(f: F, deps?: unknown[]) => (hooks.useMemo as <T>(f: () => T, deps?: unknown[]) => T)(() => f, deps),
    useContext: (c: { _currentValue: unknown }) => c._currentValue,
    useLayoutEffect: () => undefined,
    useInsertionEffect: () => undefined,
    useImperativeHandle: () => undefined,
    useDebugValue: () => undefined,
    useId: () => ':test:',
  };
  // Renders until state settles, as React does after an effect sets some.
  const render = () => {
    for (let n = 0; n < 20; n++) {
      i = 0;
      effects = [];
      const was = internals.H;
      internals.H = hooks;
      try {
        out = type(props) as React.ReactNode;
      } finally {
        internals.H = was;
      }
      dirty = false;
      for (const e of effects) e();
      if (!dirty) return;
    }
  };
  render();
  return {
    get out() {
      return out;
    },
    act: (f: () => void) => {
      f();
      if (dirty) render();
    },
    rerender: (p: Partial<P>) => {
      props = { ...props, ...p };
      render();
    },
    /** The component goes from the page: its effects' cleanups run, as React runs them. */
    unmount: () => {
      for (const k of effectSlots) (slots[k] as { cleanup?: (() => void) | void } | undefined)?.cleanup?.();
    },
  };
};

/** Every element in what a component returned, depth first. */
export const elementsIn = (n: React.ReactNode): React.ReactElement<Record<string, unknown>>[] => {
  if (Array.isArray(n)) return n.flatMap(elementsIn);
  if (!React.isValidElement(n)) return [];
  const el = n as React.ReactElement<Record<string, unknown>>;
  return [el, ...elementsIn(el.props.children as React.ReactNode)];
};
