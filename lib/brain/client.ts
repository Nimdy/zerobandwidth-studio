import "server-only";
import { claimPlannerForWork } from "./planner-yield";
import { emitTrace } from "@/lib/trace/runtime";

/**
 * The cockpit's local brains: llama.cpp `llama-server`s on CPU (never
 * competing with the GPU for VRAM), OpenAI-compatible, zero cloud.
 *
 * ONE CLIENT, FOUR ROLES (2026-09-24, design §3.6; owner decisions D6, D12).
 * Each role names an endpoint, and everything the client used to assume about
 * "the brain" -- its context, its slots, its tokenizer, its model -- is now
 * read from THAT endpoint:
 *
 *   chat     BRAIN_URL (:8090)          Qwen3-4B, the Advisor and every caller
 *                                      that existed before the roles. Its
 *                                      requests are byte-identical to before
 *                                      (tests/brain-chat-request-snapshot).
 *   planner  BRAIN_PLANNER_URL (:8092)  Qwen3.6-35B-A3B, a reasoning model,
 *                                      -np 1. On the Spark a planning pass
 *                                      starts it when the GPU is idle and the
 *                                      guardian stops it for stills and clips
 *                                      (D6, lib/projects/planner-residency.ts);
 *                                      never a silent fallback to the 4B when
 *                                      it is down.
 *   reader   BRAIN_READER_URL           defaults to the chat endpoint.
 *   critic   COCKPIT_VLM_URL (:8091)    the VLM. Its existing callers keep
 *                                      their own fetches in this slice.
 */

export const BRAIN_URL = process.env.BRAIN_URL ?? "http://127.0.0.1:8090";
export const BRAIN_PLANNER_URL = process.env.BRAIN_PLANNER_URL ?? "http://127.0.0.1:8092";
export const BRAIN_READER_URL = process.env.BRAIN_READER_URL ?? BRAIN_URL;
export const BRAIN_CRITIC_URL = process.env.COCKPIT_VLM_URL ?? "http://127.0.0.1:8091";

export type BrainRole = "chat" | "planner" | "reader" | "critic";

/**
 * What a caller can tell apart. `truncated`: the answer stopped before it was
 * finished and nothing of it was returned. `not-running`: the endpoint could
 * not be reached (for the planner: it could not be started, or it was
 * stopped under the pass).
 */
export type BrainErrorCode = "truncated" | "not-running";

export class BrainError extends Error {
  status: number;
  readonly code: BrainErrorCode | null;
  /** What the brain did send before failing, for the record only; never an answer. */
  readonly result: BrainChatResult | null;
  constructor(message: string, status = 502, code: BrainErrorCode | null = null, result: BrainChatResult | null = null) {
    super(message);
    this.name = "BrainError";
    this.status = status;
    this.code = code;
    this.result = result;
  }
}

export interface ChatMsg {
  role: "system" | "user" | "assistant";
  content: string;
}

interface BrainEndpoint {
  readonly role: BrainRole;
  readonly url: string;
  /** How a message names it: "the brain" stays the chat path's wording. */
  readonly noun: string;
  /** Stands in for an unreadable /props; null means never guess, refuse. */
  readonly fallbackContextTokens: number | null;
  readonly fallbackSlots: number;
  readonly unreachable: string;
  /** Answer-time budget in ms per prompt token and per generated token; null keeps the fixed default. */
  readonly rate: { readonly promptMs: number; readonly answerMs: number } | null;
}

/*
 * THE PLANNER'S TIMEOUT SCALES WITH WHAT IT IS ASKED TO WRITE. Measured on the
 * Spark with nothing else running (design §3.4, H16b): about 95 tok/s reading
 * the prompt and 10.6 tok/s writing, thinking counted as writing. A fixed
 * 120 s would kill a pass the planner was in the middle of writing (a Visual
 * Bible took 1,123 s), so the bound is the budget at 40 and 4 tok/s -- about
 * 2.5 times slower than measured, room for a VLM or a sketch batch sharing
 * the cores -- plus the chat path's own 120 s floor. It bounds a wedge; it is
 * not a prediction.
 *
 * (Note 2026-11-23, director-architecture U9.) Those were the CPU planner's
 * rates. Since 2026-09-25 the planner is the CUDA build on the GPU, and
 * ~/cockpit-brain/planner-server.log on 2026-11-23 reads about 1,582 tok/s
 * reading the prompt and 50.9 tok/s writing (task 145569), so a pass now
 * finishes far inside this bound. The constants stay: they bound a wedge.
 */
const PLANNER_RATE = { promptMs: 25, answerMs: 250 } as const;
/* The 4B, when a reader role is pointed at it: the same shape, sized to its faster answer. */
const CHAT_SERVER_RATE = { promptMs: 10, answerMs: 100 } as const;
const DEFAULT_TIMEOUT_MS = 120_000;

function endpointFor(role: BrainRole): BrainEndpoint {
  if (role === "planner") {
    return {
      role,
      url: BRAIN_PLANNER_URL,
      noun: "the planner brain",
      /* A planner call on a guessed 16K context would be refused or truncated for no reason; an unreadable planner is a down planner. */
      fallbackContextTokens: null,
      fallbackSlots: 1,
      unreachable: `The planner brain (Qwen3.6-35B-A3B) is not running at ${BRAIN_PLANNER_URL}. On the Spark a planning pass starts it when no render is running or queued; if that start failed, the activity log says why, and brain/planner-server.sh --start (or the System page) starts it by hand while nothing is rendering or queued. Nothing falls back to the 4B on its own.`,
      rate: PLANNER_RATE,
    };
  }
  /*
   * The critic is a TEXT call to the VLM for now: `ChatMsg.content` is a
   * string and cannot carry an image part, so the role cannot yet do a
   * critic's job, and no caller uses it. It must gain image-capable messages
   * before the first one does. Like the planner, an unreadable /props is a
   * down VLM, never a guessed context.
   */
  if (role === "critic") {
    return {
      role,
      url: BRAIN_CRITIC_URL,
      noun: "the VLM critic",
      fallbackContextTokens: null,
      fallbackSlots: 1,
      unreachable: `The VLM critic is not running at ${BRAIN_CRITIC_URL}. Start it with brain/vlm-server.sh.`,
      rate: CHAT_SERVER_RATE,
    };
  }
  if (role === "reader" && BRAIN_READER_URL !== BRAIN_URL) {
    return {
      role,
      url: BRAIN_READER_URL,
      noun: "the reader brain",
      fallbackContextTokens: null,
      fallbackSlots: 1,
      unreachable: `The reader brain is not running at ${BRAIN_READER_URL}.`,
      rate: CHAT_SERVER_RATE,
    };
  }
  return {
    role,
    url: BRAIN_URL,
    noun: "the brain",
    fallbackContextTokens: BRAIN_CONTEXT_FALLBACK_TOKENS,
    fallbackSlots: 4,
    unreachable: "Cannot reach the local brain. Start it with brain/brain-server.sh.",
    rate: role === "chat" ? null : CHAT_SERVER_RATE,
  };
}

