import "server-only";
/**
 * THE SEMANTIC SHOT INTERPRETER'S SERVER SIDE (r10 experiment, finished in r11): one schema-constrained call to the local 35B,
 * recorded in its own Room Pass and in the turn's trace, then the application's decision (`directorSemanticDecision`) against
 * the records. It reads; it never writes a Shot, a job or a decision. The route hands an `owner` decision to the existing owners.
 *
 * AVAILABILITY (owner decision 2026-11-29): the 35B is the interpreter; the 4B is not a fallback until it is measured. When the
 * 35B is not up, the turn waits (bounded) while it is being restored after renders or a planning pass holds it, and otherwise
 * says plainly that the interpreter is unavailable and why. It never answers as if a reading had been made.
 */
import { brainChat } from "@/lib/brain/client";
import { startRoomPass } from "@/lib/brain/room-pass";
import { readShotTakeRuns } from "@/lib/projects/take-stack-server";
import type { Project, Shot } from "@/lib/projects/types";
import type { DirectorConversationMessage } from "./conversation-types";
import { directorModelWindowMessages, directorUndeliveredReply } from "./first-conversation";
import { selectDirectorModel } from "./model-routing";
import { randomSeed } from "@/lib/utils";
import { directorArtistExactWords, directorSemanticDecision, directorSemanticMessages, directorSemanticSchema, directorSemanticShotRows, DIRECTOR_SEMANTIC_VERSION, parseDirectorSemanticReading,
  DIRECTOR_SEMANTIC_DESCRIPTION_REASON, DIRECTOR_STUDIO_NO_ARGS, type DirectorSemanticDecision, type DirectorSemanticEarlier, type DirectorSemanticReading, type DirectorSemanticPlanning, type DirectorStudioCapabilityLine } from "./semantic-shot-intent";
import { directorTraceNote } from "./turn-trace-hook";
import { readDirectorProductionClipAuthorizations } from "./execution-budget";
import { parseStillDirection } from "@/lib/projects/artist-still-direction";
import { motionSeedOf } from "@/lib/projects/shot-seeds";

export interface DirectorSemanticTurn {
  readonly version: typeof DIRECTOR_SEMANTIC_VERSION;
  /** "model" when the 35B read the words; "unavailable" when it could not, and nothing stood in for it. */
  readonly interpretedBy: "model" | "unavailable";
  /** Why no reading was made (unavailable), in the Studio's words. */
  readonly unavailable: string | null;
  /** How long the turn waited for the 35B, and why it waited (null when it did not). */
  readonly waited: { readonly ms: number; readonly why: string } | null;
  readonly model: string | null;
  readonly ms: number;
  readonly roomPassId: string | null;
  readonly reading: DirectorSemanticReading | null;
  readonly decision: DirectorSemanticDecision | null;
  /** r15 recheck: the new still words THIS message gives exactly (the reading's `exactWords`, verified against it), if any. */
  readonly exactWords?: string | null;
  /**
   * r15 recheck: when this turn's yes answered the Studio's own Shot question, the artist's message that question asked
   * about (from its record): its exact words are checked against it, and a proposal is drafted from it.
   */
  readonly answers?: { readonly userMessageId: string; readonly text: string } | null;
}
export interface DirectorSemanticDependencies {
  readonly brain: typeof brainChat;
  readonly select: typeof selectDirectorModel;
  /** Why the 35B is not available, and whether it is on its way back (restoring after renders, or a planning pass holds it). */
  readonly availability: () => Promise<{ readonly why: string; readonly returning: boolean }>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly waitMs: number;
}
const OWNER = "lib/director/semantic-shot-server.ts";
const RECENT_TURNS = 6;
/** How long a turn waits for the 35B on its way back before saying it is unavailable. */
export const DIRECTOR_SEMANTIC_WAIT_MS = 150_000;
async function defaultAvailability(): Promise<{ readonly why: string; readonly returning: boolean }> {
  const residency = await import("@/lib/projects/planner-residency");
  const state = residency.plannerRestoreState();
  if (state.userStopped) return { why: "the 35B planner model was stopped from the System page, and it is not restarted automatically", returning: false };
  const now = await residency.plannerTurnAvailability();
  if (now.available) return { why: "the 35B planner model is up but busy", returning: true };
  if (state.restoring) return { why: "the 35B planner model is being restored after renders", returning: true };
  /* A turn that finds the planner released by renders asks for it back (the lifecycle's own debounce and guard decide). */
  if (state.marked && now.why === "not-up") void residency.restorePlannerAfterRenders().catch(() => undefined);
  if (now.why === "planning") return { why: "a planning pass is using the 35B planner model", returning: true };
  if (now.why === "renders") return { why: `a render is using the GPU${state.marked ? "; the 35B returns when the renders finish" : ""}`, returning: false };
  if (now.why === "gpu") return { why: "other GPU work is running", returning: false };
  if (now.why === "not-configured") return { why: "the 35B planner model is not set up on this machine", returning: false };
  return { why: state.marked ? "the 35B planner model is about to be restored after renders" : "the 35B planner model is not running", returning: state.marked };
}
const DEFAULTS: DirectorSemanticDependencies = { brain: brainChat, select: selectDirectorModel, availability: defaultAvailability,
  sleep: ms => new Promise(resolve => setTimeout(resolve, ms)), waitMs: DIRECTOR_SEMANTIC_WAIT_MS };
