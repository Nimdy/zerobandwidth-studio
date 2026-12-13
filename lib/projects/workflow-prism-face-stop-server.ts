import "server-only";
import {stableJsonSha256} from "@/lib/comfy/template-parity";
import {assessPrismFaceStop,foldPrismFaceStops,parsePrismFaceStopCheckpoint,prismFaceStopEventKey,type PrismFaceStopCheckpoint,type PrismFaceStopDecision} from "@/lib/receipts/prism-face-stop";
import type {WorkflowPrismFaceInput,WorkflowPrismFaceDependencies} from "@/lib/projects/workflow-prism-face-server";
import type {JsonValue} from "@/lib/receipts/types";
const same=(a:unknown,b:unknown)=>stableJsonSha256(a)===stableJsonSha256(b);
/** Called only by the existing active-prompt loop. CPU publication cannot cancel. */
export function createWorkflowPrismFaceStop(input:WorkflowPrismFaceInput,deps:WorkflowPrismFaceDependencies,unavailable:(reason:string)=>void){
 const source=input.resource.sourceSnapshot as Record<string,unknown>,policy=source.earlyFaceObservation as {version?:unknown;mode?:unknown}|undefined;
 if(policy?.version!==2||policy.mode!=="stop-if-six-zero")return{consider(){}};
 const verifyPublished=(decision:Pick<PrismFaceStopDecision,"authority"|"reports">)=>{
  const saved=input.readResult().earlyFaceObservation as {version?:unknown;authority?:unknown;slots?:unknown}|undefined;
  if(saved?.version!==1||!same(saved.authority,decision.authority)||!Array.isArray(saved.slots)||saved.slots.length!==2)throw Error("Stop callbacks are not durably published by this worker owner.");
  for(const [i,ref]of decision.reports.entries()){const slot=saved.slots[i];if(slot?.callbackIndex!==ref.callbackIndex||slot.state!=="appended"||slot.token!==ref.attemptToken||stableJsonSha256(slot.observation)!==ref.payloadSha256)throw Error("Stop callback checkpoint differs from its appended event.");}
 };
 return {consider(){
  if(!input.stopControl)return;
  try{
   input.assertLive();
   const current=input.stopControl.read();
   const saved=input.readResult().earlyFaceStop;
   if(saved!==undefined){
    const checkpoint=parsePrismFaceStopCheckpoint(saved,input.runId);
    if(checkpoint.request.state!=="pending")return;
    deps.commit(()=>{
     input.assertLive();const receipt=deps.readReceipt(input.runId);
     if(receipt.status!=="available"||!receipt.run)throw Error("Pending Stop receipt is unavailable; no request was made.");
     const decisions=foldPrismFaceStops(receipt.history,receipt.run),event=receipt.history.find(e=>e.eventId===checkpoint.eventId);
     if(decisions.length!==1||!same(decisions[0],checkpoint.decision)||!event||event.eventKey!==prismFaceStopEventKey(checkpoint.decision)||!same(event.payload,checkpoint.decision)||checkpoint.decision.authority.sourceSha256!==input.resource.sourceSha256)throw Error("Pending Stop decision no longer has exact receipt authority.");
     if(!same(input.readResult().earlyFaceStop,checkpoint))throw Error("Pending Stop cursor changed.");
     verifyPublished(checkpoint.decision);input.stopControl!.request(checkpoint);
    });return;
   }
   if(current.stopRequested||current.terminal)return;
   deps.commit(()=>{
    input.assertLive();const now=input.stopControl!.read();if(now.stopRequested||now.terminal)return;
    if(input.readResult().earlyFaceStop!==undefined)throw Error("Stop cursor appeared during decision.");
    const receipt=deps.readReceipt(input.runId);if(receipt.status!=="available"||!receipt.run)return;
    const assessment=assessPrismFaceStop(receipt.history,receipt.run);if(assessment.state!=="eligible")return;
    if(assessment.authority.sourceSha256!==input.resource.sourceSha256)throw Error("Stop source differs from the current frozen resource.");
    verifyPublished(assessment);
    if(!same(assessment.authority.policy,source.earlyFaceObservation))throw Error("Stop policy differs from the current frozen resource.");
    // Prior reports may be from an earlier legitimate generation; never relabel them.
    const decision:PrismFaceStopDecision={contractVersion:1,scope:"prism-face-stop",action:"request-stop",criterion:"six-measured-zero-face-frames",authority:assessment.authority,decidedAt:deps.now().toISOString(),decisionWorkerGeneration:input.generation,reports:assessment.reports,counts:assessment.counts};
    foldPrismFaceStops([...receipt.history,{runId:input.runId,eventKey:prismFaceStopEventKey(decision),link:"measurements",state:"present",payload:decision}],receipt.run);
    const appended=deps.append({runId:input.runId,evidenceEpoch:input.evidenceEpoch,eventKey:prismFaceStopEventKey(decision),link:"measurements",state:"present",payload:decision as unknown as JsonValue});
    input.assertLive();input.merge({earlyFaceStop:{version:1,decision,eventId:appended.event.eventId,request:{state:"pending",at:null,workerGeneration:null}} satisfies PrismFaceStopCheckpoint});
   });
   // A committed decision is consumed on the next active observation, not in this transaction.
  }catch(error){input.assertLive();unavailable(error instanceof Error?error.message:String(error));}
 }};
}