/** The chat server is the 4B, whatever role reaches it: it is sent exactly what it was sent before the roles. */
function isChatServer(endpoint: BrainEndpoint): boolean {
  return endpoint.url === BRAIN_URL;
}

/** Fast liveness probe (used by /api/status — keep the timeout tight). */
export async function brainHealth(timeoutMs = 800, role: BrainRole = "chat"): Promise<boolean> {
  try {
    const res = await fetch(`${endpointFor(role).url}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
}

export interface BrainChatOptions {
  /** Which brain answers. Default "chat": the 4B, exactly as before the roles. */
  role?: BrainRole;
  /** Ask the server to constrain output to a JSON object. */
  json?: boolean;
  /** Opt in to schema-constrained JSON on the same endpoint; also enables JSON output. */
  jsonSchema?: Readonly<Record<string, unknown>>;
  /** The whole generation: thinking AND answer. A reasoning model spends from the same budget. */
  maxTokens?: number;
  temperature?: number;
  /**
   * llama-server's sampling seed, sent only when given (the R&D Lab's Prompt
   * tab records it with every answer). Absent, the request body is exactly
   * what it always was.
   */
  seed?: number;
  /** Default: 120 s on the chat role; scaled with the prompt and `maxTokens` on the others. */
  timeoutMs?: number;
  /**
   * Thinking on or off for this call (`chat_template_kwargs.enable_thinking`).
   * Sent only to the planner; left out, the planner's template decides. The
   * 4B instruct model has no thinking mode and is never sent the switch.
   */
  thinking?: boolean;
  /**
   * Called as the stream arrives: the pieces of answer written so far, and
   * whether the brain is still reading the prompt (only keep-alives yet). For
   * status windows; nothing about the answer depends on it.
   */
  onProgress?: (progress: BrainChatProgress) => void;
  /** Observational durations for existing call boundaries; never part of a model request. */
  onTiming?: (timing: BrainChatTiming) => void;
  /** Observation only: called when the existing token reservation actually waits for capacity. */
  onCapacityWait?: () => void;
  /** Hears the whole result once the call succeeds: model, finish, reasoning. The room pass records it. */
  onResult?: (result: BrainChatResult) => void;
  /**
   * Ends the call when the caller gives up (a planning job cancelled from the
   * queue). Without it a cancelled pass kept the planner's one slot writing
   * for up to twenty minutes and the next job waited behind it (review
   * 2026-09-24).
   */
  signal?: AbortSignal;
  /**
   * This planner call is a Director turn (wave 2 U6), which gives the planner up to planner work and has entered
   * `enterPlannerTurn` itself. Every other planner call claims the planner for work (`claimPlannerForWork`), which
   * makes the turns on it give way. Never part of the request; meaningless off the planner role.
   */
  yieldToPlannerWork?: boolean;
}

/**
 * Each observation contains the phase that just settled, including failures.
 * Metadata and tokenization run in parallel, so their durations overlap.
 * Headers are not the first answer token: the server may still be reading.
 */
export interface BrainChatTiming {
  readonly metadataReadMs?: number;
  readonly tokenizeMs?: number;
  readonly budgetWaitMs?: number;
  readonly completionHeadersMs?: number;
}

export interface BrainChatProgress {
  /** Streamed pieces of answer so far, about one token each. */
  readonly pieces: number;
  /** True while the brain has sent only keep-alives: it is still reading the prompt. */
  readonly reading: boolean;
  /** Streamed pieces of reasoning so far; always 0 on a model that does not think. */
  readonly thinkingPieces?: number;
  /**
   * THE NEWEST REASONING, AS IT STREAMS (owner, 2026-11-16: "its okay to show if possible the aucal thoughts and
   * processes firing off"). The last `BRAIN_THINKING_WINDOW_CHARS` characters of `reasoning_content` so far, never
   * more; "" on a model that does not think (the 4B chat brain, Qwen3-4B-Instruct-2507, has no thinking mode and
   * streams none). Live observation only: no caller may put it in an artifact, a receipt or an accepted record. The
   * whole reasoning is recorded where it always was, on the room pass (`BrainChatResult.reasoning`).
   */
  readonly thinkingText?: string;
  /** Every reasoning character streamed so far, of which `thinkingText` is the newest window. */
  readonly thinkingChars?: number;
  /** The provisional answer so far, without its reasoning. */
  readonly answerText?: string;
  /** The existing endpoint's recorded model identity, when its props provide it. */
  readonly model?: string | null;
}

/** How an answer stopped short: the token budget ran out, or the stream ended without its `[DONE]`. */
export type BrainTruncation = "length" | "no-done";

export interface BrainChatResult {
  readonly text: string;
  readonly role: BrainRole;
  readonly endpoint: string;
  /** The endpoint's own model: the /props `model_path` basename (or /v1/models). Null when it could not be read. */
  readonly model: string | null;
  /** As the server reported it; null when it sent none. */
  readonly finishReason: string | null;
  /** Set when the answer stopped short. Raised on every role but chat, where it is recorded (see `brainChat`). */
  readonly truncated: BrainTruncation | null;
  /** `reasoning_content`, joined; null when the model wrote none. */
  readonly reasoning: string | null;
  /** The server's count when it sent one, else the streamed reasoning pieces (llama.cpp streams one token a piece). */
  readonly reasoningTokens: number;
  /** The prompt as the call's reservation counted it (the server's /tokenize, with the template framing). Observation only. */
  readonly promptTokens?: number;
  /**
   * THE SERVER'S OWN COUNTS, AS IT SENT THEM (gap analysis P8, 2026-11-25). Its OpenAI-compatible `usage`, and
   * llama-server's `timings` (the stream's last event carries them). Null when the server sent none: llama-server sends
   * `usage` on a stream only when asked (`stream_options.include_usage`), which no request here does, while it sends
   * `timings` on every completion (b9864). Observation only; the room pass records them, nothing decides from them.
   */
  readonly usage?: BrainServerUsage | null;
  readonly timings?: BrainServerTimings | null;
}

/** The server's `usage` for one completion: each count as sent, null where it sent none. */
export interface BrainServerUsage {
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  /** `prompt_tokens_details.cached_tokens`: prompt tokens the server reused from its cache. */
  readonly cachedTokens: number | null;
}

/**
 * llama-server's `timings` for one completion, as sent, renamed only. `promptN` is the prompt tokens it read for this
 * call and `cacheN` those it reused from its cache (so the whole prompt is the two together); `predictedN` the tokens it
 * wrote. `draftN` and `draftNAccepted` are sent only when speculative decoding ran. Null where a field was not sent.
 */
export interface BrainServerTimings {
  readonly cacheN: number | null;
  readonly promptN: number | null;
  readonly promptMs: number | null;
  readonly promptPerTokenMs: number | null;
  readonly promptPerSecond: number | null;
  readonly predictedN: number | null;
  readonly predictedMs: number | null;
  readonly predictedPerTokenMs: number | null;
  readonly predictedPerSecond: number | null;
  readonly draftN: number | null;
  readonly draftNAccepted: number | null;
}

/*
 * EACH BRAIN'S CONTEXT IS ONE SHARED CACHE (2026-09-03). llama-server starts
 * with `kv_unified = true`: the 4B's four slots draw on ONE KV cache of `-c`
 * tokens (16384 in brain-server.sh), so what has to fit is the SUM of every
 * in-flight call's prompt AND answer, not each call on its own. Measured on
 * Current Between Us: nine scene writers at about 2,700 prompt tokens plus a
 * 1,400-token answer, four at a time beside the owner's casting click,
 * overflowed it; eight of nine scenes came back "Context size has been
 * exceeded" after 117 s each and the board had four panels.
 *
 * So every call reserves its tokens here first and WAITS for room, the way
 * the GPU guardian waits for VRAM. Nothing is refused for being queued; only a
 * call that cannot fit even alone fails, loud, with the numbers. The context
 * is read from the server's /props once and the prompt is counted by the
 * server's own /tokenize, so nothing here is a guess about the tokenizer;
 * the fallbacks (16384; a character-per-three-tokens estimate) only stand in
 * when the brain cannot be asked.
 *
 * PER ENDPOINT since the roles (2026-09-24): the planner's 65,536-token
 * context is its own, and a 35B call measured against the 4B's 16,384 would
 * be refused for nothing (design §3.1). The budgets are keyed by URL, so a
 * reader pointed at the 4B shares the 4B's cache, which is what it uses.
 */
export const BRAIN_CONTEXT_FALLBACK_TOKENS = 16_384;
/** Chat-template framing per message that /tokenize on the bare content does not see, plus a margin for the answer's own framing. */
export const BRAIN_TEMPLATE_TOKENS_PER_MESSAGE = 8;
export const BRAIN_RESERVE_MARGIN_TOKENS = 64;

interface EndpointProps {
  readonly contextTokens: number;
  readonly slots: number | null;
  readonly model: string | null;
}

const propsByUrl = new Map<string, Promise<EndpointProps | null>>();

/*
 * The 4B's /props is cached for the process once it has answered, as it
 * always was: it runs for as long as the studio does, and its request
 * sequence stays what it was. EVERY OTHER ENDPOINT IS ASKED AGAIN ON EACH
 * CALL. The planner is stopped and started while Next keeps running (D6),
 * and it can come back as another GGUF or with another -c (the D12 4B
 * baseline served on the same port); a cached answer would then label every
 * later room pass with the old model and admit calls against the old
 * context -- mislabelling exactly the records that compare the two. One
 * /props read is nothing beside a multi-minute planner pass.
 */
function endpointProps(endpoint: BrainEndpoint): Promise<EndpointProps | null> {
  const cacheable = isChatServer(endpoint);
  const cached = cacheable ? propsByUrl.get(endpoint.url) : undefined;
  if (cached) return cached;
  const attempt = (async (): Promise<EndpointProps | null> => {
    try {
      const res = await fetch(`${endpoint.url}/props`, { signal: AbortSignal.timeout(2_000), cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { default_generation_settings?: { n_ctx?: unknown }; total_slots?: unknown; model_path?: unknown };
      const n = body.default_generation_settings?.n_ctx;
      if (!(typeof n === "number" && Number.isInteger(n) && n > 0)) throw new Error("no n_ctx");
      const slots = typeof body.total_slots === "number" && Number.isInteger(body.total_slots) && body.total_slots > 0 ? body.total_slots : null;
      const modelPath = typeof body.model_path === "string" ? body.model_path.trim() : "";
      const model = modelPath ? modelPath.split(/[\\/]/).pop() || null : await listedModel(endpoint);
      return { contextTokens: n, slots, model };
    } catch {
      if (cacheable) propsByUrl.delete(endpoint.url); /* ask again next time; the fallback is not knowledge */
      return null;
    }
  })();
  if (cacheable) propsByUrl.set(endpoint.url, attempt);
  return attempt;
}

/**
 * THE 4B IS CAPPED AT ITS SLOTS ON THE SPARK ONLY (2026-11-23). The cap exists for the Spark 4B's `-np 1`
 * (MEASURED_REFERENCE §8dr), which brain/brain-server.sh gives only under COCKPIT_HARDWARE_PROFILE=dgx-spark, the
 * pin the Spark's Next unit carries; this reads the same pin, at each call. Every other host's 4B runs llama.cpp's own
 * slots and is reached exactly as before: uncapped, its /props cached for the process. The RTX 5090 lane is frozen by
 * owner order, so nothing about its 4B's callers changes.
 */
export function brainSlotCapped(): boolean {
  return process.env.COCKPIT_HARDWARE_PROFILE === "dgx-spark";
}

/**
 * Forgets the 4B's cached /props, so the next call reads them again. Called by the System page's control path once it
 * has started, stopped or restarted the 4B (lib/system/services.ts): a restart can change the 4B's slot count, and on
 * the Spark the client caps the 4B at it, so a cached four-slot answer over a one-slot 4B would let a second caller
 * queue inside llama-server with its timeout running (2026-11-23). A restart made outside Next is not seen; restart
 * Next after it. Off the Spark it forgets nothing: the 4B is not capped there, and its /props stay cached, as before.
 */
export function forgetBrainProps(): void {
  if (!brainSlotCapped()) return;
  propsByUrl.delete(BRAIN_URL);
}

/*
 * The model id from /v1/models, only where /props names no model_path, and
 * never on the 4B: the chat path sends exactly the requests it always did.
 */
async function listedModel(endpoint: BrainEndpoint): Promise<string | null> {
  if (isChatServer(endpoint)) return null;
  try {
    const res = await fetch(`${endpoint.url}/v1/models`, { signal: AbortSignal.timeout(2_000), cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: { id?: unknown }[] };
    const id = body.data?.[0]?.id;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}

/** A brain's shared context, from its /props; the chat brain's when no role is named. */
export async function brainContextTokens(role: BrainRole = "chat"): Promise<number> {
  const endpoint = endpointFor(role);
  const props = await endpointProps(endpoint);
  if (props) return props.contextTokens;
  if (endpoint.fallbackContextTokens === null) throw new BrainError(endpoint.unreachable, 503, "not-running");
  return endpoint.fallbackContextTokens;
}

/**
 * How many calls a brain runs at once, from /props `total_slots`. The 4B's
 * fan-outs still use `BRAIN_SLOTS` (4) as their pool width; since the Spark
 * 4B runs `-np 1` (2026-11-23) its /props says 1, and on the Spark the
 * reservation in `reserveForCall` admits their calls one at a time. A planner
 * fan-out reads this, which is 1 at `-np 1`.
 */
export async function brainSlots(role: BrainRole = "chat"): Promise<number> {
  const endpoint = endpointFor(role);
  return (await endpointProps(endpoint))?.slots ?? endpoint.fallbackSlots;
}

/** The endpoint's own model id, as recorded on room passes; null when it cannot be read. */
export async function brainModelId(role: BrainRole = "chat"): Promise<string | null> {
  return (await endpointProps(endpointFor(role)))?.model ?? null;
}

/** The prompt's token count by the endpoint's own tokenizer; estimated at three characters a token when it cannot be asked. */
export async function brainPromptTokens(messages: readonly ChatMsg[], role: BrainRole = "chat"): Promise<number> {
  const content = messages.map((message) => message.content).join("\n");
  const framing = messages.length * BRAIN_TEMPLATE_TOKENS_PER_MESSAGE;
  try {
    const res = await fetch(`${endpointFor(role).url}/tokenize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
      body: JSON.stringify({ content }),
    });
    if (!res.ok) throw new Error(String(res.status));
    const body = (await res.json()) as { tokens?: unknown };
    if (Array.isArray(body.tokens)) return body.tokens.length + framing;
    throw new Error("no tokens");
  } catch {
    return Math.ceil(content.length / 3) + framing;
  }
}

