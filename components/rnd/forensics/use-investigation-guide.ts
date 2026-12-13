"use client";

import { useMemo } from "react";
import { investigationGuide } from "@/lib/forensics/investigation-guide";
import type { AnalystWorkspace } from "./use-analyst-workspace";
import { toolInputLimit } from "./analyst-tools";
import { useKnownLineages } from "./use-known-lineages";

type Lineages = Parameters<typeof investigationGuide>[0]["lineages"];

/** The guided-investigation projection for the evidence in focus, shared by the overview and the evidence stage.
 * Lineage declarations are included once they load; a failed lineage read leaves them out rather than guessing. */
export function useInvestigationGuide(w: AnalystWorkspace) {
  const known = useKnownLineages(w.caseId, w.detail?.audit.length) as { lineages?: unknown; error?: unknown } | null;
  const lineages = (Array.isArray(known?.lineages) && !known?.error ? known.lineages : null) as Lineages;
  return useMemo(() => w.detail && w.evidenceId ? investigationGuide({ detail: w.detail, evidenceId: w.evidenceId, tools: w.tools, inputLimit: id => toolInputLimit(id, w.analyzers),
    findings: w.investigation?.caseId === w.caseId ? w.investigation.findings : null, lineages }) : null,
  [w.detail, w.evidenceId, w.tools, w.analyzers, w.investigation, w.caseId, lineages]);
}
