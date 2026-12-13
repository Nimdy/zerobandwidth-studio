import "server-only";
import { BrainError, type BrainChatOptions, type BrainChatProgress, type BrainChatResult } from "@/lib/brain/client";
import { enterPlannerTurn, plannerStopping, plannerWorkInFlight, type PlannerGiveWay } from "@/lib/brain/planner-yield";
import type { ChatMsg } from "@/lib/brain/prompts";
import { directorTraceNote } from "./turn-trace-hook";
import { plannerReleasedForRenders, plannerTurnAvailability, type PlannerTurnAvailability } from "@/lib/projects/planner-residency";
import { currentRuntimePolicy, directorPlannerRoutingAllowed, type FirstPartyProfileId } from "@/lib/system/hardware/profiles";
import type { DirectorAnswerProvenance, DirectorModelAttempt, DirectorModelBasis } from "./conversation-types";
import { DIRECTOR_MODEL_ROUTING, DIRECTOR_MODEL_ROUTING_LANES, DIRECTOR_MODEL_ROUTING_RULE, type DirectorModelRoutingLane,
  type DirectorModelRoutingMode } from "./model-routing-mode";

/**
 * WHICH MODEL ANSWERS A DIRECTOR TURN (wave 2 U6; owner decisions, 2026-11-24).
 *
 * The Director uses the 35B planner (Qwen3.6-35B-A3B) when it is ALREADY loaded and idle, and the 4B on the CPU
 * otherwise. DGX Spark only (`directorPlannerRoutingAllowed`); off by default (`DIRECTOR_MODEL_ROUTING`). Evidence:
 * the Director model evaluation's phases A and B (`director-model-eval-20261124`): on the Director's own questions the
 * 35B answered in 4.4 s p50 against the 4B's 30 s, with fewer inventions.
 *
 * WHAT A MODEL NEVER DECIDES. Records answers are written before any of this and ask no model. The pack, the validators,
 * the allowed operations and the records a turn reads are built before the model is chosen and are the same for either
 * model; the choice changes the endpoint, nothing else. Neither model can make an operation exist or be permitted.
 *
 * THE CHOICE, once per turn, from the residency owner (`plannerTurnAvailability`, read only):
 *   - the routing is off, the turn's lane is not listed (`DIRECTOR_MODEL_ROUTING_LANES`), or this host is not the
 *     Spark  -> null: the turn runs exactly as before, nothing is read;
 *   - the planner is not a service here, a planning pass is queued or running, anything is on the GPU ledger, the
 *     planner does not answer /health, a stop of it is under way, planner work is in flight, or the state cannot be
 *     read  -> the 4B, saying why;
 *   - otherwise  -> the 35B, "loaded and idle".
 * Nothing here starts the planner, keeps it, or asks the guardian to wait. The guardian's release and the System page's
 * Stop and Restart end every in-process planner call before they stop it (`holdPlannerForStop`): a turn on the 35B
 * gives way and falls back, so a stop never waits on a turn.
 *
 * THE 35B'S CALL (`directorRoutedCalls`) is the planner role the planning passes use, with thinking off as the
 * evaluation ran it, and the caller's own output limit, temperature, schema, deadline and timeout. It never waits: it
 * gives way at once to planner work (`planner-yield.ts`) and to a busy planner (a capacity wait). When it gives way, or
 * the planner goes away under it, or its answer cannot be used, the 4B answers ONCE, inside the turn's own bound, with
 * exactly the request it would have had without routing. A turn ended by its own deadline, timeout or cancel is not
 * retried. Every attempt is recorded in the answer's provenance; the Room Pass records each call as its own row.
 *
 * KNOWN AND BOUNDED (`planner-yield.ts`): a pass can wait about 1 to 2.5 s inside llama-server after a turn gives way
 * (the server's disconnect poll and the batch in hand), and a turn's prompt can evict the pass's cached prompt.
 */

export { DIRECTOR_MODEL_ROUTING_RULE };

export interface DirectorModelSelection {
  readonly role: "planner" | "chat";
  readonly basis: DirectorModelBasis;
  /** In plain words, for the provenance; never shown as such to the artist (`model-routing-words.ts` is). */
  readonly reason: string;
}