/** The timeout a call gets when its caller names none: fixed on the chat role, scaled with the budget elsewhere. */
export function brainCallTimeoutMs(role: BrainRole, promptTokens: number, maxTokens: number): number {
  const rate = endpointFor(role).rate;
  if (!rate) return DEFAULT_TIMEOUT_MS;
  return DEFAULT_TIMEOUT_MS + Math.ceil(promptTokens * rate.promptMs + maxTokens * rate.answerMs);
}

interface EndpointBudget {
  tokens: number;
  calls: number;
  readonly waiters: (() => void)[];
}

const budgets = new Map<string, EndpointBudget>();

function budgetFor(url: string): EndpointBudget {
  let budget = budgets.get(url);
  if (!budget) {
    budget = { tokens: 0, calls: 0, waiters: [] };
    budgets.set(url, budget);
  }
  return budget;
}

/** What a brain's budget holds right now; read by /system and by the tests. The chat brain's when no role is named. */
export function brainBudgetSnapshot(role: BrainRole = "chat"): { readonly inFlightTokens: number; readonly waiting: number } {
  const budget = budgetFor(endpointFor(role).url);
  return { inFlightTokens: budget.tokens, waiting: budget.waiters.length };
}

/**
 * Reserve `cost` tokens of an endpoint's shared context, waiting for room.
 * Returns the release. Throws when the call could never fit, naming the
 * numbers. `slotCap` also bounds the calls in flight: at `-np 1` a second
 * call would sit inside the planner (or, since 2026-11-23, the Spark 4B)
 * sending nothing, and Node's fetch drops a silent connection at 300 s, so it
 * waits here instead, where waiting is free.
 *
 * THE CALLER'S SIGNAL ENDS THE WAIT (step 3 review, 2026-11-24). The wait
 * used to ignore it: a cancelled planning job, or a Director turn its deadline
 * had stopped, stayed queued until the calls ahead of it released the slot,
 * and only then failed at its fetch. Now an abort removes the waiter at once
 * and throws the fetch path's own cancellation (499), so callers read one
 * error for both. Nothing is reserved and nothing is sent. A call that
 * finds room never waits and is admitted exactly as before.
 */
