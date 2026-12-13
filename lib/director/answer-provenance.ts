/**
 * WHERE A DIRECTOR ANSWER CAME FROM (wave 2 step 3, owner requirement 5, 2026-11-24). Every answer records:
 *   - which model answered, or none for a records or fixed reply, and the rule that chose it;
 *   - the authoritative context it got: the state reading's sha, the records with their versions and content shas, and
 *     the pack's sections;
 *   - why that path;
 *   - latency, and token counts where known;
 *   - whether it was shown or withheld, and by which check.
 *
 * It lives on the reading of the immutable chat row (`DirectorConversationReading.provenance`), beside the timings and
 * sources the Director already records there, and rides the existing "conversation-answer" trace. No second store. The
 * room pass keeps the model's own words and reasoning; this record carries neither, and the conversation never shows it.
 *
 * Pure: it reads no store or model.
 */
import { createHash } from "node:crypto";
import type { DirectorAnswerProvenance, DirectorAnswerProvenanceCall, DirectorConversationReading, DirectorStateRetrieval } from "./conversation-types";

/**
 * THE SELECTION RULE WHILE THE MODEL ROUTING IS OFF (`DIRECTOR_MODEL_ROUTING`). The conversation's model turns all go to
 * the chat brain; nothing chooses between models. With the routing on (wave 2 U6) a turn records the routing's own rule,
 * its reason and basis, and every model it asked (`directorRoutedCalls`, model-routing.ts).
 */
export const DIRECTOR_CHAT_MODEL_SELECTION = Object.freeze({ rule: "chat-brain-only",
  reason: "The Director conversation has one model for every answer it writes, the chat brain; no other model was considered." });

type ProvenanceModel = NonNullable<DirectorAnswerProvenance["model"]>;

type Sources = DirectorConversationReading["sources"];
type Records = DirectorAnswerProvenance["context"]["records"];

/** Each record the answer read, with its version and, for a planning version, the content sha the retrieval bound. */
export function directorProvenanceRecords(sources: Sources, retrieval?: Pick<DirectorStateRetrieval, "artifacts"> | null,
  artifacts: readonly { readonly id: string; readonly contentSha: string }[] = []): Records {
  const shas = new Map<string, string>([...artifacts.map(row => [row.id, row.contentSha] as const), ...(retrieval?.artifacts ?? []).map(row => [row.id, row.contentSha] as const)]);
  return sources.map(source => ({ kind: source.kind, id: source.id, ...(source.version !== undefined ? { version: source.version } : {}),
    ...(shas.has(source.id) ? { contentSha: shas.get(source.id)! } : {}) }));
}

export interface DirectorProvenanceInput {
  readonly path: DirectorAnswerProvenance["path"];
  readonly why: string;
  readonly model?: { readonly id: string | null; readonly role?: "chat" | "planner"; readonly selection?: ProvenanceModel["selection"];
    readonly attempts?: ProvenanceModel["attempts"] } | null;
  readonly operation?: DirectorAnswerProvenance["operation"];
  readonly stateSourceSha?: string | null;
  readonly records: Records;
  readonly sections?: readonly { readonly id: string; readonly status: string; readonly shown: number; readonly total: number; readonly tokens: number }[] | null;
  /**
   * The reading's timings. `firstTokenMs` is from the call's start, the capacity wait included; `budgetWaitMs` is that
   * wait (the brain client's reservation), and `firstWordAfterWaitMs` below the first word once it was over.
   */
  readonly timings?: Readonly<Record<string, number | null>>;
  /** First word after the capacity wait: the answer deadline's `firstWordMs`, or a story call's own measure. */
  readonly firstWordAfterWaitMs?: number | null;
  readonly tokens?: DirectorAnswerProvenance["tokens"];
  /** Each model call behind the answer, when it records them (a story answer). */
  readonly calls?: readonly DirectorAnswerProvenanceCall[];
  readonly delivered: boolean;
  readonly withheldBy?: readonly string[];
  readonly stoppedBy?: DirectorAnswerProvenance["delivery"]["stoppedBy"];
  readonly truncated?: boolean | null;
  /** Internal names the model wrote that the artist reads in plain words instead (`plain-names.ts`); recorded only when any. */
  readonly renamed?: NonNullable<DirectorAnswerProvenance["delivery"]["renamed"]>;
  /** The aspects a records question asked and how they were answered (`records-answer.ts`); recorded only when any. */
  readonly aspects?: DirectorAnswerProvenance["aspects"];
  /** The turn's question route (`question-route.ts`); recorded only when the turn read one. */
  readonly route?: DirectorAnswerProvenance["route"];
}

