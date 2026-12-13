/** Real isolated sealed receipt/acquisitions. No native analysis is asserted;
 * the existing fixture receipt supplies export authority, never F13 itself. */
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { forensicHash, forensicByteHash, canonicalForensicJson } from "@/lib/forensics/canonical";
import * as store from "@/lib/forensics/store";
import { forensicRoots } from "@/lib/forensics/storage";
import { acquireKnownLineageFixture } from "./known-lineage.mjs";

export async function knownExportFixture(options={}) {
  const f=await acquireKnownLineageFixture(options),createdAt=new Date().toISOString(),parameters={fixture:"existing-sealed-receipt; no native analysis"};
  const analyzer={id:"fixture-lineage-anchor",version:"1",implementationSha256:"a".repeat(64),environmentSha256:"b".repeat(64)};
  const material={schema:"forensic-experiment/v1",id:randomUUID(),caseId:f.caseRecord.id,inputs:[{evidenceId:f.source.id,artifact:f.source.original,role:"source",ordinal:0}],analyzer,parameters,parametersSha256:forensicHash(parameters),resources:{ramBytes:1073741824,scratchBytes:1048576,threads:1,timeoutSeconds:30,gpu:false},createdAt};
  const spec=store.createExperimentSpec({...material,specSha256:forensicHash(material)}),attempt=store.createExperimentAttempt({schema:"forensic-attempt/v1",id:randomUUID(),caseId:spec.caseId,experimentId:spec.id,jobId:randomUUID(),status:"queued",createdAt,updatedAt:createdAt,details:{fixture:true}});
  store.transitionAttempt(attempt.id,"queued","running");
  const receipt=await store.sealForensicReceipt({schema:"forensic-receipt/v1",id:attempt.id,caseId:spec.caseId,experimentId:spec.id,attemptId:attempt.id,specSha256:spec.specSha256,inputs:[f.source.original],analyzer,environmentSha256:analyzer.environmentSha256,execution:{fixture:true},outputs:[],findings:[],limitations:["Isolated existing-receipt export contract fixture; no native analysis or causal claim."],completion:"complete",sealedAt:createdAt},undefined,{status:"succeeded",details:{fixture:true}});
  return {...f,spec,attempt,receipt};
}
export const knownArchivePath=record=>path.join(forensicRoots().exports,`${record.id}.tar`);
export async function knownArchiveMembers(file) {
  const raw=await fs.readFile(file),members=new Map();
  for(let at=0;at<raw.length&&raw[at]!==0;){const header=Buffer.from(raw.subarray(at,at+512)),name=header.subarray(0,100).toString().split("\0")[0],size=parseInt(header.subarray(124,136).toString().replace(/\0.*$/,""),8);members.set(name,{header,bytes:Buffer.from(raw.subarray(at+512,at+512+size))});at+=512+Math.ceil(size/512)*512;}
  return members;
}
/** Coherently rehash unsigned descriptive metadata while preserving exact
 * main receipt/spec bytes. This reaches semantic checks beyond outer hashes. */
export async function rewriteKnownArchive(file,mutate) {
  const members=await knownArchiveMembers(file),docs=Object.fromEntries([...members].filter(([name])=>name.endsWith(".json")).map(([name,row])=>[name,JSON.parse(row.bytes)]));
  const frozen=new Map(["receipt.json","experiment.json"].map(name=>[name,Buffer.from(members.get(name).bytes)]));
  mutate(docs,members);
  for(const [name,doc]of Object.entries(docs))if(name!=="manifest.json"&&!frozen.has(name))members.get(name).bytes=Buffer.from(canonicalForensicJson(doc));
  for(const [name,bytes]of frozen)if(!members.get(name).bytes.equals(bytes))throw Error("Mutation changed an original seal");
  docs["manifest.json"].files=[...members].filter(([name])=>!["manifest.json","manifest.sha256"].includes(name)).map(([name,row])=>({path:name,sha256:forensicByteHash(row.bytes),byteLength:row.bytes.length}));
  members.get("manifest.json").bytes=Buffer.from(canonicalForensicJson(docs["manifest.json"]));members.get("manifest.sha256").bytes=Buffer.from(`${forensicByteHash(members.get("manifest.json").bytes)}\n`);
  const chunks=[];for(const [name,{header,bytes}]of members){header.fill(0,0,100);header.write(name,0,100);header.fill(0,124,136);header.write(`${bytes.length.toString(8).padStart(11,"0")}\0`,124,12);header.fill(32,148,156);header.write(`${[...header].reduce((s,b)=>s+b,0).toString(8).padStart(6,"0")}\0 `,148,8);chunks.push(header,bytes,Buffer.alloc((512-bytes.length%512)%512));}
  chunks.push(Buffer.alloc(1024));const result=path.join(forensicRoots().scratch,`known-lineage-substitution-${randomUUID()}.tar`);await fs.mkdir(forensicRoots().scratch,{recursive:true});await fs.writeFile(result,Buffer.concat(chunks),{flag:"wx"});return result;
}
export function resealKnownRow(row) {row.event.details.note=canonicalForensicJson(row.declaration);row.event.details.supersedes=row.declaration.supersedes;row.event.kind=row.declaration.supersedes===null?"human-note":"supersession";row.event.subjectId=row.declaration.supersedes??row.declaration.caseId;row.eventSha256=forensicHash(row.event);}