export async function reserveBrainTokens(
  cost: number,
  context: number,
  what: string,
  url: string = BRAIN_URL,
  slotCap: number | null = null,
  noun = "the brain",
  onWait?: () => void,
  signal?: AbortSignal,
): Promise<() => void> {
  if (cost > context) {
    throw new BrainError(
      `${what} needs ${cost} tokens of context (prompt plus answer) and ${noun} has ${context} in all; shorten what it is given.`,
      413,
    );
  }
  const budget = budgetFor(url);
  while (budget.tokens + cost > context || (slotCap !== null && budget.calls >= slotCap)) {
    if (signal?.aborted) throw new BrainError("The call was cancelled.", 499);
    try { onWait?.(); } catch { /* observation never changes admission */ }
    await new Promise<void>((resolve, reject) => {
      const wake = () => { signal?.removeEventListener("abort", cancel); resolve(); };
      const cancel = () => {
        const index = budget.waiters.indexOf(wake);
        if (index >= 0) budget.waiters.splice(index, 1);
        reject(new BrainError("The call was cancelled.", 499));
      };
      budget.waiters.push(wake);
      signal?.addEventListener("abort", cancel, { once: true });
      /* An observer may have aborted it from inside onWait. */
      if (signal?.aborted) cancel();
    });
  }
  budget.tokens += cost;
  budget.calls += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    budget.tokens -= cost;
    budget.calls -= 1;
    const woken = budget.waiters.splice(0, budget.waiters.length);
    for (const wake of woken) wake();
  };
}

interface Reservation {
  readonly release: () => void;
  readonly props: EndpointProps | null;
  readonly promptTokens: number;
}

function observeBrainOperation<T>(
  onTiming: BrainChatOptions["onTiming"],
  phase: keyof BrainChatTiming,
  operation: () => Promise<T>,
): Promise<T> {
  if (!onTiming) return operation();
  const started = performance.now();
  const report = () => {
    try { onTiming({ [phase]: Math.max(0, performance.now() - started) }); } catch { /* observation never changes an answer */ }
  };
  return operation().then(
    (value) => { report(); return value; },
    (error: unknown) => { report(); throw error; },
  );
}

