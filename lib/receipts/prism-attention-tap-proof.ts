import { sha256Hex, stableJsonSha256 } from '@/lib/comfy/template-parity';
import { attentionNeed as need, attentionSame as same, parseAttentionJsonBytes, type AttentionAuthority, type AttentionRawDescriptor } from './prism-attention';
export interface AttentionExactJson {utf8:string;sha256:string;byteLength:number}
export interface AttentionTapProof {
 receipt:{eventId:string;payloadSha256:string};
 manifest:AttentionExactJson;
 declaration:AttentionExactJson;
}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const sha=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function keys(value:unknown,names:string[]):asserts value is Record<string,unknown>{need(object(value)&&same(Object.keys(value).sort(),names.sort()),'tap proof fields differ');}
function exact(value:unknown):Record<string,unknown>{keys(value,['utf8','sha256','byteLength']);need(typeof value.utf8==='string'&&sha(value.sha256)&&Number.isSafeInteger(value.byteLength),'tap JSON identity absent');const bytes=new TextEncoder().encode(value.utf8);need(bytes.byteLength===value.byteLength&&sha256Hex(bytes)===value.sha256,'tap JSON byte identity differs');const parsed=parseAttentionJsonBytes(bytes).value;need(object(parsed),'tap JSON object required');return parsed;}
/** The exact matched loaded-code declaration is independent of stream completion. No disk reads. */
export function assertAttentionTapProof(value:unknown,authority:AttentionAuthority,descriptor:AttentionRawDescriptor):asserts value is AttentionTapProof{
 keys(value,['receipt','manifest','declaration']);keys(value.receipt,['eventId','payloadSha256']);need(sha(value.receipt.eventId)&&sha(value.receipt.payloadSha256),'tap receipt reference invalid');
 const manifest=exact(value.manifest),decl=exact(value.declaration),pins=authority.runtime;
 need(manifest.schema==='cockpit-taps/v1'&&manifest.promptId===authority.promptId&&manifest.session===authority.runId&&same(manifest.pack,{name:'cockpit-taps',sha256:pins.parentPackSha256})&&manifest.verified===true&&Array.isArray(manifest.problems)&&manifest.problems.length===0&&Array.isArray(manifest.streams)&&Array.isArray(manifest.files),'tap manifest execution differs');
 keys(decl,['schema','pack','label','stream','complete','files','attentionDeclaration']);need(decl.schema==='cockpit-taps/v1'&&decl.pack===pins.parentPackSha256&&decl.label==='instrumentation'&&decl.stream==='attention-declaration-v1'&&decl.complete===true&&same(decl.files,[]),'declaration index differs');
 const declaration=decl.attentionDeclaration;keys(declaration,['schema','identity','expected','observed','status','reason']);
 const {conditioningSources:_omit,...observed}=pins;
 need(declaration.schema==='cockpit-attention-declaration/v1'&&same(declaration.identity,{runId:null,runBinding:'unresolved-until-receipt',promptId:authority.promptId,nodeId:'1230'})&&same(declaration.expected,{sidecarSha256:pins.sha256,parentPackSha256:pins.parentPackSha256})&&same(declaration.observed,{sidecar:observed,parentPackSha256:pins.parentPackSha256})&&declaration.status==='matched'&&declaration.reason===null,'loaded declaration does not match accepted runtime');
 const declarations=manifest.streams.filter(s=>object(s)&&typeof s.stream==='string'&&s.stream.startsWith('attention-declaration'));
 const {files:_declFiles,...declSummary}=decl;
 need(declarations.length===1&&same(declarations[0],{...declSummary,fileCount:0}),'missing or duplicate declaration-family stream');
 const stages=manifest.streams.filter(s=>object(s)&&s.label===authority.stage&&s.stream==='picture-text-v1');
 const {files,...stageSummary}=descriptor;
 need(stages.length===1&&same(stages[0],{...stageSummary,fileCount:files.length}),'stage descriptor differs from exact manifest');
 for(const file of files){const matches=manifest.files.filter(f=>object(f)&&f.path===file.path);need(matches.length===1&&same(matches[0],{...file,label:authority.stage,stream:'picture-text-v1',verified:true}),'capture is missing or changed in parent manifest');}
}
/** Link raw manifest bytes to the existing immutable cockpit-taps measurement. */
export function assertAttentionTapReceipt(proof:AttentionTapProof,authority:AttentionAuthority,history:readonly {eventId:string;payloadSha256:string;eventKey:string;runId:string;link:string;state:string;payload:unknown}[]):void{
 const found=history.filter(e=>e.eventId===proof.receipt.eventId);need(found.length===1,'tap receipt reference is missing or duplicate');const e=found[0];
 need(e.eventKey==='measurements:cockpit-taps:v1'&&e.link==='measurements'&&e.state==='present'&&e.runId===authority.runId&&e.payloadSha256===proof.receipt.payloadSha256&&stableJsonSha256(e.payload)===e.payloadSha256&&object(e.payload),'tap measurement identity differs');
 const p=e.payload;need(p.contractVersion===1&&p.artifactSha256===authority.outputSha256&&Array.isArray(p.measurements)&&p.measurements.length===1&&object(p.measurements[0])&&p.measurements[0].name==='tapManifest'&&object(p.measurements[0].value),'tap measurement does not bind this output');const v=p.measurements[0].value;
 need(v.schema==='cockpit-taps/v1'&&v.session===authority.runId&&v.cockpitVerified===true&&v.packVerified===true&&same(v.cockpitProblems,[])&&same(v.packProblems,[])&&same(v.manifest,{path:`${authority.runId}/manifest.json`,sha256:proof.manifest.sha256,bytes:proof.manifest.byteLength}),'tap adoption did not verify exact manifest');
}
