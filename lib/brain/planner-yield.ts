import "server-only";

/**
 * WHO MAY USE THE PLANNER NOW, ACROSS EVERY BUNDLE (wave 2 U6, owner decision 2026-11-24: "a planning pass that needs
 * the planner must never wait on, or be blocked by, a chat call"; review of b0ccdd35: a stop must not wait on one either).
 *
 * The planner (Qwen3.6-35B-A3B on :8092) runs one slot (`-np 1`). The brain client caps calls at an endpoint's slots,
 * but that cap lives in the client module, and Next evaluates a module once per bundle (the instrumentation entry, where
 * the planning runner runs, and each route; see `lib/server/shutdown.ts`). So this registry is held on globalThis, one
 * per process, and every in-process planner call is in it:
 *
 *   - A DIRECTOR TURN enters only while no planner work is in flight and no stop is under way, and gives way at once
 *     when either begins: its call is aborted synchronously, and the 4B answers it (`lib/director/model-routing.ts`).
 *   - PLANNER WORK (a planning pass, the motion specialist, a Lab prompt: every planner call that is not a turn) claims
 *     the planner before it reserves, which makes every turn on it give way before the work's own request is sent.
 *   - A STOP (the guardian releasing the planner for a render, the System page's Stop and Restart) holds the planner
 *     from before its stop until the planner is gone: every call in flight is ended now, a turn giving way and work
 *     failing with the stop's own plain words, and nothing new enters until it is let go. Without it, llama.cpp b9864
 *     joins its HTTP threads on SIGTERM, and a stream still reading its prompt holds the dying server until its client
 *     disconnects, past the stop script's 30 s and the guardian's 30 s, so the render was refused (review, 2026-11-24).
 *
 * KNOWN AND BOUNDED. An aborted stream frees llama-server's slot only when the server next polls the connection and
 * finishes the batch in hand: about 1 to 2.5 s, in which the work's own request can wait inside the server. And a
 * turn's prompt can evict the prompt a pass had cached in the slot, so the pass's next call may read its prompt again.
 *
 * Nothing here starts, stops or reads the planner, and nothing waits: every call is synchronous.
 */
const KEY = Symbol.for("zerobandwidth.brain.planner-yield.v2");

/** Why a turn gave way or could not enter: planner work, the guardian's release, or a stop from the System page. */
export type PlannerGiveWay = "planning-work" | "released" | "stopped";

export type PlannerEntry =
  | { readonly entered: true; readonly leave: () => void }
  | { readonly entered: false; readonly why: PlannerGiveWay; readonly words: string };

interface PlannerStop {
  readonly why: Exclude<PlannerGiveWay, "planning-work">;
  readonly words: string;
}

interface PlannerYieldState {
  /** Each Director turn on the planner, by the function that makes it give way. */
  readonly turns: Set<(why: PlannerGiveWay) => void>;
  /** Each planner call in flight that is not a turn, by the function that ends it with a stop's words. */
  readonly work: Set<(words: string) => void>;
  /** The stops under way; while any is, nothing enters. */
  readonly stops: PlannerStop[];
}

function state(): PlannerYieldState {
  const holder = globalThis as typeof globalThis & { [KEY]?: PlannerYieldState };
  holder[KEY] ??= { turns: new Set(), work: new Set(), stops: [] };
  return holder[KEY];
}

const BUSY_WORDS = "The planner brain is busy with planner work.";

/*
 * A NOTIFICATION NEVER BREAKS THE REGISTRY (review, 2026-11-24). Each callback is an outside caller's (a turn's abort,
 * a call's ending). One that threw would leave a stop registered with no release returned, and every planner call in
 * the process would be refused until Next restarts; or leave a claim counted that nothing will release. So every
 * callback runs on its own: one that throws is logged and the rest still run. The stop is registered before anyone is
 * told, so nothing can enter between the telling and the release.
 */
function notify(callback: () => void): void {
  try {
    callback();
  } catch (error) {
    console.error("planner-yield: a planner caller's callback threw; the registry carried on", error);
  }
}

function refusedByStop(registry: PlannerYieldState): PlannerEntry | null {
  const stop = registry.stops.at(-1);
  return stop ? { entered: false, why: stop.why, words: stop.words } : null;
}

/**
 * Planner work is starting: every Director turn on the planner gives way now. `end` is called, once, with a stop's
 * plain words if the planner is stopped under the work. Refused, with those words, while a stop is under way.
 */
export function claimPlannerForWork(end: (words: string) => void = () => undefined): PlannerEntry {
  const registry = state();
  const refused = refusedByStop(registry);
  if (refused) return refused;
  const entry = (words: string) => { registry.work.delete(entry); end(words); };
  registry.work.add(entry);
  for (const giveWay of [...registry.turns]) notify(() => giveWay("planning-work"));
  return { entered: true, leave: () => { registry.work.delete(entry); } };
}

/**
 * A Director turn wants the planner. Refused while planner work is in flight or a stop is under way: the turn does not
 * wait. Otherwise entered; `giveWay` is called once if work or a stop arrives while it is in.
 */
export function enterPlannerTurn(giveWay: (why: PlannerGiveWay) => void): PlannerEntry {
  const registry = state();
  const refused = refusedByStop(registry);
  if (refused) return refused;
  if (registry.work.size > 0) return { entered: false, why: "planning-work", words: BUSY_WORDS };
  const entry = (why: PlannerGiveWay) => { registry.turns.delete(entry); giveWay(why); };
  registry.turns.add(entry);
  return { entered: true, leave: () => { registry.turns.delete(entry); } };
}

/**
 * The planner is about to be stopped: every planner call in this process ends now (turns give way, work fails with
 * `words`), and nothing enters until the returned release is called, once the planner is gone or the stop gave up.
 */
export function holdPlannerForStop(why: PlannerStop["why"], words: string): () => void {
  const registry = state();
  const stop: PlannerStop = { why, words };
  registry.stops.push(stop);
  for (const giveWay of [...registry.turns]) notify(() => giveWay(why));
  for (const end of [...registry.work]) notify(() => end(words));
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const at = registry.stops.indexOf(stop);
    if (at >= 0) registry.stops.splice(at, 1);
  };
}

/** Planner work is in flight right now: a Director turn would give way at once. */
export function plannerWorkInFlight(): boolean {
  return state().work.size > 0;
}

/** A stop of the planner is under way: nothing may enter. */
export function plannerStopping(): boolean {
  return state().stops.length > 0;
}

/** How many Director turns are on the planner right now; for observation and the tests. */
export function plannerTurnsInFlight(): number {
  return state().turns.size;
}
