import { stableJsonSha256 } from '@/lib/comfy/template-parity';
import { assertWorkflowModelManifestMatchesGraph, assertWorkflowModelDependencyVerificationMatchesManifest } from '@/lib/comfy/workflow-model-dependencies';
import { attentionPackageDeclaration } from '@/lib/comfy/ltx25-lab-attention-declarations';
import { parseLabRunSourceSnapshot } from '@/lib/lab/lab-run-contract';
import { labPackageBinding } from '@/lib/lab/lab-package-bindings';
import { labRunBindings } from '@/lib/lab/lab-run-bindings';
import { attentionNeed as need, attentionSame as same, isPrismAttentionMeasurementEvent, type AttentionObservation } from './prism-attention';
import { prismAttentionAuthorityFromReceipt, type AttentionPackageDeclaration, type AttentionReceiptEvent, type AttentionRunIdentity } from './prism-attention-authority';
import { assertAttentionTapReceipt } from './prism-attention-tap-proof';
/** Shared exact authority for adoption and receipt reads; caller cannot supply its own declaration. */
export function prismAttentionAuthoritiesFromHistory(history:readonly AttentionReceiptEvent[],run:AttentionRunIdentity){
 const packages=history.filter(event=>event.runId===run.id&&event.link==='workflow-package'&&event.state==='present'&&event.eventKey==='initial:workflow-package');
 need(packages.length===1,'missing or duplicate initial workflow-package');
 const payload=packages[0].payload;
 need(payload!==null&&typeof payload==='object'&&!Array.isArray(payload),'workflow package payload is malformed');
 const p=payload as Record<string,unknown>;
 const declaration=attentionPackageDeclaration(p.packageId,p.revisionId);
 need(declaration,'unsupported exact attention package revision');
 return prismAttentionAuthorityFromReceipt(history,run,declaration as unknown as AttentionPackageDeclaration,{
   assertModels(manifest,graph,verification){assertWorkflowModelManifestMatchesGraph(manifest,graph);assertWorkflowModelDependencyVerificationMatchesManifest(verification,manifest);},
   assertSourceBindings(value,slots,declaration){
    const source=parseLabRunSourceSnapshot(value);need(same(source,value),'source parser changed stored bytes');
    const result=labPackageBinding(source.mode,source.packageId);need('binding' in result,'recorded attention package has no exact binding');
    const binding=result.binding;need(binding.revisionId===declaration.revisionId&&binding.packageId===declaration.packageId,'binding owner revision differs');
    const rebuilt=labRunBindings(source,binding);need(rebuilt.length===slots.length&&rebuilt.every(b=>slots.some(s=>s.name===b.slotId&&same(s.expected,b.value))),'source-derived bindings differ');
   },
  });
}
export function isAttentionPackageRevision(packageId:string,revisionId:string):boolean{return attentionPackageDeclaration(packageId,revisionId)!==null;}
/** Same immutable receipt only. No model lookup, database access, current hardware or inference. */
export function foldPrismAttentionObservations(history:readonly AttentionReceiptEvent[],run:AttentionRunIdentity):AttentionObservation[]{
 const observations:AttentionObservation[]=[];let authority:ReturnType<typeof prismAttentionAuthorityFromReceipt>|null=null;const stages=new Set<string>();
 for(const event of history){
  if(!isPrismAttentionMeasurementEvent(event))continue;
  need(event.runId===run.id&&/^[a-f0-9]{64}$/.test(event.eventId)&&stableJsonSha256(event.payload)===event.payloadSha256,'attention event identity differs');
  authority??=prismAttentionAuthoritiesFromHistory(history,run);
  const value=event.payload;need(!stages.has(value.authority.stage)&&same(value.authority,authority[value.authority.stage]),'duplicate stage or detached attention authority differs');
  assertAttentionTapReceipt(value.tapProof,value.authority,history);stages.add(value.authority.stage);observations.push(value);
 }
 return observations;
}
