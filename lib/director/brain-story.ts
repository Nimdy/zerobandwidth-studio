/**
 * WHAT HAPPENED, AND WHY, IN ONE TURN (Director Brain, 2026-12-01). Client-safe and pure. The Director Brain's story panel
 * answers the questions an artist asks of a turn: what I asked, what the Director understood, what it read, which capability
 * it chose, which models took part, why the application decided as it did, what it proposed, what actually ran and what
 * reached me. Every line is read from the turn's records, never composed:
 *
 *   - the artist's words, the delivered reply and the reply's server lead, as the chat's own reader returns them (withheld
 *     exactly where the Brain withholds them: evaluation, experiment, unrecorded origin, the header chat);
 *   - the semantic record the reply stored (the 35B planner's structured reading, labelled as model output; the
 *     application's decision, its reason and its recorded checks, labelled as the application's);
 *   - the trace's events: their labels and rules are the server's own words, recorded at the owner that did the work.
 *
 * Nothing here is private model reasoning: the model's part is the structured reading it was asked to produce, stored as
 * produced. A question the turn's records cannot answer says so ("not captured", "none recorded"), never fills it in.
 */
import type { BrainArchGroupId } from "./brain-architecture";
import type { DirectorTraceEvent, DirectorTurnTrace } from "./turn-trace";
import { brainModelRoles, brainReplyParts, brainRouteWords, type DirectorBrainDetail } from "./turn-trace-view";

export type BrainStoryId = "asked" | "understood" | "read" | "chose" | "models" | "why" | "proposed" | "executed" | "reached";
/** Who wrote a line: the artist; a model (its structured output, stored as produced); the application (a rule, a decision,
 *  a check, an owner's result, in the server's own words); or the server's statement in the reply. */
export type BrainStoryVoice = "artist" | "model" | "application" | "server" | "mixed" | "unrecorded";
export interface BrainStoryLine { readonly text: string; readonly voice: BrainStoryVoice; readonly seq: number | null; readonly note?: string }
export interface BrainStoryChapter {
  readonly id: BrainStoryId;
  readonly question: string;
  /** The region of the Director this question is about, for the visualization. */
  readonly region: BrainArchGroupId;
  readonly lines: readonly BrainStoryLine[];
  /** Why there are no lines, when there are none (or a caveat that applies to all of them). */
  readonly note: string | null;
  readonly state: "shown" | "none" | "withheld" | "not-captured";
}

const sorted = (trace: Pick<DirectorTurnTrace, "events">) => [...trace.events].sort((a, b) => a.seq - b.seq);
const by = (events: readonly DirectorTraceEvent[], test: (event: DirectorTraceEvent) => boolean) => events.filter(test);
const line = (event: DirectorTraceEvent, voice: BrainStoryVoice = "application", note?: string): BrainStoryLine => ({ text: event.label, voice, seq: event.seq, ...(note ? { note } : {}) });

/** The answering branch in plain words (the summary's `branch`). */
export function brainBranchWords(branch: string): string {
  if (branch === "reply") return "a conversation answer";
  if (branch === "records") return "an answer read straight from your records";
  if (branch === "fixed") return "a fixed answer the Studio writes itself";
  if (branch === "replay") return "the stored answer to a request already answered";
  if (branch === "refused") return "a refusal from the part that would have done it";
  if (branch === "error") return "an error";
  if (branch === "first-reply") return "the Film's first conversation";
  if (branch === "running") return "still running";
  if (branch === "command") return "a typed command";
  if (branch === "proposal") return "a card";
  if (branch.startsWith("command:")) return `the ${branch.slice(8)} command`;
  if (branch.startsWith("proposal:")) return `a card for ${branch.slice(9)}`;
  return branch;
}

export const BRAIN_WITHHELD_WORDS: Readonly<Record<string, string>> = {
  evaluation: "An evaluation or experiment turn: its words are never shown here.",
  "origin-unknown": "Recorded before live capture, so who made this turn was never recorded: its words are withheld as an evaluation's would be.",
  "machine-scope": "The header chat with no project: its words are not stored with a project.",
  "not-found": "The turn's messages are no longer in the project's conversation window.",
};

