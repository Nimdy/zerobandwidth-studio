import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const execute = promisify(execFile);
const script = fileURLToPath(new URL("../scripts/doctor-capability.mjs", import.meta.url));
const runId = "db86e194-dab7-486b-a4d3-a4f72dfbb75b", packageId = "ltx25-lab-t2v-two-stage-adapter";
const args = ["--base-url", "http://127.0.0.1:3001", "--package", packageId, "--run", runId];
function report(status = "measured") {
  return { version: 1, packageId, runId, readAt: "2026-09-30T09:00:00.000Z", status: "available", reason: null,
    revisionId: `${packageId}@sha256:${"b".repeat(64)}`, modelManifestSha256: "c".repeat(64),
    adapterFiles: [{ locator: `loras/cockpit/${"d".repeat(64)}.safetensors`, sha256: "d".repeat(64), byteLength: 123 }],
    observations: [{ eventId: "fixture-event", evaluation: { status, assessment: status === null ? "unresolved" : "resolved", requirementsMet: false, changesAdmission: false, optInRequired: status === "allowed-untested",
      permission: {packageAllowed: true, generationAllowed: true, reason: null}, reasons: [{code:"fixture-limit",message:"Current byte integrity and capacity requirement are unknown."}], missingFiles: [],
      evidence: { witnesses: [{scope:"recorded-fields-only",matchedFields:["packageId","rig.gpuName"],unknownFields:["geometry.frameCount"],unavailableMetrics:["torchAllocatedBytes"],memoryCoverage:"partial",
        row:{eventId:"fixture-event",runId,recordedAt:"2026-09-30T08:00:00.000Z",observation:{outcome:"succeeded"}}}], succeeded:["fixture-event"],otherOutcomes:[],notComparable:[] } } }],
    limits: ["Historical success is separate from current admission. No capacity minima are inferred."] };
}
// The actual executable completes against this preload. Every fetch is replaced;
// there is no fallback, live HTTP, subprocess model invocation or fixture in data/.
const preload = `const fs=require('node:fs');const scenario=JSON.parse(fs.readFileSync(process.env.DOCTOR_CASE,'utf8'));
globalThis.fetch=async(url,options)=>{
 fs.appendFileSync(process.env.DOCTOR_CALLS,JSON.stringify({url:String(url),method:options.method,redirect:options.redirect,credentials:options.credentials,headers:options.headers,hasSignal:options.signal instanceof AbortSignal})+'\\n');
 if(scenario.mode==='network')throw Error('https://user:never-print@example.test/?token=never-print Authorization: Bearer never-print');
 if(scenario.mode==='timeout')return new Promise(()=>{});
 if(scenario.mode==='body-timeout')return new Response(new ReadableStream({start(){}}),{headers:{'content-type':'application/json'}});
 if(scenario.mode==='too-large')return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(1024*1024));c.enqueue(new Uint8Array(1));c.close()}}),{headers:{'content-type':'application/json'}});
 if(scenario.mode==='invalid-utf8')return new Response(new Uint8Array([255]),{headers:{'content-type':'application/json'}});
 if(scenario.mode==='empty')return {status:200,headers:new Headers({'content-type':'application/json'}),body:null};
 return new Response(scenario.raw??JSON.stringify(scenario.report),{status:scenario.http??200,headers:{'content-type':'application/json',...scenario.headers}});
};`;
async function cli(scenario = {}, argv = args) {
  const folder = await mkdtemp(path.join(tmpdir(), "doctor-capability-"));
  try {
    const stub = path.join(folder,"stub.cjs"), input=path.join(folder,"case.json"), callsFile=path.join(folder,"calls.jsonl");
    await writeFile(stub,preload);await writeFile(input,JSON.stringify(scenario));await writeFile(callsFile,"");
    let result;
    try { result={...await execute(process.execPath,["--require",stub,script,...argv],{timeout:11000,maxBuffer:2*1024*1024,env:{...process.env,NODE_OPTIONS:"",DOCTOR_CASE:input,DOCTOR_CALLS:callsFile}}),code:0}; }
    catch(error){if(error.killed)throw error;result={stdout:error.stdout,stderr:error.stderr,code:error.code};}
    const calls=(await readFile(callsFile,"utf8")).trim().split("\n").filter(Boolean).map(JSON.parse);
    return {...result,calls};
  } finally {await rm(folder,{recursive:true,force:true});}
}
test("explicit Doctor Run report uses exactly one bounded read and preserves historical scope",async()=>{
  const got=await cli({report:report()});assert.equal(got.code,0);assert.equal(got.stderr,"");assert.equal(got.calls.length,1);
  assert.deepEqual(got.calls[0],{url:`http://127.0.0.1:3001/api/lab/engines/${packageId}/capability?runId=${runId}`,method:"GET",redirect:"error",credentials:"omit",headers:{accept:"application/json"},hasSignal:true});
  assert.match(got.stdout,/MEASURED — recorded scope only/);assert.match(got.stdout,/Requirements verified met: no/);
  assert.match(got.stdout,/memory coverage partial/);assert.match(got.stdout,/geometry.frameCount/);assert.match(got.stdout,/torchAllocatedBytes/);
  assert.match(got.stdout,/Selected adapter: loras\/cockpit\//);assert.match(got.stdout,new RegExp("SHA-256 "+"d".repeat(64)));
  assert.match(got.stdout,new RegExp(`/api/receipts/${runId}`));assert.match(got.stdout,/guardian still decide admission/);
});
test("unknown, known refusal, missing files and opt-in remain distinct independent event assessments",async()=>{
  const body=report(null);
  for(const status of ["disabled","missing-files","allowed-untested"])body.observations.push(report(status).observations[0]);
  body.observations[1].evaluation.permission={packageAllowed:false,generationAllowed:true,reason:"Existing host scope refuses this package."};
  body.observations[2].evaluation.missingFiles=[{artifact:{locator:"diffusion_models/fixture.safetensors"},installCommand:["bash","scripts/spark/fetch-models.sh","fixture-group"]},{artifact:{locator:"loras/unknown.safetensors"},installCommand:null}];
  body.observations[0].evaluation.evidence.notComparable=[{}];
  body.observations[0].evaluation.evidence.witnesses[0].row.observation.outcome="failed";
  body.observations[1].evaluation.evidence.witnesses[0].row.observation.outcome="interrupted";
  const got=await cli({report:body});assert.equal(got.code,0,"a valid report is not a pass/fail admission command");
  for(const label of ["UNKNOWN — unresolved facts","KNOWN REFUSAL — disabled","MISSING FILES — known absence","ALLOWED, UNTESTED — explicit opt-in still required","package refused","Noncomparable recorded observations: 1","install hint (not executed)","failed;","interrupted;"])assert.ok(got.stdout.includes(label),label);
});
test("historical Runs without observations are explicit and unavailable is not called a refusal",async()=>{
  const body=report();body.observations=[];body.reason="No recorded memory observation for this Run; nothing was backfilled.";
  const empty=await cli({report:body});assert.equal(empty.code,0);assert.match(empty.stdout,/NO RECORDED OBSERVATIONS/);assert.doesNotMatch(empty.stdout,/MEASURED —/);
  body.status="unavailable";body.revisionId=null;body.modelManifestSha256=null;body.reason="Receipt unavailable.";
  const unavailable=await cli({report:body,http:503});assert.equal(unavailable.code,2);assert.match(unavailable.stdout,/UNAVAILABLE \(not a capability refusal\)/);assert.doesNotMatch(unavailable.stdout,/KNOWN REFUSAL/);
});
test("invalid or credential-bearing arguments never fetch or echo their values",async()=>{
  for(const argv of [[],args.slice(0,4),[...args,"--run",runId],[...args,"--install","yes"],[...args.slice(0,1),"http://user:never-print@localhost/",...args.slice(2)],[...args.slice(0,1),"http://localhost/?token=never-print",...args.slice(2)],[...args.slice(0,1),"file:///tmp/model",...args.slice(2)],[...args.slice(0,1),"http://localhost/base",...args.slice(2)],[...args.slice(0,1),"http://localhost/#never-print",...args.slice(2)],[...args.slice(0,5),"not-a-uuid"],[...args.slice(0,3),"../bad",...args.slice(4)]]){
    const got=await cli({},argv);assert.equal(got.code,2);assert.equal(got.calls.length,0);assert.doesNotMatch(got.stderr+got.stdout,/never-print/);
  }
  const help=await cli({},["--help"]);assert.equal(help.code,0);assert.equal(help.calls.length,0);assert.match(help.stdout,/Normal scripts\/doctor.mjs behavior is unchanged/);
});
test("transport and server errors stay unavailable and never echo credentials or error bodies",async()=>{
  for(const scenario of [{mode:"network"},{http:404,raw:"never-print"},{http:302,headers:{location:"https://user:never-print@example.test"},raw:"never-print"},{headers:{"content-type":"text/html"},raw:"never-print"}]){
    const got=await cli(scenario);assert.equal(got.code,2);assert.match(got.stderr,/No capability refusal was established/);assert.doesNotMatch(got.stderr+got.stdout,/never-print/);assert.equal(got.calls.length,1);
  }
  const body=report();body.observations[0].evaluation.reasons=[{code:"upstream",message:"Failed https://user:never-print@example.test/?token=never-print Authorization: Bearer never-print"}];
  const got=await cli({report:body});assert.equal(got.code,0);assert.doesNotMatch(got.stdout,/never-print/);assert.match(got.stdout,/URL omitted/);
});
test("response size is bounded for both declared length and streaming bytes",async()=>{
  for(const scenario of [{headers:{"content-length":"1048577"},raw:"{}"},{headers:{"content-length":"invalid"},raw:"{}"},{mode:"too-large"}]){
    const got=await cli(scenario);assert.equal(got.code,2);assert.match(got.stderr,/byte bound/);
  }
});
test("malformed and mismatched responses cannot acquire a different selected Run's authority",async()=>{
  const cases=[{raw:"{"},{mode:"invalid-utf8"},{mode:"empty"}];
  for(const mutate of [r=>r.runId="another",r=>r.packageId="another",r=>r.revisionId="wrong@sha256:"+"b".repeat(64),r=>r.readAt="not-date",r=>r.observations[0].evaluation.changesAdmission=true,r=>r.observations[0].evaluation.status="invented",r=>r.observations[0].evaluation.evidence.witnesses[0].row.runId="another",r=>r.adapterFiles[0].sha256="bad",r=>r.observations[0].evaluation.missingFiles=[{artifact:{locator:"model"},installCommand:"bash"}]]){const body=report();mutate(body);cases.push({report:body});}
  cases.push({report:report(),http:503});
  for(const scenario of cases){const got=await cli(scenario);assert.equal(got.code,2);assert.match(got.stderr,/response was invalid/);assert.equal(got.stdout,"");}
});
test("timeout covers both waiting for headers and a stalled response body",async()=>{
  for(const mode of ["timeout","body-timeout"]){const started=Date.now();const got=await cli({mode});assert.equal(got.code,2);assert.match(got.stderr,/exceeded 8 seconds/);assert.ok(Date.now()-started<10500);}
});
