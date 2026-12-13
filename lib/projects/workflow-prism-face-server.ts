import {createWorkflowPrismFaceStop} from "@/lib/projects/workflow-prism-face-stop-server";
import type {PrismFaceStopCheckpoint} from "@/lib/receipts/prism-face-stop";
import "server-only";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { cockpitDb } from "@/lib/server/sqlite";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import { prismFaceAuthorityFromReceipt, prismFaceEventKey, foldPrismFaceObservations } from "@/lib/receipts/prism-face-observation";
import { createEarlyFaceSession, type EarlyFaceCheckpoint, type EarlyFaceSession } from "@/lib/lab/prism-face-session";
import type { WorkflowPackageJobPayload } from "@/lib/projects/workflow-package-job-contract";
import type { JsonValue } from "@/lib/receipts/types";
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const same = (a: unknown, b: unknown) => stableJsonSha256(a as JsonValue) === stableJsonSha256(b as JsonValue);
const none: EarlyFaceSession = { tick() { }, stop() { }, async seal() { }, dispose() { } };
export interface WorkflowPrismFaceInput {
  runId: string;
  evidenceEpoch: string;
  resource: WorkflowPackageJobPayload["resource"];
  generation: number;
  assertLive: () => void;
  readResult: () => Record<string, unknown>;
  merge: (patch: Record<string, unknown>) => unknown;
  stopControl?: {read:()=>{stopRequested:boolean;terminal:boolean};request:(checkpoint:PrismFaceStopCheckpoint)=>void};
}
export interface WorkflowPrismFaceDependencies {
  readReceipt: typeof readGenerationReceipt;
  create: typeof createEarlyFaceSession;
  append: typeof appendGenerationReceiptEvidence;
  commit: <T>(fn: () => T) => T;
  now:()=>Date;
}
const defaults: WorkflowPrismFaceDependencies = { readReceipt: readGenerationReceipt, create: createEarlyFaceSession, append: appendGenerationReceiptEvidence, now:()=>new Date(),
  commit(fn) { const db = cockpitDb(); db.exec("SAVEPOINT prism_face_publication"); try {
    const value = fn();
    db.exec("RELEASE SAVEPOINT prism_face_publication");
    return value;
  }
  catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT prism_face_publication");
    db.exec("RELEASE SAVEPOINT prism_face_publication");
    throw error;
  } }
};
/** Same existing worker lease and observation loop. Unopted Runs perform no extra IO. */
export function createWorkflowPrismFaceSession(input: WorkflowPrismFaceInput, overrides: Partial<WorkflowPrismFaceDependencies> = {}): EarlyFaceSession {
  const source = object(input.resource.sourceSnapshot);
  if (input.resource.type !== "lab-run" || source?.version !== 2 || !source.earlyFaceObservation)
    return none;
  const deps = { ...defaults, ...overrides };
  let inner: EarlyFaceSession | null = null, disposed = false, stopping: string | null = null, lastError: string | null = null;
  const unavailable = (reason: string) => { input.assertLive(); const message = reason.slice(0, 2000); if (message !== lastError) {
    input.merge({ earlyFaceObservationError: message });
    lastError = message;
  } };
  const stopController=createWorkflowPrismFaceStop(input,deps,unavailable);
  const begin = () => {
    if (inner || disposed)
      return inner;
    input.assertLive();
    try {
      const receipt = deps.readReceipt(input.runId);
      if (receipt.status !== "available")
        throw new Error("Early observation receipt is unavailable; rendering remains independent.");
      if (!receipt.history.some(event => event.eventKey === "submitted-graph:accepted" && event.state === "present"))
        return null;
      const authority = prismFaceAuthorityFromReceipt(receipt.history, receipt.run!);
      if (authority.sourceSha256 !== input.resource.sourceSha256 || !same(authority.policy, source.earlyFaceObservation))
        throw new Error("Early observation source differs from the immutable Run policy.");
      inner = deps.create({ authority, generation: input.generation, checkpoint: input.readResult().earlyFaceObservation, assertLive: input.assertLive,
        persist(checkpoint) { input.assertLive(); input.merge({ earlyFaceObservation: checkpoint }); }, unavailable,
        publishReceipt(observation, next) {
          deps.commit(() => {
            input.assertLive();
            const stored = input.readResult().earlyFaceObservation as EarlyFaceCheckpoint | undefined, slot = stored?.slots?.[observation.callbackIndex - 1];
            if (!stored || stored.revision + 1 !== next.revision || !same(stored.authority, authority) || slot?.state !== "sealed" || !same(slot.observation, observation) || slot.token !== observation.attempt.token)
              throw new Error("Early observation publication lost its exact sealed attempt.");
            const current = deps.readReceipt(input.runId);
            if (current.status !== "available" || !same(prismFaceAuthorityFromReceipt(current.history, current.run!), authority))
              throw new Error("Early observation receipt authority changed before publication.");
            foldPrismFaceObservations([...current.history.filter(event => event.eventKey !== prismFaceEventKey(observation)), { link: "measurements", state: "present", eventKey: prismFaceEventKey(observation), runId: input.runId, payload: observation }], current.run!);
            deps.append({ runId: input.runId, evidenceEpoch: input.evidenceEpoch, eventKey: prismFaceEventKey(observation), link: "measurements", state: "present", payload: observation as unknown as JsonValue });
            input.assertLive();
            input.merge({ earlyFaceObservation: next });
          });
        }
      });
      if (stopping)
        inner.stop(stopping);
      return inner;
    }
    catch (error) {
      unavailable(error instanceof Error ? error.message : String(error));
      return null;
    }
  };
  return { tick() { begin()?.tick(); }, considerStop() { if(!disposed&&!stopping)stopController.consider(); }, stop(reason) { stopping = reason; inner?.stop(reason); }, async seal(reason) {
      stopping ??= reason;
      const session = begin();
      if (!session) {
        unavailable("No accepted stage-1 callback authority was available; no early face observation was appended.");
        return;
      }
      try {
        await session.seal(stopping);
      }
      catch (error) {
        input.assertLive();
        unavailable(error instanceof Error ? error.message : String(error));
      }
    }, dispose() { disposed = true; inner?.dispose(); } };
}
