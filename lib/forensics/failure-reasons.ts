/** Application-authored reasons a failed worker receipt may state. A worker error carries its reason into
 * sealed content only when it is a ForensicClassifiedRefusal whose code is listed here; the sealed text is
 * this registry's own sentence, never the error's message. Every other error keeps the generic sentence, so no
 * exception text, parser stderr, stack trace, path or host detail can reach a receipt. */
import { canonicalForensicJson } from "./canonical";
import { ForensicError, type Finding, type ForensicReceipt } from "./contracts";

export const FORENSIC_WORKER_FAILURE_SCHEMA = "forensic-worker-failure/v1" as const;
/** Unchanged since before #68: the explanation for every unclassified worker failure. */
export const FORENSIC_GENERIC_FAILURE_DETAIL = "Forensic validation or execution failed; no unverified output was sealed.";

/** scripts/verify-forensic-bundle.py keeps an identical copy (WORKER_FAILURE_REASONS) for offline verification. */
export const FORENSIC_FAILURE_REASONS = {
  "metadata-parser-diagnostic": { class: "output-validation", reason: "A parser diagnostic prevents successful bounded metadata context coverage." },
} as const satisfies Record<string, { class: "output-validation"; reason: string }>;
export type ForensicFailureReasonCode = keyof typeof FORENSIC_FAILURE_REASONS;
export type ForensicFailureClass = (typeof FORENSIC_FAILURE_REASONS)[ForensicFailureReasonCode]["class"];
export interface ForensicWorkerFailure { schema: typeof FORENSIC_WORKER_FAILURE_SCHEMA; class: ForensicFailureClass; code: ForensicFailureReasonCode }

/** A known validation refusal. It remains an ordinary fail-closed ForensicError for every other caller. */
export class ForensicClassifiedRefusal extends ForensicError {
  readonly reasonCode: ForensicFailureReasonCode;
  constructor(code: ForensicFailureReasonCode, status: number, errorCode: string) {
    super(FORENSIC_FAILURE_REASONS[code].reason, status, errorCode);
    this.name = "ForensicClassifiedRefusal"; this.reasonCode = code;
  }
}

const CLASS_PREFIX: Record<ForensicFailureClass, string> = { "output-validation": "Output validation refused the analyzer result" };
function classifiedRecord(code: ForensicFailureReasonCode): { detail: string; failure: ForensicWorkerFailure } {
  const known = FORENSIC_FAILURE_REASONS[code];
  return {
    detail: `${CLASS_PREFIX[known.class]} (${code}): ${known.reason} No observation was published; the analyzer's outputs are retained only as unverified material of this failed record.`,
    failure: { schema: FORENSIC_WORKER_FAILURE_SCHEMA, class: known.class, code },
  };
}

/** The detail and structured classification a failed worker receipt records for this error. */
export function workerFailureRecord(error: unknown): { detail: string; failure: ForensicWorkerFailure | null } {
  if (!(error instanceof ForensicClassifiedRefusal) || !Object.hasOwn(FORENSIC_FAILURE_REASONS, error.reasonCode)) return { detail: FORENSIC_GENERIC_FAILURE_DETAIL, failure: null };
  return classifiedRecord(error.reasonCode);
}

const NOTICE_LIMITATION = "No tool observation or media finding is inferred from this execution outcome.";
/** The execution-status notice the worker seals when it, not the analyzer, ends an attempt. It records why
 * no result exists; it is not a measurement and never a finding about the media. Unchanged since 2026-09-30. */
export function workerFailureNotice(attemptId: string, outcome: string, detail: string): { findings: Finding[]; limitations: string[] } {
  return {
    findings: [{ id: "analysis-unavailable", kind: "unknown", name: "Analyzer result unavailable", value: detail, unit: null,
      method: "cockpit-forensic-worker/v1", scope: { attemptId, outcome }, supportingEvidence: [], contradictingEvidence: [], limitations: [detail] }],
    limitations: [detail, NOTICE_LIMITATION],
  };
}

const NOTICE_EXECUTION = ["application", "detail", "launch", "outcome", "preparation"];
// Counted in UTF-16 code units: the unit contracts.ts text() bounds every receipt limitation by. The verifier counts the same way.
const NOTICE_DETAIL_MAX_UTF16 = 4096;
/** The outcome and reason code of a failed receipt whose only finding is the worker's exact notice, else null.
 * Recognized only whole: no service execution, a registered classification bound to its own sentence, and every
 * finding and limitation equal to what the worker writes for that detail. scripts/verify-forensic-bundle.py
 * applies the same rule offline. A receipt carrying a qualification binding never matches. */
export function workerFailureNoticeOf(receipt: ForensicReceipt): { outcome: "failed" | "refused" | "cancelled"; code: ForensicFailureReasonCode | null } | null {
  const execution = receipt.execution, detail = execution.detail, outcome = execution.outcome, classified = Object.hasOwn(execution, "failure");
  if (receipt.completion !== "failed" || receipt.id !== receipt.attemptId || canonicalForensicJson(Object.keys(execution).sort()) !== canonicalForensicJson([...NOTICE_EXECUTION, ...(classified ? ["failure"] : [])].sort())) return null;
  if (outcome !== "failed" && outcome !== "refused" && outcome !== "cancelled" || typeof detail !== "string" || !detail.trim() || detail.length > NOTICE_DETAIL_MAX_UTF16
    || [execution.launch, execution.preparation, execution.application].some(value => value !== null && (typeof value !== "object" || Array.isArray(value)))) return null;
  let code: ForensicFailureReasonCode | null = null;
  if (classified) {
    const failure = execution.failure, claimed = failure && typeof failure === "object" && !Array.isArray(failure) ? failure.code : undefined;
    if (typeof claimed !== "string" || !Object.hasOwn(FORENSIC_FAILURE_REASONS, claimed)) return null;
    const known = classifiedRecord(claimed as ForensicFailureReasonCode);
    if (outcome !== "failed" || canonicalForensicJson(failure) !== canonicalForensicJson(known.failure) || detail !== known.detail) return null;
    code = known.failure.code;
  }
  const notice = workerFailureNotice(receipt.attemptId, outcome, detail);
  if (canonicalForensicJson(receipt.findings) !== canonicalForensicJson(notice.findings) || canonicalForensicJson(receipt.limitations) !== canonicalForensicJson(notice.limitations)) return null;
  return { outcome, code };
}