const REASON: Readonly<Record<DirectorModelBasis, string>> = Object.freeze({
  "planner-idle": "The 35B planner model was loaded and idle, so it answered.",
  "planner-not-configured": "The 35B planner model is not set up as a service on this machine, so the 4B chat model answered.",
  "planning-pass": "A planning pass was queued or writing and needs the 35B planner model, so the 4B chat model answered.",
  renders: "A still or clip render was queued or running, and the 35B planner model is released for it, so the 4B chat model answered.",
  "gpu-work": "The GPU was busy with other work, so the 35B planner model was not used and the 4B chat model answered.",
  "planner-not-loaded": "The 35B planner model was not loaded, so the 4B chat model answered. Nothing started it.",
  "planner-busy": "The 35B planner model was busy with other planner work, so the 4B chat model answered.",
  "planner-unreadable": "The 35B planner model's state could not be read, so the 4B chat model answered.",
  "planner-stopping": "The 35B planner model was being stopped, so the 4B chat model answered.",
});

const BASIS: Readonly<Record<Exclude<PlannerTurnAvailability, { available: true }>["why"], DirectorModelBasis>> = Object.freeze({
  "not-configured": "planner-not-configured",
  planning: "planning-pass",
  renders: "renders",
  gpu: "gpu-work",
  "not-up": "planner-not-loaded",
});

const choose = (role: DirectorModelSelection["role"], basis: DirectorModelBasis): DirectorModelSelection => ({ role, basis, reason: REASON[basis] });

export interface DirectorModelRoutingDependencies {
  readonly mode: DirectorModelRoutingMode;
  /** The lanes the routing serves when on. */
  readonly lanes: readonly DirectorModelRoutingLane[];
  readonly profile: () => FirstPartyProfileId;
  /** The residency owner's reading; read only. */
  readonly availability: () => Promise<PlannerTurnAvailability>;
  /** Planner work in flight in this process (`planner-yield.ts`). */
  readonly plannerWorkInFlight: () => boolean;
  /** A stop of the planner is under way in this process (`planner-yield.ts`). */
  readonly plannerStopping: () => boolean;
  /**
   * After the planner went away under a turn without a stop this process made: whether a still or a clip is on the
   * ledger, so the attempt says "released" (review, 2026-11-24: a queued pass beside it read as "went away").
   */
  readonly releasedForRenders: () => boolean;
  readonly now: () => number;
}

const DEFAULTS: DirectorModelRoutingDependencies = {
  mode: DIRECTOR_MODEL_ROUTING,
  lanes: DIRECTOR_MODEL_ROUTING_LANES,
  profile: () => currentRuntimePolicy().id,
  availability: () => plannerTurnAvailability(),
  plannerWorkInFlight,
  plannerStopping,
  releasedForRenders: () => plannerReleasedForRenders(),
  now: () => performance.now(),
};

/*
 * A TEST SEAM for the callers that take no overrides (the Director route). Nothing in the product calls it; null
 * restores the defaults. It is how a test turns the routing on: no env var or setting does.
 */
let testOverrides: Partial<DirectorModelRoutingDependencies> = {};
export function setDirectorModelRoutingForTests(overrides: Partial<DirectorModelRoutingDependencies> | null): void {
  testOverrides = overrides ?? {};
}

function dependencies(overrides: Partial<DirectorModelRoutingDependencies>): DirectorModelRoutingDependencies {
  return { ...DEFAULTS, ...testOverrides, ...overrides };
}

/**
 * The model for this turn in this lane; null while the routing is off, the lane is not listed, or this is not the
 * Spark, when the turn runs exactly as before.
 */
export async function selectDirectorModel(lane: DirectorModelRoutingLane, overrides: Partial<DirectorModelRoutingDependencies> = {}): Promise<DirectorModelSelection | null> {
  const started = Date.now();
  const selection = await chooseDirectorModel(lane, overrides);
  /* The Director Brain's note of the eligibility decision, as made (observation only; `turn-trace-hook.ts`). */
  directorTraceNote(() => ({ node: "scheduler", kind: "model.eligibility", status: selection ? "ok" : "skipped", owner: "lib/director/model-routing.ts",
    label: selection ? selection.reason : `Model routing is off for the ${lane} lane here: the lane's own model answers.`, rule: selection ? `${DIRECTOR_MODEL_ROUTING_RULE}:${selection.basis}` : "routing-off-or-lane-excluded",
    durationMs: Date.now() - started, data: { lane, role: selection?.role ?? null, basis: selection?.basis ?? null } }));
  return selection;
}
async function chooseDirectorModel(lane: DirectorModelRoutingLane, overrides: Partial<DirectorModelRoutingDependencies>): Promise<DirectorModelSelection | null> {
  const deps = dependencies(overrides);
  if (deps.mode !== "on" || !deps.lanes.includes(lane)) return null;
  if (!directorPlannerRoutingAllowed(deps.profile())) return null;
  let availability: PlannerTurnAvailability;
  try {
    availability = await deps.availability();
  } catch {
    return choose("chat", "planner-unreadable");
  }
  if (!availability.available) return choose("chat", BASIS[availability.why]);
  if (deps.plannerStopping()) return choose("chat", "planner-stopping");
  if (deps.plannerWorkInFlight()) return choose("chat", "planner-busy");
  return choose("planner", "planner-idle");
}

