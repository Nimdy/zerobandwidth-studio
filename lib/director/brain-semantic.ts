/**
 * WHAT THE SEMANTIC DIRECTOR RECORDED FOR ONE TURN, FOR THE DIRECTOR BRAIN (2026-11-30). Pure and client-safe.
 *
 * Read only from the turn's own stored messages: the reply's `semantic` record (the 35B's reading as the route recorded
 * it, and the application's decision on it), its card (`semanticProposal`), its server lead (`operationalLead`), its
 * outcome statements, and, later in the same conversation, the artist's press of that card and the reply to that press.
 * Nothing is inferred: a field the record does not hold is `null` and the view says "not recorded". The reading is the
 * model's structured output, not its private reasoning; the decision, checks and validation are the application's.
 *
 * DISCLOSURE: the artist's words (acts, quoted requests, carried messages, a card's command and lines) are shown only when
 * the turn's words may be shown (`permitted`: a production turn in a project). Otherwise every word field is `null` and
 * the counts remain, exactly as the Brain already omits evaluation and experiment wording.
 */
import type { DirectorConversationMessage } from "./conversation-types";

type Conversation = NonNullable<DirectorConversationMessage["conversation"]>;
type SemanticRecord = NonNullable<Conversation["semantic"]>;

export interface DirectorBrainSemanticAct { readonly act: string; readonly about: string | null; readonly words: string | null }
export interface DirectorBrainSemanticCard {
  readonly kind: string;
  readonly commandSha: string;
  readonly title: string | null;
  readonly lines: readonly string[] | null;
  readonly button: string | null;
  /** The exact command the card names (its arguments), as JSON; null when the words may not be shown. */
  readonly command: string | null;
  /** Where the card came from: the semantic reading, typed words a legacy parser read (recorded as `origin: "typed"`), or
   *  the server (a proposal's own Save card). */
  readonly source: "semantic-reading" | "typed-words" | "server";
  readonly question: { readonly messageId: string; readonly status: string } | null;
}
export interface DirectorBrainSemanticPress {
  readonly messageId: string;
  readonly at: string;
  readonly commandSha: string;
  /** The reply to the press: its text (when permitted) and its outcome statements, as the owner's result recorded them. */
  readonly reply: { readonly messageId: string; readonly text: string | null; readonly statements: readonly string[] | null; readonly changed: boolean | null } | null;
}
export interface DirectorBrainSemantic {
  readonly permitted: boolean;
  /** The reply carried a semantic record (the turn was read by the semantic reading or its decision was recorded). */
  readonly recorded: boolean;
  readonly version: number | null;
  readonly interpretedBy: string | null;
  readonly model: string | null;
  readonly roomPassId: string | null;
  readonly readingMs: number | null;
  readonly waited: { readonly ms: number; readonly why: string } | null;
  readonly acts: readonly DirectorBrainSemanticAct[];
  readonly operation: string | null;
  readonly studioKind: string | null;
  readonly mode: string | null;
  readonly agreesToPending: boolean | null;
  readonly changes: readonly string[] | null;
  readonly keep: readonly string[] | null;
  readonly requests: readonly string[] | null;
  /** The earlier requests the reading quoted as still wanted (its claim) … */
  readonly stillWantedQuoted: readonly string[] | null;
  readonly stillWantedCount: number | null;
  /** … and what the records verified and carried, or did not fit (null when the record predates this field). */
  readonly carried: { readonly kept: readonly string[] | null; readonly dropped: readonly string[] | null; readonly keptCount: number; readonly droppedCount: number } | null;
  readonly target: { readonly words: string | null; readonly candidates: readonly number[] | null; readonly shot: number | null; readonly shotId: string | null; readonly established: string | null };
  readonly decision: string | null;
  readonly owner: string | null;
  readonly reason: string | null;
  /** The decision's own recorded checks (the routing basis), when the record holds them. */
  readonly checks: readonly string[] | null;
  readonly withheld: string | null;
  readonly card: DirectorBrainSemanticCard | null;
  readonly press: DirectorBrainSemanticPress | null;
  /** The server's own words ahead of any model text on the reply. */
  readonly lead: { readonly text: string | null; readonly writer: string | null } | null;
  readonly outcome: { readonly changed: boolean; readonly statements: readonly string[] | null } | null;
  /** Field names the record does not hold for this turn (older record versions): said, never filled in. */
  readonly notRecorded: readonly string[];
}