let testDependencies: Partial<DirectorSemanticDependencies> | null = null;
/** Tests only: replace the model call, the selection and the availability reading (null restores the real ones). */
export function setDirectorSemanticForTests(overrides: Partial<DirectorSemanticDependencies> | null): void { testDependencies = overrides; }

/** What earlier turns of this conversation resolved, from the Studio's own records on the replies (never the words). */
export function directorSemanticEarlier(history: readonly DirectorConversationMessage[]): DirectorSemanticEarlier[] {
  return history.flatMap(row => {
    const semantic = row.role === "assistant" ? row.conversation?.semantic : null;
    return semantic && semantic.interpretedBy === "model" ? [{ shot: semantic.shot, operation: semantic.operation, changes: [...semantic.changes ?? []], keep: [...semantic.keep ?? []], decision: semantic.decision,
      camera: semantic.camera ?? null, pace: semantic.pace ?? null, shotId: semantic.shotId ?? null, revision: semantic.revision ?? null }] : [];
  });
}
/**
 * The Shot an earlier turn SETTLED, by the records: an owner's target, or (r15 recheck) a still revision's Shot (a Studio
 * decision carrying `revision`), found by its id so a renumbered Shot is never followed by its old number. Null otherwise.
 */
export function directorSemanticSettledShot(row: DirectorSemanticEarlier, shots: readonly Pick<Shot, "id" | "index">[]): number | null {
  if (row.decision === "owner") return row.shot;
  if (row.decision === "studio" && row.revision && row.shotId) return shots.find(shot => shot.id === row.shotId)?.index ?? null;
  return null;
}
/** r12: what this conversation noted must stay for a Shot ("Keep the opening image."), from the Studio's own records of it. */
export function directorSemanticHeldKeeps(history: readonly DirectorConversationMessage[], shotId: string): string[] {
  /* Only what was noted since that Shot's latest motion revision: a keep applies to the next revision, never forever
     (review r12, M8). */
  const since = history.findLastIndex(row => row.role === "assistant" && row.shotId === shotId && !!row.conversation?.motionCandidate);
  return [...new Set(history.slice(since + 1).flatMap(row => {
    const semantic = row.role === "assistant" ? row.conversation?.semantic : null;
    return semantic && semantic.interpretedBy === "model" && semantic.decision === "noted" && semantic.shotId === shotId ? [...semantic.keep ?? []] : [];
  }))];
}

/** r13: the latest take proposal per Shot in this conversation that no grant covers yet (by its proposal sha). */
export function directorPendingTakeProposals(history: readonly DirectorConversationMessage[], projectId: string,
  grants: () => readonly { readonly proposalSha: string }[] = () => readDirectorProductionClipAuthorizations(projectId)): Map<string, { readonly messageId: string; readonly proposalSha: string; readonly seed: number | null }> {
  const latest = new Map<string, { messageId: string; proposalSha: string; seed: number | null }>();
  for (const row of history) {
    const proposal = row.role === "assistant" && !row.conversation?.historical ? row.conversation?.motionTestProposal : null;
    if (proposal?.shotId) latest.set(proposal.shotId, { messageId: row.id, proposalSha: proposal.proposalSha, seed: proposal.seedChoice?.seed ?? proposal.source?.execution?.seed ?? null });
  }
  if (!latest.size) return latest;
  let granted: Set<string>;
  /* The ledger unreadable: nothing is offered as waiting (fail closed, review r13, L7). */
  try { granted = new Set(grants().map(row => row.proposalSha)); } catch { return new Map(); }
  for (const [shotId, row] of latest) if (granted.has(row.proposalSha)) latest.delete(shotId);
  return latest;
}

