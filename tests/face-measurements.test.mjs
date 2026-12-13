import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { FACE_MODELS, parseFaceMeasurements } from "@/lib/server/face-measurements";
import { FACE_MEASUREMENT_REMOVED, readCpuFaceMeasurements } from "@/lib/server/face-measurements-server";
/*
 * The record format is still read (observations recorded before 2026-12-06); the producer is retired with InsightFace
 * (§8dz) and measures nothing.
 */
const sha = (x) => createHash("sha256").update(x).digest("hex");
const code = Buffer.from("fixture exact instrument source");
function request() { return { version:1, kind:"bounded-cpu-face-input", codeSha256:sha(code), source:{ runId:"fixture-run", callbackIndex:1, tensorSha256:"f".repeat(64) }, frames:[0,60,120].map(frame=>({frame,sha256:"a".repeat(64),png:"fixture"})) }; }
function report(r=request()) { return { version:1, kind:"cpu-face-measurements", codeSha256:r.codeSha256,source:structuredClone(r.source),
 instrument:{status:"available",name:"buffalo_l",codeSha256:r.codeSha256,models:FACE_MODELS,reason:null,runtime:{insightfaceVersion:"fixture",onnxruntimeVersion:"fixture",opencvVersion:"fixture",opencvThreads:2,intraOpThreads:2,interOpThreads:1,providers:["CPUExecutionProvider"]}},
 settings:{detectorInputSize:[640,640],detectorThreshold:0.5,maxNum:0,poseModel:"landmark_3d_68"},runtime:{python:"fixture",machine:"fixture",pillow:"fixture",cudaVisibleDevices:"",requestedNiceness:10,observedNiceness:10},seconds:0,
 frames:r.frames.map(f=>({frame:f.frame,pngSha256:f.sha256,rgbSha256:"b".repeat(64),width:960,height:544,status:"measured",reason:null,faces:[]})) }; }
const face={box:[1,2,11,22],widthPx:10,heightPx:20,confidence:0,poseDeg:null};
test("face facts preserve all persons, zero score, null pose, and valid empty measured frame",()=>{
 const value=report();value.frames[0].faces=[face,{...face,poseDeg:{pitch:1,yaw:12.8,roll:-2}}];
 const got=parseFaceMeasurements(value,request());assert.equal(got.frames[0].faces.length,2);assert.equal(got.frames[0].faces[0].poseDeg,null);assert.equal(got.frames[0].faces[0].confidence,0);assert.deepEqual(got.frames[1].faces,[]);
 value.frames[0].faces.length=0;assert.equal(got.frames[0].faces.length,2,"caller cannot mutate returned evidence");
});
test("face facts reject source/code/model/runtime/frame drift and sparse fabricated evidence",()=>{
 for(const change of [x=>x.source.callbackIndex=2,x=>x.codeSha256="b".repeat(64),x=>x.instrument.codeSha256="b".repeat(64),x=>x.instrument.models={...FACE_MODELS,"det_10g.onnx":"b".repeat(64)},x=>x.instrument.runtime.opencvThreads=20,x=>x.instrument.runtime.providers=["CUDAExecutionProvider"],x=>x.frames[0].pngSha256="c".repeat(64),x=>x.frames[0].frame=60,x=>delete x.frames[0],x=>x.frames[0].faces=[,],x=>x.frames[0].faces=[{...face,widthPx:11}],x=>x.frames[0].faces=[{...face,poseDeg:{pitch:0,yaw:NaN,roll:0}}],x=>x.frames[0].reason="failed but measured"]){const value=report();change(value);assert.throws(()=>parseFaceMeasurements(value,request()));}
});
test("unavailable instrument and individual failed frames remain unknown, never measured no-face",()=>{
 const value=report();value.instrument={status:"unavailable",name:"buffalo_l",codeSha256:request().codeSha256,models:{},reason:"cache absent"};for(const row of value.frames){row.status="unavailable";row.reason="cache absent";}
 assert.equal(parseFaceMeasurements(value,request()).frames[0].status,"unavailable");value.frames[0].status="measured";value.frames[0].reason=null;assert.throws(()=>parseFaceMeasurements(value,request()));
 const partial=report();partial.frames[1].status="unavailable";partial.frames[1].reason="landmark process unavailable";assert.equal(parseFaceMeasurements(partial,request()).frames[0].status,"measured");
});