async function reserveForCall(endpoint: BrainEndpoint, messages: readonly ChatMsg[], maxTokens: number, onTiming?: BrainChatOptions["onTiming"], onCapacityWait?: BrainChatOptions["onCapacityWait"], signal?: AbortSignal): Promise<Reservation> {
  const [props, prompt] = await Promise.all([
    observeBrainOperation(onTiming, "metadataReadMs", () => endpointProps(endpoint)),
    observeBrainOperation(onTiming, "tokenizeMs", () => brainPromptTokens(messages, endpoint.role)),
  ]);
  const context = props?.contextTokens ?? endpoint.fallbackContextTokens;
  if (context === null) throw new BrainError(endpoint.unreachable, 503, "not-running");
  /*
   * EVERY ENDPOINT IS CAPPED AT ITS OWN SLOTS, the 4B too ON THE SPARK since 2026-11-23 (`brainSlotCapped`). There the
   * 4B runs `-np 1` (MEASURED_REFERENCE §8dr), and a call past its slots would queue INSIDE llama-server with its
   * timeout already running: a Director turn behind a story proposal could spend its 180 s there. Here it waits for a
   * slot first, as a planner call does, its wait is reported (`budgetWaitMs`, `onCapacityWait`), and its timeout starts
   * only once it holds one. At four slots up to four calls still run at once, as before; a fifth now waits here, not in
   * the server. A 4B whose /props did not answer is not capped, as before: its slot count is not known. Off the Spark
   * the 4B is never capped, whatever its /props say, exactly as before.
   */
  const slotCap = isChatServer(endpoint) ? (brainSlotCapped() ? props?.slots ?? null : null) : props?.slots ?? endpoint.fallbackSlots;
  const callNoun = endpoint.noun === "the brain" ? "A brain call" : `A call to ${endpoint.noun}`;
  const release = await observeBrainOperation(onTiming, "budgetWaitMs", () => reserveBrainTokens(
    prompt + maxTokens + BRAIN_RESERVE_MARGIN_TOKENS,
    context,
    `${callNoun} of ${prompt} prompt tokens and a ${maxTokens}-token answer`,
    endpoint.url,
    slotCap,
    endpoint.noun,
    onCapacityWait,
    signal,
  ));
  return { release, props, promptTokens: prompt };
}

interface ParsedCompletion {
  readonly text: string | undefined;
  readonly reasoning: string;
  readonly reasoningPieces: number;
  readonly reportedReasoningTokens: number | null;
  readonly finishReason: string | null;
  readonly streamed: boolean;
  readonly sawDone: boolean;
  /** llama-server's own `timings` for this completion, as sent; null when the server sent none. */
  readonly timings: LlamaTimings | null;
  readonly usage: BrainServerUsage | null;
}

/** llama-server's per-completion timings (its OpenAI-compatible answer carries them on the body or the stream's last event). */
interface LlamaTimings {
  readonly cache_n?: unknown;
  readonly prompt_n?: unknown;
  readonly prompt_ms?: unknown;
  readonly prompt_per_token_ms?: unknown;
  readonly prompt_per_second?: unknown;
  readonly predicted_n?: unknown;
  readonly predicted_ms?: unknown;
  readonly predicted_per_token_ms?: unknown;
  readonly predicted_per_second?: unknown;
  readonly draft_n?: unknown;
  readonly draft_n_accepted?: unknown;
}

interface CompletionChoice {
  delta?: { content?: string | null; reasoning_content?: string | null };
  message?: { content?: string; reasoning_content?: string | null };
  finish_reason?: string | null;
}

interface CompletionUsage {
  prompt_tokens?: unknown;
  completion_tokens?: unknown;
  prompt_tokens_details?: { cached_tokens?: unknown };
  completion_tokens_details?: { reasoning_tokens?: unknown };
}

const finiteOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

function usageOf(usage: CompletionUsage | undefined): ParsedCompletion["usage"] {
  if (!usage) return null;
  return {
    promptTokens: finiteOrNull(usage.prompt_tokens),
    completionTokens: finiteOrNull(usage.completion_tokens),
    cachedTokens: finiteOrNull(usage.prompt_tokens_details?.cached_tokens),
  };
}

/** The server's timings as the result carries them: each field as sent, renamed, null where absent. */
function serverTimingsOf(timings: LlamaTimings | null): BrainServerTimings | null {
  if (!timings) return null;
  return {
    cacheN: finiteOrNull(timings.cache_n),
    promptN: finiteOrNull(timings.prompt_n),
    promptMs: finiteOrNull(timings.prompt_ms),
    promptPerTokenMs: finiteOrNull(timings.prompt_per_token_ms),
    promptPerSecond: finiteOrNull(timings.prompt_per_second),
    predictedN: finiteOrNull(timings.predicted_n),
    predictedMs: finiteOrNull(timings.predicted_ms),
    predictedPerTokenMs: finiteOrNull(timings.predicted_per_token_ms),
    predictedPerSecond: finiteOrNull(timings.predicted_per_second),
    draftN: finiteOrNull(timings.draft_n),
    draftNAccepted: finiteOrNull(timings.draft_n_accepted),
  };
}

/**
 * BRAIN TIMINGS, MEASURE-ONLY (2026-11-24). Every completion's own speed, as
 * llama-server reports it: prompt tokens read per second and tokens written per
 * second, for the 35B planner and the 4B alike, as one `brain.timings` trace.
 * Nothing reads it to decide anything. It is what tells a Director answer
 * written beside a render from one written at idle; nothing recorded either
 * rate before (room_passes keeps the call's milliseconds and characters). A
 * response without timings is traced as such, never estimated.
 */
function recordBrainTimings(
  endpoint: { readonly role: BrainRole; readonly url: string },
  model: string | null,
  timings: LlamaTimings | null,
  usage: ParsedCompletion["usage"],
  finishReason: string | null,
): void {
  try {
    const t = {
      promptN: finiteOrNull(timings?.prompt_n),
      promptMs: finiteOrNull(timings?.prompt_ms),
      promptPerSecond: finiteOrNull(timings?.prompt_per_second),
      predictedN: finiteOrNull(timings?.predicted_n),
      predictedMs: finiteOrNull(timings?.predicted_ms),
      predictedPerSecond: finiteOrNull(timings?.predicted_per_second),
    };
    const rate = (value: number | null): string => (value === null ? "unreported" : `${value.toFixed(1)} tok/s`);
    const who = `${endpoint.role} brain${model ? ` (${model})` : ""}`;
    emitTrace({
      source: "model",
      kind: "brain.timings",
      level: "info",
      path: ["brain", endpoint.role],
      message: timings
        ? `${who}: read ${t.promptN ?? "?"} prompt tokens at ${rate(t.promptPerSecond)}, wrote ${t.predictedN ?? "?"} at ${rate(t.predictedPerSecond)}.`
        : `${who}: the server sent no timings for this completion.`,
      meta: {
        role: endpoint.role, endpoint: endpoint.url, model, timingsPresent: timings !== null, ...t,
        promptTokens: usage?.promptTokens ?? null, completionTokens: usage?.completionTokens ?? null, finishReason,
      },
    });
  } catch {
    /* a measurement never breaks an answer */
  }
}

