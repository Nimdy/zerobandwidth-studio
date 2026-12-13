"use client";

import { useEffect, useState } from "react";
import type { Derivation, ForensicReceipt } from "@/lib/forensics/contracts";
import { C2PA_FAILURE_EXPLANATION, c2paFailureKind, type C2paFailureKind } from "@/lib/forensics/source-eligibility-types";
import styles from "./analyst-workspace.module.css";

const STDERR_LIMIT = 65536;

/** Explains a failed C2PA read from the attempt's own retained stderr, read through the verified artifact
 * route. The receipt is not changed; until the stderr is read, nothing is claimed beyond the failure. */
export function C2paFailureNote({ receipt, derivations, caseId }: { receipt: ForensicReceipt; derivations: readonly Derivation[]; caseId: string }) {
  const stderr = derivations.find(d => d.attemptId === receipt.attemptId && d.outputName.endsWith(".stderr"));
  const [kind, setKind] = useState<C2paFailureKind | null>(null);
  useEffect(() => {
    if (!stderr || stderr.output.byteLength > STDERR_LIMIT) { setKind("reader-failed"); return; }
    let live = true;
    fetch(`/api/forensics/artifacts/${stderr.output.id}?caseId=${caseId}`, { cache: "no-store" })
      .then(response => response.ok ? response.text() : "")
      .then(text => { if (live) setKind(c2paFailureKind(text)); }, () => { if (live) setKind("reader-failed"); });
    return () => { live = false; };
  }, [stderr, caseId]);
  return <p className={styles.muted} data-c2pa-failure={kind ?? "reading"}>{kind ? C2PA_FAILURE_EXPLANATION[kind] : "Content Credentials were not read. Reading the retained reader output…"}</p>;
}