test("the retired producer answers unavailable with its reason and launches nothing, whatever it is given", async () => {
  let launched = 0;
  const options = { readFile: async () => { launched += 1; return code; }, execute: async () => { launched += 1; throw Error("must not execute"); } };
  for (const input of [request(), { ...request(), source: { foreign: true } }]) {
    assert.deepEqual(await readCpuFaceMeasurements(input, options), { status: "unavailable", reason: FACE_MEASUREMENT_REMOVED });
  }
  assert.deepEqual(await readCpuFaceMeasurements(request()), { status: "unavailable", reason: FACE_MEASUREMENT_REMOVED });
  assert.equal(launched, 0, "no face child, no instrument source read");
  assert.match(FACE_MEASUREMENT_REMOVED, /removed .*InsightFace/);
});

test("Lab face adapter still verifies the exact tiny source, then records unavailable rather than a frame with no face", async () => {
  const { default: sharp } = await import("sharp");
  const { measureVerifiedPrismTinyFaces } = await import("@/lib/lab/lab-prism-face-measurements-server");
  const { TINY_DECODER_MANIFEST_SHA256, TINY_DECODER_WEIGHTS_SHA256 } = await import("@/lib/lab/lab-prism-tiny-decoder-server");
  const runId = "db86e194-dab7-486b-a4d3-a4f72dfbb75b", bytes = Buffer.from("synthetic verified owner bytes");
  const png = await sharp({ create: { width: 960, height: 544, channels: 3, background: "black" } }).png().toBuffer();
  const authority = { packageId: "ltx25-t2v-prism", revisionId: `ltx25-t2v-prism@sha256:${"d".repeat(64)}`, submittedGraphSha256: "e".repeat(64) };
  const input = { runId, promptId: runId, callbackIndex: 1, tap: { bytes, sha256: sha(bytes), packSha256: "b".repeat(64), indexSha256: "c".repeat(64) } };
  const preview = { version: 1, kind: "tiny-cpu-approximate", source: { version: 1, kind: "verified-prism-stage1-x0", runId, promptId: runId, callbackIndex: 1, requestedNiceness: 10, sha256: sha(bytes), packSha256: input.tap.packSha256, indexSha256: input.tap.indexSha256 }, manifestSha256: TINY_DECODER_MANIFEST_SHA256, weightsSha256: TINY_DECODER_WEIGHTS_SHA256, architecture: "taeltx2_3", runtime: { device: "cpu", dtype: "float32", python: "fixture", torch: "fixture", machine: "fixture", intraOpThreads: 2, interOpThreads: 1, cudaVisibleDevices: "", requestedNiceness: 10, observedNiceness: null }, latentShape: [1, 128, 16, 17, 30], decodedShape: [1, 121, 3, 544, 960], temporal: "full-causal-sequence-trim-first-7", seconds: 1, frames: [0, 60, 120].map((frame) => ({ frame, sha256: sha(png), png: png.toString("base64") })) };
  assert.deepEqual(await measureVerifiedPrismTinyFaces(input, preview, authority), { status: "unavailable", reason: FACE_MEASUREMENT_REMOVED });
  for (const change of [(x) => { x.source.runId = "foreign"; }, (x) => { x.frames[0].sha256 = "0".repeat(64); }, (x) => { x.runtime.device = "cuda"; }]) {
    const bad = structuredClone(preview); change(bad);
    await assert.rejects(measureVerifiedPrismTinyFaces(input, bad, authority));
  }
  await assert.rejects(measureVerifiedPrismTinyFaces(input, preview, { ...authority, revisionId: authority.revisionId + "@extra" }));
});