/**
 * r13: the anchor for a discussion grounded on a Shot: which Shot and where ITS OWN words place it (its accepted still
 * direction and saved motion). The Film's story stays in the pack for who and why.
 */
export function directorShotFocusAnchor(shot: Shot, planned: DirectorShotPlannedSetting | null = null): string {
  const still = (() => { try { return shot.stillDirection ? parseStillDirection(shot.stillDirection)?.exactInstruction ?? null : null; } catch { return null; } })() ?? (shot.prompt?.trim() || null);
  /* r14 (G1): where the Film's plan puts this moment, when a planning record names it. Both sources are named; a
     disagreement is said, never repaired, and the Shot's own words set its current production state. */
  const plan = planned && (planned.placeName || planned.what) ? `The Film's plan puts this moment${planned.placeName ? ` at ${JSON.stringify(planned.placeName.slice(0, 120))}` : ""}${planned.what ? ` (${JSON.stringify(planned.what.slice(0, 240))})` : ""}.` : null;
  return [`This question is about Shot ${shot.index} "${shot.label}". Where it happens comes from its own words${still ? `: ${JSON.stringify(still.slice(0, 300))}` : ""}${shot.motionPrompt?.trim() ? `; its motion: ${JSON.stringify(shot.motionPrompt.trim().slice(0, 300))}` : ""}.`,
    ...(plan ? [plan, "If the plan and the Shot's own words disagree about where it happens, say so plainly: the Shot's own still and motion words set what it is now in production. Do not repair either one."] : []),
    "Use the Film's story for who she is and why, never to move this Shot somewhere else. No one here has seen its still or clip: interpret, and say it is interpretation."].join(" ");
}
/** r14: the place and moment the Film's plan records for a Shot (its scene's planned shot), when a planning record names it. */
export interface DirectorShotPlannedSetting { readonly placeName: string | null; readonly what: string | null }
/** The Shot's planned setting from the plan in hand: its placeholder by the Shot's own plan address (`Shot.film`). */
export function directorShotPlannedSetting(shot: Shot, preview: { readonly scenes: readonly { readonly unitId: string; readonly what: string;
  readonly shots: readonly { readonly sceneId: string; readonly slot: number; readonly placeName: string; readonly placeKey: string; readonly what: string }[] }[] } | null): DirectorShotPlannedSetting | null {
  const film = shot.film;
  if (!preview || !film?.sceneId) return null;
  const scene = preview.scenes.find(row => row.unitId === film.sceneId);
  const placeholder = scene?.shots.find(row => row.sceneId === film.sceneId && row.slot === film.slot);
  if (!scene || !placeholder) return null;
  const placeName = placeholder.placeKey ? placeholder.placeName.trim() || null : null, what = placeholder.what.trim() || scene.what.trim() || null;
  return placeName || what ? { placeName, what } : null;
}

