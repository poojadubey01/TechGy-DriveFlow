import { useSyncExternalStore } from 'react';

const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

/**
 * `next`, but reusing every part of `prev` that is equal to it (arrays and plain objects are
 * compared by content). An unchanged state comes back as `prev` itself, and an unchanged deck in
 * a changed list keeps its old object, so memoised components showing it don't re-render.
 */
export function share<T>(prev: T, next: T): T {
  if (Object.is(prev, next)) return prev;
  if (Array.isArray(prev) && Array.isArray(next)) {
    let same = prev.length === next.length;
    const out = next.map((v, i) => {
      const r = i < prev.length ? share(prev[i], v) : v;
      if (r !== prev[i]) same = false;
      return r;
    });
    return (same ? prev : out) as T;
  }
  if (isPlain(prev) && isPlain(next)) {
    const keys = Object.keys(next);
    let same = keys.length === Object.keys(prev).length;
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      const r = k in prev ? share(prev[k], next[k]) : next[k];
      if (r !== prev[k] || !(k in prev)) same = false;
      out[k] = r;
    }
    return (same ? prev : out) as T;
  }
  return next;
}

/**
 * A tiny shared store. Components read it with `use()`, or a part of it with `use(pick)`, and
 * re-render only when what they read changes. Setting a state equal to the current one is a no-op.
 */
export function createStore<T>(initial: T) {
  let state = initial;
  const listeners = new Set<() => void>();
  const get = () => state;
  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  };
  const notify = () => listeners.forEach((l) => l());
  function use(): T;
  function use<P>(pick: (state: T) => P): P;
  function use<P>(pick?: (state: T) => P): T | P {
    const read: () => T | P = pick ? () => pick(state) : get;
    return useSyncExternalStore(subscribe, read, read);
  }
  return {
    get,
    subscribe,
    set(next: T | ((prev: T) => T)) {
      const value = share(state, typeof next === 'function' ? (next as (prev: T) => T)(state) : next);
      if (value === state) return;
      state = value;
      notify();
    },
    reset() {
      state = initial;
      notify();
    },
    use,
  };
}

/** "Just now", "5 min ago", "2 h ago", "Yesterday", "14 Nov" (like the app's sample labels). */
export function relativeTime(iso: string, now = Date.now()): string {
  const t = new Date(iso).getTime();
  const mins = Math.round((now - t) / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const d = new Date(t);
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (t >= startOfToday) return `${Math.round(mins / 60)} h ago`;
  if (t >= startOfToday - 86_400_000) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** "Today", "Yesterday" or "14 Nov" — for deck lists. */
export function dayLabel(iso: string, now = Date.now()): string {
  const t = new Date(iso).getTime();
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (t >= startOfToday) return 'Today';
  if (t >= startOfToday - 86_400_000) return 'Yesterday';
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** "Today, 11:20", "Yesterday, 18:40", "16 Nov, 15:30" — for visits. */
export function visitTime(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const mins = Math.round((now - d.getTime()) / 60_000);
  if (mins < 60) return mins < 1 ? 'Just now' : `${mins} min ago`;
  return `${dayLabel(iso, now)}, ${time}`;
}
