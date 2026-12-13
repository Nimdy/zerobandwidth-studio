import {parseEarlyFaceObservationPolicy} from "@/lib/lab/lab-early-face-policy";
import {prismFaceStopEventKey} from "@/lib/receipts/prism-face-stop";
import "server-only";
import sharp from "sharp";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { readPrismFaceBundle } from "@/lib/lab/prism-face-bundle-server";
import type { LabRunListing } from "@/lib/lab/lab-store";
import type { GenerationReceiptProjection, JsonValue } from "@/lib/receipts/types";
import type { LabPrismPreview, LabPrismPreviewImage } from "@/lib/lab/lab-prism-preview";
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
/** Read only: this owner never reads a tensor, starts inference, writes a cache or repairs a checkpoint. */
export async function readWorkerPrismFacePreview(run: LabRunListing, receipt: GenerationReceiptProjection, readBundle = readPrismFaceBundle): Promise<LabPrismPreview | null> {
  const pack = object(receipt.links['workflow-package'].latestEvent?.payload), resource = object(pack?.resource), source = object(resource?.sourceSnapshot);
  if (source?.version !== 2 && !run.earlyFaceObservation?.requested)
    return null;
  const answer: LabPrismPreview = { runId: run.runId, promptId: null, owner: "workflow-worker", source: "live-unsealed-callback-x0", status: "waiting", reason: null, images: [], observation: { revision: run.earlyFaceObservation?.revision ?? 0, sealed: false, callbacks: [], reports: [] } };
  if (run.purgedAt)
    return { ...answer, status: "unavailable", reason: "This take was permanently deleted; retained receipt facts remain available separately." };
  if (receipt.status !== "available" || source?.version !== 2 || !source.earlyFaceObservation || resource?.sourceSha256 !== run.sourceSha256)
    return { ...answer, status: "unavailable", reason: "This opted-in Run's receipt cannot establish its frozen observation policy." };
  let policy;
  try{policy=parseEarlyFaceObservationPolicy(source.earlyFaceObservation);}catch{return {...answer,status:"unavailable",reason:"Recorded early face policy is malformed."};}
  const decision=receipt.faceStopDecisions?.[0]??null;
  const decisionEvent=decision?receipt.history.find(e=>e.eventKey===prismFaceStopEventKey(decision)&&e.state==="present"&&stableJsonSha256(e.payload)===stableJsonSha256(decision)):null;
  const request=run.earlyFaceObservation?.stop;
  answer.observation!.stop={mode:policy.mode,decision:decision&&decisionEvent?{eventId:decisionEvent.eventId,policySha256:decision.authority.policySha256,counts:decision.counts}:null,requestState:decision&&decisionEvent&&request?.decisionEventId===decisionEvent.eventId&&request.decisionSha256===stableJsonSha256(decision)?request.request.state:"not-recorded",outcome:run.status};
  if(answer.observation!.stop!.requestState==="pending"&&["succeeded","failed","stopped"].includes(run.status)){answer.observation!.stop!.requestState="terminal-before-request";answer.observation!.stop!.requestStateDerived=true;}
  answer.promptId = run.runId;
  answer.observation!.reports = receipt.faceObservations ?? [];
  const summaries = run.earlyFaceObservation;
  answer.observation!.sealed = summaries?.sealed ?? false;
  answer.observation!.callbacks = ([1, 2] as const).map(callbackIndex => { const fact = receipt.faceObservations?.find(row => row.callbackIndex === callbackIndex); return { callbackIndex, status: fact?.status ?? summaries?.callbacks.find(row => row.callbackIndex === callbackIndex)?.status ?? "waiting", reason: fact?.reason ?? null }; });
  for (const report of receipt.faceObservations ?? []) {
    if (!report.bundle || !report.tiny || !report.tap)
      continue;
    try {
      const bundle = await readBundle(report.bundle.manifestSha256);
      if (!bundle || stableJsonSha256(bundle.observation as unknown as JsonValue) !== stableJsonSha256(report as unknown as JsonValue)) {
        answer.reason = "Recorded pictures are unavailable; immutable face facts remain recorded.";
        continue;
      }
      const png = await sharp({ create: { width: 2880, height: 544, channels: 3, background: '#000' } }).composite(bundle.images.map((frame, index) => ({ input: Buffer.from(frame.png, 'base64'), left: index * 960, top: 0 }))).png().toBuffer();
      const tiny = report.tiny;
      const image: LabPrismPreviewImage = { callbackIndex: report.callbackIndex, step: report.samplerStep, sha256: report.tap.sha256, indexSha256: report.tap.indexSha256, packSha256: report.tap.packSha256, latentShape: tiny.latentShape, latentFrames: [0, 8, 15], png: `data:image/png;base64,${png.toString('base64')}`, tiny: { architecture: tiny.architecture, manifestSha256: tiny.manifestSha256, weightsSha256: tiny.weightsSha256, runtime: tiny.runtime, decodedShape: tiny.decodedShape, outputFrames: tiny.frames.map(frame => frame.frame), outputPngSha256: tiny.frames.map(frame => frame.sha256), temporal: tiny.temporal, cached: true } };
      answer.images.push(image);
    }
    catch {
      answer.reason = "Recorded pictures could not be verified; immutable receipt facts remain recorded.";
    }
  }
  answer.status = answer.images.length || answer.observation!.reports.length ? "available" : answer.observation!.sealed || summaries?.error ? "unavailable" : "waiting";
  answer.reason ??= summaries?.error ?? (answer.observation!.reports.length === 2 ? null : "Waiting for the worker's bounded CPU observations; viewing this page starts no inference.");
  return answer;
}