/** The last stream event that carried `timings` (and its `usage`), from the tail of a piped stream. */
function timingsInStreamTail(tail: string): { readonly timings: LlamaTimings | null; readonly usage: ParsedCompletion["usage"]; readonly finishReason: string | null } {
  let timings: LlamaTimings | null = null;
  let usage: ParsedCompletion["usage"] = null;
  let finishReason: string | null = null;
  for (const line of tail.split("\n")) {
    const data = line.startsWith("data:") ? line.slice(5).trim() : "";
    if (!data || data === "[DONE]") continue;
    try {
      const chunk = JSON.parse(data) as { timings?: LlamaTimings; usage?: CompletionUsage; choices?: CompletionChoice[] };
      if (chunk.timings && typeof chunk.timings === "object") timings = chunk.timings;
      if (chunk.usage) usage = usageOf(chunk.usage);
      if (chunk.choices?.[0]?.finish_reason) finishReason = chunk.choices[0].finish_reason ?? null;
    } catch {
      /* the tail can start mid-event */
    }
  }
  return { timings, usage, finishReason };
}

function reportedReasoning(usage: CompletionUsage | undefined): number | null {
  const n = usage?.completion_tokens_details?.reasoning_tokens;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/**
 * A completion body read whole: an OpenAI-style `data:` stream joined, or a
 * plain JSON answer. The answer and the reasoning are kept apart, and the
 * finish is kept so a caller can tell a finished answer from one that ran out.
 * An error event is thrown as the brain's own words.
 */
function parseCompletion(raw: string, cut: { readonly tolerateCutTail: boolean; readonly forceStream?: boolean } = { tolerateCutTail: false }): ParsedCompletion {
  /* A stream may open with ":" keep-alive comments while the brain reads a long prompt (measured on the Spark, 2026-09-15). */
  if (!cut.forceStream && !/^(data:|:)/m.test(raw.trimStart())) {
    const body = JSON.parse(raw) as { choices?: CompletionChoice[]; usage?: CompletionUsage; timings?: LlamaTimings };
    const choice = body.choices?.[0];
    const reasoning = choice?.message?.reasoning_content ?? "";
    return {
      text: choice?.message?.content,
      reasoning,
      reasoningPieces: 0,
      reportedReasoningTokens: reportedReasoning(body.usage),
      finishReason: choice?.finish_reason ?? null,
      streamed: false,
      sawDone: false,
      timings: body.timings && typeof body.timings === "object" ? body.timings : null,
      usage: usageOf(body.usage),
    };
  }
  let text = "";
  let reasoning = "";
  let reasoningPieces = 0;
  let reportedReasoningTokens: number | null = null;
  let finishReason: string | null = null;
  let sawDone = false;
  let timings: LlamaTimings | null = null;
  let usage: ParsedCompletion["usage"] = null;
  const lines = raw.split("\n");
  /* The last line is unterminated when the body ended without its closing newline: where a connection cut mid-line leaves it. */
  const openTail = raw.endsWith("\n") ? -1 : lines.length - 1;
  for (const [index, line] of lines.entries()) {
    const data = line.startsWith("data:") ? line.slice(5).trim() : "";
    if (!data) continue;
    if (data === "[DONE]") {
      sawDone = true;
      continue;
    }
    let chunk: { choices?: CompletionChoice[]; usage?: CompletionUsage; timings?: LlamaTimings; error?: { message?: string } };
    try {
      chunk = JSON.parse(data) as typeof chunk;
    } catch (error) {
      /*
       * Half an event at the very end is a stream that was cut, not a brain
       * that wrote garbage: dropped, so the missing [DONE] reports it as
       * truncated. A malformed line anywhere else still throws.
       */
      if (cut.tolerateCutTail && index === openTail) continue;
      throw error;
    }
    if (chunk.error) throw new BrainError(`Brain error: ${chunk.error.message ?? "unknown"}`, 502);
    const choice = chunk.choices?.[0];
    text += choice?.delta?.content ?? "";
    const thought = choice?.delta?.reasoning_content ?? "";
    if (thought) {
      reasoning += thought;
      reasoningPieces += 1;
    }
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    reportedReasoningTokens = reportedReasoning(chunk.usage) ?? reportedReasoningTokens;
    if (chunk.timings && typeof chunk.timings === "object") timings = chunk.timings;
    if (chunk.usage) usage = usageOf(chunk.usage);
  }
  return { text, reasoning, reasoningPieces, reportedReasoningTokens, finishReason, streamed: true, sawDone, timings, usage };
}

/**
 * How much of the newest reasoning live progress carries: about the last minute and a half of the planner's thinking
 * at the CPU planner's 10.6 tok/s. (Note 2026-11-23: on the GPU planner's ~51 tok/s it is about the last 20 s.)
 */
export const BRAIN_THINKING_WINDOW_CHARS = 4_000;

/**
 * The reasoning window after one more streamed piece: the newest `max` characters, never more. A cut that would
 * start the window on the second half of a surrogate pair drops that half, so the window is always whole text.
 */
export function appendThinkingWindow(window: string, piece: string, max = BRAIN_THINKING_WINDOW_CHARS): string {
  const joined = window + piece;
  if (joined.length <= max) return joined;
  const kept = joined.slice(joined.length - max);
  const first = kept.charCodeAt(0);
  return first >= 0xdc00 && first <= 0xdfff ? kept.slice(1) : kept;
}

/** The whole streamed body, reporting pieces of answer (and of reasoning) as they land. */
async function streamedBody(body: ReadableStream<Uint8Array>, onProgress: (progress: BrainChatProgress) => void): Promise<string> {
  const { raw, error } = await bodyKeepingPartial(body, onProgress);
  if (error !== null) throw error;
  return raw;
}

/**
 * The body as far as it arrived, and the error that stopped it, if one did.
 * A connection that drops mid-answer (the server killed, a socket reset)
 * rejects the read; keeping what came before is what lets that be reported
 * as a truncation carrying its record, rather than as a bare network error.
 */
async function bodyKeepingPartial(
  body: ReadableStream<Uint8Array>,
  onProgress: ((progress: BrainChatProgress) => void) | undefined,
): Promise<{ raw: string; error: unknown }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let raw = "";
  let scanned = 0;
  let pieces = 0;
  let thinkingPieces = 0;
  let thinkingText = "";
  let thinkingChars = 0;
  let answerText = "";
  for (;;) {
    let step: ReadableStreamReadResult<Uint8Array>;
    try {
      step = await reader.read();
    } catch (error) {
      return { raw: raw + decoder.decode(), error: error ?? new Error("the body read failed") };
    }
    const { done, value } = step;
    if (done) break;
    raw += decoder.decode(value, { stream: true });
    /* Count whole lines only: a chunk can end mid-line. */
    const end = raw.lastIndexOf("\n") + 1;
    if (end > scanned) {
      const lines = raw.slice(scanned, end).split("\n").filter((line) => line.startsWith("data:"));
      for (const line of lines) {
        try {
          const chunk = JSON.parse(line.slice(5).trim()) as { choices?: CompletionChoice[] };
          const delta = chunk.choices?.[0]?.delta;
          if (delta?.content) { pieces += 1; answerText += delta.content; }
          if (delta?.reasoning_content) {
            thinkingPieces += 1;
            thinkingChars += delta.reasoning_content.length;
            thinkingText = appendThinkingWindow(thinkingText, delta.reasoning_content);
          }
        } catch { /* [DONE] and malformed events are judged by the completion parser. */ }
      }
      scanned = end;
    }
    try {
      /* A reasoning model thinks before it answers; thinking is not reading the prompt. */
      onProgress?.({ pieces, reading: pieces === 0 && thinkingPieces === 0, thinkingPieces, thinkingText, thinkingChars, answerText });
    } catch {
      /* a status window never breaks the answer */
    }
  }
  return { raw: raw + decoder.decode(), error: null };
}

