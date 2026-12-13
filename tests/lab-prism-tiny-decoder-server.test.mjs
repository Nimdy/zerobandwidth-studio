import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { decodeVerifiedPrismTinyTap, parseTinyCpuPreview, TINY_DECODER_MANIFEST_SHA256, TINY_DECODER_WEIGHTS_SHA256 } from "@/lib/lab/lab-prism-tiny-decoder-server";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const runId = "db86e194-dab7-486b-a4d3-a4f72dfbb75b", bytes = Buffer.from("verified-owner-fixture");
const input = { runId, promptId: runId, callbackIndex: 2, tap: { bytes, sha256: hash(bytes), packSha256: "b".repeat(64), indexSha256: "c".repeat(64) } };
async function response() {
  const png = await sharp({create:{width:960,height:544,channels:3,background:"black"}}).png().toBuffer();
  return { version:1,kind:"tiny-cpu-approximate",source:{version:1,kind:"verified-prism-stage1-x0",runId,promptId:runId,callbackIndex:2,requestedNiceness:10,sha256:input.tap.sha256,packSha256:input.tap.packSha256,indexSha256:input.tap.indexSha256},manifestSha256:TINY_DECODER_MANIFEST_SHA256,weightsSha256:TINY_DECODER_WEIGHTS_SHA256,architecture:"taeltx2_3",runtime:{device:"cpu",dtype:"float32",python:"fixture",torch:"fixture",machine:"fixture",intraOpThreads:2,interOpThreads:1,cudaVisibleDevices:"",requestedNiceness:10,observedNiceness:10},latentShape:[1,128,16,17,30],decodedShape:[1,121,3,544,960],temporal:"full-causal-sequence-trim-first-7",seconds:1,frames:[0,60,120].map(frame=>({frame,sha256:hash(png),png:png.toString("base64")}))};
}
test("tiny CPU adapter passes exact verified bytes to the existing bounded process owner", async () => {
  const result = await response(), signal = new AbortController().signal; let called = 0;
  const got = await decodeVerifiedPrismTinyTap(input, {instrumentDir:"/isolated/instruments",signal,execute:async(args,options)=>{
    called++;assert.ok(args[0].endsWith("/lib/qa/prism_tiny_preview.py"));assert.deepEqual(args.slice(1),["--decode","--instrument-dir","/isolated/instruments"]);
    const split=options.stdin.indexOf(10);assert.deepEqual(options.stdin.subarray(split+1),bytes);assert.deepEqual(JSON.parse(options.stdin.subarray(0,split).toString()),result.source);
    assert.equal(options.timeout,30000);assert.equal(options.maxBuffer,9*1024*1024);assert.equal(options.niceness,10);assert.equal(options.signal,signal);assert.equal(options.killSignal,"SIGKILL");
    return {stdout:JSON.stringify(result),stderr:""};
  }});
  assert.equal(called,1);assert.equal(got.status,"available");assert.deepEqual(got.preview,result);
});
test("tiny CPU adapter refuses changed source and misbound child results, keeping failure advisory", async () => {
  let called=0;const execute=async()=>{called++;throw Error("decoder unavailable")};
  assert.equal((await decodeVerifiedPrismTinyTap({...input,promptId:"another"},{instrumentDir:"/isolated",execute})).status,"unavailable");assert.equal(called,0);
  const refused=await decodeVerifiedPrismTinyTap(input,{instrumentDir:"/isolated",execute});assert.equal(refused.status,"unavailable");assert.match(refused.reason,/decoder unavailable/);
  const result=await response();
  for(const mutate of [r=>r.source.runId="another",r=>r.runtime.device="cuda",r=>r.weightsSha256="d".repeat(64),r=>r.decodedShape[1]=120,r=>r.temporal="independent-latent-cells",r=>r.frames[1].frame=64,r=>r.frames[0].sha256="e".repeat(64),r=>delete r.frames[1]]){
    const changed=structuredClone(result);mutate(changed);assert.throws(()=>parseTinyCpuPreview(changed,input));
  }
});

test("CPU priority is provenance: unknown and nonmatching observations remain usable", async () => {
  for (const observedNiceness of [null, 0, 15]) {
    const result = await response(); result.runtime.observedNiceness = observedNiceness;
    assert.equal(parseTinyCpuPreview(result,input).runtime.observedNiceness,observedNiceness);
  }
  for (const invalid of [undefined, "10", 1.5, Number.NaN]) {
    const result = await response(); result.runtime.observedNiceness = invalid;
    assert.throws(()=>parseTinyCpuPreview(result,input));
  }
});
