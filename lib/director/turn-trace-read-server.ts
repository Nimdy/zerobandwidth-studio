import "server-only";
import { getProjectReadOnly } from "@/lib/projects/store";
import { readDirectorMessages } from "@/lib/projects/director";
import type { DirectorConversationMessage } from "./conversation-types";
import { readDirectorAwarenessRecord } from "./awareness-store-server";
import { DIRECTOR_AWARENESS_FIELDS } from "./awareness";
import { readDirectorConversation } from "./project-conversation-server";
import { directorBrainSemantic, type DirectorBrainSemantic } from "./brain-semantic";
import { directorTraceFindings, type DirectorTraceFinding, type DirectorTraceOrigin, type DirectorTraceState, type DirectorTraceSurface, type DirectorTurnTrace,
  type DirectorTurnTraceRow } from "./turn-trace";
import { directorRecordedOnlyTrace, directorTraceRowsByMessages, directorTraceRowsWithoutMessages, listDirectorTurnTraces, readDirectorTurnTrace, readDirectorTurnTraceByMessage } from "./turn-trace-server";

/**
 * THE DIRECTOR BRAIN'S READS (`/api/director/turns`). Read-only, every one: they read the trace table, the project's
 * stored conversation (through `readDirectorMessages`, the chat's own reader, so its withheld-words scrub applies), the
 * awareness contract a turn bound (`readDirectorAwarenessRecord`), and, only when asked, the project's current
 * conversation reading to say whether the records have changed since. Nothing here starts a model call, a render, a
 * planning pass or a write; replaying a turn is reading its stored events again.
 */

/** How many stored messages a project's history reads. Older turns are past the window and the page says so. */
export const DIRECTOR_HISTORY_WINDOW = 1000;
/** Whether the reader could open the turn's reply: the semantic record lives on it. */
export type DirectorBrainSemanticSource = "read" | "machine-scope" | "reply-outside-window" | "no-reply";

interface Turn { readonly user: DirectorConversationMessage | null; readonly assistant: DirectorConversationMessage | null; readonly ts: string }
/** The conversation as turns: an artist turn and the reply that answered it (by request id, else the next reply). */
function pairTurns(messages: readonly DirectorConversationMessage[]): Turn[] {
  const turns: Turn[] = [];
  const request = (id: string) => /^(.+?):(?:user|assistant)(?::\d+)?$/.exec(id)?.[1] ?? null;
  let open: DirectorConversationMessage | null = null;
  for (const message of messages) {
    if (message.role === "user") {
      if (open) turns.push({ user: open, assistant: null, ts: open.ts });
      open = message;
      continue;
    }
    if (open && (request(open.id) === null || request(open.id) === request(message.id) || request(message.id) === null)) {
      turns.push({ user: open, assistant: message, ts: open.ts });
      open = null;
    } else turns.push({ user: null, assistant: message, ts: message.ts });
  }
  if (open) turns.push({ user: open, assistant: null, ts: open.ts });
  return turns;
}

export interface DirectorHistoryRow extends DirectorTurnTraceRow {
  /** The artist's words for the list, whole, from the chat's own reader; null for a turn with none or an evaluation turn. */
  readonly preview: string | null;
}
export interface DirectorHistoryPage {
  readonly rows: readonly DirectorHistoryRow[];
  readonly next: string | null;
  /** Messages read and whether the window cut older ones off. */
  readonly window: { readonly messages: number; readonly cut: boolean };
}
/* Director Brain (2026-11-30, no hidden text): the artist's whole message for the list, as the chat's reader returns it
   (its withheld-words scrub applies); the list wraps it rather than cutting it. */
const preview = (message: DirectorConversationMessage | null) => message ? message.text.trim() : null;
const withoutEvents = (trace: DirectorTurnTrace): DirectorTurnTraceRow => { const { events: _events, ...row } = trace; return row; };

