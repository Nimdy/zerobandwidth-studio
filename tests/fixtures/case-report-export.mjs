import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { canonicalForensicJson, forensicByteHash, forensicHash } from "@/lib/forensics/canonical";
import * as store from "@/lib/forensics/store";
import { forensicRoots } from "@/lib/forensics/storage";
import { knownExportFixture, knownArchiveMembers, knownArchivePath } from "./known-lineage-export.mjs";

/** Actual isolated acquisition/seal owners; synthetic metadata is explicitly
 * marked as such. These controls do not assert a native scientific execution. */
export async function caseReportFixture(options={}) {
  const f=await knownExportFixture({withManifest:true}),at=new Date().toISOString();
  const note=store.appendForensicAudit({id:randomUUID(),caseId:f.caseRecord.id,kind:"human-note",actor:"local-analyst",at,subjectId:f.caseRecord.id,details:{note:"Analyst <script>alert('unsafe')</script> 😀 \uE000 documentation; no causal claim.",supersedes:null}});
  async function sealed(failed=false){
    const analyzer={id:"fixture-case-report",version:"1",implementationSha256:"c".repeat(64),environmentSha256:"d".repeat(64)},parameters={fixture:"synthetic selected report contract; no native execution",window:{start:269,count:2},"\u{1F600}":0.000001,"\uE000":1e20};
    const specMaterial={schema:"forensic-experiment/v1",id:randomUUID(),caseId:f.caseRecord.id,inputs:[{evidenceId:f.source.id,artifact:f.source.original,ordinal:0,role:"source"}],analyzer,parameters,parametersSha256:forensicHash(parameters),resources:{ramBytes:1073741824,scratchBytes:1048576,threads:1,timeoutSeconds:30,gpu:false},createdAt:at};
    const spec=store.createExperimentSpec({...specMaterial,specSha256:forensicHash(specMaterial)}),attempt=store.createExperimentAttempt({schema:"forensic-attempt/v1",id:randomUUID(),caseId:spec.caseId,experimentId:spec.id,jobId:randomUUID(),status:"queued",createdAt:at,updatedAt:at,details:{fixture:true}});
    store.transitionAttempt(attempt.id,"queued","running");
    const base={unit:null,method:"synthetic deterministic metadata control; not native measurement",scope:{sourceSha256:f.source.original.sha256,frameOrdinals:[269,270],outsideWindow:"uninspected"},supportingEvidence:[f.source.id],contradictingEvidence:[],limitations:["Synthetic receipt fixture only; no new analyzer qualification."]};
    const unknown={...base,id:"retained-unknown",kind:"unknown",name:"Authenticity remains UNKNOWN",value:"No authenticity determination is supplied."};
    const findings=failed?[unknown]:[{...base,id:"selected-value",kind:"observation",name:"Finite values and Unicode keys <img src=x onerror=alert(1)>",value:{"\u{1F600}":0.000001,"\uE000":1e20,small:1e-7,fraction:1.23456789012345,large:1e30,hostile:"</pre><script>alert(1)</script>",...(options.integerControl?{integerControl:1,zeroControl:0}:{})}},unknown];
    const receipt=await store.sealForensicReceipt({schema:"forensic-receipt/v1",id:attempt.id,caseId:spec.caseId,experimentId:spec.id,attemptId:attempt.id,specSha256:spec.specSha256,inputs:[f.source.original],analyzer,environmentSha256:analyzer.environmentSha256,execution:{fixture:true,nativeExecution:false,...(failed?{error:"Explicit synthetic failed record"}:{})},outputs:[],findings,limitations:["Synthetic package-integrity fixture. Only this selected window is represented; no whole-source verification."],completion:failed?"failed":"complete",sealedAt:at},undefined,{status:failed?"failed":"succeeded",details:{fixture:true}});
    return {spec,receipt};
  }
  const observed=await sealed(),failed=await sealed(true);
  const selection={schema:"forensic-case-report-selection/v1",caseId:f.caseRecord.id,title:"Selected report <hostile> 😀",receipts:[{receiptId:observed.receipt.id,receiptSha256:observed.receipt.receiptSha256,findingIds:["selected-value"]},{receiptId:failed.receipt.id,receiptSha256:failed.receipt.receiptSha256,findingIds:[]}],notes:[{eventId:note.id,eventSha256:forensicHash(note)}],knownTransformations:[{eventId:f.view.event.id,eventSha256:f.view.eventSha256}],includeOriginals:true};
  return {...f,note,observed,failed,selection};
}
export { knownArchivePath as caseArchivePath, knownArchiveMembers as caseArchiveMembers };

/** Rehash only unsigned descriptive outer members; original nested receipt
 * archive bytes remain exact unless a test explicitly targets their wrapper. */
export async function rewriteCaseArchive(file,mutate){
  const members=await knownArchiveMembers(file),docs={};for(const [name,row]of members)if(name.endsWith(".json"))docs[name]=JSON.parse(row.bytes);
  await mutate(docs,members);
  for(const [name,value]of Object.entries(docs))if(name!=="manifest.json")members.get(name).bytes=Buffer.from(canonicalForensicJson(value));
  const manifest=docs["manifest.json"];manifest.files=[...members].filter(([name])=>!["manifest.json","manifest.sha256"].includes(name)).map(([name,row])=>({path:name,sha256:forensicByteHash(row.bytes),byteLength:row.bytes.length}));
  manifest.reportSha256=forensicByteHash(members.get("report.json").bytes);
  members.get("manifest.json").bytes=Buffer.from(canonicalForensicJson(manifest));members.get("manifest.sha256").bytes=Buffer.from(forensicByteHash(members.get("manifest.json").bytes)+"\n");
  const chunks=[];for(const [name,{header,bytes}]of members){header.fill(0,0,100);header.write(name,0,100);header.fill(0,124,136);header.write(bytes.length.toString(8).padStart(11,"0")+"\0",124,12);header.fill(32,148,156);header.write([...header].reduce((s,b)=>s+b,0).toString(8).padStart(6,"0")+"\0 ",148,8);chunks.push(header,bytes,Buffer.alloc((512-bytes.length%512)%512));}chunks.push(Buffer.alloc(1024));
  const output=path.join(forensicRoots().scratch,"case-report-substitution-"+randomUUID()+".tar");await fs.mkdir(forensicRoots().scratch,{recursive:true});await fs.writeFile(output,Buffer.concat(chunks),{flag:"wx"});return output;
}
