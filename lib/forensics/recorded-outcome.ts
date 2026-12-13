/** How a sealed receipt's outcome is presented, from authoritative attempt and receipt state only. The sealed
 * `completion` value is never rewritten: a cancellation is recorded by the protocol as a failed completion, and is
 * shown as exactly that, so a deliberate stop never reads as an analyzer malfunction and a malfunction never reads
 * as a stop. */
import type { AttemptStatus, ForensicReceipt } from "./contracts";

export type RecordedOutcome = "completed" | "partial" | "failed" | "cancelled" | "refused" | "interrupted" | "unknown";

export interface RecordedOutcomeView {
  readonly outcome: RecordedOutcome;
  readonly label: string;
  /** Plain-language explanation of what the sealed completion means for this outcome. */
  readonly explanation: string;
}

const VIEW: Readonly<Record<RecordedOutcome, Omit<RecordedOutcomeView, "outcome">>> = Object.freeze({
  completed: { label: "Completed", explanation: "The analyzer completed and sealed its result." },
  partial: { label: "Partial", explanation: "The analyzer sealed a partial result; its recorded scope and limits apply." },
  failed: { label: "Failed", explanation: "The analysis failed; the receipt records the failure and asserts no result." },
  cancelled: { label: "Cancelled by user — recorded as failed completion", explanation: "A stop was requested and the run was cancelled. The protocol seals a cancelled run as a failed completion; this does not indicate an analyzer malfunction, and no result is asserted." },
  refused: { label: "Refused", explanation: "The run was refused before it produced a result; the receipt records the reason." },
  interrupted: { label: "Interrupted", explanation: "The run was interrupted before settlement; its outcome is not established." },
  unknown: { label: "Awaiting authoritative status", explanation: "The authoritative attempt and receipt state is not yet available." },
});

type ReceiptLike = Pick<ForensicReceipt, "id" | "attemptId" | "completion" | "execution">;
interface DetailLike { readonly receipts: readonly ReceiptLike[]; readonly attempts: readonly { readonly id: string; readonly status: AttemptStatus }[] }

function failureCode(execution: unknown): string | null {
  const e = execution && typeof execution === "object" ? execution as Record<string, unknown> : null;
  const failure = e?.failure && typeof e.failure === "object" ? e.failure as Record<string, unknown> : null;
  const service = e?.service && typeof e.service === "object" ? e.service as Record<string, unknown> : null;
  const error = service?.error && typeof service.error === "object" ? service.error as Record<string, unknown> : null;
  const code = failure?.code ?? error?.code ?? e?.outcome;
  return typeof code === "string" ? code : null;
}

/** The outcome of one sealed receipt, taken from its own attempt (by attemptId) and its recorded execution. */
export function recordedOutcome(detail: DetailLike | null | undefined, receiptId: string): RecordedOutcomeView {
  const receipt = detail?.receipts.find(r => r.id === receiptId);
  if (!receipt) return { outcome: "unknown", ...VIEW.unknown };
  const attempt = detail!.attempts.find(a => a.id === receipt.attemptId);
  const outcome: RecordedOutcome = receipt.completion === "complete" ? "completed"
    : attempt?.status === "cancelled" || failureCode(receipt.execution) === "cancelled" ? "cancelled"
    : attempt?.status === "refused" ? "refused"
    : attempt?.status === "interrupted" ? "interrupted"
    : receipt.completion === "partial" ? "partial" : "failed";
  return { outcome, ...VIEW[outcome] };
}

/** The status shown by an instrument workbench for a sealed receipt that carries no report. */
export function unreportedReceiptStatus(detail: DetailLike | null | undefined, receiptId: string): string {
  const view = recordedOutcome(detail, receiptId);
  return view.outcome === "cancelled" || view.outcome === "interrupted" ? view.label : "Failed / refused";
}