/** A project's Director turns, newest first: each captured trace, or the projection of its stored messages when none was captured. */
export async function directorProjectHistory(projectId: string, query: { readonly before?: string | null; readonly limit?: number; readonly origin?: DirectorTraceOrigin | "any" | null }): Promise<DirectorHistoryPage> {
  const limit = Math.max(1, Math.min(100, Math.floor(query.limit ?? 40)));
  const messages = await readDirectorMessages(projectId, DIRECTOR_HISTORY_WINDOW);
  const turns = pairTurns(messages);
  const captured = directorTraceRowsByMessages(projectId, messages.map(row => row.id));
  const rows: DirectorHistoryRow[] = [];
  const seen = new Set<string>();
  for (const turn of turns) {
    const row = (turn.assistant && captured.get(turn.assistant.id)) || (turn.user && captured.get(turn.user.id)) || null;
    if (row) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push({ ...row, preview: row.origin === "production" ? preview(turn.user) : null });
    /* A turn with no live capture has no recorded origin: its words stay withheld, like an evaluation's (2026-12-01). */
    } else rows.push({ ...withoutEvents(directorRecordedOnlyTrace(projectId, turn.user, turn.assistant)), preview: null });
  }
  /* Captured turns that wrote no message (refused before the artist turn was saved, failed) are turns too. */
  for (const row of directorTraceRowsWithoutMessages(projectId)) {
    if (seen.has(row.id) || row.userMessageId || row.assistantMessageId) continue;
    seen.add(row.id);
    rows.push({ ...row, preview: null });
  }
  const origin = query.origin ?? "production";
  const filtered = rows.filter(row => origin === "any" || row.origin === origin)
    .filter(row => !query.before || row.startedAt < query.before)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const page = filtered.slice(0, limit);
  return { rows: page, next: filtered.length > limit ? page.at(-1)!.startedAt : null, window: { messages: messages.length, cut: messages.length >= DIRECTOR_HISTORY_WINDOW } };
}

export interface DirectorTurnAwarenessRead {
  readonly sha256: string;
  readonly stateSourceSha: string | null;
  readonly observedAt: string | null;
  /** Each field the snapshot holds, its standing and the owners it was read from. */
  readonly fields: readonly { readonly name: string; readonly standing: string; readonly sources: readonly { readonly owner: string; readonly sha: string | null; readonly version: number | null }[] }[];
  /** Inputs recorded by reference whose owner no longer holds what the turn read. */
  readonly changedSince: readonly string[];
}
export interface DirectorTurnDetail {
  readonly trace: DirectorTurnTrace;
  readonly findings: readonly DirectorTraceFinding[];
  /** The artist's words and the delivered reply, as the chat shows them; null when not available or withheld from this view. */
  readonly messages: { readonly user: { readonly id: string; readonly ts: string; readonly text: string } | null; readonly assistant: { readonly id: string; readonly ts: string; readonly text: string } | null;
    readonly omitted: "evaluation" | "origin-unknown" | "machine-scope" | "not-found" | null };
  /** What the turn's awareness snapshot read, from the stored contract; null when the turn bound none or it is not stored. */
  readonly awareness: DirectorTurnAwarenessRead | null;
  /** Only with `current=1`: whether the project's records changed since the turn read them. */
  readonly current: { readonly readAt: string; readonly stateSourceSha: string | null; readonly turnStateSourceSha: string | null; readonly changed: boolean | null } | null;
  /** Where the raw model calls are, behind their own disclosure (the Room Pass reader serves a raw answer only when the turn delivered it as written). */
  readonly roomPass: { readonly href: string } | null;
  readonly project: { readonly id: string; readonly name: string } | null;
  /** What the semantic Director recorded for this turn (`brain-semantic.ts`): from the stored reply, its card and the later press; null when none. */
  readonly semantic: DirectorBrainSemantic | null;
  readonly semanticSource: DirectorBrainSemanticSource;
}

function awarenessShaOf(trace: DirectorTurnTrace): string | null {
  for (const event of trace.events) if (event.kind === "awareness.bound") for (const ref of event.refs ?? []) if (/^[0-9a-f]{64}$/.test(ref.id)) return ref.id;
  return null;
}
function stateShaOf(trace: DirectorTurnTrace): string | null {
  for (const event of trace.events) if (event.kind === "awareness.bound" || event.kind === "context.packed") {
    const sha = event.data?.stateSourceSha;
    if (typeof sha === "string") return sha;
  }
  return null;
}