type AttemptCause = NonNullable<DirectorModelAttempt["cause"]>;
const ATTEMPT_WHY: Readonly<Record<AttemptCause, string>> = Object.freeze({
  "planning-work": "Planner work (a planning pass) needed the 35B planner model, so this answer gave way to it at once.",
  busy: "The 35B planner model was busy with another call, so this answer did not wait for it.",
  released: "The guardian released the 35B planner model (for a still, a clip or other GPU work) while it was answering.",
  "went-away": "The 35B planner model stopped answering partway: it was stopped or could not be reached.",
  unusable: "The 35B planner model's answer could not be used (cut off, empty or refused by its server).",
  "turn-ended": "The turn's own time bound or cancellation ended this call, so no other model was asked.",
});

/** Per call: which story call this is, and what the turn allows the 4B when the 35B did not answer. */
export interface DirectorRoutedCallOptions {
  readonly purpose?: DirectorModelAttempt["purpose"];
  /**
   * Called once, before the 4B answers in the 35B's place, with the milliseconds the 35B's attempt took: the 4B's own
   * bound for the call (a `timeoutMs`, or nothing to keep the caller's), or false when the turn has no room left.
   */
  readonly beforeFallback?: (spentMs: number) => { readonly timeoutMs?: number } | false;
}

export interface DirectorRoutedCalls {
  readonly selection: DirectorModelSelection | null;
  /** The Room Pass's call on this turn's model; on the 4B once the 35B has given way or gone away. */
  chat(messages: ChatMsg[], options: BrainChatOptions, call?: DirectorRoutedCallOptions): Promise<string>;
  /** The provenance's model for the answer, `id` as the caller heard it; exactly today's `{ id }` with no selection. */
  model(id: string | null): { readonly id: string | null; readonly role?: "chat" | "planner";
    readonly selection?: NonNullable<DirectorAnswerProvenance["model"]>["selection"]; readonly attempts?: readonly DirectorModelAttempt[] };
  readonly attempts: readonly DirectorModelAttempt[];
}

/** What a registry give-way means for the attempt: planner work, the guardian's release, or a stop from the System page. */
const GAVE_WAY: Readonly<Record<PlannerGiveWay, AttemptCause>> = Object.freeze({ "planning-work": "planning-work", released: "released", stopped: "went-away" });

/** The turn's own deadline or cancel, or its timeout, ended the call: the turn is over and no other model is asked. */
const turnEnded = (error: unknown, signal: AbortSignal | undefined) => !!signal?.aborted || error instanceof BrainError && error.status === 504;
/* The planner went away under the call: unreachable (stopped, released, crashed), or its stream cut without [DONE]. */
const plannerWentAway = (error: unknown) => error instanceof BrainError
  && (error.code === "not-running" || error.code === "truncated" && error.result?.truncated === "no-done");

/**
 * THE TURN'S CALLS ON ITS MODEL. With no selection (the routing off, or not the Spark) `chat` is `call` itself, with
 * the caller's options untouched, and nothing is recorded: exactly the turn as it ran before.
 */
