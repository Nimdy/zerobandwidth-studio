import "server-only";
import { createHash } from "node:crypto";
import type { RoomPassRow } from "@/lib/brain/room-pass";
import type { DirectorAnswerProvenanceCall, DirectorConversationMessage } from "@/lib/director/conversation-types";
import { readDirectorMessages } from "@/lib/projects/director";
import { directorHeldDrop, directorLeadWithoutHeldWords } from "@/lib/director/withheld-words";

/**
 * A DIRECTOR TURN'S RAW ANSWER IS READ BACK ONLY WHEN THE TURN DELIVERED IT AS WRITTEN (S1 delivery, ported from S1′
 * ae2f5e6e; design: docs/DIRECTOR_FOUNDATION.md "Delivery"). The Room Pass keeps every call whole (`room_passes`), and that
 * storage is the audit record: nothing here reads it differently or changes it. What a read serves of a Director pass
 * (`pass: "director"`: the conversation, its first reply, the Editor, a story or motion draft) carries a call's raw answer
 * only when the turn's own message shows that answer delivered as written. Otherwise the answer reads as null with
 * `answerHeld` naming why:
 *   - "withheld": the turn's checks refused it, or it was withheld at settling (the records changed while it was written);
 *   - "replaced": a later call replaced this one (a story repair);
 *   - "trimmed": the pass dropped part of it before the rest was shown (a first reply's question or next step, or a sentence
 *     whose operational statement the records do not hold, `reading.removed`);
 *   - "failed": the call or the turn failed;
 *   - "undelivered": no delivered message carries it (the turn is still being written, or never finished), or the message
 *     that names the pass records nothing that shows it delivered as written.
 * FAIL CLOSED (S1 review H2): an answer is served only on POSITIVE evidence in the turn's own record. A message with a
 * reading delivered it when the reading did not fail, carries no validation and was not marked undelivered. A motion
 * draft's message has no reading; its record is its own fields: `motionProposalError` is a failed draft, and an issued
 * candidate delivered its reply as written only when the message's words are exactly the `reply` the specialist wrote in
 * this call's answer (a reply replaced by the plain-names or claim check, or renamed, is "replaced"). Any other message
 * (no reading, an unknown writer) is held.
 * A later call's prompt that carries an earlier held answer (a repair's "your draft was …") is held past the pass's first
 * prompt: those messages read as their sha256 and length. The prompt, sizes and everything else stay. A planning pass's
 * draft is the planning owner's, read as before.
 *
 * WHAT A HELD ANSWER LEAVES BESIDE IT IS HELD WITH IT (S1 boundary disclosure audit, `withheld-words.ts`):
 *   - its `reasoning` (the model's own reasoning_content) and `thinking` read as null whenever its answer is held, or an
 *     earlier held answer was in its prompt (a repair's reasoning restates the refused draft); `reasoningHeld` says so,
 *     and the reasoning's token count stays;
 *   - every `dropped` record of a Director pass names its item by kind and hash and its reason by kind, keeping the
 *     Studio's own explanation (which check, what the record holds) and never the answer's words;
 *   - a prompt carrying an earlier withheld lead written before that lead stopped repeating its words reads without them.
 */
export type DirectorHeldAnswer = "withheld" | "replaced" | "trimmed" | "failed" | "undelivered";
export type DirectorReadRoomPassRow = RoomPassRow & { readonly answerHeld?: DirectorHeldAnswer; readonly reasoningHeld?: true };

/** The `reply` a motion specialist wrote in this call's raw answer (its JSON), or null when there is none to read. */
function specialistReply(answer: string | null): string | null {
  try {
    const value: unknown = JSON.parse(answer ?? "");
    return value && typeof value === "object" && typeof (value as { reply?: unknown }).reply === "string" ? (value as { reply: string }).reply : null;
  } catch { return null; }
}
/** Why a turn's message did not deliver this call's model answer as written; null only on positive evidence that it did. */
function heldBy(message: DirectorConversationMessage, row: RoomPassRow): DirectorHeldAnswer | null {
  const conversation = message.conversation, reading = conversation?.reading;
  if (reading) {
    if (reading.status === "failed") return "failed";
    if (reading.provenance?.delivery?.delivered === false || reading.validation?.length) return "withheld";
    /* Sentences left out before delivery (V1 closeout, claims): the words shown are not the answer as written. */
    if (reading.removed?.length) return "trimmed";
    return null;
  }
  if (conversation?.motionProposalError) return "failed";
  if (conversation?.motionCandidate) {
    const reply = specialistReply(row.answer);
    return reply !== null && reply.trim() === message.text.trim() ? null : "replaced";
  }
  return "undelivered";
}
/** A call the turn's provenance names as not shown: refused by the checks, replaced by a repair, undelivered or failed. */
function callHeld(call: DirectorAnswerProvenanceCall | undefined): DirectorHeldAnswer | null {
  if (!call || call.outcome === "accepted") return null;
  return call.outcome === "failed" ? "failed" : call.outcome === "replaced" ? "replaced" : call.outcome === "undelivered" ? "undelivered" : "withheld";
}
const heldText = (text: string) => `[held: sha256 ${createHash("sha256").update(text).digest("hex")}, ${text.length} chars]`;

export async function directorReadRoomPassRows(projectId: string, rows: readonly RoomPassRow[]): Promise<DirectorReadRoomPassRow[]> {
  if (!rows.some(row => row.pass === "director")) return [...rows];
  const turns = new Map<string, DirectorConversationMessage>();
  for (const message of await readDirectorMessages(projectId, 100_000)) {
    if (message.role === "assistant" && message.roomPassId) turns.set(message.roomPassId, message);
  }
  const held = (row: RoomPassRow): DirectorHeldAnswer | null => {
    const turn = turns.get(row.passId);
    return row.status === "failed" ? "failed" : row.status !== "ok" ? "withheld" : row.dropped.length ? "trimmed"
      : !turn ? "undelivered" : heldBy(turn, row) ?? callHeld(turn.conversation?.reading?.provenance?.calls?.[row.callIndex]);
  };
  const passes = new Map<string, RoomPassRow[]>();
  for (const row of rows) if (row.pass === "director") passes.set(row.passId, [...passes.get(row.passId) ?? [], row]);
  return rows.map(row => {
    if (row.pass !== "director") return row;
    const answerHeld = held(row), calls = [...passes.get(row.passId)!].sort((a, b) => a.callIndex - b.callIndex);
    const first = calls[0], earlierHeld = calls.some(other => other.callIndex < row.callIndex && held(other));
    /* What follows the pass's first prompt in a later call is an earlier answer and what was said of it: held with it. */
    const messages = row.messages.map((message, at) => earlierHeld && at >= first.messages.length ? { ...message, content: heldText(message.content) }
      : directorLeadWithoutHeldWords(message.content) === message.content ? message : { ...message, content: directorLeadWithoutHeldWords(message.content) });
    const dropped = row.dropped.map(directorHeldDrop);
    const reasoning = answerHeld || earlierHeld ? { reasoning: null, thinking: null, ...(row.reasoning || row.thinking ? { reasoningHeld: true as const } : {}) } : {};
    return { ...row, ...(answerHeld ? { answer: null, answerHeld } : {}), messages, dropped, ...reasoning };
  });
}
