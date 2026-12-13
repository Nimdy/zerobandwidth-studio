import "server-only";
import { OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { readWorkflowPackageRuntimeCheckpoint } from "@/lib/receipts/workflow-package-runtime";
import type { GenerationReceiptJsonObject, JsonValue } from "@/lib/receipts/types";
import { bindPrismAttentionRaw, parsePrismAttentionRaw, parseAttentionJsonBytes, prismAttentionEventKey,
  PRISM_ATTENTION_MAX_CAPTURE_BYTES, type AttentionStage } from "@/lib/receipts/prism-attention";
import { foldPrismAttentionObservations, prismAttentionAuthoritiesFromHistory, isAttentionPackageRevision } from "@/lib/receipts/prism-attention-fold";
import type { AttentionTapProof } from "@/lib/receipts/prism-attention-tap-proof";
import { readLabPrismMetadataBytes, readLabPrismTapBytes, labPrismTapStampHolds,
  type LabPrismTapRead, type LabPrismTapStamp } from "@/lib/lab/lab-prism-taps-server";
import { refusalText } from "@/lib/server/refusal-text";

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const STAGES:readonly AttentionStage[] = ["stage1", "stage2"];
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
/** Evidence this recorder refuses to adopt; its message is written for the person reading the Run (P0 #18). */
class AttentionAdoptionError extends Error { constructor(message: string) { super(message); this.name = "AttentionAdoptionError"; } }
function need(value: unknown, message: string): asserts value { if (!value) throw new AttentionAdoptionError(`Attention adoption: ${message}`); }

export interface LabPrismAttentionDependencies {
  readReceipt: typeof readGenerationReceipt;
  checkpoint: typeof readWorkflowPackageRuntimeCheckpoint;
  readMetadata: typeof readLabPrismMetadataBytes;
  readTap: typeof readLabPrismTapBytes;
  identify: typeof identifyLocalArtifact;
  append: typeof appendGenerationReceiptEvidence;
  outputDir: string;
}
const DEFAULTS: LabPrismAttentionDependencies = {
  readReceipt:readGenerationReceipt, checkpoint:readWorkflowPackageRuntimeCheckpoint,
  readMetadata:readLabPrismMetadataBytes, readTap:readLabPrismTapBytes,
  identify:identifyLocalArtifact, append:appendGenerationReceiptEvidence, outputDir:OUTPUT_DIR,
};

/** The supported revision comes from the same static owner the history fold uses. */
export { isAttentionPackageRevision };

function captureAuthority(runId:string,d:LabPrismAttentionDependencies) {
  need(UUID.test(runId),"invalid Run id");
  const receipt=d.readReceipt(runId);
  need(receipt.status==="available"&&receipt.run&&receipt.evidenceEpoch,"receipt unavailable");
  const checkpoint=d.checkpoint({runId,evidenceEpoch:receipt.evidenceEpoch});
  need(isAttentionPackageRevision(checkpoint.packageId,checkpoint.revisionId),"unsupported package revision");
  need(checkpoint.submitted.state==="present"&&checkpoint.executed.state==="present","accepted/executed graph unavailable");
  const authority=prismAttentionAuthoritiesFromHistory(receipt.history,{id:runId,promptId:receipt.run.promptId});
  need(checkpoint.runId===runId&&checkpoint.submitted.promptId===authority.stage1.promptId&&checkpoint.executed.promptId===authority.stage1.promptId
    &&checkpoint.submitted.graphSha256===authority.stage1.submittedGraphSha256&&checkpoint.executed.graphSha256===authority.stage1.executedGraphSha256
    &&checkpoint.modelManifest?.manifestSha256===authority.stage1.modelManifestSha256,"runtime checkpoint authority differs from the receipt");
  const events=receipt.history.filter(event=>event.eventKey==="measurements:cockpit-taps:v1");
  need(events.length===1,"missing or duplicate tap measurement");
  const event=events[0],payload=object(event.payload),measurements=payload?.measurements;
  need(event.runId===runId&&event.link==="measurements"&&event.state==="present"&&event.payloadSha256===stableJsonSha256(event.payload),"tap event identity differs");
  need(Array.isArray(measurements)&&measurements.length===1,"tap measurement shape differs");
  const measurement=object(measurements[0]),value=object(measurement?.value),manifest=object(value?.manifest);
  need(measurement?.name==="tapManifest"&&value&&manifest&&payload?.artifactSha256===authority.stage1.outputSha256,"tap measurement output differs");
  need(manifest.path===`${runId}/manifest.json`&&typeof manifest.sha256==="string"&&typeof manifest.bytes==="number","recorded manifest identity missing");
  return {receipt,authority,value:value as GenerationReceiptJsonObject,manifest:{sha256:manifest.sha256,bytes:manifest.bytes},event,
    fence:stableJsonSha256({authority,tapEvent:{eventId:event.eventId,payloadSha256:event.payloadSha256},checkpoint})};
}
function readOk(read:LabPrismTapRead): Extract<LabPrismTapRead,{ok:true}> {
  if (!read.ok) throw new AttentionAdoptionError(read.error); return read;
}
function exactJson(read:Extract<LabPrismTapRead,{ok:true}>) {
  const parsed=parseAttentionJsonBytes(read.bytes);
  return {utf8:parsed.utf8,sha256:read.sha256,byteLength:read.bytes.length};
}

/**
 * After the existing tap measurement, before Lab adoption settles. No model,
 * inference, private copy or claim loop. Each stage is independently append-only.
 * Unavailable/corrupt/pruned evidence is skipped with a reason, never measured zero.
 */
export async function recordLabPrismAttention(runId:string,overrides:Partial<LabPrismAttentionDependencies>={}) {
  const d={...DEFAULTS,...overrides}; const recorded:string[]=[];const skipped:string[]=[];
  for (const stage of STAGES) {
    try {
      const before=captureAuthority(runId,d),authority=before.authority[stage];
      const old=foldPrismAttentionObservations(before.receipt.history,{id:runId,promptId:before.receipt.run!.promptId}).find(row=>row.authority.stage===stage);
      if (old) { recorded.push(prismAttentionEventKey(old)); continue; }
      const output=await d.identify(authority.output.locator);
      need(output.sha256===authority.outputSha256&&output.byteLength===authority.output.byteLength,"output bytes changed");
      const records:{path:string;stamp:LabPrismTapStamp;sha256:string;bytes:number;kind:"metadata"|"tensor"}[]=[];
      const meta=async(relative:string,expected:{sha256:string;bytes:number}|null=null)=>{
        const read=readOk(await d.readMetadata(runId,relative,d.outputDir,expected));
        records.push({path:relative,stamp:read.stamp,sha256:read.sha256,bytes:read.bytes.length,kind:"metadata"});return read;
      };
      const manifest=await meta(`${runId}/manifest.json`,before.manifest);
      const declaration=await meta(`${runId}/instrumentation/attention-declaration-v1/index.json`);
      const descriptor=await meta(`${runId}/${stage}/picture-text-v1/index.json`);
      const raw=parsePrismAttentionRaw(descriptor.bytes,authority.runtime);
      let capture:Buffer|null=null;
      if (raw.descriptor.files.length) {
        const file=raw.descriptor.files[0];
        const read=readOk(await d.readTap(before.value,runId,file.path,d.outputDir,{maxBytes:PRISM_ATTENTION_MAX_CAPTURE_BYTES}));
        need(read.sha256===file.sha256&&read.bytes.length===file.bytes,"capture descriptor identity differs");
        records.push({path:file.path,stamp:read.stamp,sha256:read.sha256,bytes:read.bytes.length,kind:"tensor"});capture=read.bytes;
      }
      const tapProof:AttentionTapProof={receipt:{eventId:before.event.eventId,payloadSha256:before.event.payloadSha256},manifest:exactJson(manifest),declaration:exactJson(declaration)};
      const observation=bindPrismAttentionRaw(raw,authority,capture,tapProof);
      // A bounded second read detects replacement/growth/symlink changes during
      // the other reads. It uses exactly the existing private byte owners again.
      for (const file of records) {
        const read=readOk(file.kind==="metadata"
          ? await d.readMetadata(runId,file.path,d.outputDir,{sha256:file.sha256,bytes:file.bytes})
          : await d.readTap(before.value,runId,file.path,d.outputDir,{maxBytes:PRISM_ATTENTION_MAX_CAPTURE_BYTES}));
        need(read.sha256===file.sha256&&read.bytes.length===file.bytes&&labPrismTapStampHolds(file.stamp,read.stamp),"evidence changed before append");
      }
      const currentOutput=await d.identify(authority.output.locator);
      need(currentOutput.sha256===output.sha256&&currentOutput.byteLength===output.byteLength,"output changed before append");
      // No await between the final immutable authority check and ledger append.
      const current=captureAuthority(runId,d);need(current.fence===before.fence,"receipt authority changed during read");
      const key=prismAttentionEventKey(observation);
      d.append({runId,evidenceEpoch:current.receipt.evidenceEpoch!,eventKey:key,link:"measurements",state:"present",payload:observation as unknown as JsonValue});
      recorded.push(key);
    } catch (error) { skipped.push(`${stage}: ${refusalText(error, "its evidence could not be read", "Recording a Lab Run's Prism attention failed")}`); }
  }
  return {recorded,skipped};
}

/** Private immutable descriptor read only. No files opened, inference, cache or adoption. */
export function labPrismAttentionResponse(runId:string,readReceipt:typeof readGenerationReceipt=readGenerationReceipt):Response {
  if (!UUID.test(runId)) return Response.json({error:"Invalid Run id."},{status:400});
  try {
    const receipt=readReceipt(runId);
    if (receipt.status!=="available"||!receipt.run) return Response.json({error:"The Run receipt is unavailable."},{status:receipt.unavailableReason==="receipt-corrupt"?409:404,headers:{"cache-control":"no-store"}});
    const observations=foldPrismAttentionObservations(receipt.history,{id:runId,promptId:receipt.run.promptId});
    return Response.json({version:1,runId,observations,availability:observations.length?"recorded":"not-recorded",
      limits:["Sparse contextual attention; no dense heatmap, face, identity or causal verdict.","Recorded tensor identities do not promise retained files; byte downloads use the existing private tap reader.","This read never runs inference or adopts missing evidence."]},
      {headers:{"cache-control":"no-store"}});
  } catch (error) {return Response.json({error:refusalText(error,"The Run's attention evidence could not be read.","Reading a Lab Run's Prism attention failed")},{status:409,headers:{"cache-control":"no-store"}});}
}
