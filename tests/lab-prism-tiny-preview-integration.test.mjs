import { test } from "node:test";
import { GET } from "../app/api/lab/runs/[id]/preview/route.ts";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { readLabPrismPreview, labPrismPreviewResponse } from "@/lib/lab/lab-prism-preview-server";
import { LTX25_LAB_PRISM_PACKAGES } from "@/lib/comfy/ltx25-lab-prism-packages";
import { TINY_DECODER_MANIFEST_SHA256, TINY_DECODER_WEIGHTS_SHA256 } from "@/lib/lab/lab-prism-tiny-decoder-server";
const hash = b => createHash("sha256").update(b).digest("hex");
function fixture(){
 const runId=randomUUID(),pack="a".repeat(64),raw=Buffer.alloc(128*16*17*30*4);
 const h=Buffer.from(JSON.stringify({__metadata__:{schema:"cockpit-taps/v1",label:"stage1",stream:"tap",step:"1",pack},"x0/video":{dtype:"F32",shape:[1,128,16,17,30],data_offsets:[0,raw.length]}})),size=Buffer.alloc(8);size.writeBigUInt64LE(BigInt(h.length));const bytes=Buffer.concat([size,h,raw]);
 const tap={bytes,sha256:hash(bytes),packSha256:pack,indexSha256:"b".repeat(64)};
 const run={runId,packageId:"ltx25-lab-prism-i2v-two-stage",status:"running",output:null};
 const supported=LTX25_LAB_PRISM_PACKAGES.find(p=>p.packageId===run.packageId);
 const graph={"1023":{class_type:"SamplerCustomAdvanced",inputs:{guider:["1201",0]}},"1201":{class_type:"CockpitLatentTap",inputs:{label:"stage1",guider:["1022",0]}},"1022":{class_type:"CockpitObservingGuider",inputs:{label:"stage1",cfg:1,real_pass:"alone"}}};
 const receipt={status:"available",run:{id:runId,promptId:runId},links:{"workflow-package":{latestEvent:{payload:{packageId:run.packageId,revisionId:`${run.packageId}@sha256:${supported.sourceSha256}`,rawSourceSha256:supported.sourceSha256,sourceGraphSha256:supported.sourceGraphSha256}}}},history:[{eventKey:"submitted-graph:accepted",link:"submitted-graph",state:"present",payload:{promptId:runId,graph}}]};
 let reads=0,calls=0;let decode=async()=>({status:"unavailable",reason:"model absent"});
 const deps={readRun:()=>run,readReceipt:()=>receipt,readTap:async(_r,_p,step)=>{reads++;return step===1?tap:null},decodeTiny:async(...args)=>{calls++;return decode(...args)}};
 return {runId,run,tap,receipt,graph,deps,reads:()=>reads,calls:()=>calls,setDecode:d=>{decode=d},options:{depiction:"tiny",callbackIndex:1,expectedSha256:tap.sha256}};
}
async function successful(input){const png=await sharp({create:{width:960,height:544,channels:3,background:"black"}}).png().toBuffer();return {status:"available",preview:{version:1,kind:"tiny-cpu-approximate",architecture:"taeltx2_3",manifestSha256:TINY_DECODER_MANIFEST_SHA256,weightsSha256:TINY_DECODER_WEIGHTS_SHA256,runtime:{device:"cpu",dtype:"float32",python:"fixture",torch:"fixture",machine:"fixture",intraOpThreads:2,interOpThreads:1,cudaVisibleDevices:"",requestedNiceness:10,observedNiceness:10},latentShape:[1,128,16,17,30],decodedShape:[1,121,3,544,960],temporal:"full-causal-sequence-trim-first-7",frames:[0,60,120].map(frame=>({frame,sha256:hash(png),png:png.toString("base64")}))}}}
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));