function truncationOf(parsed: ParsedCompletion): BrainTruncation | null {
  if (parsed.finishReason === "length") return "length";
  if (parsed.streamed && !parsed.sawDone) return "no-done";
  return null;
}

function truncatedMessage(endpoint: BrainEndpoint, truncation: BrainTruncation, maxTokens: number): string {
  const noun = endpoint.noun.charAt(0).toUpperCase() + endpoint.noun.slice(1);
  return truncation === "length"
    ? `${noun} ran out of its ${maxTokens}-token budget (thinking and answer together) before finishing, so its partial answer was not used.`
    : `${noun}'s answer broke off: the stream ended without [DONE], so its partial answer was not used.`;
}

/**
 * One completion, with everything the brain said about it: the answer, the
 * reasoning apart from it, the finish and the model.
 *
 * TRUNCATION IS VISIBLE (design §3.6, B1). A `finish_reason` of "length", or
 * a stream that ends without `[DONE]`, is raised as `BrainError` code
 * "truncated" on the planner, reader and critic roles: a partial answer is
 * never parsed as if it were whole. The CHAT role records the truncation on
 * the result and returns the text as it always has, because its callers were
 * built on that: the Advisor's prose is shown as written, and the JSON passes
 * already reject a cut answer at their own parse and retry or say why. Turning
 * those into errors would change every 4B flow at once. The flag is on the
 * result, and a call made inside a room pass records it (room_passes
 * `truncated`); a caller of plain `brainChat` receives only the text, so its
 * cut answers are recorded nowhere, exactly as before the roles.
 *
 * PLANNER WORK COMES BEFORE A DIRECTOR TURN, AND A STOP BEFORE BOTH (wave 2
 * U6). A planner call that is not a Director turn (`yieldToPlannerWork`)
 * claims the planner before it reserves, so every Director turn on it gives
 * way at once (`planner-yield.ts`). When the planner is stopped under it (the
 * guardian's release for a render, the System page), the call is ended at
 * once and fails as "not running" with the stop's own plain words, and a call
 * made while a stop is under way fails the same way without being sent: a
 * stream left open would hold the dying server. The chat brain's calls, and
 * every request body, are unchanged.
 */
export async function brainChatResult(messages: ChatMsg[], opts: BrainChatOptions = {}): Promise<BrainChatResult> {
  const endpoint = endpointFor(opts.role ?? "chat");
  if (endpoint.role !== "planner" || opts.yieldToPlannerWork) return completion(endpoint, messages, opts);
  const ended = new AbortController();
  const stopped: { words: string | null } = { words: null };
  const work = claimPlannerForWork((words) => { stopped.words = words; ended.abort(); });
  if (!work.entered) throw new BrainError(work.words, 503, "not-running");
  try {
    return await completion(endpoint, messages, { ...opts, signal: opts.signal ? AbortSignal.any([opts.signal, ended.signal]) : ended.signal });
  } catch (error) {
    if (stopped.words !== null) throw new BrainError(stopped.words, 503, "not-running", error instanceof BrainError ? error.result : null);
    throw error;
  } finally {
    work.leave();
  }
}