const ms = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null;

/*
 * PER-SHOT ROWS ARE COUNTED, NOT LISTED (review decision, 2026-11-24). A records answer on a 40-Shot Film with a still and
 * a clip on each read about 100 records, 80 of them Run receipts, and the provenance came to about 8 KB, three quarters
 * of it a copy of the reading's own `sources`. Each Shot's Run receipt, and each Shot a rundown read, is kept as a count
 * per kind and a sha-256 over the sorted ids, so the record stays the size of the project's planning versions; the rows
 * themselves stay on the reading's `sources`.
 */
const COUNTED_KINDS = new Set(["receipt", "shot"]);
function countedRecords(records: Records): { readonly records: Records; readonly counted: DirectorAnswerProvenance["context"]["counted"] } {
  const ids = new Map<string, string[]>();
  for (const row of records) if (COUNTED_KINDS.has(row.kind)) ids.set(row.kind, [...ids.get(row.kind) ?? [], row.id]);
  return { records: records.filter(row => !COUNTED_KINDS.has(row.kind)),
    counted: [...ids].sort(([a], [b]) => a.localeCompare(b)).map(([kind, list]) => ({ kind, count: list.length,
      sha256: createHash("sha256").update(JSON.stringify([...list].sort())).digest("hex") })) };
}

export function directorAnswerProvenance(input: DirectorProvenanceInput): DirectorAnswerProvenance {
  const { records, counted } = countedRecords(input.records);
  return {
    version: 1,
    path: input.path,
    why: input.why,
    ...(input.aspects ? { aspects: { asked: [...input.aspects.asked], answered: [...input.aspects.answered], declined: input.aspects.declined,
      ...(input.aspects.unread?.length ? { unread: [...input.aspects.unread] } : {}) } } : {}),
    ...(input.route ? { route: { ...input.route, labels: [...input.route.labels] } } : {}),
    model: input.model ? { id: input.model.id, role: input.model.role ?? "chat", selection: input.model.selection ?? DIRECTOR_CHAT_MODEL_SELECTION,
      ...(input.model.attempts ? { attempts: input.model.attempts.map(attempt => ({ ...attempt })) } : {}) } : null,
    operation: input.operation ?? null,
    context: { stateSourceSha: input.stateSourceSha ?? null, records, counted,
      sections: input.sections ? input.sections.map(({ id, status, shown, total, tokens }) => ({ id, status, shown, total, tokens })) : null },
    /* `firstWordMs` keeps its old meaning, the wait included, for old readers; the wait and the first word after it are named apart. */
    latency: { answerMs: ms(input.timings?.answerMs), firstWordMs: ms(input.timings?.firstTokenMs), inferenceMs: input.model ? ms(input.timings?.inferenceMs) : null,
      capacityWaitMs: input.model ? ms(input.timings?.budgetWaitMs) : null, firstWordAfterWaitMs: input.model ? ms(input.firstWordAfterWaitMs) : null },
    tokens: input.model ? input.tokens ?? null : null,
    delivery: { delivered: input.delivered, withheldBy: [...input.withheldBy ?? []], stoppedBy: input.stoppedBy ?? null, truncated: input.truncated ?? null,
      ...(input.renamed?.length ? { renamed: input.renamed.map(({ name, label, count }) => ({ name, label, count })) } : {}) },
    ...(input.calls ? { calls: input.calls.map(call => ({ purpose: call.purpose, outcome: call.outcome, why: call.why,
      latency: { callMs: ms(call.latency.callMs), capacityWaitMs: ms(call.latency.capacityWaitMs), firstWordAfterWaitMs: ms(call.latency.firstWordAfterWaitMs) },
      tokens: { prompt: call.tokens.prompt, answerPieces: call.tokens.answerPieces } })) } : {}),
  };
}

/** The check that withheld an answer, from the reading's validation line (`kind: reason`, or the setting check's own line). */
export function directorWithheldBy(validation: readonly string[]): string[] {
  return [...new Set(validation.map(line => /^Unsupported or (?:contradictory|invented) setting/i.test(line) ? "invented-setting"
    : /^([a-z][a-z-]+):\s/.exec(line)?.[1] ?? "validation"))];
}