export function brainTurnStory(trace: DirectorTurnTrace, detail: Pick<DirectorBrainDetail, "messages" | "trace" | "semantic"> | null): BrainStoryChapter[] {
  const events = sorted(trace), live = trace.capture.source === "live";
  const semantic = detail?.semantic ?? null, permitted = !!detail && !detail.messages.omitted;
  const withheld = detail?.messages.omitted ? BRAIN_WITHHELD_WORDS[detail.messages.omitted] ?? "Its words are not shown here." : null;
  const chapter = (id: BrainStoryId, question: string, region: BrainArchGroupId, lines: BrainStoryLine[], empty: string, extra?: { note?: string | null; state?: BrainStoryChapter["state"] }): BrainStoryChapter =>
    ({ id, question, region, lines, note: extra?.note ?? (lines.length ? null : empty), state: extra?.state ?? (lines.length ? "shown" : "none") });
  const intake = events.find(event => event.node === "intake") ?? null;

  /* 1. What you asked. */
  const asked: BrainStoryLine[] = detail?.messages.user ? [{ text: detail.messages.user.text, voice: "artist", seq: intake?.seq ?? null }] : [];
  const askedChapter = chapter("asked", "What you asked", "request", asked,
    trace.summary.branch === "replay" ? "A retried request: the stored answer was returned again, and no new message was written." : detail ? "No artist message is recorded for this turn." : "The turn's stored record has not been read yet.",
    withheld && !asked.length ? { note: withheld, state: "withheld" } : undefined);

  /* 2. What the Director understood: the deterministic readers, then the model's structured reading and its waits. */
  const understood: BrainStoryLine[] = [];
  for (const event of by(events, e => e.node === "interpret" || e.node === "bind" || (e.node === "intent" && e.kind.startsWith("intent.")))) understood.push(line(event, "application", "a fixed word rule, no model"));
  const waited = events.find(e => e.kind === "semantic.waiting"), unavailable = events.find(e => e.kind === "semantic.unavailable"), interpreted = events.find(e => e.kind === "semantic.interpreted");
  if (waited) understood.push(line(waited));
  if (semantic?.recorded && semantic.interpretedBy === "model") {
    const acts = semantic.acts.map(act => `${act.act}${act.about ? ` (${act.about})` : ""}${act.words ? `: “${act.words}”` : ""}`);
    if (acts.length) understood.push({ text: `Read the message as: ${acts.join("; ")}.`, voice: "model", seq: interpreted?.seq ?? null, note: `${semantic.model ?? "the 35B planner"}'s structured reading, stored as it produced it` });
    if (semantic.operation) understood.push({ text: `Named the operation “${semantic.operation}”${semantic.target.words ? ` for “${semantic.target.words}”` : ""}.`, voice: "model", seq: interpreted?.seq ?? null });
    if (semantic.stillWantedQuoted?.length) understood.push({ text: `Earlier requests it quoted as still wanted: ${semantic.stillWantedQuoted.map(quote => `“${quote}”`).join("; ")}.`, voice: "model", seq: interpreted?.seq ?? null });
  } else if (interpreted) understood.push(line(interpreted, "model", "the semantic reading's record"));
  if (unavailable) understood.push(line(unavailable));
  const understoodChapter = chapter("understood", "What the Director understood", "understanding", understood,
    live ? "No reading of the words was recorded for this turn." : "", !live && !understood.length ? { note: "Not captured: this turn was recorded before live capture, and how its words were read was only ever visible to a live capture.", state: "not-captured" } : undefined);

  /* 3. What it read about the project. */
  const read: BrainStoryLine[] = by(events, e => ["awareness", "records", "decisions", "context", "ledger"].includes(e.node) || e.kind === "semantic.carried").map(e => line(e));
  const readChapter = chapter("read", "What it read about your project", "knowledge", read, "No read of the project's records was recorded for this turn.");

  /* 4. Which capability answered. */
  const chose: BrainStoryLine[] = [];
  const route = events.find(e => e.kind === "route.decided" || e.kind === "route.evaluated");
  if (route) chose.push({ text: `The question route: ${brainRouteWords(trace)}.`, voice: "application", seq: route.seq });
  for (const event of by(events, e => e.kind === "semantic.decided" || e.kind.startsWith("semantic.studio.") || e.kind.startsWith("semantic.planning.") || e.kind === "semantic.confirmed")) chose.push(line(event));
  const owner = events.find(e => e.node === "owner");
  if (owner) chose.push(line(owner));
  chose.push({ text: `Answered by ${brainBranchWords(trace.summary.branch)}.`, voice: "application", seq: owner?.seq ?? null });
  const choseChapter = chapter("chose", "Which capability answered", "routing", chose, "");

  /* 5. Which models took part. */
  const roles = brainModelRoles(trace);
  const models: BrainStoryLine[] = roles.map(role => ({ text: `${role.role}: ${role.model ?? "no model recorded"}.${role.outcome ? ` ${role.outcome.charAt(0).toUpperCase()}${role.outcome.slice(1)}.` : ""}`, voice: "application", seq: null }));
  for (const event of by(events, e => e.node === "scheduler" || e.kind === "model.selected")) models.push(line(event));
  const modelsChapter = chapter("models", "Which models took part", "models", models, "No model took part in this turn: it was answered by rules and the records.");

  /* 6. Why: every rule or reason the application recorded, in its own words. */
  const why: BrainStoryLine[] = [];
  if (semantic?.decision) why.push({ text: `The application's decision on the reading: ${semantic.decision}${semantic.owner ? ` (owner: ${semantic.owner})` : ""}.${semantic.reason ? ` ${semantic.reason}` : ""}`, voice: "application", seq: events.find(e => e.kind === "semantic.decided")?.seq ?? null });
  if (semantic?.checks?.length) for (const check of semantic.checks) why.push({ text: check, voice: "application", seq: null, note: "a recorded check on the decision" });
  for (const event of by(events, e => typeof e.rule === "string" && !!e.rule)) why.push({ text: `${event.label} Rule: ${event.rule}`, voice: "application", seq: event.seq });
  if (trace.summary.error) why.push({ text: trace.summary.error, voice: "application", seq: null, note: trace.summary.httpStatus !== null && trace.summary.httpStatus < 500 ? "the owner's recorded refusal" : "the recorded error" });
  if (semantic?.withheld) why.push({ text: semantic.withheld, voice: "application", seq: null, note: "why something was held back" });
  const whyChapter = chapter("why", "Why it decided as it did", "authority", why, "No rule or reason was recorded beyond the steps above.",
    !permitted && semantic?.decision ? { note: "The decision's own checks quote the request, so they are withheld with its words." } : undefined);

  /* 7. What it proposed. */
  const proposed: BrainStoryLine[] = [];
  if (semantic?.card) proposed.push({ text: `${semantic.card.title ?? semantic.card.kind}${semantic.card.lines?.length ? `: ${semantic.card.lines.join(" ")}` : ""}${semantic.card.button ? ` (button: “${semantic.card.button}”)` : ""}`, voice: "server", seq: events.find(e => e.node === "proposal")?.seq ?? null, note: `a card ${semantic.card.source === "typed-words" ? "for your typed words" : semantic.card.source === "server" ? "the server offered" : "from the semantic reading"}; nothing runs until it is pressed` });
  for (const event of by(events, e => e.node === "proposal")) proposed.push(line(event));
  const proposedChapter = chapter("proposed", "What it proposed", "authority", proposed, "Nothing was proposed in this turn.");

  /* 8. What actually ran. */
  const executed: BrainStoryLine[] = [];
  if (semantic?.press) executed.push({ text: `You pressed the card at ${new Date(semantic.press.at).toLocaleString()}.${semantic.press.reply?.statements?.length ? ` ${semantic.press.reply.statements.join(" ")}` : ""}`, voice: "application", seq: null, note: "the press is recorded on a later turn" });
  for (const event of by(events, e => e.node === "consent" || e.node === "execute" || e.node === "outcome")) executed.push(line(event));
  if (semantic?.outcome?.statements?.length) for (const statement of semantic.outcome.statements) executed.push({ text: statement, voice: "application", seq: null, note: "the outcome, read back from the records" });
  const executedChapter = chapter("executed", "What actually ran", "execution", executed, "Nothing ran: no Studio tool executed anything in this turn.");

  /* 9. What reached you. */
  const reached: BrainStoryLine[] = [];
  const parts = detail && permitted ? brainReplyParts(detail) : null;
  const deliver = events.filter(e => e.kind === "deliver.message").at(-1);
  if (parts) for (const part of parts) reached.push({ text: part.text, voice: part.writer, seq: deliver?.seq ?? null, note: `recorded as “${part.recorded}”` });
  for (const event of by(events, e => e.node === "claims" || e.node === "settle")) reached.push(line(event));
  if (trace.summary.delivered === false) reached.push({ text: `The answer was not delivered${trace.summary.withheldBy.length ? `: withheld by ${trace.summary.withheldBy.join(", ")}` : ""}.`, voice: "application", seq: deliver?.seq ?? null });
  const reachedChapter = chapter("reached", "What reached you", "delivery", reached, "No reply is recorded for this turn.",
    withheld && !parts ? { note: withheld, state: reached.length ? "shown" : "withheld" } : undefined);

  return [askedChapter, understoodChapter, readChapter, choseChapter, modelsChapter, whyChapter, proposedChapter, executedChapter, reachedChapter];
}