/** One turn, by its trace id or `msg:<message id>` (with its project). Null when there is no such turn. */
export async function directorTurnDetail(id: string, options: { readonly projectId?: string | null; readonly current?: boolean }): Promise<DirectorTurnDetail | null> {
  let trace: DirectorTurnTrace | null = null;
  let user: DirectorConversationMessage | null = null, assistant: DirectorConversationMessage | null = null;
  let window: readonly DirectorConversationMessage[] = [];
  const projectId = options.projectId ?? null;
  if (id.startsWith("msg:")) {
    if (!projectId) return null;
    const messageId = id.slice(4);
    const messages = await readDirectorMessages(projectId, DIRECTOR_HISTORY_WINDOW);
    window = messages;
    const turn = pairTurns(messages).find(row => row.user?.id === messageId || row.assistant?.id === messageId);
    if (!turn) return null;
    user = turn.user; assistant = turn.assistant;
    trace = (assistant && readDirectorTurnTraceByMessage(projectId, assistant.id)) || (user && readDirectorTurnTraceByMessage(projectId, user.id)) || directorRecordedOnlyTrace(projectId, user, assistant);
  } else {
    trace = readDirectorTurnTrace(id);
    if (!trace) return null;
    if (projectId && trace.projectId !== projectId) return null;
    if (trace.projectId && (trace.userMessageId || trace.assistantMessageId)) {
      const messages = await readDirectorMessages(trace.projectId, DIRECTOR_HISTORY_WINDOW);
      window = messages;
      user = messages.find(row => row.id === trace!.userMessageId) ?? null;
      assistant = messages.find(row => row.id === trace!.assistantMessageId) ?? null;
    }
  }
  const project = trace.projectId ? await getProjectReadOnly(trace.projectId).catch(() => null) : null;
  const omitted = trace.origin === "unknown" ? "origin-unknown" as const : trace.origin !== "production" ? "evaluation" as const : !trace.projectId ? "machine-scope" as const : !user && !assistant ? "not-found" as const : null;
  const show = (message: DirectorConversationMessage | null) => message && !omitted ? { id: message.id, ts: message.ts, text: message.text } : null;
  let awareness: DirectorTurnAwarenessRead | null = null;
  const sha = awarenessShaOf(trace);
  if (sha && project) {
    const record = readDirectorAwarenessRecord(sha, project);
    if (record) {
      const fields = record.contract.fields as unknown as Record<string, { standing: string; sources: readonly { owner: string; sha: string | null; version: number | null }[] }>;
      awareness = {
        sha256: sha, stateSourceSha: record.contract.stateSourceSha, observedAt: record.contract.observedAt,
        fields: DIRECTOR_AWARENESS_FIELDS.map(name => ({ name, standing: fields[name]?.standing ?? "unknown", sources: (fields[name]?.sources ?? []).map(row => ({ owner: row.owner, sha: row.sha, version: row.version })) })),
        changedSince: (["brief", "treatment", "capabilities"] as const).filter(key => record.expansion[key] === "changed"),
      };
    }
  }
  let current: DirectorTurnDetail["current"] = null;
  if (options.current && project) {
    const turnSha = stateShaOf(trace);
    try {
      const reading = await readDirectorConversation(project, {}, { mediaEvidence: false });
      const now = reading.state.retrieval?.sourceSha ?? null;
      current = { readAt: new Date().toISOString(), stateSourceSha: now, turnStateSourceSha: turnSha, changed: turnSha && now ? turnSha !== now : null };
    } catch { current = { readAt: new Date().toISOString(), stateSourceSha: null, turnStateSourceSha: turnSha, changed: null }; }
  }
  return {
    trace, findings: directorTraceFindings(trace),
    messages: { user: show(user), assistant: show(assistant), omitted },
    awareness, current,
    /* Not for an evaluation or experiment turn, whose words this view omits too. */
    roomPass: trace.roomPassId && trace.projectId && trace.origin === "production" ? { href: `/api/projects/${encodeURIComponent(trace.projectId)}/room-passes?passId=${encodeURIComponent(trace.roomPassId)}` } : null,
    project: project ? { id: project.id, name: project.name } : null,
    semantic: directorBrainSemantic({ assistant, later: assistant ? window.slice(window.findIndex(row => row.id === assistant!.id) + 1) : [], permitted: !omitted }),
    /* Why there may be no semantic record, from what this reader could open, so the view never says a reading "did not
       run" for a turn whose reply it simply could not read. */
    semanticSource: assistant ? "read" : !trace.projectId ? "machine-scope" : trace.assistantMessageId ? "reply-outside-window" : "no-reply",
  };
}

/** Machine-scope or cross-project captured turns (the header chat with no project, or every project's captures). */
export function directorCapturedTurns(query: { readonly scope: "machine" | "all"; readonly surface?: DirectorTraceSurface | null; readonly origin?: DirectorTraceOrigin | "any" | null;
  readonly state?: DirectorTraceState | null; readonly before?: string | null; readonly limit?: number }) {
  return listDirectorTurnTraces(query);
}
