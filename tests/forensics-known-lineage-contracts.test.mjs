import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { canonicalForensicJson, forensicHash } from "@/lib/forensics/canonical";
import { KNOWN_LINEAGE_SCHEMA, KNOWN_LINEAGE_LIMITS, KNOWN_LINEAGE_INFERENCES } from "@/lib/forensics/known-lineage-types";
import { parseKnownLineageDeclaration, parseKnownLineageInput, parseKnownLineageManifestJson, parseKnownLineageJson, parseKnownLineageEvent } from "@/lib/forensics/known-lineage-contracts";

const operation={name:"Supplied change",tool:"Inert fixture label",toolVersion:null,description:"Not proof of execution."};
function endpoint(letter){const sha=letter.repeat(64);return {evidenceId:randomUUID(),artifact:{id:randomUUID(),sha256:sha,byteLength:17,role:"encoded-original",storage:"originals",objectKey:sha}};}
function material({documented=false,unknown=false,equal=false}={}){
  const source=endpoint("a"),target=endpoint(equal?"a":"b"),op=unknown?null:structuredClone(operation);
  const manifest=documented?{endpoint:endpoint("c"),material:{schema:"forensic-known-transformation-manifest/v1",source:{sha256:source.artifact.sha256,byteLength:17},target:{sha256:target.artifact.sha256,byteLength:17},operation:structuredClone(op),documentation:"Supplied documentation, not authenticated authorship."}}:null;
  return {schema:KNOWN_LINEAGE_SCHEMA,caseId:randomUUID(),source,target,operation:op,manifest,support:documented?"DOCUMENTED_DECLARATION":unknown?"UNKNOWN":"ANALYST_DECLARATION",byteIdentity:equal?"SAME_SHA256_AND_LENGTH":"DIFFERENT_SHA256_OR_LENGTH",inferences:{...KNOWN_LINEAGE_INFERENCES},note:"Bounded supplied statement.",supersedes:null};
}
function event(declaration){return {id:randomUUID(),caseId:declaration.caseId,kind:declaration.supersedes===null?"human-note":"supersession",actor:"local-analyst",at:"2026-10-27T00:00:00.000Z",subjectId:declaration.supersedes??declaration.caseId,details:{note:canonicalForensicJson(declaration),supersedes:declaration.supersedes}};}

test("F13.1 keeps documented, analyst, unknown and equal-byte observations separate",()=>{
  for(const options of [{},{documented:true},{unknown:true},{equal:true},{documented:true,equal:true}]){
    const value=material(options),parsed=parseKnownLineageDeclaration(value);assert.deepEqual(parsed,value);assert.deepEqual(parsed.inferences,{sharedOrigin:"UNKNOWN",transformationExecuted:"UNKNOWN",authenticity:"UNKNOWN"});
    const recorded=event(parsed),known=parseKnownLineageEvent(recorded);assert.equal(known.eventSha256,forensicHash(recorded));assert.deepEqual(known.declaration,parsed);
  }
  const ordinary=event(material());ordinary.details.note="A normal historical analyst note.";assert.equal(parseKnownLineageEvent(ordinary),null);
});
test("F13.1 declaration refuses unearned support, inferred origin, substituted manifest and same evidence",()=>{
  for(const mutate of [d=>{d.support="DOCUMENTED_DECLARATION";},d=>{d.inferences.sharedOrigin="SAME";},d=>{d.byteIdentity="SAME_SHA256_AND_LENGTH";},d=>{d.target.evidenceId=d.source.evidenceId;},d=>{d.source.artifact.storage="derived";d.source.artifact.role="native-decoded";},d=>{d.operation=null;},d=>{d.extra="unsupported";}]){const d=material();mutate(d);assert.throws(()=>parseKnownLineageDeclaration(d));}
  for(const mutate of [d=>{d.manifest.material.source.sha256="0".repeat(64);},d=>{d.manifest.material.target.byteLength++;},d=>{d.manifest.material.operation.description="Another operation";},d=>{d.manifest.endpoint.artifact.byteLength=16385;},d=>{d.manifest.material.path="/etc/passwd";}]){const d=material({documented:true});mutate(d);assert.throws(()=>parseKnownLineageDeclaration(d));}
});
test("F13.1 JSON rejects duplicate decoded keys, malformed UTF8, unsafe numbers and excess bounds",()=>{
  const valid=JSON.stringify(material({documented:true}).manifest.material);
  assert.equal(parseKnownLineageManifestJson(Buffer.from(valid)).operation.name,operation.name);
  for(const raw of [valid.replace('"source":','"source":{},"source":'),valid.replace('"source":','"source":{},"\\u0073ource":'),valid+' {}','{"n":NaN}','{"n":1e999}','{"n":-0}','{"n":-0.0}','{"n":9007199254740993}','{"n":9.007199254740993e15}',"[".repeat(10)+"0"+"]".repeat(10)])assert.throws(()=>parseKnownLineageJson(Buffer.from(raw)));
  assert.throws(()=>parseKnownLineageManifestJson(Uint8Array.of(0xff)));assert.throws(()=>parseKnownLineageManifestJson(Buffer.alloc(KNOWN_LINEAGE_LIMITS.maxManifestBytes+1,32)));
  assert.throws(()=>parseKnownLineageManifestJson(Buffer.from(valid.replace('"documentation":','"command":"/bin/sh","documentation":'))));
});
test("F13.1 audit envelope, canonical content and correction identity are exact",()=>{
  for(const mutate of [e=>{e.actor="machine-verifier";},e=>{e.caseId=randomUUID();},e=>{e.subjectId=randomUUID();},e=>{e.details.supersedes=randomUUID();},e=>{e.details.extra=true;},e=>{e.details.note+=' ';},e=>{e.kind="case-created";}]){
    const e=event(material());mutate(e);if(e.kind==="case-created")assert.equal(parseKnownLineageEvent(e),null);else assert.throws(()=>parseKnownLineageEvent(e));
  }
  const corrected=material();corrected.supersedes=randomUUID();const e=event(corrected);assert.equal(parseKnownLineageEvent(e).event.subjectId,corrected.supersedes);
});
test("F13.1 exact closed input and aggregate retained-note bound refuse extra authority",()=>{
  const d=material(),input={source:d.source,target:d.target,operation:d.operation,manifest:null,note:d.note,supersedes:null};assert.deepEqual(parseKnownLineageInput(input),input);
  for(const change of [{command:"/bin/sh"},{note:"x".repeat(1501)},{supersedes:"not-an-id"},{manifest:endpoint("e"),operation:null}])assert.throws(()=>parseKnownLineageInput({...input,...change}));
  const large=material({documented:true});large.operation.description='"'.repeat(1000);large.manifest.material.operation.description=large.operation.description;large.manifest.material.documentation='"'.repeat(1500);large.note='"'.repeat(1500);assert.throws(()=>parseKnownLineageDeclaration(large),/note bound/);
});
test("F13.1 manifest tool, URL and hostile-looking description remain inert bounded text",()=>{
  const d=material({documented:true});d.operation.description='<script>alert(1)</script>; $(touch /tmp/forbidden); https://example.invalid/resource';d.manifest.material.operation.description=d.operation.description;
  const before=globalThis.fetch;globalThis.fetch=()=>assert.fail("Manifest data must never fetch a URL");
  try{const parsed=parseKnownLineageManifestJson(Buffer.from(JSON.stringify(d.manifest.material)));assert.equal(parsed.operation.description,d.operation.description);}finally{globalThis.fetch=before;}
});
