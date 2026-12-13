import type { RenderStatus } from "./types";

export type ReferenceRecoveryAction =
  | "queue"
  | "attach-ledger"
  | "probe-deterministic"
  | "attach-deterministic"
  | "ambiguous";

/**
 * Crash-recovery policy for the guarded reference lane.
 *
 * `prepared` is durably written before model preparation and is therefore
 * safe to retry. `submitting` is written immediately before the HTTP boundary;
 * from that point onward only ComfyUI's deterministic job UUID can prove
 * whether the prompt crossed the boundary. Unknown is deliberately not treated
 * as absent: requeueing then could duplicate a 22B render.
 */
export function decideReferenceRecovery(input: {
  ledgerPromptId: string | null;
  parityStatus: string | null;
  deterministicPromptPhase?: RenderStatus["phase"] | null;
}): ReferenceRecoveryAction {
  if (input.ledgerPromptId) return "attach-ledger";
  if (!input.parityStatus || input.parityStatus === "prepared") return "queue";
  if (input.deterministicPromptPhase == null) return "probe-deterministic";
  return input.deterministicPromptPhase === "unknown"
    ? "ambiguous"
    : "attach-deterministic";
}
