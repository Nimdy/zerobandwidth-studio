/**
 * One entry point for the P08 follow-on experiments, used by scripts/riemann/providers/arith-provider.mjs.
 */
import { runAprExperiment } from "./apr.ts";
import type { ConsequenceSplit, ConsequenceSummary, ConsequenceTrial } from "./common.ts";
import { runGapExperiment } from "./gaps.ts";
import { runNqrExperiment } from "./nqr.ts";
import type { ConsequenceHypothesisId, ConsequenceScope } from "./protocol.ts";

export const CONSEQUENCE_CARDS: Readonly<Record<ConsequenceHypothesisId, string>> = {
  "H-NQR-1": "CARD-LLS-NQR",
  "H-GAP-1": "CARD-CMS-GAP",
  "H-APR-1": "CARD-LLS-AP",
};

export function runConsequenceExperiment(hypothesisId: ConsequenceHypothesisId, args: {
  split: ConsequenceSplit;
  scope: ConsequenceScope;
  seed: string;
  deadlineNs?: bigint | null;
  maxRssBytes?: number | null;
  onTrial?: (trial: ConsequenceTrial) => void;
}): ConsequenceSummary {
  if (hypothesisId === "H-NQR-1") return runNqrExperiment(args);
  if (hypothesisId === "H-GAP-1") return runGapExperiment(args);
  return runAprExperiment(args);
}