/** Read the artist's words with the 35B and decide against the records. Never throws. */
export async function directorSemanticShotTurn(input: { readonly project: Project; readonly text: string; readonly history: readonly DirectorConversationMessage[];
  readonly focusedShotId: string | null;
  /** r14: the Studio operations available in this state (their adapters), told to the reading one line each. */
  readonly capabilities?: readonly DirectorStudioCapabilityLine[]; readonly deps?: Partial<DirectorSemanticDependencies>; readonly onWaiting?: (why: string) => void;
  /** r15: a planning-phase reading (PLANNING-CONTRACTS 5.3): told the question waiting, its `studioKind` limited to that question's decisions. */
  readonly planning?: DirectorSemanticPlanning | null;
  /** The request's own signal: a person who leaves or cancels while the turn waits ends the wait (review r11, note 10). */
  readonly signal?: AbortSignal }): Promise<DirectorSemanticTurn> {
  const deps: DirectorSemanticDependencies = { ...DEFAULTS, ...testDependencies, ...input.deps };
  const started = performance.now();
  /* THE 35B OR AN HONEST ANSWER (r11): wait while it is on its way back, bounded; never stand the 4B or the old words in for it. */
  let selection = await deps.select("general").catch(() => null), waited: DirectorSemanticTurn["waited"] = null;
  if (selection?.role !== "planner") {
    const first = await deps.availability().catch(() => ({ why: "the 35B planner model's state could not be read", returning: false }));
    let why = first.why;
    if (first.returning) {
      input.onWaiting?.(why);
      directorTraceNote(() => ({ node: "scheduler", kind: "semantic.waiting", status: "waiting", owner: OWNER, label: `Waiting for the Director's interpreter: ${why}.`, data: { why, maxMs: deps.waitMs } }));
      const waitStarted = performance.now();
      while (performance.now() - waitStarted < deps.waitMs) {
        if (input.signal?.aborted) { why = "the request was cancelled while it waited for the 35B"; break; }
        await deps.sleep(3_000);
        if (input.signal?.aborted) { why = "the request was cancelled while it waited for the 35B"; break; }
        selection = await deps.select("general").catch(() => null);
        if (selection?.role === "planner") break;
        why = (await deps.availability().catch(() => ({ why, returning: true }))).why;
      }
      waited = { ms: Math.round(performance.now() - waitStarted), why: first.why };
    }
    if (selection?.role !== "planner") {
      const turn: DirectorSemanticTurn = { version: DIRECTOR_SEMANTIC_VERSION, interpretedBy: "unavailable", unavailable: why, waited, model: null, ms: performance.now() - started, roomPassId: null, reading: null, decision: null };
      directorTraceNote(() => ({ node: "intent", kind: "semantic.unavailable", status: "unavailable", owner: OWNER,
        label: `No reading of the request: ${why}. The Director says so instead of answering without one.`, data: { why, waitedMs: waited?.ms ?? 0 } }));
      return turn;
    }
    directorTraceNote(() => ({ node: "scheduler", kind: "semantic.restored", status: "ok", owner: OWNER, label: `The Director's interpreter is available after ${Math.round((waited?.ms ?? 0) / 1000)} s.`, data: { waitedMs: waited?.ms ?? 0 } }));
  }
  const pending = new Map<string, string>();
  for (const row of input.history) if (row.role === "assistant" && row.shotId && row.conversation?.motionCandidate) pending.set(row.shotId, (row.conversation.motionCandidate as { id?: string }).id ?? "");
  const waiting = new Set([...pending].filter(([shotId, candidateId]) => input.project.shots.find(shot => shot.id === shotId)?.promptAuthorship?.candidateId !== candidateId).map(([shotId]) => shotId));
  const window = directorModelWindowMessages(input.history).filter(row => !directorUndeliveredReply(row) && (row.role === "user" || row.role === "assistant")).slice(-RECENT_TURNS);
  const recent = window.map(row => ({ role: row.role as "user" | "assistant", text: row.text.slice(0, 1200) }));
  const earlier = directorSemanticEarlier(input.history);
  const focused = input.focusedShotId ? input.project.shots.find(shot => shot.id === input.focusedShotId)?.index ?? null : null;
  /* r13: take proposals shown and not yet authorized, latest per Shot (the records, never the words). */
  const pendingTakes = directorPendingTakeProposals(input.history, input.project.id);
  /* r13 demo: the conversation's state, from the records, right before the words: what the Studio's latest reply offered or
     noted, what is waiting, and the Shot the conversation is on. The model reads it; the decision still checks everything. */
  const lastStudio = [...input.history].reverse().find(row => row.role === "assistant" && row.conversation?.semantic?.interpretedBy !== "unavailable");
  const label = (shotId: string | null | undefined) => { const shot = input.project.shots.find(row => row.id === shotId); return shot ? `Shot ${shot.index} "${shot.label}"` : null; };
  const settled = earlier.map(row => directorSemanticSettledShot(row, input.project.shots)).filter((n): n is number => n !== null);
  const onShot = settled.at(-1) ?? null;
  const offered = lastStudio?.conversation?.motionTestProposal ? `a take proposal for ${label(lastStudio.conversation.motionTestProposal.shotId) ?? "a Shot"}, waiting for the filmmaker's Authorize`
    : lastStudio?.conversation?.motionCandidate ? `a revised motion instruction for ${label(lastStudio.shotId) ?? "a Shot"}, waiting for the filmmaker's Save`
    : lastStudio?.conversation?.semantic?.decision === "noted" ? `a note of what must stay for ${label(lastStudio.shotId) ?? "a Shot"}` : null;
  const waitingNow = [...[...pendingTakes.keys()].map(shotId => `a take proposal for ${label(shotId)}`), ...[...waiting].map(shotId => `a revised motion instruction for ${label(shotId)}`)].filter(row => !row.endsWith("null"));
  /* r15: in the planning phase the state is the planning question waiting, from the records (a Shot-less Film has no Shot state). */
  const state = input.planning ? input.planning.state : ["THE CONVERSATION NOW (from the Studio's records):",
    onShot !== null ? `It is about Shot ${onShot}.` : "No Shot has been settled yet.",
    offered ? `The Studio's last reply was ${offered}.` : null,
    waitingNow.length ? `Waiting for the filmmaker: ${waitingNow.join("; ")}.` : "Nothing is waiting for the filmmaker."].filter(Boolean).join(" ");
  const messages = directorSemanticMessages({ rows: directorSemanticShotRows(input.project, waiting, new Map([...pendingTakes].map(([shotId, row]) => [shotId, row.seed]))), recent, text: input.text, focusedShot: focused, earlier, state, capabilities: input.capabilities ?? [],
    planning: input.planning ?? null });
  const pass = startRoomPass({ pass: "director", projectId: input.project.id }, { brain: deps.brain });
  const unavailable = (why: string, extra: Partial<DirectorSemanticTurn> = {}): DirectorSemanticTurn => {
    directorTraceNote(() => ({ node: "intent", kind: "semantic.unavailable", status: "failed", owner: OWNER, label: `No reading of the request: ${why}.`, data: { why } }));
    return { version: DIRECTOR_SEMANTIC_VERSION, interpretedBy: "unavailable", unavailable: why, waited, model: null, ms: performance.now() - started, roomPassId: pass.id, reading: null, decision: null, ...extra };
  };
  let raw: string;
  try {
    raw = await pass.chat(messages, { role: "planner", jsonSchema: directorSemanticSchema(input.project.shots.length > 0, input.planning ? input.planning.kinds : undefined), maxTokens: 1400, temperature: 0, thinking: false });
  } catch (error) {
    pass.finish({ status: "failed", summary: "semantic shot reading: the model call failed" });
    return unavailable(`the 35B's reading failed (${error instanceof Error ? error.message.slice(0, 120) : "unknown"})`);
  }
  const model = pass.calls[0]?.brain?.model ?? null;
  const parsed = parseDirectorSemanticReading(raw);
  if ("error" in parsed) {
    pass.finish({ status: "thin", summary: `semantic shot reading unusable: ${parsed.error}` });
    return unavailable(`the 35B's reading was unusable (${parsed.error})`, { model });
  }
  let reading = parsed.reading;
  /* r16 (SET16 on 1811615: "the second shot should be wider" on a shot list was read as about a Shot): a Film with no Shots
     has no Shot or panel for a part to be about, so what it calls a shot or the board is the plan the question waiting shows. */
  /* r17 (SET17 u14, first run: "the last shot should hold longer on her face" labelled `cut`): with no Shots there are no
     clips to edit either, so a part about the cut is about the plan waiting too. */
  const planPart = (about: string | undefined) => about === "shot" || about === "board" || about === "cut";
  if (!input.project.shots.length && input.planning && reading.intent?.some(part => planPart(part.about)))
    reading = { ...reading, intent: reading.intent.map(part => planPart(part.about) ? { ...part, about: "waiting-question" as const } : part) };
  /* r16 (SET16 t05): a `requests` entry found word for word in an EARLIER artist message and not in this one is that earlier
     turn's request, listed here by mistake: it moves to `stillWanted` (verified again against the records before it is
     carried), so it is neither dropped nor said back as this message's pending request. A paraphrase stays where it is. */
  {
    const fold = (value: string) => ` ${value.toLocaleLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
    const now = fold(input.text), before = input.history.filter(row => row.role === "user").map(row => fold(row.text));
    const earlier = (reading.requests ?? []).filter(row => fold(row).trim() && !now.includes(fold(row)) && before.some(said => said.includes(fold(row))));
    if (earlier.length) reading = { ...reading, requests: (reading.requests ?? []).filter(row => !earlier.includes(row)), stillWanted: [...new Set([...(reading.stillWanted ?? []), ...earlier])] };
  }
  /* r12: A YES TO THE STUDIO'S OWN SHOT QUESTION ("Do you mean Shot 11 …? Say yes …") is that question's operation on that
     Shot, rebuilt from the Studio's record of the question (its changes, keeps, camera and pace), and the Shot counts as
     established by the conversation. Only when that question is the Studio's latest reply; the decision below still checks
     everything the operation needs. */
  /* The Studio's latest reply that was a reading of the artist (an "I can't read your message" reply is skipped: the resend
     answers the question before it; review r12, M9). */
  const lastReply = [...input.history].reverse().find(row => row.role === "assistant" && row.conversation?.semantic?.interpretedBy !== "unavailable")?.conversation?.semantic;
  const askedShot = lastReply?.shotId ? input.project.shots.find(shot => shot.id === lastReply.shotId) ?? null : null;
  const asked = lastReply?.interpretedBy === "model" && lastReply.decision === "clarify" && lastReply.reason === DIRECTOR_SEMANTIC_DESCRIPTION_REASON
    && lastReply.shot !== null && askedShot?.index === lastReply.shot
    && (lastReply.operation === "revise-motion" || lastReply.operation === "revise-still" || lastReply.operation === "variation-take" || lastReply.operation === "reproduce-take") ? lastReply : null;
  /* …and a reply the model read as an operation on exactly the Shot the question named, naming no other ("yep", "yes, slower
     though"), is the same yes (live r12: "yep" was read as variation-take on Shot 11 directly). */
  const confirmsByOperation = !!asked && reading.operation !== "confirm" && reading.shot === asked.shot && reading.shotEvidence !== "number"
    && reading.candidates.every(index => index === asked.shot)
    && (reading.operation === "revise-motion" || reading.operation === "revise-still" || reading.operation === "variation-take" || reading.operation === "reproduce-take");
  const confirmed = asked && (reading.operation === "confirm" || confirmsByOperation) ? asked : null;
  /* r15 recheck (finding 1): the yes runs the QUESTION'S OWN operation. Only a refinement keeps the model's reading: the
     same operation the question offered, read as asking something of its own rather than agreeing ("yes, slower though").
     A yes the model read as agreement, or as a different operation (the question offered revise-still and the yes was read
     as variation-take, which would draw a new take with a new seed), is the question's operation on its Shot. */
  const refinement = !!confirmed && confirmsByOperation && !reading.agreesToPending && reading.operation === confirmed.operation;
  /* r15 recheck (finding 3): the message the question asked about, from its record; its exact words are verified again here. */
  const askedMessage = confirmed?.question?.userMessageId ? input.history.find(row => row.id === confirmed.question!.userMessageId && row.role === "user") ?? null : null;
  let answers: DirectorSemanticTurn["answers"] = null;
  if (confirmed && refinement) {
    reading = { ...reading, agreesToPending: false };
    directorTraceNote(() => ({ node: "intent", kind: "semantic.confirmed", status: "ok", owner: OWNER,
      label: `The artist answered the Studio's question about Shot ${reading.shot}: ${reading.operation} on it, with this message's own request.`, data: { operation: reading.operation, shot: reading.shot, refinement: true } }));
  } else if (confirmed) {
    const operation = confirmed.operation as DirectorSemanticReading["operation"];
    const exactAsked = operation === "revise-still" && askedMessage ? directorArtistExactWords(confirmed.question?.exactWords ?? null, askedMessage.text, { keep: confirmed.keep ?? [], object: true }) : null;
    if (askedMessage) answers = { userMessageId: askedMessage.id, text: askedMessage.text };
    reading = { ...reading, agreesToPending: false, studioKind: null, operation, shot: confirmed.shot, shotEvidence: "conversation", targetWords: `Shot ${confirmed.shot}`,
      /* The artist's own words this turn still decide whether it is for now and what they decline ("yes, but not yet"). */
      candidates: [confirmed.shot!], changes: [...confirmed.changes ?? []], keep: [...confirmed.keep ?? []], mode: parsed.reading.mode, presupposes: "nothing",
      declined: [...parsed.reading.declined],
      /* Exact words come only from the asked message, verified against it again; the yes's own reading supplies none. */
      args: { ...(reading.args ?? DIRECTOR_STUDIO_NO_ARGS), exactWords: exactAsked },
      camera: (["still", "move", "unspecified"] as const).find(value => value === confirmed.camera) ?? "unspecified",
      pace: (["slower", "faster", "unspecified"] as const).find(value => value === confirmed.pace) ?? "unspecified" };
    directorTraceNote(() => ({ node: "intent", kind: "semantic.confirmed", status: "ok", owner: OWNER,
      label: `The artist said yes to the Studio's question: ${reading.operation} on Shot ${reading.shot}, with that question's recorded request${parsed.reading.operation !== "confirm" && parsed.reading.operation !== operation ? ` (the yes was read as ${parsed.reading.operation}; the question's operation runs)` : ""}.`,
      data: { operation: reading.operation, shot: reading.shot, readAs: parsed.reading.operation, exactWords: !!exactAsked } }));
  }
  /* The Room Pass keeps the model's own reading; a confirmation's rebuilt reading is the Studio's and is traced as such. */
  pass.finish({ status: "ok", summary: `semantic shot reading: ${parsed.reading.operation}${parsed.reading.shot !== null ? ` shot ${parsed.reading.shot}` : ""}`, result: { reading: parsed.reading } });
  const ms = performance.now() - started;
  directorTraceNote(() => ({ node: "intent", kind: "semantic.interpreted", status: "ok", owner: OWNER, durationMs: ms,
    label: `The model (${model ?? "planner"}) read the request as ${reading.operation}${reading.shot !== null ? ` for Shot ${reading.shot}` : ""} (${reading.mode})${reading.changes.length ? `, ${reading.changes.length} change${reading.changes.length === 1 ? "" : "s"}` : ""}${reading.keep.length ? `, ${reading.keep.length} to keep` : ""}.`,
    refs: [{ kind: "room-pass", id: pass.id, label: "the interpreter's model call" }],
    data: { operation: reading.operation, shot: reading.shot, shotEvidence: reading.shotEvidence, candidates: [...reading.candidates], mode: reading.mode,
      changes: reading.changes.length, keep: reading.keep.length, presupposes: reading.presupposes, declined: [...reading.declined], studioKind: reading.studioKind ?? null, model, ms: Math.round(ms) } }));
  const artistWords = [input.text, ...window.filter(row => row.role === "user").map(row => row.text)];
  /* The new still words this message gives exactly (only for a still revision of its own, never for a yes). */
  const exactWords = !confirmed && reading.operation === "revise-still" ? directorArtistExactWords(reading.args?.exactWords ?? null, input.text, { keep: reading.keep, object: true }) : null;
  const decided = directorSemanticDecision(reading, input.project, {
    /* An approved motion change is the Shot's accepted candidate (`promptAuthorship`), written only by the artist's save. */
    approvalRecorded: shot => !!shot.promptAuthorship?.candidateId,
    proposalRecorded: shot => input.history.some(row => row.role === "assistant" && row.shotId === shot.id && (!!row.conversation?.motionCandidate || !!row.conversation?.motionTestProposal)),
    artistWords, earlierShots: [...settled, ...(confirmed?.shot != null ? [confirmed.shot] : [])], selectedShot: focused, artistExactWords: exactWords,
  });
  /* r15 recheck (finding 2): a still revision that is a yes to the Studio's own Shot question is marked so; only that one
     turn is exempt from the see-only rule (its yes quotes no request of its own). */
  const decision: DirectorSemanticDecision = confirmed && decided.kind === "studio" && decided.revision === "still" ? { ...decided, revision: "still-confirmed" } : decided;
  directorTraceNote(() => ({ node: "intent", kind: "semantic.decided", status: decision.kind === "owner" || decision.kind === "studio" ? "ok" : decision.kind === "clarify" ? "ambiguous" : "skipped", owner: OWNER,
    label: decision.kind === "owner" ? `Validated against the records: ${decision.operation} on Shot ${decision.shot.index} (target established by ${decision.established}); the existing owner is asked.`
      : decision.kind === "clarify" ? `The Studio asks the artist: ${decision.reason}.`
      : decision.kind === "noted" ? `A preservation requirement${decision.shot ? ` for Shot ${decision.shot.index}` : ""}: noted, nothing prepared or changed.`
      : decision.kind === "studio" ? `The reading named the Studio operation ${decision.studioKind}; its adapter resolves the targets from the records and validates it before anything runs.`
      : decision.kind === "confirm" ? "A go-ahead: matched against what the Studio last offered, in its records; a typed yes authorizes nothing."
      : decision.kind === "human-only" ? "A decision only the filmmaker records (a take verdict, release approval or Mark Film Complete): said so; nothing is prepared."
      : `No Shot operation: ${decision.reason}; the conversation answers${decision.focus ? `, grounded in Shot ${decision.focus.index}` : ""}.`,
    data: { decision: decision.kind, operation: decision.kind === "owner" ? decision.operation : decision.kind === "studio" ? decision.studioKind : null,
      shot: decision.kind === "owner" ? decision.shot.index : decision.kind === "pass" ? decision.focus?.index ?? null : decision.kind === "noted" || decision.kind === "confirm" ? decision.shot?.index ?? null
        : decision.kind === "studio" && decision.revision ? decision.args.shotNumber : null,
      /* r15 journey: the Shot operation the reading chose when the decision turned it into a Studio kind (revise-still). */
      ...(decision.kind === "studio" && decision.revision ? { readAs: reading.operation } : {}),
      camera: reading.camera, pace: reading.pace,
      established: decision.kind === "owner" ? decision.established : null, checks: [...decision.checks] } }));
  return { version: DIRECTOR_SEMANTIC_VERSION, interpretedBy: "model", unavailable: null, waited, model, ms, roomPassId: pass.id, reading, decision, exactWords, answers };
}

/** A Shot's recorded motion and takes, in the Studio's words (inspect-shot). Read from the Shot and the take Runs only. */
export function directorShotTakesText(projectId: string, shot: Shot): string {
  const runs = readShotTakeRuns(projectId, shot.id).filter(run => run.kind === "clip");
  const takes = (shot.clip ? 1 : 0) + (shot.takes?.length ?? 0);
  const lines = [`Shot ${shot.index} (“${shot.label}”): ${shot.keyframe ? "it has an opening still" : "it has no opening still"}.`,
    shot.motionPrompt?.trim() ? `Its saved motion instruction: “${shot.motionPrompt.trim()}”` : "It has no saved motion instruction.",
    takes ? `It has ${takes} recorded take${takes === 1 ? "" : "s"}${shot.clip ? ", one of them current" : ""}.` : "It has no take yet.",
    ...runs.slice(0, 4).map(run => `Take Run ${run.runId.slice(0, 8)}: ${run.status}${run.seed !== null ? `, seed ${run.seed}` : ""}${run.seconds ? `, ${run.seconds.toFixed(1)} s` : ""}, started ${run.createdAt.slice(0, 16).replace("T", " ")} UTC.`),
    ...(runs.length ? ["Whether a take moves the way its instruction asks has not been checked by anyone; a render finishing is not the same as the motion being right."] : [])];
  return lines.join("\n");
}
/** What the records hold to compare a Shot's takes (compare-takes): never a judgement of pixels, which nothing here watched. */
export function directorShotCompareText(projectId: string, shot: Shot): string {
  const runs = readShotTakeRuns(projectId, shot.id).filter(run => run.kind === "clip" && run.status === "succeeded");
  if (runs.length < 2) return `${directorShotTakesText(projectId, shot)}\n\nThere ${runs.length === 1 ? "is only one finished take" : "are no finished takes"} to compare yet.`;
  return `${directorShotTakesText(projectId, shot)}\n\nWhat the records can compare: their seeds, lengths and the instruction each ran with. I have not watched them; tell me what you saw in each and I can help decide what to change.`;
}
/** The seed of the take a reproduction would repeat: the current take's Run's recorded seed, else the Shot's own. */
export function directorCurrentTakeSeed(projectId: string, shot: Shot): number | null {
  const run = shot.clipRunId ? readShotTakeRuns(projectId, shot.id).find(row => row.runId === shot.clipRunId) : null;
  return run?.seed ?? (Number.isSafeInteger(motionSeedOf(shot)) ? motionSeedOf(shot) : null);
}
/** A new variation's seed, drawn for its proposal (never equal to the take it varies). Nothing renders from it until authorized. */
export function directorVariationSeed(previous: number | null): number {
  for (;;) { const seed = randomSeed(); if (seed !== previous) return seed; }
}
