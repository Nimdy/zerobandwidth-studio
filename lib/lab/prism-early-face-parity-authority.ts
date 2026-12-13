import "server-only";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import type { LabPrismGate } from "@/lib/comfy/ltx25-lab-prism-packages";
import { parseLabRunSourceSnapshot } from "@/lib/lab/lab-run-contract";
import { completedEarlyFaceWorkload, type EarlyFacePrismRole } from "@/lib/lab/prism-early-face-parity";
import { readPrismParityGenerationAuthority, type PrismParityIntakeDependencies, PrismParityIntakeError } from "@/lib/lab/prism-parity-intake-server";
import { foldPrismFaceObservations, prismFaceEventKey } from "@/lib/receipts/prism-face-observation";
const obj = (v: unknown): Record<string, unknown> | null => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
function need(v: unknown, reason: string): asserts v { if (!v) throw new PrismParityIntakeError(reason); }

/** Immutable extraction only; artifact verification and publication remain intake-owned. */
export function readEarlyFacePrismRoleAuthority(role: EarlyFacePrismRole, runId: string, gate: LabPrismGate,
  d: Pick<PrismParityIntakeDependencies, "readReceipt" | "readRun" | "assertModels">) {
  const measured = role === "observe" || role === "arm";
  const packageId = role === "breaktest" ? gate.breakTest : role === "twin" || role === "repeat" ? gate.twin : gate.prism;
  const authority = readPrismParityGenerationAuthority(runId, packageId, gate, d, measured ? 2 : 1);
  const source = parseLabRunSourceSnapshot(authority.sourceSnapshot);
  need(source && source.runId === runId && source.version === (measured ? 2 : 1), "Parity role has the wrong immutable observation source");
  let workload: { sourceVersion: 1; events: [] } | ReturnType<typeof completedEarlyFaceWorkload>["workload"] = { sourceVersion: 1, events: [] };
  const used = [...authority.used];
  if (measured) {
    const receipt = d.readReceipt(runId);
    need(receipt.status === "available" && receipt.run?.id === runId, "Measured role receipt is unavailable");
    const reports = foldPrismFaceObservations(receipt.history, receipt.run).sort((a,b) => a.callbackIndex - b.callbackIndex);
    need(reports.length === 2, "Both immutable measured callback reports are required");
    const events = reports.map(report => {
      const matching = receipt.history.filter(e => e.eventKey === prismFaceEventKey(report) && e.link === "measurements" && e.state === "present");
      need(matching.length === 1, "Callback report lacks its unique immutable event");
      const event = matching[0];
      need(event.runId === runId && stableJsonSha256(event.payload) === stableJsonSha256(report), "Callback event belongs to another Run");
      used.push({ eventId: event.eventId, payloadSha256: event.payloadSha256 });
      return { eventId: event.eventId, payloadSha256: event.payloadSha256, eventKey: event.eventKey, observation: report };
    });
    const complete = completedEarlyFaceWorkload({ sourceVersion: 2, events }, {
      runId, packageId, revisionId: authority.facts.expectedRevision as string,
      manifestSha256: authority.facts.configuration.manifestSha256,
    });
    need(source.version === 2 && stableJsonSha256(source.earlyFaceObservation) === stableJsonSha256(complete.policy), "Measured policy differs from immutable source");
    const files = authority.tapValue?.files;
    need(Array.isArray(files), "Completed callbacks lack a final tap manifest");
    for (const event of complete.workload.events) {
      const report = event.observation, name = `step-${String(report.callbackIndex).padStart(3, "0")}`;
      const matches = files.map(obj).filter(file => file?.path === `${runId}/stage1/tap/${name}.safetensors`);
      need(matches.length === 1 && matches[0]?.label === "stage1" && matches[0].stream === "tap" && matches[0].step === report.callbackIndex && matches[0].sha256 === report.tap!.sha256,
        "Measured callback tensor differs from the unique final tap file");
      need(report.tap!.packSha256 === authority.facts.taps?.pack, "Measured callback pack differs from the final manifest");
      // The captured live index is a growing-file snapshot. Never replace its SHA
      // or require equality with the final index; exact tensor identity is above.
    }
    workload = complete.workload;
  }
  const facts = { ...authority.facts, workload };
  return { ...authority, facts, used, role,
    fence: stableJsonSha256({ generation: authority.fence, facts, used }),
  };
}
