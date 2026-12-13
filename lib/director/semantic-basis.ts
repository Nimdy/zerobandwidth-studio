import "server-only";
/**
 * THE SEMANTIC BASIS OF A STUDIO OPERATION (r14, owner directive 2026-11-29: Studio-wide semantic Director).
 *
 * Existing owners verify an operation by re-parsing the artist's recorded words with their family's typed parser. A
 * natural request ("I want to make a two-minute film about…") will not re-parse, and the directive forbids recording a
 * fabricated canonical phrase as if the artist typed it. So an owner may instead accept a SEMANTIC BASIS: the route
 * validated the 35B's reading into this exact command (targets resolved from the records, arguments through the family's
 * own parser) and recorded it on the same request (`semanticAdmission`). The basis is never its own authorization:
 *  - "direct" admissions are allowed only for reads, previews and unadopted drafts (`DIRECTOR_SEMANTIC_DIRECT_KINDS`);
 *  - anything that saves, creates, records a decision, adopts, authorizes or applies needs mode "card": the artist
 *    pressed the server-written proposal card that names this exact command (its sha), and the press is its own turn.
 * The owner still runs every check it runs for a typed command (sources, versions, bindings, admission, budgets).
 */
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { readDirectorMessages, readDirectorMotionDraftRequest, type DirectorSemanticAdmission } from "@/lib/projects/director";
import type { DirectorOperationKind } from "./operation-catalogue";

/** The kinds a validated reading may run without a card: they read, preview, or write only an unadopted draft. */
export const DIRECTOR_SEMANTIC_DIRECT_KINDS: ReadonlySet<DirectorOperationKind> = new Set<DirectorOperationKind>([
  /* review r14 (finding 10): a literal motion preview has no semantic adapter (its words must be the artist's own) and a
     story revision replaces the draft under review, so neither is admitted directly. */
  "inspect-character-references", "review-board-production", "preview-still-direction",
  "review-cut", "review-project-quality", "propose-story",
]);

export function directorCommandSha(command: unknown): string {
  return stableJsonSha256(command);
}

/** Owner input: how this command is authorized besides the artist's typed words. */
export type DirectorCommandBasis = { readonly kind: "semantic" };

/**
 * Whether the request's recorded semantic admission covers THIS command for THIS artist turn. For mode "card", the turn
 * must be the artist's press of the proposal card whose server-written message names the same command sha.
 */
export async function directorSemanticBasisHolds(input: { readonly projectId: string; readonly requestId: string; readonly userMessageId: string;
  readonly command: { readonly kind: string } }): Promise<boolean> {
  const admission: DirectorSemanticAdmission | undefined = readDirectorMotionDraftRequest(input.projectId, input.requestId)?.semanticAdmission;
  if (!admission || admission.version !== 1 || admission.kind !== input.command.kind || admission.userMessageId !== input.userMessageId) return false;
  if (admission.commandSha !== directorCommandSha(input.command)) return false;
  if (admission.mode === "direct") return DIRECTOR_SEMANTIC_DIRECT_KINDS.has(input.command.kind as DirectorOperationKind);
  if (!admission.proposalMessageId) return false;
  const messages = await readDirectorMessages(input.projectId, 1000);
  const proposal = messages.find(row => row.id === admission.proposalMessageId);
  const press = messages.find(row => row.id === input.userMessageId);
  const card = proposal?.role === "assistant" ? proposal.conversation?.semanticProposal : undefined;
  return !!card && card.commandSha === admission.commandSha && card.kind === input.command.kind
    && press?.role === "user" && press.conversation?.semanticPress?.proposalMessageId === admission.proposalMessageId;
}
