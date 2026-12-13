import type { Derivation, EvidenceItem, ExperimentAttempt, ExperimentSpec, ForensicAuditEvent, ForensicCase, ForensicReceipt } from "./contracts";

export interface ForensicCaseView {
  case: ForensicCase;
  evidence: EvidenceItem[];
  experiments: ExperimentSpec[];
  attempts: ExperimentAttempt[];
  receipts: ForensicReceipt[];
  /** Adopted outputs with their retained names; the case detail route returns them. */
  derivations?: Derivation[];
  audit: ForensicAuditEvent[];
  acquisitions: { id: string; state: string; receivedAt: string; error: string | null }[];
}

export interface ForensicComparisonRow {
  path: string;
  a: unknown;
  b: unknown;
  equal: boolean;
}
export interface ForensicComparison {
  a: string;
  b: string;
  sameInputs: boolean;
  sameSpecification: boolean;
  rows: ForensicComparisonRow[];
  limitations: string[];
}