test("tiny preview reuses accepted graph and hash-bound tap authority, with RGB fallback and exact requested callback",async()=>{
 const f=fixture();let r=await readLabPrismPreview(f.runId,f.deps);assert.equal(f.calls(),0);assert.equal(r.images.length,1);
 r=await readLabPrismPreview(f.runId,f.deps,f.options);assert.equal(f.calls(),1);assert.match(r.tinyReason,/model absent/);assert.ok(r.images[0].png);assert.equal(r.images[0].tiny,undefined);
 r=await readLabPrismPreview(f.runId,f.deps,{...f.options,expectedSha256:"f".repeat(64)});assert.equal(f.calls(),1);assert.match(r.tinyReason,/bytes changed/);
 f.graph["1023"].inputs.guider=["wrong",0];const before=f.reads();r=await readLabPrismPreview(f.runId,f.deps,f.options);assert.equal(r.status,"unavailable");assert.equal(f.reads(),before);assert.equal(f.calls(),1);
});

test("successful tiny pixels cache only after verification and retain their producing runtime",async()=>{
 const f=fixture();f.setDecode(successful);const first=await readLabPrismPreview(f.runId,f.deps,f.options);assert.equal(first.images[0].tiny.cached,false);assert.deepEqual(first.images[0].tiny.outputFrames,[0,60,120]);
 const second=await readLabPrismPreview(f.runId,f.deps,f.options);assert.equal(second.images[0].tiny.cached,true);assert.equal(f.calls(),1);assert.equal(f.reads(),4,"source owner rereads both callback slots before cache use");assert.equal(second.images[0].tiny.runtime.torch,"fixture");
 f.deps.readTap=async()=>{throw Error("source removed")};const removed=await readLabPrismPreview(f.runId,f.deps,f.options);assert.equal(removed.images.length,0);assert.equal(f.calls(),1);
});

test("shared tiny CPU requests detach independently and last abort releases the slot after child completion",async()=>{
 const f=fixture();let finish,signal;f.setDecode(async(_input,options)=>{signal=options.signal;return new Promise(resolve=>{finish=resolve})});
 const a=new AbortController(),b=new AbortController();const one=labPrismPreviewResponse(f.runId,{...f.options,signal:a.signal},f.deps),two=labPrismPreviewResponse(f.runId,{...f.options,signal:b.signal},f.deps);
 for(let i=0;i<30&&!finish;i++)await tick();assert.ok(finish);assert.equal(f.calls(),1);
 a.abort();assert.equal((await one).status,499);assert.equal(signal.aborted,false);
 const other=fixture();const busy=await labPrismPreviewResponse(other.runId,other.options,other.deps);assert.equal(busy.status,200);assert.match((await busy.json()).tinyReason,/Another CPU preview/);assert.equal(other.calls(),0);
 b.abort();assert.equal((await two).status,499);assert.equal(signal.aborted,true);
 const held=await labPrismPreviewResponse(other.runId,other.options,other.deps);assert.match((await held.json()).tinyReason,/finishing/);assert.equal(other.calls(),0);
 finish({status:"unavailable",reason:"cancelled"});await tick();await tick();
 await labPrismPreviewResponse(other.runId,other.options,other.deps);assert.equal(other.calls(),1);
});

test("a Run settling while tiny decoding is pending publishes no late picture",async()=>{
 const f=fixture();f.setDecode(async input=>{const result=await successful(input);f.run.status="succeeded";f.run.output={};return result});
 const result=await readLabPrismPreview(f.runId,f.deps,f.options);assert.equal(result.status,"unavailable");assert.deepEqual(result.images,[]);assert.match(result.reason,/settled/);
});


test("preview route requires one exact tiny callback and propagates navigation abort before reading",async()=>{
 const id=randomUUID(),context={params:Promise.resolve({id})};
 for(const query of ["?depiction=tiny","?depiction=tiny&callback=3&sha256="+"a".repeat(64),"?depiction=tiny&callback=1&sha256=wrong","?depiction=tiny&callback=1&callback=2&sha256="+"a".repeat(64),"?anything=else"]){
  const result=await GET(new Request("http://fixture/api/lab/runs/"+id+"/preview"+query),context);assert.equal(result.status,400);
 }
 const abort=new AbortController();abort.abort();
 const result=await GET(new Request("http://fixture/api/lab/runs/"+id+"/preview?depiction=tiny&callback=1&sha256="+"a".repeat(64),{signal:abort.signal}),context);assert.equal(result.status,499);
});
