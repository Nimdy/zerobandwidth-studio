/**
 * P03-T05/T06 — the trial record: one planned (file, arm, phase, repetition) cell, whatever happened to it.
 *
 * A trial is never dropped. Failed, timed-out and cancelled cells carry their reason and null measurements (null is
 * "not measured", never 0). Byte counts and durations are canonical Count strings (06 §1). Records serialize as
 * RFC 8785 JCS, one per line (trials.ndjson); the ndjson SHA-256 binds a report to its exact records.
 */
import { createHash } from "node:crypto";

import type { Count, Sha256 } from "../contracts.ts";
import type { Split } from "../datasets/splits.ts";
import { canonicalizeJcs, type JcsValue } from "../jcs.ts";
import type { Contention, HostFacts, ProviderIdentity } from "./provenance.ts";

export const TRIAL_SCHEMA = "riemann-bench-trial/v1" as const;
export const TRIAL_OUTCOMES = ["ok", "failed", "timeout", "cancelled"] as const;
export type TrialOutcome = (typeof TRIAL_OUTCOMES)[number];
export type TrialPhase = "warmup" | "timed";

/**
 * Failure reason codes the runner assigns:
 *  encode_error / decode_error      the arm threw
 *  size_invariant                   reportedBytes != actual artifact length ("missing overhead")
 *  timing_boundary                  a declared stage is missing, duplicated, unknown or outside the timed window
 *  clock_nonmonotonic               the clock went backwards across a window
 *  input_mutated                    the arm modified the input buffer it was given
 *  restoration_mismatch             the arm's own decode did not return the exact original bytes (SHA-256)
 *  independent_verification         the trusted decoder refused the artifact, or its ledger/framing did not add up
 *  reference_conformance            an arm that implements another arm's bytes (a kernel arm) wrote different bytes
 *  trial_time_limit (timeout)       encodeNs + decodeNs exceeded the declared per-trial limit
 *  budget_wall_clock / budget_output_bytes / cancel_requested (cancelled)   the cell never ran
 */
export interface TrialReason {
  code: string;
  detail: string;
}

export interface TrialStage {
  side: "encode" | "decode";
  stage: string;
  durationNs: Count;
}

export interface TrialRecord {
  schema: typeof TRIAL_SCHEMA;
  runLabel: string;
  trialIndex: number;
  fileId: string;
  family: string;
  sourceGroup: string;
  split: Split;
  armId: string;
  phase: TrialPhase;
  repetition: number;
  blockOrder: number;
  inputBytes: Count;
  inputSha256: Sha256;
  outcome: TrialOutcome;
  reason: TrialReason | null;
  outputBytes: Count | null;
  reportedBytes: Count | null;
  payloadBytes: Count | null;
  framingBytes: Count | null;
  encodeNs: Count | null;
  decodeNs: Count | null;
  totalNs: Count | null;
  stages: TrialStage[];
  restorationVerified: boolean;
  independentVerification: "passed" | "failed" | "not_run";
  rssBytesAfter: Count | null;
  timingScope: string;
  contention: Contention;
  provider: ProviderIdentity;
  host: HostFacts;
}

/** Canonical NDJSON: one JCS object per line, each line terminated by "\n". */
export function trialsNdjson(trials: readonly TrialRecord[]): Uint8Array {
  const text = trials.map((t) => new TextDecoder().decode(canonicalizeJcs(t as unknown as JcsValue))).join("\n");
  return new TextEncoder().encode(trials.length === 0 ? "" : `${text}\n`);
}

export function trialsSha256(trials: readonly TrialRecord[]): Sha256 {
  return createHash("sha256").update(trialsNdjson(trials)).digest("hex");
}

/** Parses trials.ndjson text back into records (strict JSON per line; no blank lines except the final newline). */
export function parseTrialsNdjson(text: string): TrialRecord[] {
  if (text === "") return [];
  if (!text.endsWith("\n")) throw new Error("trials.ndjson must end with a newline");
  return text.slice(0, -1).split("\n").map((line) => {
    const t = JSON.parse(line) as TrialRecord;
    if (t.schema !== TRIAL_SCHEMA) throw new Error("unknown trial schema");
    return t;
  });
}

export function trialKey(t: Pick<TrialRecord, "fileId" | "armId" | "phase" | "repetition">): string {
  return `${t.fileId}\u0000${t.armId}\u0000${t.phase}\u0000${t.repetition}`;
}