async function completion(endpoint: BrainEndpoint, messages: ChatMsg[], opts: BrainChatOptions): Promise<BrainChatResult> {
  const maxTokens = opts.maxTokens ?? 600;
  const { release, props, promptTokens } = await reserveForCall(endpoint, messages, maxTokens, opts.onTiming, opts.onCapacityWait, opts.signal);
  /* The timeout starts HERE, once the call holds its tokens and its slot: a wait for capacity never spends it. */
  const timeoutMs = opts.timeoutMs ?? brainCallTimeoutMs(endpoint.role, promptTokens, maxTokens);
  const chatServer = isChatServer(endpoint);
  try {
    let res: Response;
    try {
      res = await observeBrainOperation(opts.onTiming, "completionHeadersMs", () => fetch(`${endpoint.url}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: opts.signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), opts.signal]) : AbortSignal.timeout(timeoutMs),
        cache: "no-store",
        /*
         * STREAMED, ALWAYS (2026-09-15). A non-streamed completion sends no
         * headers until the whole answer is written, and Node's fetch gives up
         * on headers after 300 seconds whatever `timeoutMs` says: on the DGX
         * Spark's CPU brain three direction options died at 300,940 ms,
         * 300,941 ms and 301,033 ms as "Cannot reach the local brain" while the
         * brain was still writing. A stream answers its headers at once, so
         * only `timeoutMs` bounds the call. The planner's thinking streams as
         * `reasoning_content`, so a long think keeps the connection talking.
         */
        body: JSON.stringify({
          /* The 4B keeps the name it was always sent; another server is sent its own id. llama-server serves one model either way. */
          model: chatServer ? "cockpit-brain" : props?.model ?? `cockpit-${endpoint.role}`,
          messages,
          max_tokens: maxTokens,
          temperature: opts.temperature ?? 0.7,
          stream: true,
          ...(opts.seed !== undefined ? { seed: opts.seed } : {}),
          ...(opts.jsonSchema !== undefined
            ? { response_format: { type: "json_object", schema: opts.jsonSchema } }
            : opts.json ? { response_format: { type: "json_object" } } : {}),
          ...(endpoint.role === "planner" && !chatServer && opts.thinking !== undefined
            ? { chat_template_kwargs: { enable_thinking: opts.thinking } }
            : {}),
        }),
      }));
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new BrainError(`Brain did not answer within ${timeoutMs}ms.`, 504);
      }
      if (opts.signal?.aborted) throw new BrainError("The call was cancelled.", 499);
      throw new BrainError(endpoint.unreachable, 503, "not-running");
    }
    if (!res.ok) {
      throw new BrainError(`Brain error ${res.status}: ${await res.text()}`, 502);
    }
    const progress = opts.onProgress ? (value: BrainChatProgress) => opts.onProgress?.({ ...value, model: props?.model ?? null }) : undefined;
    try { progress?.({ pieces: 0, reading: true, thinkingPieces: 0, thinkingText: "", thinkingChars: 0, answerText: "" }); } catch { /* observation never changes an answer */ }
    let parsed: ParsedCompletion;
    try {
      if (endpoint.role === "chat") {
        /* Read exactly as before the roles: a body that breaks off is "broke off" below, never a partial answer. */
        parsed = parseCompletion(progress && res.body ? await streamedBody(res.body, progress) : await res.text());
      } else {
        /*
         * EVERY ROLE THAT RAISES A TRUNCATION READS THE BODY ITSELF, so a cut
         * is one: a connection dropped mid-line (the server killed, a reset)
         * leaves half an event and a read error, not a clean line boundary.
         * What arrived is parsed without its unfinished last line, the
         * missing [DONE] marks it "no-done", and it is raised below as
         * truncated WITH its record. Measured by the review probe: before
         * this, those cases came back code null, "the brain's answer broke
         * off", and the room pass lost the flag and the reasoning so far.
         */
        const { raw, error } = res.body ? await bodyKeepingPartial(res.body, progress) : { raw: await res.text(), error: null };
        if (error instanceof Error && error.name === "TimeoutError") throw error;
        parsed = parseCompletion(raw, { tolerateCutTail: true, forceStream: error !== null || raw.trim() === "" });
      }
    } catch (error) {
      if (error instanceof BrainError) throw error;
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new BrainError(`Brain did not answer within ${timeoutMs}ms.`, 504);
      }
      /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
      console.error("The brain's answer broke off", error);
      throw new BrainError("The brain's answer broke off.", 502);
    }
    /* Off the reply's path: written on a later turn of the event loop, so it cannot delay the answer. */
    const measured = { model: props?.model ?? null, timings: parsed.timings, usage: parsed.usage, finishReason: parsed.finishReason };
    setImmediate(() => recordBrainTimings(endpoint, measured.model, measured.timings, measured.usage, measured.finishReason));
    const truncated = truncationOf(parsed);
    const result: BrainChatResult = {
      text: parsed.text ?? "",
      role: endpoint.role,
      endpoint: endpoint.url,
      model: props?.model ?? null,
      finishReason: parsed.finishReason,
      truncated,
      reasoning: parsed.reasoning || null,
      reasoningTokens: parsed.reportedReasoningTokens ?? parsed.reasoningPieces,
      promptTokens,
      usage: parsed.usage,
      timings: serverTimingsOf(parsed.timings),
    };
    if (truncated && endpoint.role !== "chat") {
      throw new BrainError(truncatedMessage(endpoint, truncated, maxTokens), 502, "truncated", result);
    }
    if (!parsed.text) throw new BrainError("Brain returned an empty completion.", 502, null, result);
    try {
      opts.onResult?.(result);
    } catch {
      /* a recorder never breaks the answer */
    }
    return result;
  } finally {
    release();
  }
}

/** One-shot completion; returns the assistant text. `brainChatResult` has the rest. */
export async function brainChat(
  messages: ChatMsg[],
  opts: BrainChatOptions = {},
): Promise<string> {
  return (await brainChatResult(messages, opts)).text;
}

/**
 * Streaming completion: returns the upstream SSE Response so routes can pipe
 * it straight to the browser (llama.cpp streams OpenAI-style `data:` chunks).
 * The reservation is held until the stream ends or is cancelled. The chat
 * brain only: a browser pipe has no place to raise a truncation.
 */
export async function brainChatStream(
  messages: ChatMsg[],
  opts: Omit<BrainChatOptions, "json" | "jsonSchema" | "role" | "thinking" | "onResult"> = {},
): Promise<Response> {
  const endpoint = endpointFor("chat");
  const maxTokens = opts.maxTokens ?? 700;
  const { release } = await reserveForCall(endpoint, messages, maxTokens, opts.onTiming, opts.onCapacityWait);
  let res: Response;
  try {
    res = await observeBrainOperation(opts.onTiming, "completionHeadersMs", () => fetch(`${endpoint.url}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // No overall timeout: tokens trickle for a while on CPU. Connect errors
      // still throw immediately below.
      cache: "no-store",
      body: JSON.stringify({
        model: "cockpit-brain",
        messages,
        max_tokens: maxTokens,
        temperature: opts.temperature ?? 0.7,
        stream: true,
      }),
    }));
  } catch {
    release();
    throw new BrainError(endpoint.unreachable, 503, "not-running");
  }
  if (!res.ok || !res.body) {
    release();
    throw new BrainError(`Brain error ${res.status}: ${await res.text()}`, 502);
  }
  /* The reservation follows the body: released when it ends, errors, or the browser cancels it. */
  const upstream = res.body.getReader();
  /* The stream's last events, read beside the pipe for `brain.timings`; the bytes the browser gets are untouched. */
  const decoder = new TextDecoder();
  let tail = "";
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await upstream.read();
        if (done) {
          release();
          controller.close();
          const rest = tail + decoder.decode();
          /* Off the stream's path, like the completion's. */
          setImmediate(() => {
            const last = timingsInStreamTail(rest);
            recordBrainTimings(endpoint, null, last.timings, last.usage, last.finishReason);
          });
          return;
        }
        tail = (tail + decoder.decode(value, { stream: true })).slice(-16_384);
        controller.enqueue(value);
      } catch (error) {
        release();
        controller.error(error);
      }
    },
    async cancel(reason) {
      release();
      await upstream.cancel(reason);
    },
  });
  return new Response(body, { status: res.status, headers: res.headers });
}
