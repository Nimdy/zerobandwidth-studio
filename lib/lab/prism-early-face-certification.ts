import "server-only";
import {stableJsonSha256} from "@/lib/comfy/template-parity";
import type {LabPrismGate} from "@/lib/comfy/ltx25-lab-prism-packages";
import {isVerifiedCompletedPrismTarget,isVerifiedCompletedPrismRecord} from "@/lib/lab/prism-early-face-parity-reader";
import {labPrismVerdictCitation,LAB_PRISM_UNVERIFIED,LAB_PRISM_AUDIO_NOT_REPRODUCIBLE,type LabPrismTakeFacts,type LabPrismParityRecord,type LabPrismCertification,type LabPrismStreamStanding} from "@/lib/lab/prism-parity-history";
const same=(a:unknown,b:unknown)=>{try{return stableJsonSha256(a)===stableJsonSha256(b);}catch{return false;}};
const limits="Completed observation workload only; concurrency, face quality and Stop are not qualified.";
/** Only receipt-minted target and latest receipt-minted v4 record can qualify this workload. */
export function certifyCompletedEarlyFacePrism(facts:LabPrismTakeFacts,records:readonly LabPrismParityRecord[],gate:LabPrismGate):LabPrismCertification {
 const target=facts.completedWorkloadTarget;
 const armStandings=(standing:LabPrismStreamStanding)=>Object.freeze(Object.fromEntries(facts.arms.map(a=>[a,standing])));
 const refuse=(reason:string,record:LabPrismParityRecord|null=null):LabPrismCertification=>{const s={standing:"unverified-observation" as const,label:LAB_PRISM_UNVERIFIED,reason:reason+" "+limits};return{lane:gate.lane,record,video:s,audio:s,arms:armStandings(s)};};
 if(gate.breakTest===facts.packageId){const s={standing:"never-observational" as const,label:"never observational: the parity gate's break-test",reason:"The deliberately batched break-test is outside the completed observation workload."};return{lane:gate.lane,record:null,video:s,audio:s,arms:armStandings(s)};}
 if(!facts.earlyFaceObservationRequested||!isVerifiedCompletedPrismTarget(target)||facts.runId!==target.runId)return refuse("This additional workload has no verified successful target with both measured callbacks and exact receipt authority.");
 const matching=records.filter(r=>r.schema==="prism-parity/v4"&&r.completedWorkloadScope?.sha256===target.scope.sha256);
 if(!matching.length)return refuse("No adopted six-take parity case covers this exact completed observation workload.");
 if(matching.some(r=>!isVerifiedCompletedPrismRecord(r)))return refuse("A supplied or imported workload claim is not independent receipt evidence.");
 if(matching.some(r=>r.state==="invalid"&&!r.receiptEvidence))return refuse("Latest workload evidence could not be read; no older PASS is substituted.",matching.find(r=>r.state==="invalid")!);
 const ordered=matching.slice().sort((a,b)=>(b.receiptEvidence?.sequence??0)-(a.receiptEvidence?.sequence??0)),record=ordered[0];
 if(!record.receiptEvidence||!Number.isSafeInteger(record.receiptEvidence.sequence)||record.receiptEvidence.sequence<1||ordered.filter(r=>r.receiptEvidence?.sequence===record.receiptEvidence!.sequence).length!==1)return refuse("Latest same-workload receipt ordering is unavailable or conflicting.",record);
 if(record.state!=="pass")return refuse(record.reason??`Latest same-workload parity case is ${record.verdict??record.state}; no older PASS is substituted.`,record);
 if(!same(record.completedWorkloadScope,target.scope))return refuse("Recorded workload content differs from the target's exact policy, runtime or configuration.",record);
 const f=record.exactDecodedScope;
 if(facts.packageId!==target.packageId||facts.revisionId!==target.revisionId||facts.tapsPackSha256!==target.tapsPackSha256||facts.memoryPolicy!==target.memoryPolicy||!facts.tapsVerified||!same([...facts.arms].sort(),[...target.arms].sort())||!same(facts.exactConfiguration,target.scope.configuration)||!same(facts.exactDecodedScope,{decoder:target.decoder,frames:target.frames,pixelFormat:target.pixelFormat}))return refuse("Displayed target facts differ from their independent completed-workload receipt.",record);
 if(!record.certifies.includes(target.packageId)||record.certifiedRevision!==target.revisionId||record.cockpitTapsSha256!==target.tapsPackSha256||record.memoryPolicy!==target.memoryPolicy||!f||f.decoder!==target.decoder||f.frames!==target.frames||f.pixelFormat!==target.pixelFormat)return refuse("The target's revision, pack, memory policy or decoded output scope differs from the six-take case.",record);
 if(record.exercisedArms.length!==1||target.arms.length>1||target.arms.some(a=>a!==record.exercisedArms[0]))return refuse("This workload permits only all-zero arms or the single arm exercised by its six-take case.",record);
 if(!record.streams.includes("video"))return refuse("The latest case makes no video parity claim.",record);
 const citation=labPrismVerdictCitation(record),video={standing:"observational" as const,label:"observational (six-take PASS, completed workload, video)",reason:`Matched ${citation}. ${limits}`};
 const audio:LabPrismStreamStanding=gate.clipAudioFromSampler&&record.streams.includes("audio")?{standing:"observational",label:"observational (six-take PASS, completed workload, audio)",reason:`Matched ${citation}. ${limits}`}:{standing:"unverified-observation",label:record.audioReproducible===false?LAB_PRISM_AUDIO_NOT_REPRODUCIBLE:LAB_PRISM_UNVERIFIED,reason:`The six-take case makes no audio claim. ${limits}`};
 return{lane:gate.lane,record,video,audio,arms:armStandings(video)};
}
