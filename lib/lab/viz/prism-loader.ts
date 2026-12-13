import type { PrismShape } from "@/lib/lab/viz/prism-view";

/**
 * THE PRISM'S READS, ONE AT A TIME (client-safe).
 *
 * The route derives one answer at a time (a stage-2 step reads four 16.7 MB
 * tap files and re-hashes each), so the layer never asks it for more than one
 * thing at once: what the picture needs now goes to the front, and the other
 * steps of the chosen arm are read behind it, one by one, so a hard cut to
 * any step is drawn from memory. Answers are kept by what was asked (the
 * route answers the same bytes for the same question, and a changed tap is
 * refused there, not here); a failure is not kept, so asking again asks the
 * route again.
 */

export interface PrismMapAnswer { readonly values: Float32Array; readonly shape: PrismShape }
export interface PrismDepictionAnswer { readonly rgb: Uint8Array; readonly shape: PrismShape }

export interface PrismFetchers {
  map(stage: string, step: number, arm: string, signal: AbortSignal): Promise<PrismMapAnswer>;
  depiction(stage: string, step: number, of: string, signal: AbortSignal): Promise<PrismDepictionAnswer>;
}

export type PrismRequest =
  | { readonly kind: "map"; readonly stage: string; readonly step: number; readonly arm: string }
  | { readonly kind: "depiction"; readonly stage: string; readonly step: number; readonly of: string };

export function prismRequestKey(request: PrismRequest): string {
  return request.kind === "map" ? `map:${request.stage}:${request.step}:${request.arm}` : `depiction:${request.stage}:${request.step}:${request.of}`;
}

interface Pending {
  readonly key: string;
  readonly request: PrismRequest;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: unknown) => void;
  readonly promise: Promise<unknown>;
}

export interface PrismLoader {
  /** The picture needs this now: ahead of every read queued behind. */
  now<T extends PrismMapAnswer | PrismDepictionAnswer>(request: PrismRequest): Promise<T>;
  /** Read behind whatever the picture needs, when nothing else is waiting. */
  later(requests: readonly PrismRequest[]): void;
  /** Forget the reads queued behind (a new arm was chosen). */
  dropLater(): void;
  /** What is already here, without asking. */
  peek<T extends PrismMapAnswer | PrismDepictionAnswer>(request: PrismRequest): T | undefined;
  dispose(): void;
}

export function createPrismLoader(fetchers: PrismFetchers, limit = 160): PrismLoader {
  const done = new Map<string, unknown>();
  const front: Pending[] = [];
  const back: Pending[] = [];
  const waiting = new Map<string, Pending>();
  const controller = new AbortController();
  let busy = false;
  let disposed = false;

  const keep = (key: string, value: unknown) => {
    done.set(key, value);
    while (done.size > limit) done.delete(done.keys().next().value as string);
  };

  const pump = () => {
    if (busy || disposed) return;
    const next = front.shift() ?? back.shift();
    if (!next) return;
    busy = true;
    const { request } = next;
    const work = request.kind === "map"
      ? fetchers.map(request.stage, request.step, request.arm, controller.signal)
      : fetchers.depiction(request.stage, request.step, request.of, controller.signal);
    work.then(
      (value) => { keep(next.key, value); next.resolve(value); },
      (error) => next.reject(error),
    ).finally(() => {
      waiting.delete(next.key);
      busy = false;
      pump();
    });
  };

  const enqueue = (request: PrismRequest, urgent: boolean): Promise<unknown> => {
    const key = prismRequestKey(request);
    if (done.has(key)) return Promise.resolve(done.get(key));
    const known = waiting.get(key);
    if (known) {
      /* Asked for now while queued behind: move it to the front. */
      if (urgent) {
        const at = back.indexOf(known);
        if (at >= 0) { back.splice(at, 1); front.push(known); }
      }
      return known.promise;
    }
    let resolve!: (value: unknown) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<unknown>((ok, fail) => { resolve = ok; reject = fail; });
    /* A read nobody awaits (behind, then dropped or refused) must not surface as an unhandled rejection. */
    promise.catch(() => undefined);
    const pending: Pending = { key, request, resolve, reject, promise };
    waiting.set(key, pending);
    (urgent ? front : back).push(pending);
    pump();
    return promise;
  };

  return {
    now<T>(request: PrismRequest) { return enqueue(request, true) as Promise<T>; },
    later(requests) { for (const request of requests) void enqueue(request, false); },
    dropLater() {
      for (const pending of back.splice(0)) {
        waiting.delete(pending.key);
        pending.reject(new Error("dropped"));
      }
    },
    peek<T>(request: PrismRequest) { return done.get(prismRequestKey(request)) as T | undefined; },
    dispose() {
      disposed = true;
      controller.abort();
      for (const pending of [...front.splice(0), ...back.splice(0)]) pending.reject(new Error("disposed"));
      waiting.clear();
      done.clear();
    },
  };
}