const words = (permitted: boolean, value: string | null | undefined) => permitted && typeof value === "string" ? value : null;
const list = (permitted: boolean, value: readonly string[] | undefined) => value === undefined ? null : permitted ? [...value] : null;

/**
 * The semantic view of one turn. `later` is the conversation after the reply (oldest first), read for the press of its card
 * and the reply to that press; nothing else is read from it.
 */
export function directorBrainSemantic(input: {
  readonly assistant: DirectorConversationMessage | null;
  readonly later: readonly DirectorConversationMessage[];
  readonly permitted: boolean;
}): DirectorBrainSemantic | null {
  const conversation = input.assistant?.conversation;
  const record: SemanticRecord | undefined = conversation?.semantic;
  const card = conversation?.semanticProposal;
  if (!record && !card && !conversation?.operationalLead) return null;
  const permitted = input.permitted;
  const notRecorded: string[] = [];
  const need = <K extends keyof SemanticRecord>(key: K) => { if (record && record[key] === undefined) notRecorded.push(String(key)); return record?.[key]; };
  const acts = (need("intent") as SemanticRecord["intent"]) ?? [];
  const quoted = need("stillWanted") as readonly string[] | undefined;
  const carried = record?.carried;
  /* `carried` is written only when something was carried or dropped; on a record that has the fields added with it
     (`targetWords`), its absence means none, not an older record. */
  if (record && !carried && record.targetWords === undefined) notRecorded.push("carried");
  const candidates = need("candidates") as readonly number[] | undefined;
  const targetWords = need("targetWords") as string | null | undefined;
  const checks = need("checks") as readonly string[] | undefined;
  let press: DirectorBrainSemanticPress | null = null;
  if (card && input.assistant) {
    const at = input.later.findIndex(row => row.role === "user" && row.conversation?.semanticPress?.proposalMessageId === input.assistant!.id);
    if (at >= 0) {
      const pressed = input.later[at], answer = input.later.slice(at + 1).find(row => row.role === "assistant") ?? null;
      const outcome = answer?.conversation?.outcome;
      press = { messageId: pressed.id, at: pressed.ts, commandSha: pressed.conversation!.semanticPress!.commandSha,
        reply: answer ? { messageId: answer.id, text: words(permitted, answer.text),
          statements: permitted ? (outcome?.statements ?? []).map(row => row.text) : null, changed: outcome ? outcome.changed : null } : null };
    }
  }
  return {
    permitted, recorded: !!record, version: record?.version ?? null,
    interpretedBy: record?.interpretedBy ?? null, model: record?.model ?? null, roomPassId: record?.roomPassId ?? null, readingMs: record?.ms ?? null,
    waited: record?.waited ?? null,
    acts: acts.map(row => ({ act: row.act, about: row.about ?? null, words: words(permitted, row.words) })),
    operation: record?.operation ?? null, studioKind: record?.studioKind ?? null, mode: record?.mode ?? null, agreesToPending: record?.agreesToPending ?? null,
    changes: list(permitted, record?.changes), keep: list(permitted, record?.keep), requests: list(permitted, record?.requests),
    stillWantedQuoted: list(permitted, quoted), stillWantedCount: quoted ? quoted.length : null,
    carried: carried ? { kept: permitted ? [...carried.kept] : null, dropped: permitted ? [...carried.dropped] : null, keptCount: carried.kept.length, droppedCount: carried.dropped.length } : null,
    target: { words: words(permitted, targetWords ?? null), candidates: candidates ? [...candidates] : null, shot: record?.shot ?? null, shotId: record?.shotId ?? null, established: record?.established ?? null },
    decision: record?.decision ?? null, owner: record?.owner ?? null, reason: words(permitted, record?.reason ?? null) ?? (record?.reason ? "(recorded; not shown for this turn)" : null),
    checks: list(permitted, checks), withheld: record?.withheld ?? null,
    card: card ? { kind: card.kind, commandSha: card.commandSha, title: words(permitted, card.title), lines: permitted ? [...card.lines] : null, button: words(permitted, card.button),
      command: permitted ? JSON.stringify(card.command, null, 2) : null,
      source: card.origin === "typed" ? "typed-words" : record ? "semantic-reading" : "server", question: card.question ?? null } : null,
    press,
    lead: conversation?.operationalLead ? { text: words(permitted, conversation.operationalLead.text), writer: conversation.operationalLead.writer ?? null } : null,
    outcome: conversation?.outcome ? { changed: conversation.outcome.changed, statements: permitted ? conversation.outcome.statements.map(row => row.text) : null } : null,
    notRecorded,
  };
}
