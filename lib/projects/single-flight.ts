/**
 * ONE CLICK, ONE REQUEST (2026-09-03). A button that greys out only when the
 * server has answered stays live for the whole round trip, and the owner
 * watched "Draw a proof" take a second to disable: long enough for a second
 * click to post a second admission for the same card. The keys held here are
 * the requests in flight; `run` on a held key answers "busy" without calling
 * anything, synchronously, before any await. The component mirrors the held
 * keys into state so the button greys out on the same tick, but the refusal
 * lives here and not in the render.
 */
export interface SingleFlight<K> {
  /** Whether a request on this key is in flight right now. */
  has(key: K): boolean;
  /** Run `work` unless the key is held; the key is released when the work settles, however it settles. */
  run<T>(key: K, work: () => Promise<T>): Promise<{ readonly outcome: "ran"; readonly value: T } | { readonly outcome: "busy" }>;
}

export function createSingleFlight<K = string>(): SingleFlight<K> {
  const held = new Set<K>();
  return {
    has: (key) => held.has(key),
    async run(key, work) {
      if (held.has(key)) return { outcome: "busy" };
      held.add(key);
      try {
        return { outcome: "ran", value: await work() };
      } finally {
        held.delete(key);
      }
    },
  };
}