export function directorRoutedCalls(input: {
  readonly selection: DirectorModelSelection | null;
  /** One call, recorded: the Room Pass's `chat`. */
  readonly call: (messages: ChatMsg[], options: BrainChatOptions) => Promise<string>;
  /** The turn's default for `DirectorRoutedCallOptions.beforeFallback`; without one the 4B keeps the caller's options. */
  readonly beforeFallback?: DirectorRoutedCallOptions["beforeFallback"];
  readonly dependencies?: Partial<DirectorModelRoutingDependencies>;
}): DirectorRoutedCalls {
  const { selection, call } = input;
  const deps = dependencies(input.dependencies ?? {});
  const attempts: DirectorModelAttempt[] = [];
  let fellBack = false;

  /* One attempt, its model heard from the call's own result, progress or error; the caller's observers are kept. */
  const begin = (role: DirectorModelAttempt["role"], options: BrainChatOptions, purpose: DirectorRoutedCallOptions["purpose"]) => {
    const started = deps.now();
    let model: string | null = null;
    const options_: BrainChatOptions = {
      ...options,
      onResult: (result: BrainChatResult) => { model = result.model ?? model; options.onResult?.(result); },
      /* Only where the caller listens: on the chat role a listener changes how the body is read. */
      ...(options.onProgress ? { onProgress: (progress: BrainChatProgress) => { if (progress.model) model = progress.model; options.onProgress?.(progress); } } : {}),
    };
    return {
      started,
      options: options_,
      heardFrom: (error: unknown) => { model = (error as { result?: { model?: string | null } } | null)?.result?.model ?? model; },
      record: (outcome: DirectorModelAttempt["outcome"], cause: AttemptCause | null) => {
        attempts.push({ ...(purpose ? { purpose } : {}), role, model, outcome, ...(cause ? { cause } : {}), why: cause ? ATTEMPT_WHY[cause] : null,
          callMs: Math.max(0, Math.round(deps.now() - started)) });
      },
    };
  };

  const onChat = async (messages: ChatMsg[], options: BrainChatOptions, purpose: DirectorRoutedCallOptions["purpose"]) => {
    const one = begin("chat", options, purpose);
    try {
      const text = await call(messages, one.options);
      one.record("answered", null);
      return text;
    } catch (error) {
      one.heardFrom(error);
      one.record("failed", turnEnded(error, options.signal) ? "turn-ended" : "unusable");
      throw error;
    }
  };

  const onPlanner = async (messages: ChatMsg[], options: BrainChatOptions, perCall: DirectorRoutedCallOptions) => {
    const giveWay = new AbortController();
    let cause: AttemptCause | null = null;
    const entry = enterPlannerTurn((why) => { cause ??= GAVE_WAY[why]; giveWay.abort(); });
    const one = begin("planner", {
      ...options,
      role: "planner",
      /* As the evaluation ran it: thinking off. The planner role sends the switch; the 4B is never sent it. */
      thinking: false,
      yieldToPlannerWork: true,
      signal: options.signal ? AbortSignal.any([options.signal, giveWay.signal]) : giveWay.signal,
      /* The 35B is never waited for: a busy planner sends the turn to the 4B. The caller's own wait observer is the 4B's. */
      onCapacityWait: () => { cause ??= "busy"; giveWay.abort(); },
    }, perCall.purpose);
    let failure: unknown = null;
    if (!entry.entered) cause = GAVE_WAY[entry.why];
    else {
      try {
        const text = await call(messages, one.options);
        one.record("answered", null);
        return text;
      } catch (error) {
        one.heardFrom(error);
        failure = error;
      } finally {
        entry.leave();
      }
    }
    /* Whole milliseconds: a timeout the client hands to AbortSignal.timeout must be an integer. */
    const spent = Math.ceil(deps.now() - one.started);
    /* Given way to work or a busy slot; or ended by a stop this process made (the planner going away under it). */
    if (cause !== null) one.record(cause === "released" || cause === "went-away" ? "stopped" : "gave-way", cause);
    else if (turnEnded(failure, options.signal)) { one.record("failed", "turn-ended"); throw failure; }
    else if (plannerWentAway(failure)) {
      let released = false;
      try { released = deps.releasedForRenders(); } catch { /* unreadable: said as "went away" */ }
      one.record("stopped", released ? "released" : "went-away");
    } else one.record("failed", "unusable");
    const allow: NonNullable<DirectorRoutedCallOptions["beforeFallback"]> = perCall.beforeFallback ?? input.beforeFallback ?? (() => ({}));
    const bound = allow(spent);
    if (bound === false) throw failure ?? new BrainError(ATTEMPT_WHY["turn-ended"], 504);
    fellBack = true;
    return onChat(messages, bound.timeoutMs === undefined ? options : { ...options, timeoutMs: Math.max(1, Math.floor(bound.timeoutMs)) }, perCall.purpose);
  };

  return {
    selection,
    attempts,
    chat: (messages, options, perCall = {}) => {
      if (!selection) return call(messages, options);
      return selection.role === "planner" && !fellBack ? onPlanner(messages, options, perCall) : onChat(messages, options, perCall.purpose);
    },
    model: id => {
      if (!selection) return { id };
      const answered = [...attempts].reverse().find(row => row.outcome === "answered") ?? attempts.at(-1);
      return { id, role: answered?.role ?? selection.role, selection: { rule: DIRECTOR_MODEL_ROUTING_RULE, reason: selection.reason, basis: selection.basis },
        attempts: attempts.map(row => ({ ...row })) };
    },
  };
}
